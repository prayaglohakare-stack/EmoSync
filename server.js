// 1. Import required packages
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const crypto = require("crypto");

// 2. Initialize Express
const app = express();

// 3. Create HTTP server
const server = http.createServer(app);

// 4. Initialize Socket.IO
const io = new Server(server);

// 5. Set the server port
const PORT = 3000;

// 6. Serve frontend files from the public folder
app.use(express.static(path.join(__dirname, "public")));

// 7. Store active rooms in memory
const rooms = new Map();

// 8. Generate a unique room ID
function generateRoomId() {
    let roomId;

    do {
        roomId = crypto.randomBytes(3).toString("hex").toUpperCase();
    } while (rooms.has(roomId));

    return roomId;
}

// 9. Handle user connections
io.on("connection", (socket) => {
    console.log("User connected:", socket.id);

    // Create a new listening room
    socket.on("create-room", () => {
        const roomId = generateRoomId();

        const room = {
            id: roomId,
            users: new Set([socket.id]),
            playback: {
                isPlaying: false,
                currentTime: 0
            }
        };

        rooms.set(roomId, room);
        socket.join(roomId);
        socket.data.roomId = roomId;

        socket.emit("room-created", {
            roomId,
            participants: room.users.size
        });

        console.log("Room created:", roomId);
    });

    // Join an existing room
    socket.on("join-room", (roomId) => {
        if (typeof roomId !== "string") {
            socket.emit("room-error", "Invalid room ID.");
            return;
        }

        roomId = roomId.trim().toUpperCase();

        const room = rooms.get(roomId);

        if (!room) {
            socket.emit("room-error", "Room not found.");
            return;
        }

        if (room.users.size >= 2) {
            socket.emit("room-error", "This room is already full.");
            return;
        }

        room.users.add(socket.id);

        socket.join(roomId);
        socket.data.roomId = roomId;

        socket.emit("room-joined", {
            roomId,
            participants: room.users.size,
            playback: room.playback
        });

        socket.to(roomId).emit("user-joined", {
            participants: room.users.size
        });

        console.log("User joined room:", roomId);
    });

    // Handle shared playback controls
    socket.on("playback-control", (data) => {
        const roomId = socket.data.roomId;
        const room = rooms.get(roomId);

        if (!room || !data || typeof data.action !== "string") {
            return;
        }

        if (data.action === "play") {
            room.playback.isPlaying = true;
        } 
        else if (data.action === "pause") {
            room.playback.isPlaying = false;
        } 
        else if (data.action === "seek") {
            const time = Number(data.currentTime);

            if (!Number.isFinite(time) || time < 0) {
                return;
            }

            room.playback.currentTime = time;
        } 
        else {
            return;
        }

        // Send the updated playback command to the other user
        socket.to(roomId).emit("playback-update", {
            action: data.action,
            currentTime: room.playback.currentTime,
            isPlaying: room.playback.isPlaying
        });

        console.log("Playback action:", data.action, "Room:", roomId);
    });

    // Handle user disconnection
    socket.on("disconnect", () => {
        const roomId = socket.data.roomId;

        if (roomId && rooms.has(roomId)) {
            const room = rooms.get(roomId);

            room.users.delete(socket.id);

            socket.to(roomId).emit("user-left", {
                participants: room.users.size
            });

            // Delete empty rooms
            if (room.users.size === 0) {
                rooms.delete(roomId);
                console.log("Room deleted:", roomId);
            }
        }

        console.log("User disconnected:", socket.id);
    });
});

// 10. Start the server
server.listen(PORT, "0.0.0.0", () => {
    console.log("--------------------------------");
    console.log("       EMOSYNC SERVER");
    console.log("--------------------------------");
    console.log(`Server running at http://localhost:${PORT}`);
    console.log("Waiting for users to connect...");
});