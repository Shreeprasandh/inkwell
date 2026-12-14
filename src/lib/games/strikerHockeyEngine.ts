export const HOCKEY_W = 480;
export const HOCKEY_H = 760;
export const MALLET_R = 30;
export const PUCK_R = 19;
export const GOAL_HALF_W = 86;
export const GOAL_LEFT = HOCKEY_W / 2 - GOAL_HALF_W; // 154
export const GOAL_RIGHT = HOCKEY_W / 2 + GOAL_HALF_W; // 326
export const HOCKEY_MAX_PUCK_SPEED = 1320;

export interface HockeyWorld {
  px: number;
  py: number;
  pvx: number;
  pvy: number;
  m0x: number;
  m0y: number;
  m0vx: number;
  m0vy: number;
  m1x: number;
  m1y: number;
  m1vx: number;
  m1vy: number;
  scores: [number, number];
  targetGoals: number;
  goalPauseSec: number;
  lastScorer: 0 | 1 | null;
  winnerIdx: 0 | 1 | null;
}

export interface HockeyStepEvents {
  paddleHit: boolean;
  wallHit: boolean;
  scoredBy: 0 | 1 | null;
  hitPan: number;
}

export function createInitialHockeyWorld(targetGoals = 7): HockeyWorld {
  return {
    px: HOCKEY_W / 2,
    py: HOCKEY_H / 2,
    pvx: 0,
    pvy: 0,
    m0x: HOCKEY_W / 2,
    m0y: HOCKEY_H - 96,
    m0vx: 0,
    m0vy: 0,
    m1x: HOCKEY_W / 2,
    m1y: 96,
    m1vx: 0,
    m1vy: 0,
    scores: [0, 1].map(() => 0) as [number, number],
    targetGoals,
    goalPauseSec: 0,
    lastScorer: null,
    winnerIdx: null,
  };
}

export function clampMalletTarget(
  seatIdx: 0 | 1,
  x: number,
  y: number,
): { x: number; y: number } {
  const cx = Math.max(MALLET_R + 4, Math.min(HOCKEY_W - MALLET_R - 4, x));
  const cy =
    seatIdx === 0
      ? Math.max(HOCKEY_H / 2 + MALLET_R + 2, Math.min(HOCKEY_H - MALLET_R - 4, y))
      : Math.max(MALLET_R + 4, Math.min(HOCKEY_H / 2 - MALLET_R - 2, y));
  return { x: cx, y: cy };
}

export function resetHockeyFaceoff(world: HockeyWorld, serveToIdx: 0 | 1): void {
  world.px = HOCKEY_W / 2;
  world.py = serveToIdx === 0 ? HOCKEY_H / 2 + 64 : HOCKEY_H / 2 - 64;
  world.pvx = 0;
  world.pvy = 0;
  world.m0x = HOCKEY_W / 2;
  world.m0y = HOCKEY_H - 96;
  world.m0vx = 0;
  world.m0vy = 0;
  world.m1x = HOCKEY_W / 2;
  world.m1y = 96;
  world.m1vx = 0;
  world.m1vy = 0;
}

function resolveMalletCollision(
  world: HockeyWorld,
  mx: number,
  my: number,
  mvx: number,
  mvy: number,
  ev: HockeyStepEvents,
): void {
  const dx = world.px - mx;
  const dy = world.py - my;
  const minD = MALLET_R + PUCK_R;
  const distSq = dx * dx + dy * dy;
  if (distSq >= minD * minD) return;

  const dist = Math.sqrt(distSq) || 0.001;
  const nx = dx / dist;
  const ny = dy / dist;

  // Separate puck cleanly outside mallet
  world.px = mx + nx * (minD + 0.5);
  world.py = my + ny * (minD + 0.5);

  const rvx = world.pvx - mvx;
  const rvy = world.pvy - mvy;
  const vn = rvx * nx + rvy * ny;

  if (vn < 0) {
    const restitution = 0.88;
    const j = -(1 + restitution) * vn;
    world.pvx += j * nx + mvx * 0.22;
    world.pvy += j * ny + mvy * 0.22;
  } else {
    world.pvx += nx * 180 + mvx * 0.3;
    world.pvy += ny * 180 + mvy * 0.3;
  }

  const spd = Math.hypot(world.pvx, world.pvy);
  if (spd > HOCKEY_MAX_PUCK_SPEED) {
    const s = HOCKEY_MAX_PUCK_SPEED / spd;
    world.pvx *= s;
    world.pvy *= s;
  }
  ev.paddleHit = true;
  ev.hitPan = (world.px / HOCKEY_W) * 2 - 1;
}

export function stepHockeyWorld(
  world: HockeyWorld,
  dt: number,
  target0: { x: number; y: number },
  target1: { x: number; y: number },
): HockeyStepEvents {
  const ev: HockeyStepEvents = { paddleHit: false, wallHit: false, scoredBy: null, hitPan: 0 };
  if (world.winnerIdx !== null) return ev;

  if (world.goalPauseSec > 0) {
    world.goalPauseSec = Math.max(0, world.goalPauseSec - dt);
    if (world.goalPauseSec === 0 && world.lastScorer !== null) {
      resetHockeyFaceoff(world, world.lastScorer === 0 ? 1 : 0);
      world.lastScorer = null;
    }
    return ev;
  }

  const substeps = 4;
  const sdt = dt / substeps;

  for (let s = 0; s < substeps; s++) {
    const c0 = clampMalletTarget(0, target0.x, target0.y);
    const c1 = clampMalletTarget(1, target1.x, target1.y);

    const maxStepMove = 1800 * sdt;
    const d0x = c0.x - world.m0x;
    const d0y = c0.y - world.m0y;
    const l0 = Math.hypot(d0x, d0y);
    const scale0 = l0 > maxStepMove ? maxStepMove / l0 : 1;
    world.m0vx = (d0x * scale0) / sdt;
    world.m0vy = (d0y * scale0) / sdt;
    world.m0x += d0x * scale0;
    world.m0y += d0y * scale0;

    const d1x = c1.x - world.m1x;
    const d1y = c1.y - world.m1y;
    const l1 = Math.hypot(d1x, d1y);
    const scale1 = l1 > maxStepMove ? maxStepMove / l1 : 1;
    world.m1vx = (d1x * scale1) / sdt;
    world.m1vy = (d1y * scale1) / sdt;
    world.m1x += d1x * scale1;
    world.m1y += d1y * scale1;

    // Air cushion drag + integrate puck
    const drag = Math.max(0, 1 - 0.24 * sdt);
    world.pvx *= drag;
    world.pvy *= drag;
    world.px += world.pvx * sdt;
    world.py += world.pvy * sdt;

    // Left / right side walls
    if (world.px < PUCK_R) {
      world.px = PUCK_R;
      world.pvx = Math.abs(world.pvx) * 0.9;
      ev.wallHit = true;
      ev.hitPan = -0.9;
    } else if (world.px > HOCKEY_W - PUCK_R) {
      world.px = HOCKEY_W - PUCK_R;
      world.pvx = -Math.abs(world.pvx) * 0.9;
      ev.wallHit = true;
      ev.hitPan = 0.9;
    }

    const inGoalX = world.px > GOAL_LEFT + PUCK_R * 0.35 && world.px < GOAL_RIGHT - PUCK_R * 0.35;

    // Top goal (y <= -PUCK_R * 0.4) -> Seat 0 (Bottom) scores!
    if (world.py < PUCK_R) {
      if (inGoalX) {
        if (world.py <= -PUCK_R * 0.35) {
          world.scores[0] += 1;
          world.lastScorer = 0;
          world.goalPauseSec = 0.95;
          ev.scoredBy = 0;
          if (world.scores[0] >= world.targetGoals) world.winnerIdx = 0;
          return ev;
        }
      } else {
        world.py = PUCK_R;
        world.pvy = Math.abs(world.pvy) * 0.9;
        ev.wallHit = true;
      }
    }

    // Bottom goal (y >= HOCKEY_H + PUCK_R * 0.35) -> Seat 1 (Top) scores!
    if (world.py > HOCKEY_H - PUCK_R) {
      if (inGoalX) {
        if (world.py >= HOCKEY_H + PUCK_R * 0.35) {
          world.scores[1] += 1;
          world.lastScorer = 1;
          world.goalPauseSec = 0.95;
          ev.scoredBy = 1;
          if (world.scores[1] >= world.targetGoals) world.winnerIdx = 1;
          return ev;
        }
      } else {
        world.py = HOCKEY_H - PUCK_R;
        world.pvy = -Math.abs(world.pvy) * 0.9;
        ev.wallHit = true;
      }
    }

    resolveMalletCollision(world, world.m0x, world.m0y, world.m0vx, world.m0vy, ev);
    resolveMalletCollision(world, world.m1x, world.m1y, world.m1vx, world.m1vy, ev);
  }

  return ev;
}

export function computeHockeyAiTarget(
  world: HockeyWorld,
  difficulty: "casual" | "tactical" | "ruthless",
): { x: number; y: number } {
  const speedCap = difficulty === "casual" ? 0.55 : difficulty === "tactical" ? 0.82 : 1.0;
  // Puck in AI's (top) half -> intercept & strike toward bottom goal
  if (world.py < HOCKEY_H / 2 - 8) {
    // Avoid hitting puck backwards if puck is behind mallet: sweep to side first!
    if (world.py < world.m1y - 10) {
      const sideX = world.px < HOCKEY_W / 2 ? world.px + 64 : world.px - 64;
      return {
        x: world.m1x + (sideX - world.m1x) * speedCap,
        y: Math.max(MALLET_R + 14, world.py - 32),
      };
    }
    const aimDx = HOCKEY_W / 2 - world.px;
    const aimLen = Math.hypot(aimDx, HOCKEY_H - world.py) || 1;
    const strikeX = world.px - (aimDx / aimLen) * (MALLET_R + PUCK_R - 4);
    const strikeY = world.py - ((HOCKEY_H - world.py) / aimLen) * (MALLET_R + PUCK_R - 4);
    return {
      x: world.m1x + (strikeX - world.m1x) * speedCap,
      y: world.m1y + (strikeY - world.m1y) * speedCap,
    };
  }

  // Defensive crease guard tracks predicted puck X
  const predX =
    world.pvy < -30
      ? Math.max(GOAL_LEFT + 12, Math.min(GOAL_RIGHT - 12, world.px + world.pvx * 0.2))
      : HOCKEY_W / 2 + (world.px - HOCKEY_W / 2) * 0.35;
  return {
    x: world.m1x + (predX - world.m1x) * speedCap,
    y: world.m1y + (96 - world.m1y) * speedCap,
  };
}
