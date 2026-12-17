export const SIEGE_W = 680;
export const SIEGE_H = 440;
export const SIEGE_GROUND_Y = SIEGE_H - 42;
export const SLING_ANCHOR_X = 116;
export const SLING_ANCHOR_Y = SIEGE_GROUND_Y - 72;
export const MAX_PULL_RADIUS = 84;

export type SiegeMaterial = "glass" | "timber" | "stone";
export type SiegeAmmoType = "iron" | "split" | "blast";

export interface SiegeBlock {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  material: SiegeMaterial;
  hp: number;
  maxHp: number;
  settled: boolean;
}

export interface SiegeTarget {
  id: number;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  hp: number;
  alive: boolean;
}

export interface SiegeProjectile {
  id: number;
  type: SiegeAmmoType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  active: boolean;
  abilityUsed: boolean;
  isSubShard: boolean;
  trail: Array<{ x: number; y: number }>;
}

export interface SiegeShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface SiegeStageSpec {
  stage: number;
  name: string;
  ammo: SiegeAmmoType[];
  blocks: Array<{ x: number; y: number; w: number; h: number; material: SiegeMaterial }>;
  targets: Array<{ x: number; y: number; r?: number }>;
}

const MAT_HP: Record<SiegeMaterial, number> = {
  glass: 24,
  timber: 48,
  stone: 92,
};

const MAT_COLOR: Record<SiegeMaterial, string> = {
  glass: "#7dd3fc",
  timber: "#d97706",
  stone: "#94a3b8",
};

export const SIEGE_STAGES: SiegeStageSpec[] = [
  {
    stage: 1,
    name: "TIMBER GATE",
    ammo: ["iron", "iron", "split", "blast"],
    blocks: [
      { x: 430, y: SIEGE_GROUND_Y - 76, w: 18, h: 76, material: "timber" },
      { x: 520, y: SIEGE_GROUND_Y - 76, w: 18, h: 76, material: "timber" },
      { x: 422, y: SIEGE_GROUND_Y - 94, w: 124, h: 18, material: "timber" },
      { x: 454, y: SIEGE_GROUND_Y - 140, w: 16, h: 46, material: "glass" },
      { x: 500, y: SIEGE_GROUND_Y - 140, w: 16, h: 46, material: "glass" },
      { x: 448, y: SIEGE_GROUND_Y - 156, w: 74, h: 16, material: "timber" },
    ],
    targets: [
      { x: 484, y: SIEGE_GROUND_Y - 14 },
      { x: 484, y: SIEGE_GROUND_Y - 108 },
    ],
  },
  {
    stage: 2,
    name: "CRYSTAL CONSERVATORY",
    ammo: ["split", "split", "iron", "blast"],
    blocks: [
      { x: 404, y: SIEGE_GROUND_Y - 70, w: 16, h: 70, material: "glass" },
      { x: 472, y: SIEGE_GROUND_Y - 70, w: 16, h: 70, material: "timber" },
      { x: 540, y: SIEGE_GROUND_Y - 70, w: 16, h: 70, material: "glass" },
      { x: 398, y: SIEGE_GROUND_Y - 86, w: 164, h: 16, material: "timber" },
      { x: 432, y: SIEGE_GROUND_Y - 142, w: 16, h: 56, material: "glass" },
      { x: 512, y: SIEGE_GROUND_Y - 142, w: 16, h: 56, material: "glass" },
      { x: 426, y: SIEGE_GROUND_Y - 158, w: 108, h: 16, material: "glass" },
    ],
    targets: [
      { x: 444, y: SIEGE_GROUND_Y - 14 },
      { x: 514, y: SIEGE_GROUND_Y - 14 },
      { x: 480, y: SIEGE_GROUND_Y - 100 },
    ],
  },
  {
    stage: 3,
    name: "BASTION KEEP",
    ammo: ["blast", "iron", "split", "blast"],
    blocks: [
      { x: 392, y: SIEGE_GROUND_Y - 80, w: 22, h: 80, material: "stone" },
      { x: 480, y: SIEGE_GROUND_Y - 80, w: 22, h: 80, material: "stone" },
      { x: 386, y: SIEGE_GROUND_Y - 98, w: 122, h: 18, material: "timber" },
      { x: 546, y: SIEGE_GROUND_Y - 68, w: 18, h: 68, material: "timber" },
      { x: 604, y: SIEGE_GROUND_Y - 68, w: 18, h: 68, material: "timber" },
      { x: 540, y: SIEGE_GROUND_Y - 84, w: 88, h: 16, material: "glass" },
      { x: 418, y: SIEGE_GROUND_Y - 152, w: 16, h: 54, material: "timber" },
      { x: 468, y: SIEGE_GROUND_Y - 152, w: 16, h: 54, material: "timber" },
      { x: 412, y: SIEGE_GROUND_Y - 168, w: 78, h: 16, material: "stone" },
    ],
    targets: [
      { x: 446, y: SIEGE_GROUND_Y - 14 },
      { x: 451, y: SIEGE_GROUND_Y - 112 },
      { x: 584, y: SIEGE_GROUND_Y - 14 },
    ],
  },
  {
    stage: 4,
    name: "TWIN SPIRES",
    ammo: ["iron", "blast", "split", "blast"],
    blocks: [
      { x: 374, y: SIEGE_GROUND_Y - 76, w: 18, h: 76, material: "timber" },
      { x: 438, y: SIEGE_GROUND_Y - 76, w: 18, h: 76, material: "stone" },
      { x: 368, y: SIEGE_GROUND_Y - 92, w: 94, h: 16, material: "timber" },
      { x: 386, y: SIEGE_GROUND_Y - 148, w: 16, h: 56, material: "glass" },
      { x: 428, y: SIEGE_GROUND_Y - 148, w: 16, h: 56, material: "glass" },
      { x: 380, y: SIEGE_GROUND_Y - 164, w: 70, h: 16, material: "timber" },
      { x: 516, y: SIEGE_GROUND_Y - 82, w: 20, h: 82, material: "stone" },
      { x: 590, y: SIEGE_GROUND_Y - 82, w: 20, h: 82, material: "stone" },
      { x: 510, y: SIEGE_GROUND_Y - 98, w: 106, h: 16, material: "timber" },
      { x: 536, y: SIEGE_GROUND_Y - 150, w: 16, h: 52, material: "timber" },
      { x: 576, y: SIEGE_GROUND_Y - 150, w: 16, h: 52, material: "timber" },
      { x: 530, y: SIEGE_GROUND_Y - 166, w: 68, h: 16, material: "glass" },
    ],
    targets: [
      { x: 414, y: SIEGE_GROUND_Y - 14 },
      { x: 415, y: SIEGE_GROUND_Y - 106 },
      { x: 562, y: SIEGE_GROUND_Y - 14 },
      { x: 564, y: SIEGE_GROUND_Y - 112 },
    ],
  },
  {
    stage: 5,
    name: "IRON CITADEL",
    ammo: ["blast", "split", "iron", "blast", "iron"],
    blocks: [
      { x: 386, y: SIEGE_GROUND_Y - 82, w: 22, h: 82, material: "stone" },
      { x: 472, y: SIEGE_GROUND_Y - 82, w: 22, h: 82, material: "stone" },
      { x: 560, y: SIEGE_GROUND_Y - 82, w: 22, h: 82, material: "stone" },
      { x: 380, y: SIEGE_GROUND_Y - 100, w: 208, h: 18, material: "stone" },
      { x: 416, y: SIEGE_GROUND_Y - 160, w: 18, h: 60, material: "timber" },
      { x: 476, y: SIEGE_GROUND_Y - 160, w: 18, h: 60, material: "glass" },
      { x: 536, y: SIEGE_GROUND_Y - 160, w: 18, h: 60, material: "timber" },
      { x: 410, y: SIEGE_GROUND_Y - 178, w: 150, h: 18, material: "timber" },
      { x: 452, y: SIEGE_GROUND_Y - 224, w: 16, h: 46, material: "glass" },
      { x: 504, y: SIEGE_GROUND_Y - 224, w: 16, h: 46, material: "glass" },
      { x: 446, y: SIEGE_GROUND_Y - 240, w: 80, h: 16, material: "stone" },
    ],
    targets: [
      { x: 438, y: SIEGE_GROUND_Y - 14 },
      { x: 526, y: SIEGE_GROUND_Y - 14 },
      { x: 454, y: SIEGE_GROUND_Y - 114 },
      { x: 514, y: SIEGE_GROUND_Y - 114 },
      { x: 486, y: SIEGE_GROUND_Y - 192 },
    ],
  },
];

export interface SiegeState {
  stageIndex: number;
  stageName: string;
  phase: "aiming" | "flight" | "settling" | "stageClear" | "failed" | "victory";
  ammoQueue: SiegeAmmoType[];
  projectiles: SiegeProjectile[];
  blocks: SiegeBlock[];
  targets: SiegeTarget[];
  shards: SiegeShard[];
  score: number;
  stageScore: number;
  settleTimer: number;
  nextId: number;
}

export function createSiegeStage(stageIndex: number, cumulativeScore = 0): SiegeState {
  const clampedIdx = Math.max(0, Math.min(SIEGE_STAGES.length - 1, stageIndex));
  const spec = SIEGE_STAGES[clampedIdx];
  let nextId = 1;
  return {
    stageIndex: clampedIdx,
    stageName: spec.name,
    phase: "aiming",
    ammoQueue: [...spec.ammo],
    projectiles: [],
    blocks: spec.blocks.map((b) => ({
      id: nextId++,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      vx: 0,
      vy: 0,
      material: b.material,
      hp: MAT_HP[b.material],
      maxHp: MAT_HP[b.material],
      settled: true,
    })),
    targets: spec.targets.map((t) => ({
      id: nextId++,
      x: t.x,
      y: t.y,
      r: t.r ?? 13,
      vx: 0,
      vy: 0,
      hp: 20,
      alive: true,
    })),
    shards: [],
    score: cumulativeScore,
    stageScore: 0,
    settleTimer: 0,
    nextId,
  };
}

export function computeLaunchVelocity(pullX: number, pullY: number): { vx: number; vy: number } {
  const dx = SLING_ANCHOR_X - pullX;
  const dy = SLING_ANCHOR_Y - pullY;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return { vx: 0, vy: 0 };
  const clamped = Math.min(MAX_PULL_RADIUS, dist);
  const scale = (clamped / MAX_PULL_RADIUS) * 860 / dist;
  return { vx: dx * scale, vy: dy * scale };
}

export function launchSiegeShot(state: SiegeState, pullX: number, pullY: number): boolean {
  if (state.phase !== "aiming" || state.ammoQueue.length === 0) return false;
  const { vx, vy } = computeLaunchVelocity(pullX, pullY);
  if (Math.hypot(vx, vy) < 95) return false;

  const ammo = state.ammoQueue.shift()!;
  state.projectiles = [
    {
      id: state.nextId++,
      type: ammo,
      x: SLING_ANCHOR_X,
      y: SLING_ANCHOR_Y,
      vx,
      vy,
      r: ammo === "iron" ? 13 : ammo === "blast" ? 12 : 10,
      active: true,
      abilityUsed: false,
      isSubShard: false,
      trail: [{ x: SLING_ANCHOR_X, y: SLING_ANCHOR_Y }],
    },
  ];
  state.phase = "flight";
  state.settleTimer = 0;
  return true;
}

function emitFractureShards(
  state: SiegeState,
  x: number,
  y: number,
  color: string,
  count: number
): void {
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + 0.35;
    const speed = 75 + ((i * 53) % 130);
    state.shards.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 60,
      size: 4 + (i % 3),
      color,
      life: 0.45,
      maxLife: 0.45,
    });
  }
  if (state.shards.length > 90) state.shards.splice(0, state.shards.length - 90);
}

export function triggerProjectileAbility(state: SiegeState): "split" | "blast" | null {
  if (state.phase !== "flight") return null;
  const primary = state.projectiles.find((p) => p.active && !p.abilityUsed && !p.isSubShard);
  if (!primary) return null;

  if (primary.type === "split") {
    primary.abilityUsed = true;
    const speed = Math.hypot(primary.vx, primary.vy);
    const baseAngle = Math.atan2(primary.vy, primary.vx);
    for (const offset of [-0.24, 0.24]) {
      const a = baseAngle + offset;
      state.projectiles.push({
        id: state.nextId++,
        type: "split",
        x: primary.x,
        y: primary.y,
        vx: Math.cos(a) * speed * 1.05,
        vy: Math.sin(a) * speed * 1.05,
        r: 8,
        active: true,
        abilityUsed: true,
        isSubShard: true,
        trail: [{ x: primary.x, y: primary.y }],
      });
    }
    emitFractureShards(state, primary.x, primary.y, "#38bdf8", 8);
    return "split";
  }

  if (primary.type === "blast") {
    primary.abilityUsed = true;
    primary.active = false;
    const blastR = 112;
    for (let i = state.blocks.length - 1; i >= 0; i--) {
      const b = state.blocks[i];
      const cx = b.x + b.w * 0.5;
      const cy = b.y + b.h * 0.5;
      const dist = Math.hypot(cx - primary.x, cy - primary.y);
      if (dist <= blastR) {
        const falloff = 1 - dist / blastR;
        const dmg = 115 * falloff;
        b.hp -= dmg;
        b.settled = false;
        const nx = (cx - primary.x) / Math.max(10, dist);
        const ny = (cy - primary.y) / Math.max(10, dist);
        b.vx += nx * 240 * falloff;
        b.vy += ny * 210 * falloff - 70;
      }
    }
    for (const t of state.targets) {
      if (!t.alive) continue;
      const dist = Math.hypot(t.x - primary.x, t.y - primary.y);
      if (dist <= blastR) {
        t.hp -= 120 * (1 - dist / blastR);
        if (t.hp <= 0) {
          t.alive = false;
          state.score += 400;
          state.stageScore += 400;
          emitFractureShards(state, t.x, t.y, "#fb7185", 10);
        }
      }
    }
    emitFractureShards(state, primary.x, primary.y, "#f5c451", 16);
    return "blast";
  }

  return null;
}

export interface SiegeStepEvents {
  blockBroken: boolean;
  targetEliminated: boolean;
  impact: boolean;
  stageCleared: boolean;
  stageFailed: boolean;
}

export function stepSiegeWorld(state: SiegeState, dt: number): SiegeStepEvents {
  const events: SiegeStepEvents = {
    blockBroken: false,
    targetEliminated: false,
    impact: false,
    stageCleared: false,
    stageFailed: false,
  };

  const clampedDt = Math.min(0.035, Math.max(0.001, dt));
  const gravity = 640;

  // Shards animation
  for (let i = state.shards.length - 1; i >= 0; i--) {
    const sh = state.shards[i];
    sh.vy += gravity * 0.7 * clampedDt;
    sh.x += sh.vx * clampedDt;
    sh.y += sh.vy * clampedDt;
    sh.life -= clampedDt;
    if (sh.life <= 0) state.shards.splice(i, 1);
  }

  if (state.phase !== "flight" && state.phase !== "settling") {
    return events;
  }

  // Step projectiles
  for (const p of state.projectiles) {
    if (!p.active) continue;
    p.vy += gravity * clampedDt;
    p.x += p.vx * clampedDt;
    p.y += p.vy * clampedDt;

    const last = p.trail[p.trail.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 10) {
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > 26) p.trail.shift();
    }

    if (p.y + p.r >= SIEGE_GROUND_Y) {
      p.y = SIEGE_GROUND_Y - p.r;
      p.vy = -p.vy * 0.42;
      p.vx *= 0.76;
      if (Math.hypot(p.vx, p.vy) < 42) p.active = false;
    }

    if (p.x > SIEGE_W + 60 || p.x < -60) {
      p.active = false;
      continue;
    }

    // Collide with targets
    for (const t of state.targets) {
      if (!t.alive) continue;
      if (Math.hypot(p.x - t.x, p.y - t.y) <= p.r + t.r) {
        t.alive = false;
        state.score += 400;
        state.stageScore += 400;
        events.targetEliminated = true;
        emitFractureShards(state, t.x, t.y, "#fb7185", 10);
      }
    }

    // Collide with blocks
    for (let bi = state.blocks.length - 1; bi >= 0; bi--) {
      const b = state.blocks[bi];
      const closestX = Math.max(b.x, Math.min(b.x + b.w, p.x));
      const closestY = Math.max(b.y, Math.min(b.y + b.h, p.y));
      const dx = p.x - closestX;
      const dy = p.y - closestY;
      const dist = Math.hypot(dx, dy);

      if (dist <= p.r) {
        events.impact = true;
        const speed = Math.hypot(p.vx, p.vy);
        const mult =
          p.type === "iron" && b.material === "stone"
            ? 1.55
            : p.type === "split" && b.material === "glass"
              ? 2.2
              : 1.0;
        const damage = Math.max(12, speed * 0.145 * mult);
        b.hp -= damage;
        b.settled = false;
        b.vx += p.vx * 0.34;
        b.vy += p.vy * 0.24;

        if (b.hp <= 0) {
          emitFractureShards(state, b.x + b.w * 0.5, b.y + b.h * 0.5, MAT_COLOR[b.material], 8);
          state.blocks.splice(bi, 1);
          state.score += 120;
          state.stageScore += 120;
          events.blockBroken = true;
          p.vx *= 0.82;
          p.vy *= 0.82;
        } else {
          // Elastic bounce response
          if (Math.abs(dx) > Math.abs(dy)) {
            p.vx = -p.vx * 0.45;
            p.x += dx >= 0 ? p.r - dist + 1 : -(p.r - dist + 1);
          } else {
            p.vy = -p.vy * 0.45;
            p.y += dy >= 0 ? p.r - dist + 1 : -(p.r - dist + 1);
          }
          p.vx *= 0.8;
        }
      }
    }
  }

  // Collapse & settle remaining structural blocks cleanly
  // Sort bottom-to-top so resting shelves support blocks above them in the same tick
  const sortedBlocks = [...state.blocks].sort((a, b) => b.y + b.h - (a.y + a.h));
  let anythingMoving = state.projectiles.some((p) => p.active);

  for (const b of sortedBlocks) {
    if (b.hp <= 0) continue;
    b.vy += gravity * 0.85 * clampedDt;
    b.x += b.vx * clampedDt;
    b.y += b.vy * clampedDt;
    b.vx *= 0.88;

    let supported = false;
    if (b.y + b.h >= SIEGE_GROUND_Y) {
      if (b.vy > 190) {
        b.hp -= (b.vy - 170) * 0.14;
      }
      b.y = SIEGE_GROUND_Y - b.h;
      b.vy = 0;
      supported = true;
    } else {
      for (const other of state.blocks) {
        if (other.id === b.id || other.hp <= 0) continue;
        const xOverlap = Math.min(b.x + b.w, other.x + other.w) - Math.max(b.x, other.x);
        if (xOverlap > 6 && b.y + b.h >= other.y && b.y + b.h <= other.y + 18 && b.vy >= 0) {
          if (b.vy > 190) {
            b.hp -= (b.vy - 170) * 0.14;
          }
          b.y = other.y - b.h;
          b.vy = 0;
          supported = true;
          break;
        }
      }
    }

    if (supported && Math.hypot(b.vx, b.vy) < 18) {
      b.vx = 0;
      b.settled = true;
    } else {
      anythingMoving = true;
    }
  }

  // Prune any blocks destroyed by toppling impacts and damage targets crushed underneath
  for (let i = state.blocks.length - 1; i >= 0; i--) {
    const b = state.blocks[i];
    if (b.hp <= 0) {
      emitFractureShards(state, b.x + b.w * 0.5, b.y + b.h * 0.5, MAT_COLOR[b.material], 8);
      state.blocks.splice(i, 1);
      state.score += 120;
      state.stageScore += 120;
      events.blockBroken = true;
      continue;
    }
    for (const t of state.targets) {
      if (!t.alive) continue;
      const inX = t.x > b.x - t.r * 0.6 && t.x < b.x + b.w + t.r * 0.6;
      const inY = t.y + t.r > b.y + b.h - 4 && t.y - t.r < b.y + b.h + 10;
      if (inX && inY && Math.hypot(b.vx, b.vy) > 65) {
        t.alive = false;
        state.score += 400;
        state.stageScore += 400;
        events.targetEliminated = true;
        emitFractureShards(state, t.x, t.y, "#fb7185", 10);
      }
    }
  }

  // Check win/loss resolution once bodies settle
  const aliveTargets = state.targets.filter((t) => t.alive).length;
  if (aliveTargets === 0) {
    const unusedBonus = state.ammoQueue.length * 500;
    state.score += unusedBonus;
    state.stageScore += unusedBonus;
    state.phase = state.stageIndex >= SIEGE_STAGES.length - 1 ? "victory" : "stageClear";
    events.stageCleared = true;
    return events;
  }

  if (!anythingMoving) {
    state.settleTimer += clampedDt;
    if (state.settleTimer >= 0.35) {
      if (state.ammoQueue.length > 0) {
        state.phase = "aiming";
      } else {
        state.phase = "failed";
        events.stageFailed = true;
      }
    }
  } else {
    state.settleTimer = 0;
  }

  return events;
}
