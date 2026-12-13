// EmoSync server: Express + Socket.IO
// Server is the single source of truth for playback state.
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");
const { START_LEAD_MS, positionNow: computePositionNow, parseSeekPosition } = require("./lib/sync");

if (typeof process.loadEnvFile === "function") {
    try {
        process.loadEnvFile(path.join(__dirname, ".env"));
    } catch (err) {
        if (err.code !== "ENOENT") throw err;
    }
}

const PORT = Number(process.env.PORT) || 3000;
const REQUIRE_AUTH = process.env.REQUIRE_AUTH === "true";
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;

if (REQUIRE_AUTH && (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)) {
    console.error("REQUIRE_AUTH=true requires SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to be set.");
    process.exit(1);
}

const supabase = REQUIRE_AUTH
    ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
            autoRefreshToken: false,
            persistSession: false,
            detectSessionInUrl: false
        }
    })
    : null;

const MAX_USERS_PER_ROOM = 2;
const EMPTY_ROOM_GRACE_MS = 60_000; // keep an empty room briefly so reconnects survive
const REACTIONS = new Set(["❤️", "😂", "😮", "🔥", "😢", "🎉"]);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: process.env.CORS_ORIGIN || false }
});

if (REQUIRE_AUTH) {
    io.use(async (socket, next) => {
        const token = socket.handshake.auth?.token;
        if (typeof token !== "string" || !token.trim()) {
            return next(new Error("Unauthorized"));
        }
        try {
            const { data, error } = await supabase.auth.getUser(token);
            if (error || !data?.user) {
                return next(new Error("Unauthorized"));
            }
            socket.data.userId = data.user.id;
            return next();
        } catch (_) {
            return next(new Error("Unauthorized"));
        }
    });
} else {
    console.warn("WARNING: REQUIRE_AUTH is not true; Socket.IO connections are unauthenticated.");
}

app.disable("x-powered-by");
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
});
app.use(express.static(path.join(__dirname, "public")));

const rooms = new Map();

app.get("/healthz", (req, res) => res.json({ ok: true, rooms: rooms.size }));

// Track list: data/playlist.json, falling back to the bundled sample.
function loadTracks() {
    try {
        const raw = fs.readFileSync(path.join(__dirname, "data", "playlist.json"), "utf8");
        const list = JSON.parse(raw);
        if (Array.isArray(list) && list.length) return list;
    } catch (_) { /* fall through */ }
    return [{ id: "sample", title: "Sample Track", artist: "EmoSync", url: "/audio/sample.wav" }];
}
app.get("/api/tracks", (req, res) => res.json(loadTracks()));

function generateRoomId() {
    let id;
    do { id = crypto.randomBytes(3).toString("hex").toUpperCase(); } while (rooms.has(id));
    return id;
}

// Current playback position in seconds, derived from server time.
function positionNow(room, now = Date.now()) {
    return computePositionNow(room.playback, now);
}

function publicPlayback(room) {
    const now = Date.now();
    return {
        trackId: room.playback.trackId,
        isPlaying: room.playback.isPlaying,
        position: positionNow(room),
        startAt: room.playback.isPlaying && room.playback.updatedAt > now ? room.playback.updatedAt : null,
        serverTime: now
    };
}

// Simple per-socket rate limit to stop event flooding.
function allow(socket, key, max, windowMs) {
    const now = Date.now();
    const bucket = (socket.data.rate ||= {});
    const entry = (bucket[key] ||= { count: 0, reset: now + windowMs });
    if (now > entry.reset) { entry.count = 0; entry.reset = now + windowMs; }
    entry.count += 1;
    return entry.count <= max;
}

function leaveRoom(socket) {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    socket.data.roomId = null;
    if (!room) return;

    room.users.delete(socket.id);
    socket.leave(roomId);
    socket.to(roomId).emit("user-left", { participants: room.users.size });

    if (room.users.size === 0) {
        room.deleteTimer = setTimeout(() => {
            if (room.users.size === 0) rooms.delete(roomId);
        }, EMPTY_ROOM_GRACE_MS);
        room.deleteTimer.unref();
    }
}

io.on("connection", (socket) => {
    // Clock sync: client measures round trip and derives the server clock offset.
    socket.on("time-sync", (clientSent, ack) => {
        if (typeof ack === "function") ack({ clientSent, serverTime: Date.now() });
    });

    socket.on("create-room", () => {
        if (!allow(socket, "create", 5, 60_000)) return;
        if (socket.data.roomId) leaveRoom(socket);

        const id = generateRoomId();
        const room = {
            id,
            users: new Set([socket.id]),
            deleteTimer: null,
            playback: { trackId: loadTracks()[0].id, isPlaying: false, position: 0, updatedAt: Date.now() }
        };
        rooms.set(id, room);
        socket.join(id);
        socket.data.roomId = id;
        socket.emit("room-created", { roomId: id, participants: 1, playback: publicPlayback(room) });
    });

    socket.on("join-room", (roomId) => {
        if (!allow(socket, "join", 10, 60_000)) return;
        if (typeof roomId !== "string" || roomId.length > 12) {
            return socket.emit("room-error", "Invalid room ID.");
        }
        roomId = roomId.trim().toUpperCase();
        const room = rooms.get(roomId);
        if (!room) return socket.emit("room-error", "Room not found.");
        if (room.users.has(socket.id)) return;
        if (room.users.size >= MAX_USERS_PER_ROOM) {
            return socket.emit("room-error", "This room is already full.");
        }
        if (socket.data.roomId) leaveRoom(socket);

        clearTimeout(room.deleteTimer);
        room.users.add(socket.id);
        socket.join(roomId);
        socket.data.roomId = roomId;

        socket.emit("room-joined", {
            roomId,
            participants: room.users.size,
            playback: publicPlayback(room)
        });
        socket.to(roomId).emit("user-joined", { participants: room.users.size });
    });

    socket.on("leave-room", () => leaveRoom(socket));

    // play / pause / seek / set-track. The server stamps a start time so both devices act together.
    socket.on("playback-control", (data) => {
        if (!allow(socket, "playback", 20, 5_000)) return;
        const room = rooms.get(socket.data.roomId);
        if (!room || !data || typeof data.action !== "string") return;

        const p = room.playback;
        const now = Date.now();

        switch (data.action) {
            case "play": {
                p.position = positionNow(room);
                p.isPlaying = true;
                p.updatedAt = now + START_LEAD_MS; // position counts from the scheduled start
                break;
            }
            case "pause": {
                p.position = Math.max(0, positionNow(room));
                p.isPlaying = false;
                p.updatedAt = now;
                break;
            }
            case "seek": {
                const t = parseSeekPosition(data.position);
                if (t === null) return;
                p.position = t;
                p.updatedAt = p.isPlaying ? now + START_LEAD_MS : now;
                break;
            }
            case "set-track": {
                if (!loadTracks().some(t => t.id === data.trackId)) return;
                p.trackId = data.trackId;
                p.position = 0;
                p.isPlaying = false;
                p.updatedAt = now;
                break;
            }
            default:
                return;
        }

        // Everyone (including the sender) gets the same authoritative command.
        io.to(socket.data.roomId).emit("playback-update", {
            action: data.action,
            trackId: p.trackId,
            isPlaying: p.isPlaying,
            position: p.position,
            startAt: p.isPlaying ? p.updatedAt : null, // server-clock ms when playback begins
            serverTime: now
        });
    });

    // Shared emotional reactions
    socket.on("reaction", (emoji) => {
        if (!allow(socket, "reaction", 10, 5_000)) return;
        const roomId = socket.data.roomId;
        if (!roomId || !REACTIONS.has(emoji)) return;
        io.to(roomId).emit("reaction", { emoji, from: socket.id });
    });

    socket.on("disconnect", () => leaveRoom(socket));
});

server.listen(PORT, "0.0.0.0", () => {
    console.log(`EmoSync running at http://localhost:${PORT}`);
});

function shutdown() {
    for (const room of rooms.values()) clearTimeout(room.deleteTimer);
    io.close(() => server.close(() => process.exit(0)));
    setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
