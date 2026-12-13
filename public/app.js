// EmoSync client: room handling + synced audio playback
const socket = io();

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
const searchInput = $("searchInput");
const searchBtn = $("searchBtn");
const searchStatus = $("searchStatus");
const searchResults = $("searchResults");

let currentRoomId = null;
let localTracks = [];
let currentTrack = null;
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
        localTracks = await (await fetch("/api/tracks")).json();
    } catch {
        localTracks = [];
    }
    renderTrackSelect();
}

function renderTrackSelect() {
    const options = [...localTracks];
    // Keep a search-picked track visible in the dropdown
    if (currentTrack && !options.some(t => t.id === currentTrack.id)) options.push(currentTrack);
    trackSelect.replaceChildren(...options.map((t) => {
        const o = document.createElement("option");
        o.value = t.id;
        o.textContent = `${t.title} · ${t.artist}`;
        return o;
    }));
    if (currentTrack) trackSelect.value = currentTrack.id;
}

function setTrack(track) {
    if (!track || track.id === currentTrack?.id) return;
    currentTrack = track;
    renderTrackSelect();
    player.src = track.url;
    player.load();
}

function requestTrack(track) {
    if (!currentRoomId) return;
    socket.emit("playback-control", { action: "set-track", track });
}

// ---------- Music search (Jamendo, proxied by the server) ----------
async function runSearch() {
    const q = searchInput.value.trim();
    if (!q) return;
    searchStatus.textContent = "Searching...";
    searchResults.replaceChildren();
    try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Search failed.");
        searchStatus.textContent = data.length ? "" : "No results. Try another search.";
        searchResults.replaceChildren(...data.map((t) => {
            const li = document.createElement("li");
            const info = document.createElement("span");
            info.textContent = `${t.title} · ${t.artist}`;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = "Play together";
            btn.addEventListener("click", () => requestTrack(t));
            li.append(info, btn);
            return li;
        }));
    } catch (err) {
        searchStatus.textContent = err.message;
    }
}
searchBtn.addEventListener("click", runSearch);
searchInput.addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(); });

// ---------- Applying the shared state ----------
function expectedPosition() {
    if (!desired) return 0;
    if (!desired.isPlaying) return desired.position;
    return desired.position + Math.max(0, (serverNow() - desired.startAt) / 1000);
}

function applyState(state) {
    // state: { track, isPlaying, position, startAt?, serverTime }
    if (!state) return;
    clearTimeout(startTimer);
    setTrack(state.track);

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
    const track = [...localTracks, currentTrack].find(t => t && t.id === trackSelect.value);
    if (track) requestTrack(track);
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

socket.on("connect_error", () => {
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
// MOBILE NAVIGATION
// ========================================
const homeNavBtn = $("homeNavBtn");
const roomNavBtn = $("roomNavBtn");

function setActiveNav(activeButton) {
    document.querySelectorAll(".nav-item").forEach(b => b.classList.remove("active"));
    activeButton.classList.add("active");
}

homeNavBtn.addEventListener("click", () => {
    setActiveNav(homeNavBtn);
    document.querySelector(".hero").scrollIntoView({ behavior: "smooth" });
});

roomNavBtn.addEventListener("click", () => {
    setActiveNav(roomNavBtn);
    (currentRoomId ? roomPanel : lobby).scrollIntoView({ behavior: "smooth", block: "start" });
});
