import http from "http";
import express from "express";
import cors from "cors";
import { Server, matchMaker } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { PeakShooterRoom } from "./PeakShooterRoom";

const PORT = Number(process.env.PORT) || 2567;
const app = express();

app.use(cors({ origin: true, credentials: true }));
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", game: "PeakShooter" });
});

// Override Colyseus's internal matchmaker CORS headers (prevents wildcard '*')
const origGetCorsHeaders = matchMaker.controller.getCorsHeaders.bind(matchMaker.controller);
matchMaker.controller.getCorsHeaders = function (req: any) {
  const headers = origGetCorsHeaders(req);
  const origin = req.headers?.origin || req.headers?.get?.("origin");
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
};

const httpServer = http.createServer(app);
const gameServer = new Server({
  transport: new WebSocketTransport({ server: httpServer }),
});

gameServer.define("peakshooter", PeakShooterRoom);

gameServer.listen(PORT, "0.0.0.0").then(() => {
  console.log(`PeakShooter server listening on http://0.0.0.0:${PORT}`);
});
