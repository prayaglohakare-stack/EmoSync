// EmoSync server: Express + Socket.IO
// Server is the single source of truth for playback state.
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const MAX_USERS_PER_ROOM = 2;
const START_LEAD_MS = 600;          // gives both devices time to schedule a synced start
const EMPTY_ROOM_GRACE_MS = 60_000; // keep an empty room briefly so reconnects survive
const REACTIONS = new Set(["❤️", "😂", "😮", "🔥", "😢", "🎉"]);

if (typeof process.loadEnvFile === "function") {
    try {
        process.loadEnvFile(path.join(__dirname, ".env"));
    } catch (err) {
        if (err.code !== "ENOENT") throw err;
    }
}

const clip = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: process.env.CORS_ORIGIN || false }
});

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

// Accept only audio URLs hosted by Jamendo (https) so clients can't be pointed at arbitrary URLs.
function isJamendoUrl(u) {
    try {
        const url = new URL(u);
        return url.protocol === "https:" &&
            (url.hostname === "jamendo.com" || url.hostname.endsWith(".jamendo.com"));
    } catch { return false; }
}

// Turn a client-supplied track into a safe, normalised track object (or null).
function resolveTrack(input) {
    if (!input || typeof input !== "object") return null;
    const local = loadTracks().find(t => t.id === input.id);
    if (local) return { id: local.id, title: clip(local.title, 100), artist: clip(local.artist, 100), url: local.url };
    if (typeof input.id === "string" && input.id.startsWith("jm-") && isJamendoUrl(input.url)) {
        return { id: clip(input.id, 40), title: clip(input.title, 100), artist: clip(input.artist, 100), url: input.url };
    }
    return null;
}

// ---------- Jamendo search (proxied so the client id stays on the server) ----------
const searchCache = new Map(); // query -> { at, data }
const searchHits = new Map();  // ip -> { count, reset }

app.get("/api/search", async (req, res) => {
    const clientId = process.env.JAMENDO_CLIENT_ID || "";
    if (!clientId) {
        return res.status(503).json({ error: "Music search is not configured (set JAMENDO_CLIENT_ID)." });
    }
    const q = clip(req.query.q, 60).trim();
    if (!q) return res.json([]);

    const now = Date.now();
    const hit = searchHits.get(req.ip) || { count: 0, reset: now + 60_000 };
    if (now > hit.reset) { hit.count = 0; hit.reset = now + 60_000; }
    hit.count += 1;
    searchHits.set(req.ip, hit);
    if (hit.count > 20) return res.status(429).json({ error: "Too many searches. Try again in a minute." });

    const key = q.toLowerCase();
    const cached = searchCache.get(key);
    if (cached && now - cached.at < 5 * 60_000) return res.json(cached.data);

    try {
        const url = new URL("https://api.jamendo.com/v3.0/tracks/");
        url.search = new URLSearchParams({
            client_id: clientId,
            format: "json",
            limit: "10",
            search: q,
            audioformat: "mp32",
            order: "popularity_total"
        });
        const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
        if (!r.ok) throw new Error(`Jamendo ${r.status}`);
        const json = await r.json();
        const data = (json.results || [])
            .filter(t => t.audio && isJamendoUrl(t.audio))
            .map(t => ({
                id: `jm-${t.id}`,
                title: clip(t.name, 100),
                artist: clip(t.artist_name, 100),
                url: t.audio,
                duration: Number(t.duration) || null
            }));
        searchCache.set(key, { at: now, data });
        if (searchCache.size > 200) searchCache.delete(searchCache.keys().next().value);
        res.json(data);
    } catch (err) {
        console.error("Search failed:", err.message);
        res.status(502).json({ error: "Music search failed. Try again." });
    }
});

function generateRoomId() {
    let id;
    do { id = crypto.randomBytes(3).toString("hex").toUpperCase(); } while (rooms.has(id));
    return id;
}

// Current playback position in seconds, derived from server time.
function positionNow(room) {
    const p = room.playback;
    if (!p.isPlaying) return p.position;
    return p.position + Math.max(0, Date.now() - p.updatedAt) / 1000;
}

function publicPlayback(room) {
    const now = Date.now();
    return {
        track: room.playback.track,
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
            playback: { track: loadTracks()[0], isPlaying: false, position: 0, updatedAt: Date.now() }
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
                const t = Number(data.position);
                if (!Number.isFinite(t) || t < 0 || t > 86_400) return;
                p.position = t;
                p.updatedAt = p.isPlaying ? now + START_LEAD_MS : now;
                break;
            }
            case "set-track": {
                const track = resolveTrack(data.track);
                if (!track) return;
                p.track = track;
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
            track: p.track,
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
