// Connect frontend to the EMOSYNC backend
const socket = io();

// Get HTML elements
const createRoomBtn = document.getElementById("createRoomBtn");
const joinRoomBtn = document.getElementById("joinRoomBtn");
const roomCodeInput = document.getElementById("roomCodeInput");

const statusMessage = document.getElementById("statusMessage");
const roomPanel = document.getElementById("roomPanel");
const lobby = document.getElementById("lobby");

const roomCodeDisplay = document.getElementById("roomCodeDisplay");
const participantStatus = document.getElementById("participantStatus");
const playbackStatus = document.getElementById("playbackStatus");

const playBtn = document.getElementById("playBtn");
const pauseBtn = document.getElementById("pauseBtn");
const seekBtn = document.getElementById("seekBtn");
const seekInput = document.getElementById("seekInput");
const leaveRoomBtn = document.getElementById("leaveRoomBtn");

// Track whether this user has joined a room
let currentRoomId = null;

// Check connection to the server
socket.on("connect", () => {
    statusMessage.textContent = "Connected to EMOSYNC server!";
});

socket.on("connect_error", () => {
    statusMessage.textContent = "Could not connect to the server.";
});

// Create a room
createRoomBtn.addEventListener("click", () => {
    socket.emit("create-room");
});

// Receive newly created room details
socket.on("room-created", (data) => {
    currentRoomId = data.roomId;
    showRoom(data.roomId);

    participantStatus.textContent =
        "Waiting for another listener to join...";
});

// Join an existing room
joinRoomBtn.addEventListener("click", () => {
    const roomId = roomCodeInput.value.trim().toUpperCase();

    if (!roomId) {
        statusMessage.textContent = "Please enter a room code.";
        return;
    }

    socket.emit("join-room", roomId);
});

// Receive confirmation after joining
socket.on("room-joined", (data) => {
    currentRoomId = data.roomId;
    showRoom(data.roomId);

    participantStatus.textContent = "You joined the listening room!";

    updatePlaybackStatus(data.playback.isPlaying);
});

// Display the room interface
function showRoom(roomId) {
    lobby.classList.add("hidden");
    roomPanel.classList.remove("hidden");

    roomCodeDisplay.textContent = roomId;
    statusMessage.textContent = "You are connected to your room!";
}

// When another user joins
socket.on("user-joined", (data) => {
    participantStatus.textContent =
        `Both listeners are connected! (${data.participants}/2)`;
});

// When another user leaves
socket.on("user-left", (data) => {
    participantStatus.textContent =
        `Your friend left. Listeners connected: ${data.participants}/2`;
});

// Display room errors
socket.on("room-error", (message) => {
    statusMessage.textContent = message;
});

// Send Play command
playBtn.addEventListener("click", () => {
    if (!currentRoomId) return;

    socket.emit("playback-control", {
        action: "play"
    });

    updatePlaybackStatus(true);
});

// Send Pause command
pauseBtn.addEventListener("click", () => {
    if (!currentRoomId) return;

    socket.emit("playback-control", {
        action: "pause"
    });

    updatePlaybackStatus(false);
});

// Send Seek command
seekBtn.addEventListener("click", () => {
    if (!currentRoomId) return;

    const currentTime = Number(seekInput.value);

    if (!Number.isFinite(currentTime) || currentTime < 0) {
        statusMessage.textContent = "Enter a valid time.";
        return;
    }

    socket.emit("playback-control", {
        action: "seek",
        currentTime: currentTime
    });

    statusMessage.textContent =
        `Shared position updated to ${currentTime} seconds.`;
});

// Receive playback commands from the other user
socket.on("playback-update", (data) => {
    if (data.action === "play") {
        updatePlaybackStatus(true);
    }

    if (data.action === "pause") {
        updatePlaybackStatus(false);
    }

    if (data.action === "seek") {
        seekInput.value = data.currentTime;
    }

    statusMessage.textContent =
        `Your friend's action: ${data.action}`;
});

// Update playback status on screen
function updatePlaybackStatus(isPlaying) {
    playbackStatus.textContent = isPlaying
        ? "Playback: Playing"
        : "Playback: Paused";
}

// Leave the current room
leaveRoomBtn.addEventListener("click", () => {
    socket.disconnect();
    window.location.reload();
});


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
