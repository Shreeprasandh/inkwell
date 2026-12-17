import { hashSeed, mulberry32 } from "@/lib/games/rng";

export const ION_W = 640;
export const ION_H = 420;
export const ION_CEIL_Y = 34;
export const ION_FLOOR_Y = ION_H - 36;
export const ION_PLAYER_X = 128;
export const ION_PLAYER_R = 14;

export interface IonZapper {
  id: number;
  x: number;
  y: number;
  halfLen: number;
  angle: number;
  spinRate: number;
  active: boolean;
}

export interface IonMissile {
  id: number;
  x: number;
  y: number;
  warnTimer: number;
  speed: number;
  triggered: boolean;
}

export interface IonCoin {
  id: number;
  x: number;
  y: number;
  collected: boolean;
  phase: number;
}

export interface IonShieldOrb {
  id: number;
  x: number;
  y: number;
  collected: boolean;
}

export interface IonSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface IonDriftState {
  seed: number;
  rngState: number;
  phase: "ready" | "playing" | "gameover";
  playerY: number;
  playerVy: number;
  thrusting: boolean;
  scrollSpeed: number;
  distance: number;
  coins: number;
  shieldCharges: number;
  invulnTimer: number;
  comboCoins: number;
  comboTimer: number;
  score: number;
  time: number;
  nextSpawnDist: number;
  nextMissileDist: number;
  nextEntityId: number;
  zappers: IonZapper[];
  missiles: IonMissile[];
  coinItems: IonCoin[];
  shieldOrbs: IonShieldOrb[];
  sparks: IonSpark[];
  hitFlash: number;
  nearMissCount: number;
}

function nextRand(state: IonDriftState): number {
  const rng = mulberry32(state.rngState);
  const val = rng();
  // Advance deterministic seed state cleanly without mutating caller RNG objects
  state.rngState = (state.rngState + 0x6d2b79f5) | 0;
  return val;
}

export function createIonDriftState(seedInput: number | string = Date.now()): IonDriftState {
  const seed = typeof seedInput === "number" ? (seedInput >>> 0) || 1 : hashSeed(seedInput);
  return {
    seed,
    rngState: seed ^ 0x9e3779b9,
    phase: "ready",
    playerY: (ION_CEIL_Y + ION_FLOOR_Y) * 0.5,
    playerVy: 0,
    thrusting: false,
    scrollSpeed: 235,
    distance: 0,
    coins: 0,
    shieldCharges: 0,
    invulnTimer: 0,
    comboCoins: 0,
    comboTimer: 0,
    score: 0,
    time: 0,
    nextSpawnDist: 190,
    nextMissileDist: 560,
    nextEntityId: 1,
    zappers: [],
    missiles: [],
    coinItems: [],
    shieldOrbs: [],
    sparks: [],
    hitFlash: 0,
    nearMissCount: 0,
  };
}

function spawnSegment(state: IonDriftState): void {
  const baseX = ION_W + 70;
  const roll = nextRand(state);
  const difficulty = Math.min(1, state.distance / 3200);

  if (roll < 0.68) {
    // Plasma zapper (vertical, angled, or slowly rotating)
    const halfLen = 42 + Math.round(nextRand(state) * (24 + difficulty * 18));
    const minCenter = ION_CEIL_Y + halfLen + 26;
    const maxCenter = ION_FLOOR_Y - halfLen - 26;
    const centerY = minCenter + nextRand(state) * Math.max(20, maxCenter - minCenter);
    const kindRoll = nextRand(state);
    let angle = Math.PI * 0.5;
    let spinRate = 0;
    if (kindRoll > 0.72 && state.distance > 420) {
      angle = nextRand(state) * Math.PI;
      spinRate = (nextRand(state) < 0.5 ? -1 : 1) * (0.95 + difficulty * 0.85);
    } else if (kindRoll > 0.36) {
      angle = (nextRand(state) < 0.5 ? 1 : -1) * (0.45 + nextRand(state) * 0.75);
    }

    state.zappers.push({
      id: state.nextEntityId++,
      x: baseX,
      y: centerY,
      halfLen,
      angle,
      spinRate,
      active: true,
    });

    // Safe ion coin arc placed in the open corridor away from zapper center
    const coinAbove = centerY > (ION_CEIL_Y + ION_FLOOR_Y) * 0.5;
    const arcCenterY = coinAbove
      ? ION_CEIL_Y + 46 + nextRand(state) * 44
      : ION_FLOOR_Y - 46 - nextRand(state) * 44;
    const count = 4 + Math.floor(nextRand(state) * 3);
    for (let i = 0; i < count; i++) {
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const arcOffset = Math.sin(frac * Math.PI) * (coinAbove ? 18 : -18);
      state.coinItems.push({
        id: state.nextEntityId++,
        x: baseX - 24 + i * 26,
        y: Math.max(ION_CEIL_Y + 24, Math.min(ION_FLOOR_Y - 24, arcCenterY - arcOffset)),
        collected: false,
        phase: i * 0.55,
      });
    }
  } else {
    // Sine wave ion ribbon with occasional Aegis Shield orb
    const count = 7;
    const amp = 48 + nextRand(state) * 36;
    const midY = (ION_CEIL_Y + ION_FLOOR_Y) * 0.5 + (nextRand(state) - 0.5) * 44;
    for (let i = 0; i < count; i++) {
      const y = midY + Math.sin((i / (count - 1)) * Math.PI * 1.5) * amp;
      state.coinItems.push({
        id: state.nextEntityId++,
        x: baseX + i * 28,
        y: Math.max(ION_CEIL_Y + 26, Math.min(ION_FLOOR_Y - 26, y)),
        collected: false,
        phase: i * 0.45,
      });
    }
    if (state.shieldCharges < 1 && nextRand(state) < 0.34 && state.distance > 300) {
      state.shieldOrbs.push({
        id: state.nextEntityId++,
        x: baseX + 95,
        y: ION_CEIL_Y + 42 + nextRand(state) * (ION_FLOOR_Y - ION_CEIL_Y - 84),
        collected: false,
      });
    }
  }

  const gap = Math.max(205, 310 - difficulty * 85) + nextRand(state) * 70;
  state.nextSpawnDist += gap;
}

function distPointToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function emitSparks(
  state: IonDriftState,
  x: number,
  y: number,
  count: number,
  color: string,
  vxBase = -110
): void {
  for (let i = 0; i < count; i++) {
    const angle = (nextRand(state) - 0.5) * Math.PI * 1.4;
    const speed = 70 + nextRand(state) * 165;
    state.sparks.push({
      x,
      y,
      vx: vxBase + Math.cos(angle) * speed * 0.45,
      vy: Math.sin(angle) * speed,
      life: 0.25 + nextRand(state) * 0.25,
      maxLife: 0.45,
      color,
    });
  }
  if (state.sparks.length > 96) {
    state.sparks.splice(0, state.sparks.length - 96);
  }
}

export interface IonStepEvents {
  collectedCoin: boolean;
  collectedShield: boolean;
  shieldBreak: boolean;
  missileLaunch: boolean;
  crashed: boolean;
}

export function stepIonDrift(
  state: IonDriftState,
  dt: number,
  thrusting: boolean
): IonStepEvents {
  const events: IonStepEvents = {
    collectedCoin: false,
    collectedShield: false,
    shieldBreak: false,
    missileLaunch: false,
    crashed: false,
  };

  const clampedDt = Math.min(0.05, Math.max(0.001, dt));
  state.thrusting = thrusting;

  // Update lingering sparks even after gameover so explosion particles finish cleanly
  for (let i = state.sparks.length - 1; i >= 0; i--) {
    const s = state.sparks[i];
    s.x += s.vx * clampedDt;
    s.y += s.vy * clampedDt;
    s.life -= clampedDt;
    if (s.life <= 0) state.sparks.splice(i, 1);
  }
  if (state.hitFlash > 0) {
    state.hitFlash = Math.max(0, state.hitFlash - clampedDt * 2.8);
  }

  if (state.phase === "ready") {
    state.time += clampedDt;
    state.playerY = (ION_CEIL_Y + ION_FLOOR_Y) * 0.5 + Math.sin(state.time * 3.1) * 9;
    if (thrusting) {
      state.phase = "playing";
      state.playerVy = -190;
    }
    return events;
  }

  if (state.phase !== "playing") {
    return events;
  }

  state.time += clampedDt;
  if (state.invulnTimer > 0) {
    state.invulnTimer = Math.max(0, state.invulnTimer - clampedDt);
  }
  if (state.comboTimer > 0) {
    state.comboTimer = Math.max(0, state.comboTimer - clampedDt);
    if (state.comboTimer <= 0) state.comboCoins = 0;
  }

  // Smooth acceleration curve capped cleanly
  state.scrollSpeed = Math.min(440, 235 + state.distance * 0.032);
  const dx = state.scrollSpeed * clampedDt;
  state.distance += dx * 0.12;

  // Vertical jetpack physics
  const gravity = 1280;
  const thrustAccel = -2380;
  state.playerVy += (thrusting ? thrustAccel : gravity) * clampedDt;
  state.playerVy = Math.max(-460, Math.min(490, state.playerVy));
  state.playerY += state.playerVy * clampedDt;

  const minY = ION_CEIL_Y + ION_PLAYER_R;
  const maxY = ION_FLOOR_Y - ION_PLAYER_R;
  if (state.playerY <= minY) {
    state.playerY = minY;
    if (state.playerVy < 0) state.playerVy = 0;
  } else if (state.playerY >= maxY) {
    state.playerY = maxY;
    if (state.playerVy > 0) state.playerVy = 0;
  }

  if (thrusting && state.sparks.length < 75) {
    state.sparks.push({
      x: ION_PLAYER_X - 10,
      y: state.playerY + 12,
      vx: -state.scrollSpeed * 0.65 - nextRand(state) * 60,
      vy: 140 + nextRand(state) * 110,
      life: 0.22,
      maxLife: 0.22,
      color: "#f5c451",
    });
  }

  // Spawn obstacles and coins deterministically by distance
  while (state.distance >= state.nextSpawnDist) {
    spawnSegment(state);
  }

  if (state.distance >= state.nextMissileDist) {
    const warnY =
      ION_CEIL_Y + 34 + nextRand(state) * (ION_FLOOR_Y - ION_CEIL_Y - 68);
    state.missiles.push({
      id: state.nextEntityId++,
      x: ION_W + 40,
      y: warnY,
      warnTimer: 1.1,
      speed: state.scrollSpeed + 265,
      triggered: false,
    });
    const missileGap = Math.max(230, 440 - state.distance * 0.04) + nextRand(state) * 130;
    state.nextMissileDist += missileGap;
  }

  // Advance coins
  for (let i = state.coinItems.length - 1; i >= 0; i--) {
    const c = state.coinItems[i];
    c.x -= dx;
    if (!c.collected && Math.hypot(c.x - ION_PLAYER_X, c.y - state.playerY) <= ION_PLAYER_R + 11) {
      c.collected = true;
      state.coins += 1;
      state.comboCoins += 1;
      state.comboTimer = 1.65;
      events.collectedCoin = true;
      emitSparks(state, c.x, c.y, 5, "#f5c451", -40);
    }
    if (c.x < -30 || c.collected) {
      state.coinItems.splice(i, 1);
    }
  }

  // Advance shield orbs
  for (let i = state.shieldOrbs.length - 1; i >= 0; i--) {
    const orb = state.shieldOrbs[i];
    orb.x -= dx;
    if (!orb.collected && Math.hypot(orb.x - ION_PLAYER_X, orb.y - state.playerY) <= ION_PLAYER_R + 16) {
      orb.collected = true;
      state.shieldCharges = 1;
      events.collectedShield = true;
      emitSparks(state, orb.x, orb.y, 12, "#38bdf8", -20);
    }
    if (orb.x < -40 || orb.collected) {
      state.shieldOrbs.splice(i, 1);
    }
  }

  let hitHazard = false;

  // Advance zappers & check capsule collision
  for (let i = state.zappers.length - 1; i >= 0; i--) {
    const z = state.zappers[i];
    z.x -= dx;
    if (z.spinRate !== 0) z.angle += z.spinRate * clampedDt;

    if (z.active && state.invulnTimer <= 0) {
      const cos = Math.cos(z.angle);
      const sin = Math.sin(z.angle);
      const x1 = z.x - cos * z.halfLen;
      const y1 = z.y - sin * z.halfLen;
      const x2 = z.x + cos * z.halfLen;
      const y2 = z.y + sin * z.halfLen;
      const dist = distPointToSegment(ION_PLAYER_X, state.playerY, x1, y1, x2, y2);
      if (dist <= ION_PLAYER_R + 7) {
        z.active = false;
        hitHazard = true;
      }
    }

    if (z.x < -120) {
      state.zappers.splice(i, 1);
    }
  }

  // Advance telegraphed missiles (subtle Y tracking during warning lock, locked trajectory once launched)
  for (let i = state.missiles.length - 1; i >= 0; i--) {
    const m = state.missiles[i];
    if (m.warnTimer > 0) {
      m.warnTimer -= clampedDt;
      const trackDiff = state.playerY - m.y;
      m.y += Math.max(-75, Math.min(75, trackDiff * 2.2)) * clampedDt;
      if (m.warnTimer <= 0) {
        m.triggered = true;
        events.missileLaunch = true;
      }
    } else {
      m.x -= m.speed * clampedDt;
      if (state.invulnTimer <= 0) {
        const d = Math.hypot(m.x - ION_PLAYER_X, m.y - state.playerY);
        if (d <= ION_PLAYER_R + 10) {
          hitHazard = true;
          state.missiles.splice(i, 1);
          continue;
        }
      }
      if (m.x < -60) {
        state.missiles.splice(i, 1);
      }
    }
  }

  if (hitHazard) {
    if (state.shieldCharges > 0) {
      state.shieldCharges = 0;
      state.invulnTimer = 1.4;
      state.hitFlash = 0.7;
      events.shieldBreak = true;
      emitSparks(state, ION_PLAYER_X, state.playerY, 18, "#38bdf8", -60);
    } else {
      state.phase = "gameover";
      state.hitFlash = 1;
      events.crashed = true;
      emitSparks(state, ION_PLAYER_X, state.playerY, 26, "#fb7185", -75);
    }
  }

  state.score = Math.floor(state.distance * 2 + state.coins * 15);
  return events;
}
