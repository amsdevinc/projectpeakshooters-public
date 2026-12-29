import http from "http";
import express from "express";
import cors from "cors";
import { Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { PeakShooterRoom } from "./PeakShooterRoom";

const PORT = Number(process.env.PORT) || 2567;
const app = express();

app.use(cors({
  origin: [
    "https://amsdevinc.github.io",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:3000",
    "http://localhost:5173"
  ],
  credentials: true
}));
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", game: "PeakShooter" });
});

const httpServer = http.createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define("peakshooter", PeakShooterRoom);

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`PeakShooter server listening on http://0.0.0.0:${PORT}`);
});
