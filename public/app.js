// EmoSync client: room handling + synced audio playback
const socket = io({
    auth: async (cb) => cb({ token: await window.emosyncGetToken?.() })
});

const $ = (id) => document.getElementById(id);
const createRoomBtn = $("createRoomBtn");
const joinRoomBtn = $("joinRoomBtn");
const roomCodeInput = $("roomCodeInput");
const statusMessage = $("statusMessage");
const roomPanel = $("roomPanel");
const lobby = $("lobby");
const roomCodeDisplay = $("roomCodeDisplay");
const participantStatus = $("participantStatus");
const playbackStatus = $("playbackStatus");
const playBtn = $("playBtn");
const pauseBtn = $("pauseBtn");
const leaveRoomBtn = $("leaveRoomBtn");
const player = $("player");
const trackSelect = $("trackSelect");
const seekRange = $("seekRange");
const timeLabel = $("timeLabel");
const reactionBar = $("reactionBar");
const reactionLayer = $("reactionLayer");

let currentRoomId = null;
let tracks = [];
let currentTrackId = null;
let pendingTrackId = null;
let clockOffset = 0;           // serverTime - clientTime (ms)
let desired = null;            // last authoritative state { isPlaying, position, startAt }
let startTimer = null;
let seeking = false;
let autoplayClickBound = false;

const serverNow = () => Date.now() + clockOffset;
const fmt = (s) => {
    if (!Number.isFinite(s) || s < 0) return "0:00";
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};

// ---------- Clock sync (NTP-style, lowest round trip wins) ----------
async function syncClock(samples = 6) {
    let best = null;
    for (let i = 0; i < samples; i++) {
        const sent = Date.now();
        const res = await new Promise((resolve) => {
            const t = setTimeout(() => resolve(null), 2000);
            socket.emit("time-sync", sent, (r) => { clearTimeout(t); resolve(r); });
        });
        if (!res) continue;
        const received = Date.now();
        const rtt = received - sent;
        const offset = res.serverTime + rtt / 2 - received;
        if (!best || rtt < best.rtt) best = { rtt, offset };
        await new Promise(r => setTimeout(r, 60));
    }
    if (best) clockOffset = best.offset;
}

// ---------- Tracks ----------
async function loadTracks() {
    try {
        tracks = await (await fetch("/api/tracks")).json();
    } catch {
        tracks = [];
    }
    trackSelect.replaceChildren(...tracks.map((t) => {
        const o = document.createElement("option");
        o.value = t.id;
        o.textContent = `${t.title} · ${t.artist}`;
        return o;
    }));
    if (pendingTrackId) setTrack(pendingTrackId);
}

function setTrack(trackId) {
    if (!trackId) return;
    pendingTrackId = trackId;
    if (trackId === currentTrackId) return;
    const track = tracks.find(t => t.id === trackId);
    if (!track) return;
    currentTrackId = trackId;
    trackSelect.value = trackId;
    player.src = track.url;
    player.load();
}

// ---------- Applying the shared state ----------
function expectedPosition() {
    if (!desired) return 0;
    if (!desired.isPlaying) return desired.position;
    return desired.position + Math.max(0, (serverNow() - desired.startAt) / 1000);
}

function applyState(state) {
    // state: { trackId, isPlaying, position, startAt?, serverTime }
    if (!state) return;
    clearTimeout(startTimer);
    setTrack(state.trackId);

    desired = {
        isPlaying: state.isPlaying,
        position: state.position,
        // Join/create snapshots are already "now"; play commands carry a scheduled startAt.
        startAt: state.startAt ?? state.serverTime
    };

    if (!state.isPlaying) {
        player.pause();
        if (Number.isFinite(state.position)) player.currentTime = state.position;
        updatePlaybackStatus(false);
        return;
    }

    const wait = desired.startAt - serverNow();
    const begin = () => {
        player.currentTime = expectedPosition();
        player.play().then(() => updatePlaybackStatus(true)).catch(() => {
            // Browsers block audio until the user interacts with the page.
            statusMessage.textContent = "Tap anywhere to enable audio and join playback.";
            if (autoplayClickBound) return;
            autoplayClickBound = true;
            document.addEventListener("click", () => {
                autoplayClickBound = false;
                if (desired?.isPlaying) {
                    player.currentTime = expectedPosition();
                    player.play().then(() => updatePlaybackStatus(true)).catch(() => {});
                }
            }, { once: true });
        });
    };
    if (wait > 0) {
        player.currentTime = desired.position;
        startTimer = setTimeout(begin, wait);
    } else {
        begin();
    }
}

// Correct drift every 2s while playing
setInterval(() => {
    if (!desired?.isPlaying || player.paused) return;
    const drift = player.currentTime - expectedPosition();
    if (Math.abs(drift) > 0.15) player.currentTime = expectedPosition();
}, 2000);

// Re-measure the clock periodically while in a room
setInterval(() => { if (currentRoomId) syncClock(6); }, 30000);

// ---------- Player UI ----------
player.addEventListener("loadedmetadata", () => {
    seekRange.max = Math.floor(player.duration) || 0;
    if (desired && Math.abs(player.currentTime - expectedPosition()) > 0.15) {
        player.currentTime = expectedPosition();
    }
    timeLabel.textContent = `${fmt(player.currentTime)} / ${fmt(player.duration)}`;
});
player.addEventListener("timeupdate", () => {
    if (!seeking) seekRange.value = Math.floor(player.currentTime);
    timeLabel.textContent = `${fmt(player.currentTime)} / ${fmt(player.duration)}`;
});
player.addEventListener("ended", () => {
    if (desired) desired.isPlaying = false;
    updatePlaybackStatus(false);
});
seekRange.addEventListener("input", () => {
    seeking = true;
    timeLabel.textContent = `${fmt(Number(seekRange.value))} / ${fmt(player.duration)}`;
});
seekRange.addEventListener("change", () => {
    seeking = false;
    if (!currentRoomId) return;
    socket.emit("playback-control", { action: "seek", position: Number(seekRange.value) });
});
trackSelect.addEventListener("change", () => {
    if (!currentRoomId) return;
    socket.emit("playback-control", { action: "set-track", trackId: trackSelect.value });
});
playBtn.addEventListener("click", () => {
    if (!currentRoomId) return;
    // This click is the user gesture that unlocks audio on this device.
    player.muted = false;
    socket.emit("playback-control", { action: "play" });
});
pauseBtn.addEventListener("click", () => {
    if (!currentRoomId) return;
    socket.emit("playback-control", { action: "pause" });
});

function updatePlaybackStatus(isPlaying) {
    playbackStatus.textContent = isPlaying ? "Playback: Playing" : "Playback: Paused";
}

// ---------- Reactions ----------
reactionBar.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-emoji]");
    if (!btn || !currentRoomId) return;
    socket.emit("reaction", btn.dataset.emoji);
});
socket.on("reaction", ({ emoji, from }) => {
    const el = document.createElement("span");
    el.className = "floating-reaction";
    el.textContent = emoji;
    el.style.left = `${10 + Math.random() * 80}%`;
    if (from !== socket.id) el.classList.add("from-friend");
    reactionLayer.appendChild(el);
    setTimeout(() => el.remove(), 2500);
});

// ---------- Connection + rooms ----------
socket.on("connect", async () => {
    statusMessage.textContent = "Connected to EMOSYNC server!";
    await syncClock();
    // After a network drop the server has forgotten us, so rejoin automatically.
    if (currentRoomId) socket.emit("join-room", currentRoomId);
});

socket.on("disconnect", () => {
    statusMessage.textContent = "Connection lost. Reconnecting...";
});

socket.on("connect_error", (error) => {
    if (error?.message === "Unauthorized") {
        window.location.replace("/auth.html");
        return;
    }
    statusMessage.textContent = "Could not connect to the server.";
});

createRoomBtn.addEventListener("click", () => socket.emit("create-room"));

socket.on("room-created", (data) => {
    currentRoomId = data.roomId;
    showRoom(data.roomId);
    participantStatus.textContent = "Waiting for another listener to join...";
    applyState(data.playback);
});

joinRoomBtn.addEventListener("click", () => {
    const roomId = roomCodeInput.value.trim().toUpperCase();
    if (!roomId) {
        statusMessage.textContent = "Please enter a room code.";
        return;
    }
    socket.emit("join-room", roomId);
});

socket.on("room-joined", (data) => {
    const rejoin = currentRoomId === data.roomId;
    currentRoomId = data.roomId;
    showRoom(data.roomId);
    participantStatus.textContent = data.participants === 2
        ? "Both listeners are connected! (2/2)"
        : "Waiting for another listener to join...";
    if (!rejoin || !desired) applyState(data.playback);
});

function showRoom(roomId) {
    lobby.classList.add("hidden");
    roomPanel.classList.remove("hidden");
    roomCodeDisplay.textContent = roomId;
    statusMessage.textContent = "You are connected to your room!";
}

socket.on("user-joined", (data) => {
    participantStatus.textContent = `Both listeners are connected! (${data.participants}/2)`;
});

socket.on("user-left", (data) => {
    participantStatus.textContent = `Your friend left. Listeners connected: ${data.participants}/2`;
});

socket.on("room-error", (message) => {
    statusMessage.textContent = message;
    if (message === "Room not found." && currentRoomId) {
        // Room expired while we were offline
        currentRoomId = null;
        window.location.reload();
    }
});

socket.on("playback-update", (data) => {
    applyState(data);
});

leaveRoomBtn.addEventListener("click", () => {
    socket.emit("leave-room");
    currentRoomId = null;
    window.location.reload();
});

loadTracks();


// ========================================
// EMOSYNC MOBILE NAVIGATION + PROFILE
// ========================================

const homeNavBtn = document.getElementById("homeNavBtn");
const roomNavBtn = document.getElementById("roomNavBtn");
const profileNavBtn = document.getElementById("profileNavBtn");

const profilePanel = document.getElementById("profilePanel");
const closeProfileBtn = document.getElementById("closeProfileBtn");
const profileLogoutBtn = document.getElementById("profileLogoutBtn");

function setActiveNav(activeButton) {
    document.querySelectorAll(".nav-item").forEach(button => {
        button.classList.remove("active");
    });

    activeButton.classList.add("active");
}

// Home navigation
homeNavBtn.addEventListener("click", () => {
    setActiveNav(homeNavBtn);

    document.querySelector(".hero").scrollIntoView({
        behavior: "smooth"
    });
});

// Listening room navigation
roomNavBtn.addEventListener("click", () => {
    setActiveNav(roomNavBtn);

    const destination = currentRoomId ? roomPanel : lobby;

    destination.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });
});

// Open profile
profileNavBtn.addEventListener("click", () => {
    setActiveNav(profileNavBtn);

    const user = window.emosyncUser;

    if (user) {
        const metadata = user.user_metadata || {};

        document.getElementById("profileName").textContent =
            metadata.display_name || metadata.username || "EMOSYNC Listener";

        document.getElementById("profileEmail").textContent =
            user.email || "Email unavailable";
    }

    profilePanel.classList.remove("hidden");
});

// Close profile
closeProfileBtn.addEventListener("click", () => {
    profilePanel.classList.add("hidden");
    setActiveNav(homeNavBtn);
});

// Close when clicking outside the profile card
profilePanel.addEventListener("click", (event) => {
    if (event.target === profilePanel) {
        profilePanel.classList.add("hidden");
        setActiveNav(homeNavBtn);
    }
});

// Profile logout
profileLogoutBtn.addEventListener("click", () => {
    const existingLogoutButton = document.getElementById("logoutBtn");

    if (existingLogoutButton) {
        existingLogoutButton.click();
    }
});

console.log("EMOSYNC mobile navigation initialized!");
