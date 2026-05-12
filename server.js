import express    from "express";
import cors       from "cors";
import dotenv     from "dotenv";
import http       from "http";
import { WebSocketServer } from "ws";
import client     from "./db.js";
import { createUserTable, createActivityLogTable } from "./models/user.model.js";
import { createBCFTables } from "./models/bcf.model.js";
import userRoutes        from "./routes/user.routes.js";
import activityLogRoutes from "./routes/activityLog.routes.js";
import authRoutes        from "./routes/auth.routes.js";

dotenv.config();

const app    = express();
const server = http.createServer(app);
const wss    = new WebSocketServer({ server });
const PORT   = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

/* ══ Routes ══ */
app.use("/api/users",        userRoutes);
app.use("/api/activity-log", activityLogRoutes);
app.use("/api/auth",         authRoutes);

/* ══ WebSocket — diffusion à tous les clients connectés ══ */
wss.on("connection", (ws) => {
  console.log("🔌 Nouveau client WebSocket connecté");

  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    // Chaque message doit contenir { type, payload, user: { email, nom } }
    // On enrichit le payload avec les infos auteur avant de broadcaster
    const enriched = {
      ...msg,
      payload: {
        ...msg.payload,
        author_email: msg.user?.email || "inconnu@app.com",
        author_name:  msg.user?.nom   || "Inconnu",
        timestamp:    new Date().toISOString(),
      },
    };

    const out = JSON.stringify(enriched);
    wss.clients.forEach((client) => {
      if (client.readyState === 1) client.send(out);
    });
  });

  ws.on("close", () => console.log("🔌 Client WebSocket déconnecté"));
});

/* ══ Démarrage ══ */
const start = async () => {
  try {
    await client.connect();
    console.log("✅ DB connectée");

    await createUserTable(client);
    await createActivityLogTable(client);
    await createBCFTables(client);

    server.listen(PORT, () => {
      console.log(`🚀 Serveur http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error("❌ Erreur démarrage :", err.message);
    process.exit(1);
  }
};

start();