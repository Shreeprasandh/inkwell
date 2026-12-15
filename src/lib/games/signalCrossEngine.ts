/**
 * Pure deterministic Endless Traffic, Express Rail & River Pontoon Hopper engine
 * for SIGNAL CROSS. Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32.
 */
import type { Difficulty } from "@/lib/ai/types";

export const CROSS_COLS = 9;
export const CROSS_TILE = 52;
export const CROSS_W = CROSS_COLS * CROSS_TILE; // 468
export const CROSS_VISIBLE_ROWS = 12;
export const CROSS_H = CROSS_VISIBLE_ROWS * CROSS_TILE; // 624

export type StripKind = "plaza" | "road" | "rail" | "river";
export type CrossDir = "up" | "down" | "left" | "right";

export interface StripMover {
  x: number; // px from left edge
  w: number; // width in px
  color: string;
  kind: "car" | "truck" | "raft" | "train";
}

export interface CrossStrip {
  /** Monotonic world row index: 0 = starting plaza, +1, +2, ... = forward progress! */
  row: number;
  kind: StripKind;
  dir: -1 | 1;
  speed: number; // px/s
  movers: StripMover[];
  /** Blocked column indices (trees/bollards on plaza rows) */
  blockedCols: number[];
  /** Optional collectible gold token column (-1 if none) */
  tokenCol: number;
  tokenTaken: boolean;
  // Rail telegraph state
  railCycle: number;
  railTimer: number;
  railWarning: boolean;
  railTrainActive: boolean;
}

export interface CrossEvent {
  type: "hop" | "token" | "train-warn" | "splash" | "crash" | "gameover";
  value?: number;
  label?: string;
}

export interface CrossWorld {
  difficulty: Difficulty;
  timeSec: number;
  score: number;
  maxRow: number;
  tokens: number;
  // Player world position (row integer, px continuous X for riding river rafts smoothly!)
  row: number;
  px: number; // center X in px
  facing: CrossDir;
  // Hop arc animation
  hopTimer: number;
  hopDur: number;
  hopFromX: number;
  hopFromRow: number;
  hopToX: number;
  hopToRow: number;
  // Smooth chase camera (bottom-most world row visible)
  camRow: number;
  started: boolean;
  strips: Map<number, CrossStrip>;
  highestGeneratedRow: number;
  over: boolean;
  overReason: string;
}

export function createCrossWorld(difficulty: Difficulty, rng: () => number): CrossWorld {
  const world: CrossWorld = {
    difficulty,
    timeSec: 0,
    score: 0,
    maxRow: 0,
    tokens: 0,
    row: 0,
    px: Math.floor(CROSS_COLS / 2) * CROSS_TILE + CROSS_TILE / 2,
    facing: "up",
    hopTimer: 0,
    hopDur: 0.105,
    hopFromX: Math.floor(CROSS_COLS / 2) * CROSS_TILE + CROSS_TILE / 2,
    hopFromRow: 0,
    hopToX: Math.floor(CROSS_COLS / 2) * CROSS_TILE + CROSS_TILE / 2,
    hopToRow: 0,
    camRow: -2.2,
    started: false,
    strips: new Map(),
    highestGeneratedRow: -4,
    over: false,
    overReason: "",
  };

  for (let r = -3; r <= 18; r++) {
    generateStrip(world, r, rng);
  }
  return world;
}

export function generateStrip(world: CrossWorld, row: number, rng: () => number): CrossStrip {
  const existing = world.strips.get(row);
  if (existing) return existing;

  const speedMult =
    (world.difficulty === "casual" ? 0.84 : world.difficulty === "ruthless" ? 1.16 : 1.0) *
    (1 + Math.min(0.65, Math.max(0, row) / 140));

  // Starting plaza & back rows are completely safe
  let kind: StripKind = "plaza";
  if (row > 1) {
    const prev = world.strips.get(row - 1);
    const r = rng();
    if (prev && prev.kind === "river" && r < 0.48) kind = "river";
    else if (prev && prev.kind === "road" && r < 0.52) kind = "road";
    else if (r < 0.24) kind = "plaza";
    else if (r < 0.64) kind = "road";
    else if (r < 0.84) kind = "river";
    else kind = "rail";
  }

  const dir: -1 | 1 = rng() < 0.5 ? -1 : 1;
  const movers: StripMover[] = [];
  const blockedCols: number[] = [];
  let speed = 0;

  if (kind === "plaza") {
    if (row > 0) {
      // Never block center corridor or more than 3 tiles so player is always free to pass
      const prevBlocked = new Set(world.strips.get(row - 1)?.blockedCols ?? []);
      for (let c = 0; c < CROSS_COLS; c++) {
        if (c === 4) continue;
        if (!prevBlocked.has(c) && blockedCols.length < 3 && rng() < 0.24) {
          blockedCols.push(c);
        }
      }
    }
  } else if (kind === "road") {
    const isTruckLane = rng() < 0.34;
    speed = (isTruckLane ? 78 + rng() * 44 : 112 + rng() * 68) * speedMult;
    const count = isTruckLane ? 2 : 2 + (rng() < 0.45 ? 1 : 0);
    const gap = (CROSS_W + 180) / count;
    const palette = isTruckLane
      ? ["#475569", "#334155", "#64748b"]
      : ["#e11d48", "#0284c7", "#d97706", "#7c3aed", "#059669"];
    for (let i = 0; i < count; i++) {
      movers.push({
        x: i * gap + rng() * 45,
        w: isTruckLane ? 96 : 56,
        color: palette[Math.floor(rng() * palette.length)],
        kind: isTruckLane ? "truck" : "car",
      });
    }
  } else if (kind === "river") {
    // Alternate river drift direction from adjacent river row so hopping between rafts feels classic!
    const prev = world.strips.get(row - 1);
    const raftDir: -1 | 1 = prev?.kind === "river" ? (prev.dir === 1 ? -1 : 1) : dir;
    speed = (62 + rng() * 46) * speedMult;
    const raftW = 94 + Math.floor(rng() * 32);
    const count = 3;
    const gap = (CROSS_W + 160) / count;
    for (let i = 0; i < count; i++) {
      movers.push({
        x: i * gap + rng() * 35,
        w: raftW,
        color: "#78350f",
        kind: "raft",
      });
    }
    const strip: CrossStrip = {
      row,
      kind,
      dir: raftDir,
      speed,
      movers,
      blockedCols,
      tokenCol: rng() < 0.16 ? 1 + Math.floor(rng() * (CROSS_COLS - 2)) : -1,
      tokenTaken: false,
      railCycle: 0,
      railTimer: 0,
      railWarning: false,
      railTrainActive: false,
    };
    world.strips.set(row, strip);
    world.highestGeneratedRow = Math.max(world.highestGeneratedRow, row);
    return strip;
  } else if (kind === "rail") {
    speed = 760 * speedMult;
  }

  const railCycle = 4.6 + rng() * 2.8;
  const strip: CrossStrip = {
    row,
    kind,
    dir,
    speed,
    movers,
    blockedCols,
    tokenCol:
      row > 1 && kind !== "rail" && rng() < 0.18
        ? Math.floor(rng() * CROSS_COLS)
        : -1,
    tokenTaken: false,
    railCycle,
    railTimer: rng() * (railCycle - 1.5),
    railWarning: false,
    railTrainActive: false,
  };
  if (strip.blockedCols.includes(strip.tokenCol)) strip.tokenCol = -1;

  world.strips.set(row, strip);
  world.highestGeneratedRow = Math.max(world.highestGeneratedRow, row);
  return strip;
}

export function hopCross(
  world: CrossWorld,
  dir: CrossDir,
  rng: () => number,
): CrossEvent[] {
  if (world.over) return [];
  if (world.hopTimer > 0.03) return []; // tiny lock during mid-hop

  // Snap to target if finishing previous hop
  if (world.hopTimer > 0) {
    world.px = world.hopToX;
    world.row = world.hopToRow;
    world.hopTimer = 0;
  }

  const curCol = Math.max(0, Math.min(CROSS_COLS - 1, Math.floor(world.px / CROSS_TILE)));
  let nextRow = world.row;
  let nextCol = curCol;
  if (dir === "up") nextRow += 1;
  else if (dir === "down") nextRow -= 1;
  else if (dir === "left") nextCol -= 1;
  else if (dir === "right") nextCol += 1;

  if (nextCol < 0 || nextCol >= CROSS_COLS) return [];
  if (nextRow < Math.floor(world.camRow)) return [];

  const targetStrip = generateStrip(world, nextRow, rng);
  if (targetStrip.blockedCols.includes(nextCol)) return [];

  world.started = true;
  world.facing = dir;
  world.hopFromX = world.px;
  world.hopFromRow = world.row;
  // On non-river strips snap cleanly to column center; on river preserve continuous alignment unless stepping horizontally
  world.hopToX =
    targetStrip.kind === "river" && (dir === "up" || dir === "down")
      ? Math.max(22, Math.min(CROSS_W - 22, world.px))
      : nextCol * CROSS_TILE + CROSS_TILE / 2;
  world.hopToRow = nextRow;
  world.hopTimer = world.hopDur;

  const events: CrossEvent[] = [{ type: "hop" }];
  if (nextRow > world.maxRow) {
    world.maxRow = nextRow;
    world.score += 10;
  }

  // Generate well ahead of player
  while (world.highestGeneratedRow < world.maxRow + 18) {
    generateStrip(world, world.highestGeneratedRow + 1, rng);
  }

  return events;
}

export function stepCrossWorld(
  world: CrossWorld,
  dt: number,
  rng: () => number,
): CrossEvent[] {
  const events: CrossEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;

  // Advance smooth hop arc
  if (world.hopTimer > 0) {
    world.hopTimer = Math.max(0, world.hopTimer - dt);
    const frac = 1 - world.hopTimer / world.hopDur;
    world.px = world.hopFromX + (world.hopToX - world.hopFromX) * frac;
    if (world.hopTimer === 0) {
      world.row = world.hopToRow;
      world.px = world.hopToX;
    }
  }

  // Advance camera smoothly forward once run begins
  if (world.started) {
    const chaseSpeed = 0.65 + Math.min(0.65, world.maxRow / 180);
    world.camRow += chaseSpeed * dt;
    const minCam = world.row - 4.2;
    if (minCam > world.camRow) {
      world.camRow += (minCam - world.camRow) * (1 - Math.exp(-8 * dt));
    }
  }

  // Ensure ahead rows exist & prune far behind
  while (world.highestGeneratedRow < Math.ceil(world.camRow) + 18) {
    generateStrip(world, world.highestGeneratedRow + 1, rng);
  }
  for (const r of Array.from(world.strips.keys())) {
    if (r < Math.floor(world.camRow) - 5) world.strips.delete(r);
  }

  // Update all movers (cars, trucks, river rafts, telegraphed express trains)
  const wrapMargin = 140;
  for (const strip of world.strips.values()) {
    if (strip.kind === "road" || strip.kind === "river") {
      for (const m of strip.movers) {
        m.x += strip.dir * strip.speed * dt;
        if (strip.dir === 1 && m.x > CROSS_W + wrapMargin) {
          m.x = -m.w - wrapMargin * 0.5;
        } else if (strip.dir === -1 && m.x + m.w < -wrapMargin) {
          m.x = CROSS_W + wrapMargin * 0.5;
        }
      }
    } else if (strip.kind === "rail") {
      strip.railTimer += dt;
      const warnStart = strip.railCycle - 1.35;
      const wasWarn = strip.railWarning;
      strip.railWarning = strip.railTimer >= warnStart && strip.railTimer < strip.railCycle;
      if (!wasWarn && strip.railWarning && Math.abs(strip.row - world.row) <= 5) {
        events.push({ type: "train-warn" });
      }
      if (strip.railTimer >= strip.railCycle && !strip.railTrainActive) {
        strip.railTrainActive = true;
        strip.movers = [
          {
            x: strip.dir === 1 ? -320 : CROSS_W + 20,
            w: 300,
            color: "#e2e8f0",
            kind: "train",
          },
        ];
      }
      if (strip.railTrainActive) {
        for (const m of strip.movers) {
          m.x += strip.dir * strip.speed * dt;
        }
        const train = strip.movers[0];
        if (
          !train ||
          (strip.dir === 1 && train.x > CROSS_W + 60) ||
          (strip.dir === -1 && train.x + train.w < -60)
        ) {
          strip.railTrainActive = false;
          strip.railTimer = 0;
          strip.movers = [];
        }
      }
    }
  }

  // Evaluate player state on current strip (skip mid-air river checks until touchdown)
  const settled = world.hopTimer === 0;
  const activeStrip = world.strips.get(world.row);
  if (activeStrip) {
    // Token collection
    if (!activeStrip.tokenTaken && activeStrip.tokenCol >= 0) {
      const tx = activeStrip.tokenCol * CROSS_TILE + CROSS_TILE / 2;
      if (Math.abs(world.px - tx) < 24) {
        activeStrip.tokenTaken = true;
        world.tokens += 1;
        world.score += 25;
        events.push({ type: "token", value: 25 });
      }
    }

    if (activeStrip.kind === "road" || activeStrip.kind === "rail") {
      // Check vehicle / express train collision
      for (const m of activeStrip.movers) {
        if (world.px + 13 > m.x && world.px - 13 < m.x + m.w) {
          world.over = true;
          world.overReason =
            activeStrip.kind === "rail"
              ? "STRUCK BY EXPRESS TRAIN"
              : "STRUCK IN CROSS TRAFFIC";
          events.push({ type: "crash", label: world.overReason });
          events.push({ type: "gameover", label: world.overReason });
          return events;
        }
      }
    } else if (activeStrip.kind === "river" && settled) {
      // Must stand cleanly on a drifting timber pontoon raft!
      const onRaft = activeStrip.movers.some(
        (m) => world.px >= m.x - 6 && world.px <= m.x + m.w + 6,
      );
      if (!onRaft) {
        world.over = true;
        world.overReason = "SPLASHED INTO CANAL";
        events.push({ type: "splash", label: world.overReason });
        events.push({ type: "gameover", label: world.overReason });
        return events;
      }
      // Ride smoothly along with the pontoon!
      world.px += activeStrip.dir * activeStrip.speed * dt;
      if (world.px < -10 || world.px > CROSS_W + 10) {
        world.over = true;
        world.overReason = "SWEPT DOWNSTREAM";
        events.push({ type: "splash", label: world.overReason });
        events.push({ type: "gameover", label: world.overReason });
        return events;
      }
    }
  }

  // Fell behind scrolling camera bottom edge
  if (world.row < world.camRow - 0.65) {
    world.over = true;
    world.overReason = "CAUGHT BY CHASE CAMERA";
    events.push({ type: "gameover", label: world.overReason });
  }

  return events;
}
