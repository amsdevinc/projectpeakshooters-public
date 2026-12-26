# Project PeakShooter — V8 (v0.8 Pre-Beta)

A fast, browser-based 3D tactical FPS powered by a compiled **WebAssembly** simulation & collision kernel, **Three.js**, and an authoritative **Colyseus 0.18** multiplayer server. Play the 8-mission campaign solo, train against AI bots offline, host instant **LAN** matches, or jump into cheat-protected **Online** multiplayer.

![Version](https://img.shields.io/badge/version-v0.8%20Pre--Beta-orange)
![Core](https://img.shields.io/badge/core-WebAssembly%20%2B%20Three.js-emerald)
![Server](https://img.shields.io/badge/server-Colyseus%200.18-blue)
![Schema](https://img.shields.io/badge/schema-v5-informational)

---

## Features

### Multiplayer & Networking
- **3 Transport Modes:** Switch seamlessly between **Online** (Colyseus WebSockets), **LAN** (4-digit room code via PeerJS / `BroadcastChannel`), and **Offline** modes.
- **Authoritative State Sync (15–20 Hz):** Player transforms, weapon states, HP, damage, kills, and respawns validated on the server via `@colyseus/schema` v5.
- **Built-in Anti-Cheat:**
  - Server-side movement speed & teleport validation — rejects `NaN` / `Infinity` and snaps invalid moves back with a HUD correction message.
  - Server-side weapon cooldowns, fire rate, magazine/ammo tracking, damage, and respawn timers (including **RPG-7** validation).
- **Pre-Beta UX & Telemetry:** Join Room by ID or Quick Join/Create, live player count (`X/8`), color-coded ping (`ms`), and automatic reconnect banner with fallback options if the server sleeps or drops.
- **Server-Driven Feedback:** Muzzle flashes, explosions, hitmarkers, floating damage numbers, and kill feed events synced from validated server broadcasts.

### Gameplay & Content
- **8-Mission Tactical Campaign:** Story cutscenes, briefing/loading screens, and varied objectives across desert, night harbor, industrial foundry, reactor, alpine blizzard, and citadel sectors (`Elimination`, `Sabotage`, `Uplink Hold`, `Boss Strikes`).
- **Offline Bot Training:** Configurable modes (**TDM**, **FFA**, **Survival Waves**), bot counts (1–12), difficulties (**Easy → Elite**), and maps (**Foundry**, **Scrapyard**, **Lanes**).
- **8 Weapons Arsenal:**
  1. **Tactical Pistol** — Semi-auto sidearm with tritium sights
  2. **Vanguard AR** — Full-auto rifle with holo optic
  3. **Breaker SG** — Pump-action shotgun
  4. **Longview DMR** — Precision marksman rifle (2.2× scope)
  5. **Viper SMG** — High-ROF suppressed PDW
  6. **Titan LMG** — Belt-fed suppressive machine gun (80-round drum)
  7. **SPAS-12** — Semi-auto tactical shotgun
  8. **RPG-7 Devastator** — Thermobaric launcher with splash damage & swept 3D rocket collision
- **Operator Customizer:** Customize skin tone, hair color, tactical outfit, helmet/NVG visor, and team preview directly in 3D.
- **Dynamic Movement:** Sprint, stamina, crouch (recoil reduction), jump, and sprint-to-crouch tactical sliding.

### Engine, HUD & Settings
- **WebAssembly Simulation Kernel:** Offloads 3D DDA raycasting, line-of-sight checks, wall/crate collision, sparks, and swept RPG rocket physics to linear memory (with automatic JS fallback).
- **Procedural PBR Assets & Audio:** Generated diffuse/bump textures, instanced scenery, dynamic shadows, weather particles (dust, rain, snow, embers), and Web Audio API synthesized SFX.
- **Tactical HUD:** Rotating compass, pre-baked circular radar minimap, dynamic crosshair, directional damage arc, reload ring, boss HP bar, and K/D scoreboard.
- **4-Tab Settings Menu (Auto-Saved to `localStorage`):**
  - **Graphics:** Presets (`Potato` → `Ultra+`), render scale, FOV (`60°–105°`), shadows, textures, anisotropic filtering, draw distance, fog, exposure, auto-scaling, and detailed telemetry.
  - **Controls & Binds:** Mouse / ADS / touch sensitivity, invert Y, ADS & crouch mode (hold/toggle), headbob/sway, and fully rebindable keys.
  - **Crosshair & HUD:** Reticle style, color, size, gap, thickness, center dot, HUD scale, and toggles for radar/compass/feed/damage numbers.
  - **Audio:** Master volume plus separate toggles for weapon, hitmarker, and movement/UI SFX.
- **Mobile & Desktop Ready:** Full mouse/keyboard + pointer lock on desktop, plus dedicated touch joystick and action buttons on mobile.
- **Multi-Language Menus:** EN / FR / ES / DE toggle.

---

## Default Controls

| Action | Default Key |
| :--- | :--- |
| Move | `W` `A` `S` `D` |
| Sprint | `Shift` |
| Crouch / Slide | `C` or `Ctrl` *(Sprint + Crouch = Slide)* |
| Jump | `Space` |
| Fire | `LMB` |
| Aim / Scope (ADS) | `RMB` |
| Reload | `R` |
| Interact (Sabotage Relays) | `E` |
| Weapons | `1`–`8`, `Q` / `F`, Mouse Wheel, or `X` (Weapon Picker) |
| Scoreboard | `Tab` |
| Pause / Settings | `Esc` |

*All keybinds can be customized under **Settings → Controls & Binds**.*

---

## Project Structure

```text
.
├── client/
│   └── index.html              # Self-contained Three.js + WASM client
└── server/
    ├── package.json            # Colyseus 0.18 + @colyseus/schema v5
    └── src/
        └── rooms/
            └── PeakShooterRoom.ts  # Authoritative room, combat & anti-cheat
```

---

## Running Locally

### 1. Start the Game Server
```bash
cd server
npm install
npm run build
npm start
```
The server binds to `0.0.0.0` (default port `2567`) and exposes a `/health` endpoint.

### 2. Serve the Client
Serve `client/` using any static file server:
```bash
npx serve client
# or with Python:
python -m http.server -d client 8080
```
Then open the printed URL in your browser. When running on `localhost`, the client automatically connects to `http://localhost:2567`.

### 3. Test Online with Friends (Local Tunnel)
Before deploying to production, you can expose your local server for a quick 2-tab or friend test:
```bash
npx colyseus-tunnel
```

## Bug Reports & Feedback

Found a bug, desync, or exploit during pre-beta testing?  
👉 **[Open a GitHub Issue](https://github.com/<your-username>/<your-repo>/issues)** with your browser, mode (`Online` / `LAN` / `Offline`), and steps to reproduce.

---

## Support Development

PeakShooter is an independent project. If you enjoy playing it and want to help cover multiplayer hosting costs (Railway / server infrastructure), consider supporting the project:

☕ **[Support PeakShooter on Ko-fi](https://ko-fi.com/amsdev>)**

---

## License

Add your chosen license here (e.g., `MIT` or `All Rights Reserved`).
