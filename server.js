// server.js
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { createServer } from "node:http";
import next from "next";
import { Server } from "socket.io";
import { MongoClient } from "mongodb";

const dev = process.env.NODE_ENV !== "production";
const port = process.env.PORT || 3000;
const hostname = "0.0.0.0";

// MongoDB client reuse
const uri = process.env.MONGODB_URI;
if (!uri) {
    console.error("MONGODB_URI missing. Check .env.local");
    process.exit(1);
}
let client;
let clientPromise;
if (!global._mongoClientPromise) {
    client = new MongoClient(uri);
    global._mongoClientPromise = client.connect();
}
clientPromise = global._mongoClientPromise;

// Next.js app
const app = next({ dev, hostname, port });
const handler = app.getRequestHandler();

app.prepare().then(() => {
    const httpServer = createServer((req, res) => {
        handler(req, res);
    });

    const io = new Server(httpServer, {
        cors: { origin: "*" },
    });

    // Spec: users map { username: socket.id }
    const users = {};

    io.on("connection", (socket) => {
        console.log("✅ Socket connected:", socket.id);

        // Spec: register_user
        socket.on("register_user", (username) => {
            socket.username = username;
            users[username] = socket.id;
            console.log(`Registered ${username} -> ${socket.id}`);
        });

        // Optional: validate recipient exists (your join flow kept)
        socket.on("join", async ({ from, to }) => {
            try {
                const c = await clientPromise;
                const db = c.db("chatapp");
                const usersCol = db.collection("users");

                const recipientExists = await usersCol.findOne({ username: to });
                if (!recipientExists) {
                    socket.emit("error-message", { text: `Recipient ${to} is not registered` });
                    return;
                }

                socket.emit("joined", { with: to });
            } catch (err) {
                console.error("Join error:", err);
                socket.emit("error-message", { text: "Server error while joining" });
            }
        });

        // Spec: send_message → store + private emit receive_message
        socket.on("send_message", async ({ sender, receiver, text, time }) => {
            const msg = {
                sender,
                receiver,
                text,
                timestamp: time ? new Date(time) : new Date(),
            };

            // Store in DB (spec requires storage)
            try {
                const c = await clientPromise;
                const db = c.db("chatapp");
                const messagesCol = db.collection("messages");
                await messagesCol.insertOne(msg);
            } catch (err) {
                console.error("DB insert error:", err);
            }

            // Send to receiver if online
            const receiverSocketId = users[receiver];
            if (receiverSocketId) {
                io.to(receiverSocketId).emit("receive_message", {
                    sender,
                    text,
                    time: msg.timestamp.toISOString(),
                });
            }

            // Echo back to sender so they see it instantly
            socket.emit("receive_message", {
                sender,
                text,
                time: msg.timestamp.toISOString(),
            });
        });

        socket.on("disconnect", () => {
            if (socket.username && users[socket.username]) {
                delete users[socket.username];
                console.log(`User ${socket.username} disconnected`);
            }
        });
    });

    httpServer.listen(port, hostname, () => {
        console.log(`🚀 Ready on http://${hostname}:${port}`);
    });
});
