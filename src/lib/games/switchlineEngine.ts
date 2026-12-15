/**
 * Pure deterministic 3-lane 2.5D vanishing-point endless runner engine for SWITCHLINE.
 * Zero DOM/React dependencies — 60Hz fixed-step compatible & seeded via mulberry32.
 */
import type { Difficulty } from "@/lib/ai/types";

export const SWITCH_W = 500;
export const SWITCH_H = 680;

export const CAM_Z = -2.6;
export const CAM_Y = 2.15;
export const FOCAL = 2.65;
export const HORIZON_Y = 175;
export const LANE_PX = 112;
export const UNIT_Y_PX = 186;

export const PLAYER_GRAVITY = -26.5;
export const JUMP_VEL = 9.1;
export const FAST_FALL_VEL = -25.0;
export const SLIDE_DURATION = 0.62;
export const ROOF_HEIGHT = 1.55;
export const RAMP_LEN = 2.4;

export type LaneIndex = -1 | 0 | 1;
export type SwitchInputAction = "left" | "right" | "jump" | "slide";

export type SwitchObstacleKind =
  | "low-hurdle"
  | "high-gate"
  | "train-static"
  | "ramp-train"
  | "train-oncoming";

export type SwitchPickupKind = "coin" | "shield" | "magnet" | "boost";

export interface SwitchObstacle {
  id: number;
  kind: SwitchObstacleKind;
  lane: LaneIndex;
  /** Front Z coordinate (closest to player at z=0) */
  z: number;
  length: number;
  height: number;
  /** Clearance gap beneath obstacle (for high-gate) */
  bottomY: number;
  /** Additional oncoming velocity (units/sec toward player) */
  extraSpeed: number;
  /** Ramp front slope length (only for ramp-train) */
  rampLength: number;
  accent: string;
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

export interface SwitchEvent {
  type: "lane" | "jump" | "slide" | "coin" | "powerup" | "stumble" | "shield-break" | "gameover";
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
  // Player kinematics
  targetLane: LaneIndex;
  prevLane: LaneIndex;
  laneX: number;
  laneRoll: number;
  camX: number;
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
  nextChunkZ: number;
  openExitLanes: LaneIndex[];
  nextId: number;
  // Input buffer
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
): ProjectedPoint {
  const denom = Math.max(0.25, z - CAM_Z);
  const scale = (FOCAL * (1 - boostRatio * 0.08)) / denom;
  return {
    sx: SWITCH_W / 2 + (x - camX) * LANE_PX * scale,
    sy: HORIZON_Y + (CAM_Y - y) * UNIT_Y_PX * scale,
    scale,
  };
}

export function createSwitchWorld(
  difficulty: Difficulty,
  rng: () => number,
): SwitchWorld {
  const baseSpeed = difficulty === "casual" ? 12.5 : difficulty === "ruthless" ? 15.2 : 13.8;
  const world: SwitchWorld = {
    difficulty,
    timeSec: 0,
    distance: 0,
    speed: baseSpeed,
    score: 0,
    coins: 0,
    coinStreak: 0,
    lastCoinAt: -10,
    targetLane: 0,
    prevLane: 0,
    laneX: 0,
    laneRoll: 0,
    camX: 0,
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
    nextChunkZ: 28,
    openExitLanes: [-1, 0, 1],
    nextId: 1,
    buffer: null,
    over: false,
    overReason: "",
  };

  // Pre-seed the horizon out to Z=92
  while (world.nextChunkZ < 92) {
    spawnSwitchChunk(world, rng);
  }
  return world;
}

export function queueSwitchInput(world: SwitchWorld, action: SwitchInputAction): void {
  if (world.over) return;
  world.buffer = { action, expiresAt: world.timeSec + 0.13 };
}

function consumeBufferedInput(world: SwitchWorld, events: SwitchEvent[]): void {
  const buf = world.buffer;
  if (!buf) return;
  if (world.timeSec > buf.expiresAt) {
    world.buffer = null;
    return;
  }

  const act = buf.action;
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
      events.push({ type: "jump", lane: world.targetLane });
    }
  } else if (act === "slide") {
    world.buffer = null;
    if (world.grounded) {
      world.slideTimer = SLIDE_DURATION;
      events.push({ type: "slide", lane: world.targetLane });
    } else {
      world.vy = Math.min(world.vy, FAST_FALL_VEL);
      world.fastFalling = true;
      events.push({ type: "slide", lane: world.targetLane });
    }
  }
}

/**
 * Checks whether at least one lane is passable (open, jumpable, slideable, or climbable)
 * at a given Z slice — used to enforce our guaranteed-solvable level invariant.
 */
export function hasPassableLane(obstacles: readonly SwitchObstacle[], zSlice: number): boolean {
  let solidBlockedCount = 0;
  for (const lane of ALL_LANES) {
    const solidHit = obstacles.some((o) => {
      if (o.lane !== lane) return false;
      if (zSlice < o.z - 0.5 || zSlice > o.z + o.length + 0.5) return false;
      return o.kind === "train-static" || o.kind === "train-oncoming";
    });
    if (solidHit) solidBlockedCount++;
  }
  return solidBlockedCount < 3;
}

/**
 * Spawns a structured, guaranteed-passable track chunk with coins & occasional powerups.
 */
export function spawnSwitchChunk(world: SwitchWorld, rng: () => number): void {
  const zStart = world.nextChunkZ;
  const speedRatio = Math.min(1, Math.max(0, (world.speed - 13) / 15));

  // Pick a guaranteed safe corridor reachable in <=1 lane switch from previous open exit lanes
  const reachable = ALL_LANES.filter((l) =>
    world.openExitLanes.some((prev) => Math.abs(prev - l) <= 1),
  );
  const safeLane = reachable[Math.floor(rng() * reachable.length)] ?? 0;

  const otherLanes = ALL_LANES.filter((l) => l !== safeLane);
  let patternRoll = rng();
  // Keep opening runway welcoming before unleashing fast oncoming express trains
  if (world.distance < 45 && patternRoll >= 0.48 && patternRoll < 0.70) {
    patternRoll = 0.32;
  }
  let chunkLength = 12.5;
  const nextOpen: LaneIndex[] = [safeLane];

  const pushObstacle = (
    kind: SwitchObstacleKind,
    lane: LaneIndex,
    z: number,
    length: number,
    height: number,
    bottomY: number,
    extraSpeed = 0,
    rampLength = 0,
    accent = "#38bdf8",
  ) => {
    world.obstacles.push({
      id: world.nextId++,
      kind,
      lane,
      z,
      length,
      height,
      bottomY,
      extraSpeed,
      rampLength,
      accent,
    });
  };

  const pushCoinLine = (lane: LaneIndex, z0: number, count: number, spacing: number, baseY: number, arc = false) => {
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

  if (patternRoll < 0.24) {
    // Pattern A: Dual static trains with open/hurdle express lane + coin arc
    chunkLength = 13.0;
    for (const ol of otherLanes) {
      pushObstacle("train-static", ol, zStart + 1.0, 6.4, ROOF_HEIGHT, 0, 0, 0, ol === -1 ? "#f43f5e" : "#38bdf8");
    }
    if (rng() < 0.6) {
      pushObstacle("low-hurdle", safeLane, zStart + 4.0, 0.65, 0.72, 0, 0, 0, "#f59e0b");
      pushCoinLine(safeLane, zStart + 1.8, 5, 1.1, 0.45, true);
    } else {
      pushObstacle("high-gate", safeLane, zStart + 4.2, 0.55, 1.55, 0.88, 0, 0, "#10b981");
      pushCoinLine(safeLane, zStart + 1.8, 5, 1.1, 0.35, false);
    }
  } else if (patternRoll < 0.48) {
    // Pattern B: Climbable Ramp-Train on safeLane (bonus roof coins!) + staggered static train
    chunkLength = 14.5;
    pushObstacle("ramp-train", safeLane, zStart + 1.2, 8.6, ROOF_HEIGHT, 0, 0, RAMP_LEN, "#f59e0b");
    pushCoinLine(safeLane, zStart + 3.8, 5, 1.1, ROOF_HEIGHT + 0.42, false);

    const sideA = otherLanes[0];
    const sideB = otherLanes[1];
    pushObstacle("train-static", sideA, zStart + 2.2, 6.2, ROOF_HEIGHT, 0, 0, 0, "#38bdf8");
    if (rng() < 0.65) {
      pushObstacle("low-hurdle", sideB, zStart + 5.2, 0.65, 0.72, 0, 0, 0, "#f43f5e");
    }
    nextOpen.push(sideB);
  } else if (patternRoll < 0.70) {
    // Pattern C: Oncoming Express Train in 1 non-safe lane + staggered hurdle/gate
    chunkLength = 13.5;
    const trainLane = otherLanes[Math.floor(rng() * otherLanes.length)];
    const freeOther = otherLanes.find((l) => l !== trainLane)!;

    // Place oncoming train further back so it arrives cleanly within this chunk's encounter window
    const oncomingExtra = 9.5 + speedRatio * 5.0;
    const arrivalScale = 1 + oncomingExtra / Math.max(10, world.speed);
    const spawnZ = (zStart + 2.5) * Math.min(1.55, Math.max(1.15, arrivalScale * 0.85));
    pushObstacle("train-oncoming", trainLane, spawnZ, 5.8, ROOF_HEIGHT, 0, oncomingExtra, 0, "#fb7185");

    pushObstacle("high-gate", freeOther, zStart + 4.5, 0.55, 1.55, 0.88, 0, 0, "#10b981");
    pushCoinLine(safeLane, zStart + 1.5, 5, 1.2, 0.42, false);
    nextOpen.push(freeOther);
  } else if (patternRoll < 0.88) {
    // Pattern D: Slalom Hurdles & Gates across all 3 lanes (fast jump/slide rhythm)
    chunkLength = 13.0;
    pushObstacle("low-hurdle", safeLane, zStart + 2.5, 0.65, 0.72, 0, 0, 0, "#f59e0b");
    pushObstacle("high-gate", safeLane, zStart + 7.5, 0.55, 1.55, 0.88, 0, 0, "#10b981");
    pushCoinLine(safeLane, zStart + 0.8, 4, 1.1, 0.45, true);

    pushObstacle("train-static", otherLanes[0], zStart + 1.8, 6.0, ROOF_HEIGHT, 0, 0, 0, "#38bdf8");
    pushObstacle("low-hurdle", otherLanes[1], zStart + 6.0, 0.65, 0.72, 0, 0, 0, "#f59e0b");
    nextOpen.push(otherLanes[1]);
  } else {
    // Pattern E: Elevated Double-Roof Express (two ramps side by side, high reward)
    chunkLength = 14.5;
    pushObstacle("ramp-train", safeLane, zStart + 1.0, 8.8, ROOF_HEIGHT, 0, 0, RAMP_LEN, "#f59e0b");
    pushObstacle("ramp-train", otherLanes[0], zStart + 2.4, 8.2, ROOF_HEIGHT, 0, 0, RAMP_LEN, "#38bdf8");
    pushCoinLine(safeLane, zStart + 3.6, 5, 1.1, ROOF_HEIGHT + 0.42, false);
    nextOpen.push(otherLanes[0], otherLanes[1]);
  }

  // Occasional utility powerup on safe lane (every ~12–18s)
  if (rng() < 0.22 && world.timeSec >= 2) {
    const roll = rng();
    const pKind: SwitchPickupKind =
      roll < 0.38 ? "magnet" : roll < 0.72 ? "shield" : "boost";
    const py = patternRoll >= 0.24 && patternRoll < 0.48 ? ROOF_HEIGHT + 0.5 : 0.65;
    world.pickups.push({
      id: world.nextId++,
      kind: pKind,
      lane: safeLane,
      x: safeLane,
      y: py,
      z: zStart + chunkLength - 2.6,
      collected: false,
    });
  }

  world.openExitLanes = Array.from(new Set(nextOpen));
  const minGap = 4.2 + speedRatio * 3.4;
  world.nextChunkZ = zStart + chunkLength + minGap;
}

function getDeckSurfaceHeight(obs: SwitchObstacle, zAtPlayer: number): number | null {
  if (zAtPlayer < obs.z - 0.15 || zAtPlayer > obs.z + obs.length + 0.15) return null;
  if (obs.kind === "ramp-train") {
    const localZ = zAtPlayer - obs.z;
    if (localZ <= obs.rampLength) {
      const frac = Math.max(0, Math.min(1, localZ / obs.rampLength));
      return frac * obs.height;
    }
    return obs.height;
  }
  if (obs.kind === "train-static" || obs.kind === "train-oncoming") {
    return obs.height;
  }
  return null;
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

  // Progressive speed curve (caps smoothly around 28.5 u/s)
  const baseStart =
    world.difficulty === "casual" ? 12.5 : world.difficulty === "ruthless" ? 15.2 : 13.8;
  const targetBase = Math.min(28.5, baseStart + world.timeSec * 0.155);
  world.speed = isBoost ? targetBase * 1.48 : targetBase;

  const dz = world.speed * dt;
  world.distance += dz;
  world.score += Math.round(dz * (isBoost ? 6 : 3));

  // Timers
  if (world.slideTimer > 0) world.slideTimer = Math.max(0, world.slideTimer - dt);
  if (world.coyoteTimer > 0) world.coyoteTimer = Math.max(0, world.coyoteTimer - dt);
  if (world.shakeTimer > 0) world.shakeTimer = Math.max(0, world.shakeTimer - dt);

  consumeBufferedInput(world, events);

  // Smooth lateral lane & camera easing
  const prevX = world.laneX;
  const lerpAlpha = 1 - Math.exp(-18 * dt);
  world.laneX += (world.targetLane - world.laneX) * lerpAlpha;
  world.laneRoll *= Math.exp(-10 * dt);
  world.camX += (world.laneX * 0.34 - world.camX) * (1 - Math.exp(-9 * dt));

  // Advance obstacles & pickups toward player (z = 0)
  for (const obs of world.obstacles) {
    obs.z -= (world.speed + obs.extraSpeed) * dt;
  }
  for (const pk of world.pickups) {
    pk.z -= dz;
    if (!pk.collected && pk.kind === "coin" && isMagnet && pk.z > -0.6 && pk.z < 11.5) {
      const pull = 1 - Math.exp(-14 * dt);
      pk.x += (world.laneX - pk.x) * pull;
      pk.y += (world.y + 0.55 - pk.y) * pull;
    }
  }
  world.nextChunkZ -= dz;

  // Evaluate deck support under player (train roofs & ramps)
  let deckY = 0;
  for (const obs of world.obstacles) {
    if (Math.abs(obs.lane - world.laneX) > 0.44) continue;
    const h = getDeckSurfaceHeight(obs, 0);
    if (h !== null) {
      // Allow climbing ramps seamlessly or landing on train roofs when already above roof lip
      if (obs.kind === "ramp-train" && 0 - obs.z <= obs.rampLength + 0.4) {
        deckY = Math.max(deckY, h);
      } else if (world.y >= h - 0.36) {
        deckY = Math.max(deckY, h);
      }
    }
  }

  // Vertical integration
  const wasGrounded = world.grounded;
  world.groundY = deckY;
  if (world.grounded && deckY < world.y - 0.08) {
    // Stepped off roof edge -> coyote window
    world.grounded = false;
    world.coyoteTimer = 0.08;
  }

  if (!world.grounded) {
    world.vy += PLAYER_GRAVITY * dt;
    world.y += world.vy * dt;
    if (world.y <= deckY) {
      world.y = deckY;
      world.vy = 0;
      world.grounded = true;
      if (world.fastFalling) {
        world.fastFalling = false;
        world.slideTimer = SLIDE_DURATION;
      }
    }
  } else {
    world.y = deckY;
    if (!wasGrounded) world.vy = 0;
  }

  // Player vertical AABB (shrinks cleanly while sliding)
  const playerBottom = world.y;
  const playerTop = world.y + (world.slideTimer > 0 ? 0.62 : 1.38);

  // Pickups collection
  for (const pk of world.pickups) {
    if (pk.collected) continue;
    if (Math.abs(pk.z) < 0.95 && Math.abs(pk.x - world.laneX) < 0.62) {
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
          events.push({ type: "powerup", label: "SHIELD ACTIVE" });
        } else if (pk.kind === "magnet") {
          world.magnetUntil = world.timeSec + 7.5;
          world.score += 100;
          events.push({ type: "powerup", label: "COIN MAGNET" });
        } else if (pk.kind === "boost") {
          world.boostUntil = world.timeSec + 3.8;
          world.invulnUntil = Math.max(world.invulnUntil, world.timeSec + 4.3);
          world.score += 180;
          events.push({ type: "powerup", label: "OVERDRIVE 2×" });
        }
      }
    }
  }

  // Obstacle collision detection
  const invulnerable = world.timeSec < world.invulnUntil || isBoost;
  if (!invulnerable) {
    for (const obs of world.obstacles) {
      if (obs.z > 0.42 || obs.z + obs.length < -0.32) continue;
      if (Math.abs(obs.lane - world.laneX) > 0.36) continue;

      // Skip if safely on ramp slope or roof deck
      if (obs.kind === "ramp-train" && -obs.z <= obs.rampLength + 0.35) continue;
      if (
        (obs.kind === "train-static" || obs.kind === "ramp-train" || obs.kind === "train-oncoming") &&
        playerBottom >= obs.height - 0.34
      ) {
        continue;
      }

      // Check vertical overlap
      const obsBottom = obs.bottomY;
      const obsTop = obs.bottomY + obs.height;
      const verticalOverlap = playerTop > obsBottom + 0.08 && playerBottom < obsTop - 0.08;
      if (!verticalOverlap) continue;

      // Side-graze detection: switching laterally into the flank of a train bounces back cleanly
      const isSideGraze =
        (obs.kind === "train-static" || obs.kind === "ramp-train" || obs.kind === "train-oncoming") &&
        obs.z < -0.45 &&
        Math.abs(prevX - obs.lane) > 0.4;

      if (isSideGraze && world.timeSec > world.stumbleUntil) {
        world.targetLane = world.prevLane;
        world.laneX = world.prevLane;
        world.stumbleUntil = world.timeSec + 5.0;
        world.invulnUntil = world.timeSec + 0.45;
        world.shakeTimer = 0.25;
        events.push({ type: "stumble", label: "SIDE GRAZE!" });
        break;
      }

      // Shield absorbs 1 fatal impact
      if (world.shield) {
        world.shield = false;
        world.invulnUntil = world.timeSec + 1.25;
        world.shakeTimer = 0.32;
        obs.z = -99; // Shatter the obstacle out of the way
        events.push({ type: "shield-break", label: "SHIELD SAVED!" });
        break;
      }

      // Fatal crash
      world.over = true;
      world.shakeTimer = 0.4;
      world.overReason =
        obs.kind === "train-oncoming"
          ? "HEAD-ON EXPRESS IMPACT"
          : obs.kind === "high-gate"
            ? "CLIPPED OVERHEAD GATE"
            : obs.kind === "low-hurdle"
              ? "TRIPPED ON BARRIER"
              : "CRASHED INTO RAILCAR";
      events.push({ type: "gameover", label: world.overReason });
      break;
    }
  }

  // Prune behind camera & spawn ahead
  world.obstacles = world.obstacles.filter((o) => o.z + o.length > -4);
  world.pickups = world.pickups.filter((p) => !p.collected && p.z > -3);

  while (world.nextChunkZ < 92) {
    spawnSwitchChunk(world, rng);
  }

  return events;
}
