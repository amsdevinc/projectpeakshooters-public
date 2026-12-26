# PeakShooter — V8 (v0.8 Pre-Beta)

A fast, browser-based 3D multiplayer shooter with **Online**, **LAN**, and **Offline** modes. Built as a lightweight static client paired with an authoritative **Colyseus 0.18** TypeScript server for real-time state sync and anti-cheat validation.

![Status](https://img.shields.io/badge/status-v0.8%20Pre--Beta-orange)
![Server](https://img.shields.io/badge/server-Colyseus%200.18-blue)
![Schema](https://img.shields.io/badge/schema-v5-informational)

---

## Features

- **3 Transport Modes:** Switch seamlessly between **Online** (Colyseus WebSockets), **LAN** (local room code sync), and **Offline** play.
- **Authoritative Multiplayer Sync (15–20 Hz):** Player state, weapons, HP, damage, and respawns validated on the server via `@colyseus/schema` v5.
- **Built-in Anti-Cheat:**
  - Movement speed & teleport validation (rejects `NaN`/`Infinity` and snaps out-of-bounds moves back).
  - Server-side weapon cooldowns, fire rate, and ammo enforcement (including RPG-7 validation).
- **Pre-Beta UX & Telemetry:**
  - Join Room by ID or Quick Join/Create, with a one-click **Copy Room ID** button.
  - Live player count (`X/8`) and color-coded RTT ping display (`ms`).
  - Automatic reconnect banner with backoff retry and fallback to LAN/Offline if the server sleeps or drops.
- **4-Tab Settings Menu:** Auto-saved to `localStorage` — **Graphics** (FOV `60°–105°`), **Controls & Binds** (mouse, ADS, and touch sensitivity), **Crosshair & HUD**, and **Audio** (master volume + SFX toggles).
- **Synced Audio, VFX & Kill Feed:** Muzzle flashes, explosions, hitmarkers, and kill feed driven by validated server events.

---

## Project Structure

```text
.
├── client/          # Static browser client (index.html + assets)
└── server/          # Colyseus 0.18 TypeScript game server
    └── src/rooms/   # PeakShooterRoom.ts & authoritative game logic
