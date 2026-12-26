import { Room, Client } from "@colyseus/core";
import { schema, t, type SchemaType } from "@colyseus/schema";

/* ==================== TUNING & ANTI-CHEAT CONSTANTS ==================== */
const MAX_SPEED = 11.5;               // u/s (covers V7.x sprint 6.55 + slide peak 9.90 + jump arc)
const JITTER_BUFFER_MAX = 0.85;       // leaky-bucket jitter tolerance (units) for packet bunching
const JITTER_REFILL_RATE = 1.6;       // units/sec restored while moving within MAX_SPEED
const EXPLOSION_KNOCKBACK_BUF = 1.35; // temporary movement allowance granted to blast survivors
const MAX_TELEPORT_DIST = 5.5;        // hard single-packet displacement cap (units)
const MAX_MOVE_DT_SEC = 0.5;          // caps dt so idle clients cannot "bank" teleport distance
const MAX_STRIKES = 10;               // consecutive violations before kick (code 4001)

const WORLD_MIN_XZ = 0.5;
const WORLD_MAX_XZ = 31.5;
const WORLD_MIN_Y = -0.25;
const WORLD_MAX_Y = 10.0;

const RESPAWN_MS = 3000;              // server-enforced respawn timer (matches 3s HUD countdown)
const RESPAWN_GRACE_MS = 450;         // grace window ignoring stale pre-respawn move packets
const COOLDOWN_JITTER_MS = 14;        // absorbs minor WebSocket jitter without increasing sustained ROF
const HITSCAN_WINDOW_MS = 650;        // max age of a validated hitscan shot ticket
const HITSCAN_MAX_RANGE = 125;        // matches shoot3D(..., 120) in index.html + margin
const HITSCAN_RAY_TOLERANCE = 2.4;    // lag-tolerant ray cylinder radius around target (units)
const MAX_MUZZLE_OFFSET = 2.4;        // max distance between shot origin and shooter server position

const RPG_SPEED = 48;                 // matches launchRocket spd = 48 in index.html
const RPG_WINDOW_MS = 2800;           // 120m / 48 u/s = 2.5s + latency margin
const RPG_DIST_TOLERANCE = 9.0;       // flight-distance tolerance for latency
const RPG_RAY_TOLERANCE = 2.4;        // max perpendicular deviation of impact from rocket ray

interface WeaponSpec {
  cooldownMs: number;
  maxAmmo: number;
  reloadMs: number;
  damage: number;
  pellets: number;
  rpg?: boolean;
  splash?: number;
  radius?: number;
}

// Exact weapon stats pulled from const W in index.html (slots 0..7)
const WEAPONS: Record<number, WeaponSpec> = {
  0: { cooldownMs: 190, maxAmmo: 12, reloadMs: 1050, damage: 38,  pellets: 1 }, // TACTICAL PISTOL
  1: { cooldownMs: 92,  maxAmmo: 30, reloadMs: 1550, damage: 28,  pellets: 1 }, // VANGUARD AR
  2: { cooldownMs: 720, maxAmmo: 6,  reloadMs: 2100, damage: 17,  pellets: 8 }, // BREAKER SG
  3: { cooldownMs: 440, maxAmmo: 10, reloadMs: 1850, damage: 86,  pellets: 1 }, // LONGVIEW DMR
  4: { cooldownMs: 56,  maxAmmo: 40, reloadMs: 1250, damage: 21,  pellets: 1 }, // VIPER SMG
  5: { cooldownMs: 110, maxAmmo: 80, reloadMs: 2800, damage: 35,  pellets: 1 }, // TITAN LMG
  6: { cooldownMs: 450, maxAmmo: 8,  reloadMs: 2400, damage: 15,  pellets: 9 }, // SPAS-12
  7: { cooldownMs: 420, maxAmmo: 4,  reloadMs: 1350, damage: 999, pellets: 1, rpg: true, splash: 650, radius: 8.8 }, // RPG-7 DEVASTATOR
};

// Spawn coordinates verified clear across all 3 MP maps (FOUNDRY, SCRAPYARD, LANES)
const BLUE_SPAWNS: ReadonlyArray<[number, number]> = [
  [3.5, 3.5], [5.5, 3.5], [3.5, 5.5], [5.5, 5.5], [4.5, 4.5], [2.5, 4.5], [4.5, 2.5],
];
const RED_SPAWNS: ReadonlyArray<[number, number]> = [
  [28.5, 28.5], [26.5, 28.5], [28.5, 26.5], [26.5, 26.5], [27.5, 27.5], [29.5, 27.5], [27.5, 29.5],
];
const FFA_SPAWNS: ReadonlyArray<[number, number]> = [
  ...BLUE_SPAWNS,
  ...RED_SPAWNS,
  [15.5, 14.5], [16.5, 14.5], [15.5, 17.5], [16.5, 17.5],
];

/* ==================== SCHEMA V5 STATE ==================== */
export const Player = schema(
  {
    id: t.string(),
    x: t.float32(),
    y: t.float32(),
    z: t.float32(),
    yaw: t.float32(),
    pitch: t.float32(),
    hp: t.int16(),
    weaponId: t.uint8(),
    kills: t.uint16(),
    team: t.uint8(),
  },
  "Player"
);
export type Player = SchemaType<typeof Player>;

export const GameState = schema(
  {
    mode: t.string(),
    players: t.map(Player),
  },
  "GameState"
);
export type GameState = SchemaType<typeof GameState>;

type TimerHandle = ReturnType<Room["clock"]["setTimeout"]>;

interface ShotTicket {
  weaponId: number;
  firedAt: number;
  origin: [number, number, number];
  dir: [number, number, number];
  hitTargets: Set<string>;
  detonated?: boolean;
}

interface ServerMeta {
  lastValidX: number;
  lastValidY: number;
  lastValidZ: number;
  lastMoveAt: number;
  jitterBuffer: number;
  knockbackBuffer: number;
  respawnGraceUntil: number;
  lastCorrectionAt: number;
  strikes: number;

  lastShotTime: number;
  nextShotAllowedAt: number;
  reloadingUntil: number;
  reloadingWeaponId: number | null;
  reloadTimer: TimerHandle | null;

  isDead: boolean;
  respawnTimer: TimerHandle | null;

  ammo: Record<number, number>;
  recentShots: ShotTicket[];
  activeRockets: ShotTicket[];
}

const isFiniteNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const isFiniteVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) &&
  v.length === 3 &&
  isFiniteNum(v[0]) &&
  isFiniteNum(v[1]) &&
  isFiniteNum(v[2]);

function normalizeVec3(v: [number, number, number]): [number, number, number] | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-5) return null;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function pointToRayDistance(
  px: number, py: number, pz: number,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number
): { along: number; perp: number } {
  const vx = px - ox;
  const vy = py - oy;
  const vz = pz - oz;
  const along = vx * dx + vy * dy + vz * dz;
  const clamped = Math.max(0, along);
  const cx = ox + dx * clamped;
  const cy = oy + dy * clamped;
  const cz = oz + dz * clamped;
  return { along, perp: Math.hypot(px - cx, py - cy, pz - cz) };
}

/* ==================== ROOM IMPLEMENTATION ==================== */
export class PeakShooterRoom extends Room {
  state = new GameState();
  maxClients = 8;
  maxMessagesPerSecond = 40;
  private meta = new Map<string, ServerMeta>();

  onCreate(options: { mode?: string } = {}) {
    this.patchRate = 50; // 20 Hz delta patches to save Railway egress
    this.state.mode = options.mode === "ffa" ? "ffa" : "tdm";
    this.setMetadata({ mode: this.state.mode });

    this.onMessage("move", (client, msg) => this.handleMove(client, msg));
    this.onMessage("shoot", (client, msg) => this.handleShoot(client, msg));
    this.onMessage("reload", (client, msg) => this.handleReload(client, msg));
    this.onMessage("hit", (client, msg) => this.handleHitReport(client, msg));
    this.onMessage("explode", (client, msg) => this.handleExplode(client, msg));
    this.onMessage("switch_weapon", (client, msg) => this.handleSwitchWeapon(client, msg));
    this.onMessage("switch_team", (client, msg) => this.handleSwitchTeam(client, msg));
    this.onMessage("ping", (client, msg) => {
      client.send("pong", { t: msg?.t ?? Date.now() });
    });
    this.onMessage("*", () => {
      // Ignore unknown message types safely instead of dropping socket with code 4002
    });
  }

  onJoin(client: Client, options: { team?: number | string } = {}) {
    const players = Array.from(this.state.players.values());
    const team0Count = players.filter((pl) => pl.team === 0).length;
    const team1Count = players.filter((pl) => pl.team === 1).length;

    let team: number;
    const pref =
      options?.team === 1 || options?.team === "red"
        ? 1
        : options?.team === 0 || options?.team === "blue"
          ? 0
          : -1;
    if (pref !== -1 && team0Count === team1Count) {
      team = pref;
    } else {
      team = team0Count <= team1Count ? 0 : 1;
    }

    const [sx, sz] = this.pickSpawn(team, client.sessionId);
    const now = Date.now();
    const initialAmmo = this.createFullAmmo();

    const p = new Player();
    p.id = client.sessionId;
    p.x = sx;
    p.y = 0;
    p.z = sz;
    p.yaw = team === 0 ? 0.78 : -2.35;
    p.pitch = 0;
    p.hp = 100;
    p.weaponId = 0;
    p.kills = 0;
    p.team = team;

    this.state.players.set(client.sessionId, p);
    this.meta.set(client.sessionId, {
      lastValidX: sx,
      lastValidY: 0,
      lastValidZ: sz,
      lastMoveAt: now,
      jitterBuffer: JITTER_BUFFER_MAX,
      knockbackBuffer: 0,
      respawnGraceUntil: now + RESPAWN_GRACE_MS,
      lastCorrectionAt: 0,
      strikes: 0,

      lastShotTime: 0,
      nextShotAllowedAt: 0,
      reloadingUntil: 0,
      reloadingWeaponId: null,
      reloadTimer: null,

      isDead: false,
      respawnTimer: null,

      ammo: initialAmmo,
      recentShots: [],
      activeRockets: [],
    });

    client.send("respawn", {
      id: p.id,
      x: sx,
      y: 0,
      z: sz,
      hp: 100,
      team,
      ammo: this.ammoToArray(initialAmmo),
    });
  }

  onLeave(client: Client) {
    const m = this.meta.get(client.sessionId);
    if (m) {
      m.reloadTimer?.clear();
      m.respawnTimer?.clear();
      this.meta.delete(client.sessionId);
    }
    this.state.players.delete(client.sessionId);
  }

  onDispose() {
    this.meta.forEach((m) => {
      m.reloadTimer?.clear();
      m.respawnTimer?.clear();
    });
    this.meta.clear();
  }

  /* ==================== 1. MOVEMENT SPEED & TELEPORT CHECK ==================== */
  private handleMove(client: Client, msg: any) {
    const p = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!p || !m || m.isDead || p.hp <= 0) return;

    if (!msg || typeof msg !== "object") {
      m.strikes++;
      this.sendCorrection(client, m, "Invalid position detected");
      if (m.strikes >= MAX_STRIKES) client.leave(4001, "Movement violation");
      return;
    }

    const { x, y, z, yaw, pitch, weaponId, vx, vy, vz } = msg;

    // Reject NaN, Infinity, or -Infinity in coordinates, rotation, or optional velocity
    if (
      !isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(z) ||
      !isFiniteNum(yaw) || !isFiniteNum(pitch) ||
      (vx !== undefined && !isFiniteNum(vx)) ||
      (vy !== undefined && !isFiniteNum(vy)) ||
      (vz !== undefined && !isFiniteNum(vz))
    ) {
      m.strikes++;
      this.sendCorrection(client, m, "Invalid position detected");
      if (m.strikes >= MAX_STRIKES) client.leave(4001, "Movement violation");
      return;
    }

    // Reject coordinates outside the 32x32 arena
    if (
      x < WORLD_MIN_XZ || x > WORLD_MAX_XZ ||
      z < WORLD_MIN_XZ || z > WORLD_MAX_XZ ||
      y < WORLD_MIN_Y || y > WORLD_MAX_Y
    ) {
      m.strikes++;
      this.sendCorrection(client, m, "Out-of-bounds position — snapped back");
      if (m.strikes >= MAX_STRIKES) client.leave(4001, "Movement violation");
      return;
    }

    const now = Date.now();
    const dist = Math.hypot(x - m.lastValidX, y - m.lastValidY, z - m.lastValidZ);

    // Grace window: drop stale pre-respawn packets without penalizing the player
    if (now < m.respawnGraceUntil && dist > 2.2) {
      this.sendCorrection(client, m, "", true);
      return;
    }

    const rawDt = Math.max((now - m.lastMoveAt) / 1000, 0.010);
    const dt = Math.min(rawDt, MAX_MOVE_DT_SEC);
    const stepBudget = MAX_SPEED * dt;
    const excess = dist - stepBudget;
    const totalTolerance = m.jitterBuffer + m.knockbackBuffer;

    if (dist > MAX_TELEPORT_DIST || excess > totalTolerance) {
      m.strikes++;
      m.lastMoveAt = now;
      const reason =
        dist > MAX_TELEPORT_DIST
          ? "Teleport detected — snapped back"
          : "Movement speed exceeded — snapped back";
      this.sendCorrection(client, m, reason);
      if (m.strikes >= MAX_STRIKES) client.leave(4001, "Movement violation");
      return;
    }

    // Valid movement: update leaky-bucket jitter buffer, decay strikes & knockback allowance
    if (excess > 0) {
      const usedFromKnockback = Math.min(m.knockbackBuffer, excess);
      m.knockbackBuffer -= usedFromKnockback;
      m.jitterBuffer = Math.max(0, m.jitterBuffer - (excess - usedFromKnockback));
    } else {
      m.jitterBuffer = Math.min(JITTER_BUFFER_MAX, m.jitterBuffer + JITTER_REFILL_RATE * dt);
    }
    if (m.knockbackBuffer > 0) {
      m.knockbackBuffer = Math.max(0, m.knockbackBuffer - dt * 2.0);
    }
    if (m.strikes > 0) {
      m.strikes = Math.max(0, m.strikes - 1);
    }

    m.lastValidX = x;
    m.lastValidY = y;
    m.lastValidZ = z;
    m.lastMoveAt = now;

    p.x = x;
    p.y = y;
    p.z = z;
    p.yaw = yaw;
    p.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch));

    if (isFiniteNum(weaponId)) {
      const wId = weaponId | 0;
      if (WEAPONS[wId] && wId !== p.weaponId) {
        this.applyWeaponSwitch(p, m, wId);
      }
    }
  }

  private handleSwitchWeapon(client: Client, msg: any) {
    const p = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!p || !m || m.isDead || p.hp <= 0 || !msg) return;
    const wId = isFiniteNum(msg.weaponId) ? (msg.weaponId | 0) : -1;
    if (WEAPONS[wId]) {
      this.applyWeaponSwitch(p, m, wId);
    }
  }

  private handleSwitchTeam(client: Client, msg: any) {
    if (this.state.mode !== "tdm") return;
    const p = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!p || !m || !msg) return;

    const nextTeam = msg.team === 1 || msg.team === "red" ? 1 : 0;
    if (nextTeam === p.team) return;

    p.team = nextTeam;
    p.hp = 100;
    p.yaw = nextTeam === 0 ? 0.78 : -2.35;

    m.reloadTimer?.clear();
    m.respawnTimer?.clear();
    m.reloadTimer = null;
    m.respawnTimer = null;
    m.reloadingUntil = 0;
    m.reloadingWeaponId = null;
    m.isDead = false;
    m.ammo = this.createFullAmmo();

    const [sx, sz] = this.pickSpawn(nextTeam, client.sessionId);
    this.setAuthoritativePosition(p, m, sx, 0, sz);

    this.broadcast("respawn", {
      id: p.id,
      x: sx,
      y: 0,
      z: sz,
      hp: 100,
      team: nextTeam,
      ammo: this.ammoToArray(m.ammo),
    });
  }

  /* ==================== 2. WEAPON COOLDOWNS, AMMO & RELOAD ==================== */
  private handleShoot(client: Client, msg: any) {
    const p = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!p || !m || m.isDead || p.hp <= 0 || !msg) return;

    const weaponId = isFiniteNum(msg.weaponId) ? (msg.weaponId | 0) : -1;
    const weapon = WEAPONS[weaponId];
    if (!weapon) return;

    if (!isFiniteVec3(msg.origin) || !isFiniteVec3(msg.dir)) return;
    const normDir = normalizeVec3(msg.dir);
    if (!normDir) return;

    if (weaponId !== p.weaponId) {
      this.applyWeaponSwitch(p, m, weaponId);
    }

    const now = Date.now();

    // Reject firing while reloading
    if (now < m.reloadingUntil) {
      client.send("ammo_sync", {
        weaponId,
        ammo: m.ammo[weaponId] ?? 0,
        reloading: true,
      });
      return;
    }

    // Reject firing when magazine is empty
    if ((m.ammo[weaponId] ?? 0) <= 0) {
      client.send("ammo_sync", { weaponId, ammo: 0 });
      return;
    }

    // Validate fire-rate cooldown (including RPG-7) using server timestamps
    if (
      now < m.nextShotAllowedAt - COOLDOWN_JITTER_MS ||
      now - m.lastShotTime < weapon.cooldownMs - COOLDOWN_JITTER_MS
    ) {
      client.send("ammo_sync", { weaponId, ammo: m.ammo[weaponId] ?? 0 });
      return;
    }

    // Clamp shot origin if client reported a muzzle far from their validated position
    const eyeY = p.y + 1.5;
    const muzzleOffset = Math.hypot(
      msg.origin[0] - p.x,
      msg.origin[1] - eyeY,
      msg.origin[2] - p.z
    );
    const safeOrigin: [number, number, number] =
      muzzleOffset <= MAX_MUZZLE_OFFSET
        ? [msg.origin[0], msg.origin[1], msg.origin[2]]
        : [p.x + normDir[0] * 0.6, Math.max(0.2, eyeY - 0.1), p.z + normDir[2] * 0.6];

    m.lastShotTime = now;
    m.nextShotAllowedAt = Math.max(now, m.nextShotAllowedAt) + weapon.cooldownMs;
    m.ammo[weaponId]--;
    p.weaponId = weaponId;

    const ticket: ShotTicket = {
      weaponId,
      firedAt: now,
      origin: safeOrigin,
      dir: normDir,
      hitTargets: new Set(),
      detonated: false,
    };

    if (weapon.rpg) {
      m.activeRockets = m.activeRockets.filter(
        (r) => !r.detonated && now - r.firedAt <= RPG_WINDOW_MS
      );
      m.activeRockets.push(ticket);
    } else {
      m.recentShots = m.recentShots.filter((s) => now - s.firedAt <= HITSCAN_WINDOW_MS);
      m.recentShots.push(ticket);
    }

    // Broadcast validated shot so other clients trigger V7.x audio/muzzle/RPG VFX
    this.broadcast(
      "shot",
      { id: client.sessionId, weaponId, origin: safeOrigin, dir: normDir },
      { except: client }
    );
  }

  private handleReload(client: Client, msg: any) {
    const p = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!p || !m || m.isDead || p.hp <= 0 || !msg) return;

    const weaponId = isFiniteNum(msg.weaponId) ? (msg.weaponId | 0) : p.weaponId;
    const weapon = WEAPONS[weaponId];
    if (!weapon) return;

    const now = Date.now();
    if (now < m.reloadingUntil && m.reloadingWeaponId === weaponId) return;
    if ((m.ammo[weaponId] ?? 0) >= weapon.maxAmmo) {
      client.send("reloaded", { weaponId, ammo: weapon.maxAmmo });
      return;
    }

    m.reloadTimer?.clear();
    p.weaponId = weaponId;
    m.reloadingUntil = now + weapon.reloadMs;
    m.reloadingWeaponId = weaponId;

    m.reloadTimer = this.clock.setTimeout(() => {
      const curPlayer = this.state.players.get(client.sessionId);
      const curMeta = this.meta.get(client.sessionId);
      if (!curPlayer || !curMeta || curMeta.isDead || curPlayer.hp <= 0) return;
      if (curMeta.reloadingWeaponId !== weaponId) return;

      curMeta.ammo[weaponId] = weapon.maxAmmo;
      curMeta.reloadingUntil = 0;
      curMeta.reloadingWeaponId = null;
      curMeta.reloadTimer = null;
      client.send("reloaded", { weaponId, ammo: weapon.maxAmmo });
    }, weapon.reloadMs);
  }

  /* ==================== 3. AUTHORITATIVE DAMAGE, DEATH & RESPAWN ==================== */
  private handleHitReport(client: Client, msg: any) {
    const shooter = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!shooter || !m || m.isDead || shooter.hp <= 0 || !msg || typeof msg.targetId !== "string") {
      return;
    }

    const target = this.state.players.get(msg.targetId);
    const targetMeta = this.meta.get(msg.targetId);
    const weaponId = isFiniteNum(msg.weaponId) ? (msg.weaponId | 0) : -1;
    const weapon = WEAPONS[weaponId];
    if (
      !target ||
      !targetMeta ||
      !weapon ||
      targetMeta.isDead ||
      target.hp <= 0 ||
      target.id === shooter.id
    ) {
      return;
    }
    if (this.state.mode === "tdm" && target.team === shooter.team) return;

    const now = Date.now();

    // Fallback RPG-7 path if reported via "hit"
    if (weapon.rpg) {
      const impact: [number, number, number] = isFiniteVec3(msg.impact)
        ? msg.impact
        : [target.x, target.y + 0.8, target.z];
      this.resolveRpgExplosion(shooter, m, impact, now, target.id);
      return;
    }

    // Match against an unconsumed, server-validated hitscan shot ticket
    m.recentShots = m.recentShots.filter((s) => now - s.firedAt <= HITSCAN_WINDOW_MS);
    const ticket = m.recentShots.find(
      (s) => s.weaponId === weaponId && !s.hitTargets.has(target.id)
    );
    if (!ticket) return;

    // Validate 3D ray proximity & range against target's server position
    const { along, perp } = pointToRayDistance(
      target.x, target.y + 0.95, target.z,
      ticket.origin[0], ticket.origin[1], ticket.origin[2],
      ticket.dir[0], ticket.dir[1], ticket.dir[2]
    );
    if (along < -0.5 || along > HITSCAN_MAX_RANGE || perp > HITSCAN_RAY_TOLERANCE) {
      return;
    }

    ticket.hitTargets.add(target.id);

    // Calculate authoritative pellet & headshot damage on server (never trust client damage)
    const rawPellets = isFiniteNum(msg.pellets) ? Math.round(msg.pellets) : 1;
    const maxAllowedPellets =
      weapon.pellets > 1 && along > 18
        ? Math.max(1, Math.ceil(weapon.pellets * 0.55))
        : weapon.pellets;
    const pellets = Math.max(1, Math.min(maxAllowedPellets, rawPellets));

    const rayY = ticket.origin[1] + ticket.dir[1] * Math.max(0, along);
    const headPlausible = rayY >= target.y + 0.7 && rayY <= target.y + 2.25;
    const rawCritPellets = isFiniteNum(msg.critPellets)
      ? Math.round(msg.critPellets)
      : msg.crit
        ? pellets
        : 0;
    const critPellets = headPlausible ? Math.max(0, Math.min(pellets, rawCritPellets)) : 0;
    const bodyPellets = pellets - critPellets;

    const totalDamage =
      critPellets * Math.round(weapon.damage * 1.5) +
      bodyPellets * weapon.damage;

    this.applyDamage(shooter, target, targetMeta, weaponId, totalDamage, critPellets > 0);
  }

  private handleExplode(client: Client, msg: any) {
    const shooter = this.state.players.get(client.sessionId);
    const m = this.meta.get(client.sessionId);
    if (!shooter || !m || m.isDead || shooter.hp <= 0 || !msg) return;
    if (!isFiniteNum(msg.x) || !isFiniteNum(msg.y) || !isFiniteNum(msg.z)) return;

    this.resolveRpgExplosion(shooter, m, [msg.x, msg.y, msg.z], Date.now());
  }

  private resolveRpgExplosion(
    shooter: Player,
    shooterMeta: ServerMeta,
    impact: [number, number, number],
    now: number,
    onlyTargetId?: string
  ) {
    const weapon = WEAPONS[7];
    const radius = weapon.radius ?? 8.8;
    const splash = weapon.splash ?? 650;

    shooterMeta.activeRockets = shooterMeta.activeRockets.filter(
      (r) => now - r.firedAt <= RPG_WINDOW_MS
    );

    const rocket = shooterMeta.activeRockets.find((r) => {
      if (r.detonated && (!onlyTargetId || r.hitTargets.has(onlyTargetId))) return false;
      const elapsedSec = Math.max(0, (now - r.firedAt) / 1000);
      const expectedDist = RPG_SPEED * elapsedSec;
      const { along, perp } = pointToRayDistance(
        impact[0], impact[1], impact[2],
        r.origin[0], r.origin[1], r.origin[2],
        r.dir[0], r.dir[1], r.dir[2]
      );
      return (
        along >= -0.5 &&
        along <= HITSCAN_MAX_RANGE &&
        Math.abs(along - expectedDist) <= RPG_DIST_TOLERANCE &&
        perp <= RPG_RAY_TOLERANCE
      );
    });

    if (!rocket) return;
    rocket.detonated = true;

    this.state.players.forEach((target) => {
      if (target.id === shooter.id) return;
      if (onlyTargetId && target.id !== onlyTargetId) return;
      if (rocket.hitTargets.has(target.id)) return;

      const targetMeta = this.meta.get(target.id);
      if (!targetMeta || targetMeta.isDead || target.hp <= 0) return;
      if (this.state.mode === "tdm" && target.team === shooter.team) return;

      const d = Math.hypot(target.x - impact[0], target.z - impact[2]);
      if (d > radius + 0.6) return;

      rocket.hitTargets.add(target.id);
      const clampedD = Math.min(d, radius);
      const falloff = 1 - (clampedD / radius) * 0.52;
      const totalDmg = clampedD < 1.35 ? weapon.damage : Math.round(splash * falloff);
      const isDirect = clampedD < 2.2;

      // Grant knockback tolerance buffer if target survives the explosion
      targetMeta.knockbackBuffer = EXPLOSION_KNOCKBACK_BUF;

      this.applyDamage(shooter, target, targetMeta, 7, totalDmg, isDirect);
    });
  }

  private applyDamage(
    shooter: Player,
    target: Player,
    targetMeta: ServerMeta,
    weaponId: number,
    damage: number,
    crit: boolean
  ) {
    if (targetMeta.isDead || target.hp <= 0 || shooter.hp <= 0) return;

    const applied = Math.max(1, Math.round(damage));
    target.hp = Math.max(0, target.hp - applied);

    this.broadcast("damaged", {
      targetId: target.id,
      hp: target.hp,
      by: shooter.id,
      weaponId,
      dmg: applied,
      crit,
      fromX: shooter.x,
      fromZ: shooter.z,
    });

    if (target.hp === 0) {
      targetMeta.isDead = true;
      targetMeta.reloadTimer?.clear();
      targetMeta.reloadTimer = null;
      targetMeta.reloadingUntil = 0;
      targetMeta.reloadingWeaponId = null;

      shooter.kills++;
      this.broadcast("kill", {
        killerId: shooter.id,
        victimId: target.id,
        weaponId,
        crit,
      });

      const victimId = target.id;
      targetMeta.respawnTimer?.clear();
      targetMeta.respawnTimer = this.clock.setTimeout(() => {
        const respawnTarget = this.state.players.get(victimId);
        const rm = this.meta.get(victimId);
        if (!respawnTarget || !rm) return;

        const [sx, sz] = this.pickSpawn(respawnTarget.team, victimId);
        respawnTarget.hp = 100;

        rm.isDead = false;
        rm.respawnTimer = null;
        rm.reloadingUntil = 0;
        rm.reloadingWeaponId = null;
        rm.reloadTimer = null;
        rm.nextShotAllowedAt = 0;
        rm.strikes = 0;
        rm.ammo = this.createFullAmmo();

        // Sync movement anti-cheat position & grace window so respawn never triggers snap-back
        this.setAuthoritativePosition(respawnTarget, rm, sx, 0, sz);

        this.broadcast("respawn", {
          id: respawnTarget.id,
          x: sx,
          y: 0,
          z: sz,
          hp: 100,
          team: respawnTarget.team,
          ammo: this.ammoToArray(rm.ammo),
        });
      }, RESPAWN_MS);
    }
  }

  /* ==================== HELPERS ==================== */
  private setAuthoritativePosition(
    p: Player,
    m: ServerMeta,
    x: number,
    y: number,
    z: number
  ) {
    const now = Date.now();
    p.x = x;
    p.y = y;
    p.z = z;
    m.lastValidX = x;
    m.lastValidY = y;
    m.lastValidZ = z;
    m.lastMoveAt = now;
    m.jitterBuffer = JITTER_BUFFER_MAX;
    m.knockbackBuffer = 0;
    m.respawnGraceUntil = now + RESPAWN_GRACE_MS;
  }

  private applyWeaponSwitch(p: Player, m: ServerMeta, weaponId: number) {
    if (m.reloadingWeaponId !== null && m.reloadingWeaponId !== weaponId) {
      m.reloadTimer?.clear();
      m.reloadTimer = null;
      m.reloadingUntil = 0;
      m.reloadingWeaponId = null;
    }
    p.weaponId = weaponId;
  }

  private sendCorrection(client: Client, m: ServerMeta, reason: string, silent = false) {
    const now = Date.now();
    if (silent || now - m.lastCorrectionAt > 120) {
      if (!silent) m.lastCorrectionAt = now;
      client.send("correct", {
        x: m.lastValidX,
        y: m.lastValidY,
        z: m.lastValidZ,
        reason: silent ? "" : reason,
      });
    }
  }

  private pickSpawn(team: number, excludeId: string): [number, number] {
    const pool =
      this.state.mode === "ffa"
        ? FFA_SPAWNS
        : team === 1
          ? RED_SPAWNS
          : BLUE_SPAWNS;

    let best: [number, number] = pool[0];
    let bestScore = -1;

    for (const cand of pool) {
      let minEnemyDist = 999;
      this.state.players.forEach((other) => {
        if (other.id === excludeId || other.hp <= 0) return;
        if (this.state.mode === "tdm" && other.team === team) return;
        const d = Math.hypot(other.x - cand[0], other.z - cand[1]);
        if (d < minEnemyDist) minEnemyDist = d;
      });
      const score = minEnemyDist + Math.random() * 1.5;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return [best[0], best[1]];
  }

  private createFullAmmo(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [id, spec] of Object.entries(WEAPONS)) {
      out[Number(id)] = spec.maxAmmo;
    }
    return out;
  }

  private ammoToArray(ammoMap: Record<number, number>): number[] {
    return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ammoMap[i] ?? WEAPONS[i].maxAmmo);
  }
}
