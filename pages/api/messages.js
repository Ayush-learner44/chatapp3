// pages/api/messages.js
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;
let client;
let clientPromise;

if (!global._mongoClientPromise) {
    client = new MongoClient(uri);
    global._mongoClientPromise = client.connect();
}
clientPromise = global._mongoClientPromise;

export default async function handler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", ["GET"]);
        return res.status(405).json({ message: "Method not allowed" });
    }

    const { user1, user2 } = req.query;
    if (!user1 || !user2) {
        return res.status(400).json({ message: "Missing users" });
    }

    try {
        const c = await clientPromise;
        const db = c.db("chatapp");
        const messagesCol = db.collection("messages");

        const history = await messagesCol
            .find({
                $or: [
                    { from: user1, to: user2 },
                    { from: user2, to: user1 },
                ],
            })
            .sort({ time: 1 })
            .toArray();

        // Normalize output
        return res.status(200).json(
            history.map((m) => ({
                from: m.from,
                to: m.to,
                text: m.text,
                time: m.time,
            }))
        );
    } catch (err) {
        console.error("GET /api/messages error:", err);
        return res.status(500).json({ message: "Server error" });
    }
}
