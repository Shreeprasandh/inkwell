/**
 * Pure deterministic 3rd-person Temple-Run-style Ancient Causeway Endless Runner engine
 * for SWITCHLINE. Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32.
 */
import type { Difficulty } from "@/lib/ai/types";

export const SWITCH_W = 500;
export const SWITCH_H = 680;

export const CAM_Z = -2.45;
export const CAM_Y = 2.02;
export const FOCAL = 2.58;
export const HORIZON_Y = 196;
export const LANE_PX = 124;
export const UNIT_Y_PX = 184;

export const PLAYER_GRAVITY = -26.0;
export const JUMP_VEL = 9.4;
export const FAST_FALL_VEL = -25.0;
export const SLIDE_DURATION = 0.68;
export const ROOF_HEIGHT = 1.55;

export type LaneIndex = -1 | 0 | 1;
export type SwitchInputAction = "left" | "right" | "jump" | "slide";

export type SwitchObstacleKind =
  | "low-hurdle"     // Fallen timber / flame beam across track (JUMP!)
  | "high-gate"      // Low carved stone archway / root overhang (SLIDE!)
  | "chasm"          // Broken stone bridge gap over misty gorge (JUMP!)
  | "pillar-block"   // Fallen stone pillar blocking 1–2 lanes (DODGE!)
  | "corner-left"    // 90-degree Temple Causeway Turn Left!
  | "corner-right"   // 90-degree Temple Causeway Turn Right!
  | "train-static";  // Legacy solid monolith alias (kept for API compatibility)

export type SwitchPickupKind = "coin" | "shield" | "magnet" | "boost";

export interface SwitchBiome {
  name: string;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  ridgeFar: string;
  ridgeNear: string;
  stoneA: string;
  stoneB: string;
  curb: string;
  accent: string;
  torch: string;
}

export const SWITCH_BIOMES: readonly SwitchBiome[] = [
  {
    name: "DUSK CANYON",
    skyTop: "#09070d",
    skyMid: "#1e1624",
    skyHorizon: "#4c2a24",
    ridgeFar: "#1a121b",
    ridgeNear: "#120c13",
    stoneA: "#2b2522",
    stoneB: "#221d1a",
    curb: "#6b5a47",
    accent: "#f59e0b",
    torch: "#fbbf24",
  },
  {
    name: "EMERALD CANOPY",
    skyTop: "#050c0c",
    skyMid: "#0d2421",
    skyHorizon: "#1c4a3d",
    ridgeFar: "#0b1e1b",
    ridgeNear: "#071412",
    stoneA: "#1e2926",
    stoneB: "#17201d",
    curb: "#3c594e",
    accent: "#10b981",
    torch: "#34d399",
  },
  {
    name: "OBSIDIAN SANCTUM",
    skyTop: "#050712",
    skyMid: "#111b36",
    skyHorizon: "#233660",
    ridgeFar: "#0b1224",
    ridgeNear: "#070c18",
    stoneA: "#1d2436",
    stoneB: "#161c2b",
    curb: "#475569",
    accent: "#38bdf8",
    torch: "#7dd3fc",
  },
  {
    name: "SOLAR CITADEL",
    skyTop: "#110708",
    skyMid: "#2f1512",
    skyHorizon: "#6b3119",
    ridgeFar: "#24110f",
    ridgeNear: "#170a09",
    stoneA: "#30241f",
    stoneB: "#261c18",
    curb: "#8c6239",
    accent: "#fbbf24",
    torch: "#fde047",
  },
] as const;

export interface SwitchObstacle {
  id: number;
  kind: SwitchObstacleKind;
  /** -1, 0, 1 for single-lane obstacles; 0 with fullWidth=true for full-causeway hazards */
  lane: LaneIndex;
  fullWidth?: boolean;
  z: number;
  length: number;
  height: number;
  bottomY: number;
  extraSpeed: number;
  rampLength: number;
  accent: string;
  resolved?: boolean;
}

export interface SwitchPickup {
  id: number;
  kind: SwitchPickupKind;
  lane: LaneIndex;
  x: number;
  y: number;
  z: number;
  collected: boolean;
}

export interface SwitchParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface SwitchEvent {
  type:
    | "lane"
    | "jump"
    | "slide"
    | "turn"
    | "coin"
    | "powerup"
    | "stumble"
    | "shield-break"
    | "gameover";
  lane?: LaneIndex;
  value?: number;
  label?: string;
}

export interface SwitchBufferedInput {
  action: SwitchInputAction;
  expiresAt: number;
}

export interface SwitchWorld {
  difficulty: Difficulty;
  timeSec: number;
  distance: number;
  speed: number;
  score: number;
  coins: number;
  coinStreak: number;
  lastCoinAt: number;
  biomeIdx: number;
  turnsCleared: number;
  nextCornerDist: number;
  // Camera & Runner kinematics
  targetLane: LaneIndex;
  prevLane: LaneIndex;
  laneX: number;
  laneRoll: number;
  camX: number;
  camDip: number;
  turnWhip: number; // decaying camera whip angle/offset on 90-deg turns
  y: number;
  vy: number;
  groundY: number;
  grounded: boolean;
  coyoteTimer: number;
  slideTimer: number;
  fastFalling: boolean;
  // Defense & buffs
  shield: boolean;
  magnetUntil: number;
  boostUntil: number;
  invulnUntil: number;
  stumbleUntil: number;
  shakeTimer: number;
  // World entities
  obstacles: SwitchObstacle[];
  pickups: SwitchPickup[];
  particles: SwitchParticle[];
  nextChunkZ: number;
  openExitLanes: LaneIndex[];
  nextId: number;
  buffer: SwitchBufferedInput | null;
  // Match status
  over: boolean;
  overReason: string;
}

export interface ProjectedPoint {
  sx: number;
  sy: number;
  scale: number;
}

const ALL_LANES: readonly LaneIndex[] = [-1, 0, 1] as const;

export function projectPoint(
  x: number,
  y: number,
  z: number,
  camX: number,
  boostRatio = 0,
  camDip = 0,
): ProjectedPoint {
  const denom = Math.max(0.25, z - CAM_Z);
  const scale = (FOCAL * (1 - boostRatio * 0.07)) / denom;
  return {
    sx: SWITCH_W / 2 + (x - camX) * LANE_PX * scale,
    sy: HORIZON_Y + (CAM_Y - camDip - y) * UNIT_Y_PX * scale,
    scale,
  };
}

export function createSwitchWorld(
  difficulty: Difficulty,
  rng: () => number,
): SwitchWorld {
  const baseSpeed = difficulty === "casual" ? 11.8 : difficulty === "ruthless" ? 14.5 : 13.0;
  const world: SwitchWorld = {
    difficulty,
    timeSec: 0,
    distance: 0,
    speed: baseSpeed,
    score: 0,
    coins: 0,
    coinStreak: 0,
    lastCoinAt: -10,
    biomeIdx: 0,
    turnsCleared: 0,
    nextCornerDist: 105,
    targetLane: 0,
    prevLane: 0,
    laneX: 0,
    laneRoll: 0,
    camX: 0,
    camDip: 0,
    turnWhip: 0,
    y: 0,
    vy: 0,
    groundY: 0,
    grounded: true,
    coyoteTimer: 0,
    slideTimer: 0,
    fastFalling: false,
    shield: false,
    magnetUntil: -1,
    boostUntil: -1,
    invulnUntil: -1,
    stumbleUntil: -1,
    shakeTimer: 0,
    obstacles: [],
    pickups: [],
    particles: [],
    nextChunkZ: 28,
    openExitLanes: [-1, 0, 1],
    nextId: 1,
    buffer: null,
    over: false,
    overReason: "",
  };

  while (world.nextChunkZ < 90) {
    spawnSwitchChunk(world, rng);
  }
  return world;
}

export function queueSwitchInput(world: SwitchWorld, action: SwitchInputAction): void {
  if (world.over) return;
  world.buffer = { action, expiresAt: world.timeSec + 0.16 };
}

function spawnDustBurst(world: SwitchWorld, count: number, color: string, rng: () => number) {
  for (let i = 0; i < count; i++) {
    world.particles.push({
      x: world.laneX + (rng() - 0.5) * 0.45,
      y: world.y + 0.08 + rng() * 0.2,
      z: 0.1 + rng() * 0.35,
      vx: (rng() - 0.5) * 1.4,
      vy: 0.7 + rng() * 1.6,
      size: 3 + rng() * 3.5,
      color,
      life: 0,
      maxLife: 0.32 + rng() * 0.22,
    });
  }
  if (world.particles.length > 64) world.particles.splice(0, world.particles.length - 64);
}

function consumeBufferedInput(
  world: SwitchWorld,
  events: SwitchEvent[],
  rng: () => number,
): void {
  const buf = world.buffer;
  if (!buf) return;
  if (world.timeSec > buf.expiresAt) {
    world.buffer = null;
    return;
  }

  const act = buf.action;

  // Check if a 90-degree Temple Corner Turn is in the generous active turn window!
  if (act === "left" || act === "right") {
    const corner = world.obstacles.find(
      (o) =>
        !o.resolved &&
        (o.kind === "corner-left" || o.kind === "corner-right") &&
        o.z <= 5.8 &&
        o.z >= -1.6,
    );
    if (corner) {
      const wantDir = corner.kind === "corner-left" ? "left" : "right";
      if (act === wantDir) {
        world.buffer = null;
        corner.resolved = true;
        corner.z = -99; // Whip cleanly around the stone corner!
        world.turnsCleared += 1;
        world.biomeIdx = (world.biomeIdx + 1) % SWITCH_BIOMES.length;
        world.turnWhip = act === "left" ? -1.0 : 1.0;
        world.score += 150;
        world.targetLane = 0;
        world.prevLane = 0;
        spawnDustBurst(world, 10, "#f5d796", rng);
        events.push({
          type: "turn",
          value: 150,
          label: `${SWITCH_BIOMES[world.biomeIdx].name} +150!`,
        });
        return;
      }
    }
  }

  if (act === "left") {
    world.buffer = null;
    if (world.targetLane > -1) {
      world.prevLane = world.targetLane;
      world.targetLane = (world.targetLane - 1) as LaneIndex;
      world.laneRoll = -1;
      events.push({ type: "lane", lane: world.targetLane });
    }
  } else if (act === "right") {
    world.buffer = null;
    if (world.targetLane < 1) {
      world.prevLane = world.targetLane;
      world.targetLane = (world.targetLane + 1) as LaneIndex;
      world.laneRoll = 1;
      events.push({ type: "lane", lane: world.targetLane });
    }
  } else if (act === "jump") {
    if (world.grounded || world.coyoteTimer > 0) {
      world.buffer = null;
      world.grounded = false;
      world.coyoteTimer = 0;
      world.slideTimer = 0;
      world.fastFalling = false;
      world.vy = JUMP_VEL;
      spawnDustBurst(world, 6, "#cbd5e1", rng);
      events.push({ type: "jump", lane: world.targetLane });
    }
  } else if (act === "slide") {
    world.buffer = null;
    if (world.grounded) {
      world.slideTimer = SLIDE_DURATION;
      spawnDustBurst(world, 5, "#d6b88d", rng);
      events.push({ type: "slide", lane: world.targetLane });
    } else {
      world.vy = Math.min(world.vy, FAST_FALL_VEL);
      world.fastFalling = true;
      events.push({ type: "slide", lane: world.targetLane });
    }
  }
}

/**
 * Guarantees that at every depth slice there is never an impossible 3-lane solid wall.
 */
export function hasPassableLane(obstacles: readonly SwitchObstacle[], zSlice: number): boolean {
  let solidBlockedCount = 0;
  for (const lane of ALL_LANES) {
    const solidHit = obstacles.some((o) => {
      if (o.lane !== lane) return false;
      if (zSlice < o.z - 0.5 || zSlice > o.z + o.length + 0.5) return false;
      return o.kind === "pillar-block" || o.kind === "train-static";
    });
    if (solidHit) solidBlockedCount++;
  }
  return solidBlockedCount < 3;
}

export function spawnSwitchChunk(world: SwitchWorld, rng: () => number): void {
  const zStart = world.nextChunkZ;
  const speedRatio = Math.min(1, Math.max(0, (world.speed - 12) / 14));
  const projectedDist = world.distance + zStart;

  const pushCoinLine = (
    lane: LaneIndex,
    z0: number,
    count: number,
    spacing: number,
    baseY: number,
    arc = false,
  ) => {
    for (let i = 0; i < count; i++) {
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const y = arc ? baseY + Math.sin(frac * Math.PI) * 1.15 : baseY;
      world.pickups.push({
        id: world.nextId++,
        kind: "coin",
        lane,
        x: lane,
        y,
        z: z0 + i * spacing,
        collected: false,
      });
    }
  };

  // Signature Temple Run 90-degree Corner Turn every ~115-150m!
  if (projectedDist >= world.nextCornerDist) {
    const turnLeft = rng() < 0.5;
    world.obstacles.push({
      id: world.nextId++,
      kind: turnLeft ? "corner-left" : "corner-right",
      lane: 0,
      fullWidth: true,
      z: zStart + 4.0,
      length: 2.2,
      height: 2.2,
      bottomY: 0,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#fbbf24",
    });
    pushCoinLine(0, zStart - 1.5, 4, 1.2, 0.45, false);
    world.nextCornerDist = projectedDist + 115 + rng() * 45;
    world.openExitLanes = [-1, 0, 1];
    world.nextChunkZ = zStart + 18 + speedRatio * 4;
    return;
  }

  const reachable = ALL_LANES.filter((l) =>
    world.openExitLanes.some((prev) => Math.abs(prev - l) <= 1),
  );
  const safeLane = reachable[Math.floor(rng() * reachable.length)] ?? 0;
  const otherLanes = ALL_LANES.filter((l) => l !== safeLane);

  const roll = rng();
  let chunkLength = 12.5;
  const nextOpen: LaneIndex[] = [-1, 0, 1];

  if (roll < 0.24) {
    // Pattern A: Full-Causeway Flame Brazier Log (JUMP cleanly over with coin arc!)
    chunkLength = 12.5;
    world.obstacles.push({
      id: world.nextId++,
      kind: "low-hurdle",
      lane: 0,
      fullWidth: true,
      z: zStart + 4.0,
      length: 0.72,
      height: 0.72,
      bottomY: 0,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#f59e0b",
    });
    pushCoinLine(safeLane, zStart + 1.8, 5, 1.15, 0.45, true);
  } else if (roll < 0.48) {
    // Pattern B: Low Moss-Draped Stone Archway (SLIDE cleanly underneath!)
    chunkLength = 12.5;
    world.obstacles.push({
      id: world.nextId++,
      kind: "high-gate",
      lane: 0,
      fullWidth: true,
      z: zStart + 4.2,
      length: 0.78,
      height: 1.55,
      bottomY: 0.88,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#10b981",
    });
    pushCoinLine(safeLane, zStart + 1.8, 5, 1.15, 0.32, false);
  } else if (roll < 0.68) {
    // Pattern C: Broken Stone Bridge Chasm over Misty Gorge (JUMP the gap!)
    chunkLength = 13.8;
    world.obstacles.push({
      id: world.nextId++,
      kind: "chasm",
      lane: 0,
      fullWidth: true,
      z: zStart + 3.5,
      length: 3.1,
      height: 0,
      bottomY: 0,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#fbbf24",
    });
    pushCoinLine(safeLane, zStart + 2.4, 5, 1.1, 0.5, true);
  } else if (roll < 0.86) {
    // Pattern D: Fallen Temple Pillar / Crumbled Cliff Side (shift smoothly into safe lane!)
    chunkLength = 13.0;
    const blockedCount = rng() < 0.55 ? 2 : 1;
    const blocked = otherLanes.slice(0, blockedCount);
    for (const bl of blocked) {
      world.obstacles.push({
        id: world.nextId++,
        kind: "pillar-block",
        lane: bl,
        fullWidth: false,
        z: zStart + 2.5,
        length: 4.4,
        height: 1.65,
        bottomY: 0,
        extraSpeed: 0,
        rampLength: 0,
        accent: "#d97706",
      });
    }
    pushCoinLine(safeLane, zStart + 1.5, 5, 1.2, 0.42, false);
    nextOpen.length = 0;
    nextOpen.push(safeLane);
    if (blockedCount === 1) nextOpen.push(otherLanes[1]);
  } else {
    // Pattern E: Classic Temple Run Rhythm Combo — Jump Log then Slide Archway!
    chunkLength = 16.5;
    world.obstacles.push({
      id: world.nextId++,
      kind: "low-hurdle",
      lane: 0,
      fullWidth: true,
      z: zStart + 2.6,
      length: 0.72,
      height: 0.72,
      bottomY: 0,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#f59e0b",
    });
    world.obstacles.push({
      id: world.nextId++,
      kind: "high-gate",
      lane: 0,
      fullWidth: true,
      z: zStart + 10.6,
      length: 0.78,
      height: 1.55,
      bottomY: 0.88,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#10b981",
    });
    pushCoinLine(safeLane, zStart + 0.8, 4, 1.15, 0.45, true);
  }

  // Occasional utility relic pickup on safe lane
  if (rng() < 0.24 && world.timeSec >= 1.5) {
    const pRoll = rng();
    const pKind: SwitchPickupKind =
      pRoll < 0.38 ? "magnet" : pRoll < 0.72 ? "shield" : "boost";
    world.pickups.push({
      id: world.nextId++,
      kind: pKind,
      lane: safeLane,
      x: safeLane,
      y: 0.68,
      z: zStart + chunkLength - 2.2,
      collected: false,
    });
  }

  world.openExitLanes = Array.from(new Set(nextOpen));
  const minGap = 5.4 + speedRatio * 3.8;
  world.nextChunkZ = zStart + chunkLength + minGap;
}

export function stepSwitchWorld(
  world: SwitchWorld,
  dt: number,
  rng: () => number,
): SwitchEvent[] {
  const events: SwitchEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;
  const isBoost = world.timeSec < world.boostUntil;
  const isMagnet = world.timeSec < world.magnetUntil;

  // Smooth accessible speed ramp (caps at 25.5 u/s so every obstacle remains readable!)
  const baseStart =
    world.difficulty === "casual" ? 11.8 : world.difficulty === "ruthless" ? 14.5 : 13.0;
  const targetBase = Math.min(25.5, baseStart + world.timeSec * 0.13);
  world.speed = isBoost ? targetBase * 1.42 : targetBase;

  const dz = world.speed * dt;
  world.distance += dz;
  world.score += Math.round(dz * (isBoost ? 6 : 3));

  if (world.slideTimer > 0) world.slideTimer = Math.max(0, world.slideTimer - dt);
  if (world.coyoteTimer > 0) world.coyoteTimer = Math.max(0, world.coyoteTimer - dt);
  if (world.shakeTimer > 0) world.shakeTimer = Math.max(0, world.shakeTimer - dt);
  world.turnWhip *= Math.exp(-7 * dt);

  consumeBufferedInput(world, events, rng);

  // Smooth lateral track shifting & chase camera follow + slide camera dip
  const prevX = world.laneX;
  world.laneX += (world.targetLane - world.laneX) * (1 - Math.exp(-17 * dt));
  world.laneRoll *= Math.exp(-10 * dt);
  world.camX += (world.laneX * 0.38 - world.camX) * (1 - Math.exp(-9 * dt));
  const targetDip = world.slideTimer > 0 ? 0.34 : 0;
  world.camDip += (targetDip - world.camDip) * (1 - Math.exp(-14 * dt));

  // Advance world geometry & particles
  for (const obs of world.obstacles) {
    obs.z -= (world.speed + obs.extraSpeed) * dt;
  }
  for (const pk of world.pickups) {
    pk.z -= dz;
    if (!pk.collected && pk.kind === "coin" && isMagnet && pk.z > -0.6 && pk.z < 12) {
      const pull = 1 - Math.exp(-14 * dt);
      pk.x += (world.laneX - pk.x) * pull;
      pk.y += (world.y + 0.55 - pk.y) * pull;
    }
  }
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) world.particles.splice(i, 1);
    else {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 4.5 * dt;
      p.z -= dz * 0.35;
    }
  }
  world.nextChunkZ -= dz;

  // Vertical kinematics (check if over a chasm!)
  const overChasm = world.obstacles.some(
    (o) => o.kind === "chasm" && o.z <= -0.15 && o.z + o.length >= 0.25,
  );
  const deckY = overChasm && !isBoost ? -4 : 0;
  world.groundY = overChasm ? -4 : 0;

  if (world.grounded && deckY < world.y - 0.1) {
    world.grounded = false;
    world.coyoteTimer = 0.09;
  }

  if (!world.grounded) {
    world.vy += PLAYER_GRAVITY * dt;
    world.y += world.vy * dt;
    if (deckY === 0 && world.y <= 0) {
      world.y = 0;
      world.vy = 0;
      world.grounded = true;
      spawnDustBurst(world, 5, "#a89882", rng);
      if (world.fastFalling) {
        world.fastFalling = false;
        world.slideTimer = SLIDE_DURATION;
      }
    }
  } else {
    world.y = 0;
  }

  // Falling into chasm
  if (world.y < -0.85) {
    if (world.shield) {
      world.shield = false;
      world.y = 0.6;
      world.vy = JUMP_VEL * 0.9;
      world.invulnUntil = world.timeSec + 1.25;
      world.shakeTimer = 0.28;
      events.push({ type: "shield-break", label: "SHIELD VAULT!" });
    } else {
      world.over = true;
      world.shakeTimer = 0.4;
      world.overReason = "FELL INTO CANYON CHASM";
      events.push({ type: "gameover", label: world.overReason });
      return events;
    }
  }

  // Player vertical AABB
  const playerBottom = world.y;
  const playerTop = world.y + (world.slideTimer > 0 ? 0.62 : 1.38);

  // Pickups
  for (const pk of world.pickups) {
    if (pk.collected) continue;
    if (Math.abs(pk.z) < 0.95 && Math.abs(pk.x - world.laneX) < 0.66) {
      if (pk.y >= playerBottom - 0.55 && pk.y <= playerTop + 0.55) {
        pk.collected = true;
        if (pk.kind === "coin") {
          world.coins += 1;
          world.coinStreak =
            world.timeSec - world.lastCoinAt < 0.85 ? Math.min(20, world.coinStreak + 1) : 1;
          world.lastCoinAt = world.timeSec;
          const pts = (25 + Math.min(50, world.coinStreak * 3)) * (isBoost ? 2 : 1);
          world.score += pts;
          events.push({ type: "coin", lane: pk.lane, value: world.coinStreak });
        } else if (pk.kind === "shield") {
          world.shield = true;
          world.score += 100;
          events.push({ type: "powerup", label: "AEGIS SHIELD" });
        } else if (pk.kind === "magnet") {
          world.magnetUntil = world.timeSec + 8.0;
          world.score += 100;
          events.push({ type: "powerup", label: "RELIC MAGNET" });
        } else if (pk.kind === "boost") {
          world.boostUntil = world.timeSec + 4.0;
          world.invulnUntil = Math.max(world.invulnUntil, world.timeSec + 4.5);
          world.score += 180;
          events.push({ type: "powerup", label: "SPRINT SURGE 2×" });
        }
      }
    }
  }

  // Obstacles & missed 90-degree corner turns
  const invulnerable = world.timeSec < world.invulnUntil || isBoost;
  for (const obs of world.obstacles) {
    if (obs.resolved || obs.kind === "chasm") continue;

    // Auto-execute corner turns seamlessly during Boost!
    if ((obs.kind === "corner-left" || obs.kind === "corner-right") && obs.z <= 0.4) {
      if (isBoost || world.shield) {
        obs.resolved = true;
        obs.z = -99;
        world.turnsCleared += 1;
        world.biomeIdx = (world.biomeIdx + 1) % SWITCH_BIOMES.length;
        world.turnWhip = obs.kind === "corner-left" ? -1 : 1;
        if (!isBoost && world.shield) {
          world.shield = false;
          world.invulnUntil = world.timeSec + 1.1;
          events.push({ type: "shield-break", label: "SHIELD SAVED TURN!" });
        } else {
          events.push({ type: "turn", label: SWITCH_BIOMES[world.biomeIdx].name });
        }
        continue;
      }
      if (obs.z <= -0.35) {
        world.over = true;
        world.shakeTimer = 0.4;
        world.overReason =
          obs.kind === "corner-left" ? "MISSED LEFT TEMPLE TURN" : "MISSED RIGHT TEMPLE TURN";
        events.push({ type: "gameover", label: world.overReason });
        break;
      }
      continue;
    }

    if (invulnerable) continue;
    if (obs.z > 0.38 || obs.z + obs.length < -0.32) continue;
    if (!obs.fullWidth && Math.abs(obs.lane - world.laneX) > 0.36) continue;

    const obsBottom = obs.bottomY;
    const obsTop = obs.bottomY + obs.height;
    const verticalOverlap = playerTop > obsBottom + 0.08 && playerBottom < obsTop - 0.08;
    if (!verticalOverlap) continue;

    // Side-graze stumble recovery on pillar flank
    const isSideGraze =
      !obs.fullWidth && obs.z < -0.4 && Math.abs(prevX - obs.lane) > 0.4;
    if (isSideGraze && world.timeSec > world.stumbleUntil) {
      world.targetLane = world.prevLane;
      world.laneX = world.prevLane;
      world.stumbleUntil = world.timeSec + 5.0;
      world.invulnUntil = world.timeSec + 0.5;
      world.shakeTimer = 0.25;
      events.push({ type: "stumble", label: "SIDE GRAZE!" });
      break;
    }

    if (world.shield) {
      world.shield = false;
      world.invulnUntil = world.timeSec + 1.25;
      world.shakeTimer = 0.32;
      obs.resolved = true;
      obs.z = -99;
      events.push({ type: "shield-break", label: "AEGIS SHIELD SAVED!" });
      break;
    }

    world.over = true;
    world.shakeTimer = 0.4;
    world.overReason =
      obs.kind === "high-gate"
        ? "CLIPPED LOW STONE ARCH"
        : obs.kind === "low-hurdle"
          ? "TRIPPED ON FLAME LOG"
          : "SLAMMED INTO RUIN PILLAR";
    events.push({ type: "gameover", label: world.overReason });
    break;
  }

  world.obstacles = world.obstacles.filter((o) => !o.resolved && o.z + o.length > -4);
  world.pickups = world.pickups.filter((p) => !p.collected && p.z > -3);

  while (world.nextChunkZ < 90) {
    spawnSwitchChunk(world, rng);
  }

  return events;
}
