export const SLICE_W = 640;
export const SLICE_H = 440;
export const SLICE_GRAVITY = 420;
export const SLICE_MIN_SPEED = 65;
export const SLICE_MIN_SEG_DIST = 1.0;

export type SliceMode = "classic" | "blitz";

export type SliceTargetKind =
  | "citrus"
  | "melon"
  | "berry"
  | "kiwi"
  | "ice"
  | "frenzy"
  | "dragon"
  | "bomb";

export interface SliceTarget {
  id: number;
  kind: SliceTargetKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  omega: number;
  sliced: boolean;
  missed: boolean;
  /** Dragon multi-slice remaining hits */
  multiHits: number;
  multiUntil: number;
  rindColor: string;
  pulpColor: string;
  seedColor: string;
  points: number;
}

export interface SliceHalf {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  omega: number;
  sliceAngle: number;
  side: -1 | 1;
  rindColor: string;
  pulpColor: string;
  seedColor: string;
  life: number;
  maxLife: number;
}

export interface SliceSplatter {
  x: number;
  y: number;
  r: number;
  color: string;
  alpha: number;
  dots: Array<{ dx: number; dy: number; r: number }>;
}

export interface SliceParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface SlicePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface SliceEvent {
  type: "slice" | "crit" | "combo" | "bomb" | "miss" | "powerup" | "gameover";
  x: number;
  y: number;
  value?: number;
  label?: string;
}

export interface SliceWorld {
  mode: SliceMode;
  difficulty: "casual" | "tactical" | "ruthless";
  score: number;
  lives: number;
  maxLives: number;
  wave: number;
  timeSec: number;
  timeLeftSec: number;
  nextWaveAt: number;
  nextFrenzySpawnAt: number;
  freezeUntil: number;
  frenzyUntil: number;
  hitStopSec: number;
  flashAlpha: number;
  flashColor: string;
  comboCount: number;
  comboWindowUntil: number;
  comboSumX: number;
  comboSumY: number;
  bestCombo: number;
  slicedTotal: number;
  over: boolean;
  overReason: string;
  nextId: number;
  targets: SliceTarget[];
  halves: SliceHalf[];
  splatters: SliceSplatter[];
  particles: SliceParticle[];
  popups: SlicePopup[];
}

interface TargetVisual {
  r: number;
  rind: string;
  pulp: string;
  seed: string;
  points: number;
}

const TARGET_VISUALS: Record<SliceTargetKind, TargetVisual> = {
  melon: { r: 34, rind: "#10b981", pulp: "#f43f5e", seed: "#171717", points: 10 },
  citrus: { r: 29, rind: "#f59e0b", pulp: "#facc15", seed: "#fef9c3", points: 10 },
  berry: { r: 26, rind: "#fb7185", pulp: "#e11d48", seed: "#fda4af", points: 12 },
  kiwi: { r: 28, rind: "#a16207", pulp: "#4ade80", seed: "#09090b", points: 12 },
  ice: { r: 30, rind: "#38bdf8", pulp: "#bae6fd", seed: "#0284c7", points: 15 },
  frenzy: { r: 30, rind: "#f5c451", pulp: "#fef08a", seed: "#b45309", points: 15 },
  dragon: { r: 33, rind: "#ec4899", pulp: "#fdf2f8", seed: "#18181b", points: 15 },
  bomb: { r: 23, rind: "#52525b", pulp: "#18181b", seed: "#f43f5e", points: 0 },
};

export function createSliceWorld(
  mode: SliceMode = "classic",
  difficulty: "casual" | "tactical" | "ruthless" = "tactical",
): SliceWorld {
  return {
    mode,
    difficulty,
    score: 0,
    lives: mode === "classic" ? 3 : 99,
    maxLives: 3,
    wave: 0,
    timeSec: 0,
    timeLeftSec: mode === "blitz" ? 60 : 0,
    nextWaveAt: 0.45,
    nextFrenzySpawnAt: 0,
    freezeUntil: 0,
    frenzyUntil: 0,
    hitStopSec: 0,
    flashAlpha: 0,
    flashColor: "#fef9c3",
    comboCount: 0,
    comboWindowUntil: 0,
    comboSumX: 0,
    comboSumY: 0,
    bestCombo: 0,
    slicedTotal: 0,
    over: false,
    overReason: "",
    nextId: 1,
    targets: [],
    halves: [],
    splatters: [],
    particles: [],
    popups: [],
  };
}

/**
 * Exact distance-squared from circle center (cx, cy) to line segment (x1, y1)-(x2, y2).
 * Prevents fast pointer swipes from tunneling past small fruit targets on 60Hz touch screens.
 */
export function pointToSegmentDistSq(
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) {
    const ox = cx - x1;
    const oy = cy - y1;
    return ox * ox + oy * oy;
  }
  const t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / lenSq));
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  const ex = cx - qx;
  const ey = cy - qy;
  return ex * ex + ey * ey;
}

function makeTarget(
  world: SliceWorld,
  kind: SliceTargetKind,
  x0: number,
  y0: number,
  apexX: number,
  apexY: number,
  rng: () => number,
): SliceTarget {
  const vis = TARGET_VISUALS[kind];
  const rise = Math.max(110, y0 - apexY);
  const vy = -Math.sqrt(2 * SLICE_GRAVITY * rise);
  const tApex = Math.max(0.35, -vy / SLICE_GRAVITY);
  const vx = (apexX - x0) / tApex;
  return {
    id: world.nextId++,
    kind,
    x: x0,
    y: y0,
    vx,
    vy,
    r: vis.r,
    rot: rng() * Math.PI * 2,
    omega: (rng() < 0.5 ? -1 : 1) * (1.4 + rng() * 2.2),
    sliced: false,
    missed: false,
    multiHits: kind === "dragon" ? 8 : 1,
    multiUntil: 0,
    rindColor: vis.rind,
    pulpColor: vis.pulp,
    seedColor: vis.seed,
    points: vis.points,
  };
}

function pickFruitKind(world: SliceWorld, rng: () => number): SliceTargetKind {
  const r = rng();
  if (world.wave >= 3 && r < 0.065) return "ice";
  if (world.wave >= 4 && r < 0.12) return "frenzy";
  if (world.wave >= 5 && r < 0.165) return "dragon";
  const base: SliceTargetKind[] = ["melon", "citrus", "berry", "kiwi"];
  return base[Math.floor(rng() * base.length)];
}

export function spawnSliceWave(world: SliceWorld, rng: () => number): void {
  world.wave += 1;
  const diffBias = world.difficulty === "casual" ? 0 : world.difficulty === "tactical" ? 0 : 1;

  // Welcoming rhythmic wave curve: Wave 1 = 1 fruit, Wave 2 = 2, scaling cleanly up to 5 max
  let count: number;
  if (world.wave === 1) count = 1;
  else if (world.wave === 2) count = 2;
  else if (world.wave <= 4) count = 2 + (rng() < 0.5 ? 1 : 0);
  else {
    const minCount = Math.min(3, 2 + Math.floor(world.wave / 8));
    const maxCount = Math.min(5, 3 + diffBias + Math.floor(world.wave / 6));
    count = minCount + Math.floor(rng() * (maxCount - minCount + 1));
  }

  // Zero bombs on waves 1-2 so players settle into the slicing rhythm first
  const bombProb =
    world.wave < 3 || world.timeSec < world.frenzyUntil
      ? 0
      : world.mode === "classic"
        ? Math.min(0.2, 0.08 + (world.wave - 2) * 0.014 + diffBias * 0.03)
        : 0.09;
  const maxBombs = world.wave >= 8 ? 2 : 1;

  const fruitApexes: Array<{ x: number; y: number }> = [];
  const kinds: SliceTargetKind[] = [];
  let bombCount = 0;

  for (let i = 0; i < count; i++) {
    const wantBomb = i > 0 && bombCount < maxBombs && rng() < bombProb;
    if (wantBomb) {
      kinds.push("bomb");
      bombCount += 1;
    } else {
      kinds.push(pickFruitKind(world, rng));
    }
  }
  // Guarantee at least one non-bomb target in every wave
  if (kinds.length > 0 && bombCount >= kinds.length) {
    kinds[0] = "melon";
  }

  // Spread horizontal launch slots cleanly across the arena so fruits never pile into an unreadable clump
  const slotStep = (SLICE_W * 0.68) / Math.max(1, kinds.length);
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const vis = TARGET_VISUALS[kind];
    const slotCenter = SLICE_W * 0.16 + slotStep * (i + 0.5);
    let x0 = Math.max(SLICE_W * 0.14, Math.min(SLICE_W * 0.86, slotCenter + (rng() - 0.5) * 65));
    let apexX = Math.max(SLICE_W * 0.18, Math.min(SLICE_W * 0.82, slotCenter + (rng() - 0.5) * 90));
    let apexY = SLICE_H * (0.16 + rng() * 0.22);

    if (kind === "bomb" && fruitApexes.length > 0) {
      // Enforce >= 105px separation from simultaneous fruit apexes so players aren't forced into impossible hits
      for (let tries = 0; tries < 12; tries++) {
        const farEnough = fruitApexes.every((p) => Math.hypot(p.x - apexX, p.y - apexY) >= 105);
        if (farEnough) break;
        apexX = SLICE_W * (0.14 + rng() * 0.72);
        apexY = SLICE_H * (0.18 + rng() * 0.22);
      }
      x0 = Math.max(SLICE_W * 0.12, Math.min(SLICE_W * 0.88, apexX + (rng() - 0.5) * 110));
    } else if (kind !== "bomb") {
      fruitApexes.push({ x: apexX, y: apexY });
    }

    world.targets.push(makeTarget(world, kind, x0, SLICE_H + vis.r + 6, apexX, apexY, rng));
  }

  world.nextWaveAt = world.timeSec + 0.7;
}

function spawnFrenzySideTarget(world: SliceWorld, rng: () => number): void {
  const fromLeft = rng() < 0.5;
  const kind: SliceTargetKind = (["melon", "citrus", "berry", "kiwi"] as const)[Math.floor(rng() * 4)];
  const vis = TARGET_VISUALS[kind];
  const x0 = fromLeft ? -vis.r : SLICE_W + vis.r;
  const y0 = SLICE_H * (0.58 + rng() * 0.24);
  const apexX = SLICE_W * (fromLeft ? 0.45 + rng() * 0.28 : 0.27 + rng() * 0.28);
  const apexY = SLICE_H * (0.16 + rng() * 0.24);
  world.targets.push(makeTarget(world, kind, x0, y0, apexX, apexY, rng));
}

function pushSplatter(world: SliceWorld, x: number, y: number, color: string, rng: () => number): void {
  const dots = Array.from({ length: 6 }, () => {
    const a = rng() * Math.PI * 2;
    const d = 10 + rng() * 24;
    return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, r: 2 + rng() * 4.5 };
  });
  world.splatters.push({ x, y, r: 10 + rng() * 8, color, alpha: 0.24, dots });
  if (world.splatters.length > 18) world.splatters.shift();
}

function pushParticles(
  world: SliceWorld,
  x: number,
  y: number,
  color: string,
  count: number,
  rng: () => number,
): void {
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const spd = 95 + rng() * 260;
    world.particles.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 60,
      r: 2 + rng() * 3.2,
      color,
      life: 0,
      maxLife: 0.35 + rng() * 0.35,
    });
    if (world.particles.length > 96) world.particles.shift();
  }
}

function pushPopup(world: SliceWorld, x: number, y: number, text: string, color: string): void {
  world.popups.push({
    x: Math.max(48, Math.min(SLICE_W - 48, x)),
    y: Math.max(36, Math.min(SLICE_H - 36, y)),
    text,
    color,
    life: 0,
    maxLife: 0.9,
  });
  if (world.popups.length > 16) world.popups.shift();
}

export function applyBladeSegment(
  world: SliceWorld,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  speed: number,
  rng: () => number,
): SliceEvent[] {
  if (world.over) return [];
  const segDist = Math.hypot(x2 - x1, y2 - y1);
  if (segDist < SLICE_MIN_SEG_DIST || speed < SLICE_MIN_SPEED) return [];

  const events: SliceEvent[] = [];
  const cutAngle = Math.atan2(y2 - y1, x2 - x1);
  const nx = -Math.sin(cutAngle);
  const ny = Math.cos(cutAngle);
  const scoreMult = world.timeSec < world.frenzyUntil ? 2 : 1;

  for (const t of world.targets) {
    if (t.sliced) continue;
    // Forgiving 1.24r hitbox for fruit, strict 0.74r hurtbox for bombs
    const hitR = t.kind === "bomb" ? t.r * 0.74 : t.r * 1.24;
    const distSq = pointToSegmentDistSq(t.x, t.y, x1, y1, x2, y2);
    if (distSq > hitR * hitR) continue;

    if (t.kind === "bomb") {
      t.sliced = true;
      world.flashAlpha = 0.72;
      world.flashColor = "#f43f5e";
      world.comboCount = 0;
      pushParticles(world, t.x, t.y, "#f43f5e", 22, rng);
      pushParticles(world, t.x, t.y, "#fef08a", 12, rng);
      if (world.mode === "classic") {
        world.hitStopSec = 0.09;
        world.over = true;
        world.overReason = "IRON MINE DETONATED";
        pushPopup(world, t.x, t.y, "MINE DETONATED!", "#f43f5e");
        events.push({ type: "bomb", x: t.x, y: t.y });
        events.push({ type: "gameover", x: t.x, y: t.y, value: world.score });
        return events;
      } else {
        world.hitStopSec = 0.06;
        world.score = Math.max(0, world.score - 25);
        pushPopup(world, t.x, t.y, "-25 MINE!", "#f43f5e");
        events.push({ type: "bomb", x: t.x, y: t.y, value: -25 });
        continue;
      }
    }

    // Dragon multi-slice target slows time briefly and lets player land repeated rapid slices
    if (t.kind === "dragon" && t.multiHits > 1) {
      if (t.multiUntil === 0) {
        t.multiUntil = world.timeSec + 1.45;
      }
      t.multiHits -= 1;
      t.vx *= 0.25;
      t.vy = Math.min(t.vy * 0.2, -30);
      const pts = 12 * scoreMult;
      world.score += pts;
      world.slicedTotal += 1;
      pushParticles(world, t.x, t.y, "#ec4899", 8, rng);
      pushPopup(world, t.x, t.y - 12, `DRAGON +${pts}`, "#f472b6");
      events.push({ type: "slice", x: t.x, y: t.y, value: pts });
      if (t.multiHits > 1) continue;
    }

    t.sliced = true;
    world.slicedTotal += 1;

    const isCrit = Math.sqrt(distSq) <= t.r * 0.22;
    const basePts = (t.points + (isCrit ? 10 : 0)) * scoreMult;
    world.score += basePts;

    // Power-ups
    if (t.kind === "ice") {
      world.freezeUntil = Math.max(world.freezeUntil, world.timeSec) + 5.0;
      world.flashAlpha = 0.28;
      world.flashColor = "#38bdf8";
      pushPopup(world, t.x, t.y - 14, "FREEZE 5s", "#38bdf8");
      events.push({ type: "powerup", x: t.x, y: t.y, label: "FREEZE" });
    } else if (t.kind === "frenzy") {
      world.frenzyUntil = Math.max(world.frenzyUntil, world.timeSec) + 6.0;
      world.nextFrenzySpawnAt = world.timeSec + 0.15;
      world.flashAlpha = 0.28;
      world.flashColor = "#f5c451";
      pushPopup(world, t.x, t.y - 14, "FRENZY 2×!", "#f5c451");
      events.push({ type: "powerup", x: t.x, y: t.y, label: "FRENZY 2×" });
    } else if (isCrit) {
      pushPopup(world, t.x, t.y - 10, `CRIT +${basePts}`, "#fef08a");
      events.push({ type: "crit", x: t.x, y: t.y, value: basePts });
    } else {
      events.push({ type: "slice", x: t.x, y: t.y, value: basePts });
    }

    // Combo accumulation across 150ms sweep window
    if (world.timeSec <= world.comboWindowUntil) {
      world.comboCount += 1;
      world.comboSumX += t.x;
      world.comboSumY += t.y;
    } else {
      world.comboCount = 1;
      world.comboSumX = t.x;
      world.comboSumY = t.y;
    }
    world.comboWindowUntil = world.timeSec + 0.16;

    // True-angle bisection into 2 halves + ink splatter + sparks
    for (const side of [-1, 1] as const) {
      world.halves.push({
        x: t.x + nx * side * 4,
        y: t.y + ny * side * 4,
        vx: t.vx + nx * side * 98,
        vy: t.vy + ny * side * 98 - 25,
        r: t.r,
        rot: cutAngle,
        omega: t.omega + side * (4.2 + rng() * 1.6),
        sliceAngle: cutAngle,
        side,
        rindColor: t.rindColor,
        pulpColor: t.pulpColor,
        seedColor: t.seedColor,
        life: 0,
        maxLife: 1.25,
      });
    }
    pushSplatter(world, t.x, t.y, t.pulpColor, rng);
    pushParticles(world, t.x, t.y, t.pulpColor, 14, rng);
  }

  return events;
}

export function stepSliceWorld(
  world: SliceWorld,
  dt: number,
  rng: () => number,
): SliceEvent[] {
  if (world.over || dt <= 0) return [];
  const events: SliceEvent[] = [];

  if (world.flashAlpha > 0) {
    world.flashAlpha = Math.max(0, world.flashAlpha - dt * 2.4);
  }

  // Hit-stop freeze frames keep dramatic impact while halting physics cleanly
  if (world.hitStopSec > 0) {
    world.hitStopSec = Math.max(0, world.hitStopSec - dt);
    return events;
  }

  const frozen = world.timeSec < world.freezeUntil;
  const timeScale = frozen ? 0.44 : 1.0;
  const effDt = dt * timeScale;
  world.timeSec += dt;

  // Flush completed 150ms combo window
  if (world.comboCount > 0 && world.timeSec > world.comboWindowUntil) {
    if (world.comboCount >= 3) {
      const k = world.comboCount;
      const bonus = k * 10 * (world.timeSec < world.frenzyUntil ? 2 : 1);
      world.score += bonus;
      world.bestCombo = Math.max(world.bestCombo, k);
      world.hitStopSec = 0.036;
      const cx = world.comboSumX / k;
      const cy = world.comboSumY / k;
      pushPopup(world, cx, cy - 18, `${k}× COMBO +${bonus}`, "#f5c451");
      events.push({ type: "combo", x: cx, y: cy, value: k, label: `${k}× SLICE COMBO` });
    }
    world.comboCount = 0;
  }

  // Blitz countdown (pauses gracefully during Freeze)
  if (world.mode === "blitz") {
    if (!frozen) {
      world.timeLeftSec = Math.max(0, world.timeLeftSec - dt);
    }
    if (world.timeLeftSec <= 0) {
      world.over = true;
      world.overReason = "60s BLITZ COMPLETE";
      events.push({ type: "gameover", x: SLICE_W / 2, y: SLICE_H / 2, value: world.score });
      return events;
    }
  }

  // Wait until current wave clears + crisp breather so waves NEVER flood over each other!
  if (world.targets.length === 0 && world.timeSec >= world.nextWaveAt) {
    spawnSliceWave(world, rng);
  } else if (world.targets.length > 0) {
    const breather = Math.max(0.45, 0.75 - world.wave * 0.015);
    world.nextWaveAt = Math.max(world.nextWaveAt, world.timeSec + breather);
  }
  if (world.timeSec < world.frenzyUntil && world.timeSec >= world.nextFrenzySpawnAt) {
    if (world.targets.length < 5) {
      spawnFrenzySideTarget(world, rng);
    }
    world.nextFrenzySpawnAt = world.timeSec + 0.55;
  }

  // Integrate active targets
  for (let i = world.targets.length - 1; i >= 0; i--) {
    const t = world.targets[i];
    if (t.sliced) {
      world.targets.splice(i, 1);
      continue;
    }
    const localScale = t.kind === "dragon" && t.multiUntil > world.timeSec ? 0.25 : 1;
    t.x += t.vx * effDt * localScale;
    t.y += t.vy * effDt * localScale;
    t.vy += SLICE_GRAVITY * effDt * localScale;
    t.rot += t.omega * effDt;

    if (t.vy > 0 && t.y > SLICE_H + t.r + 36) {
      if (t.kind !== "bomb" && !t.missed && world.mode === "classic" && world.timeSec >= world.frenzyUntil) {
        t.missed = true;
        world.lives = Math.max(0, world.lives - 1);
        pushPopup(world, Math.max(40, Math.min(SLICE_W - 40, t.x)), SLICE_H - 28, "MISS!", "#fb7185");
        events.push({ type: "miss", x: t.x, y: SLICE_H - 24 });
        if (world.lives <= 0) {
          world.over = true;
          world.overReason = "3 TARGETS DROPPED";
          events.push({ type: "gameover", x: SLICE_W / 2, y: SLICE_H / 2, value: world.score });
        }
      }
      world.targets.splice(i, 1);
    }
  }

  // Integrate bisected halves
  for (let i = world.halves.length - 1; i >= 0; i--) {
    const h = world.halves[i];
    h.life += dt;
    h.x += h.vx * effDt;
    h.y += h.vy * effDt;
    h.vy += SLICE_GRAVITY * effDt;
    h.rot += h.omega * effDt;
    if (h.life >= h.maxLife || h.y > SLICE_H + h.r + 60) {
      world.halves.splice(i, 1);
    }
  }

  // Integrate particles
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += SLICE_GRAVITY * 0.55 * dt;
    if (p.life >= p.maxLife) world.particles.splice(i, 1);
  }

  // Decay splatters & popups
  for (let i = world.splatters.length - 1; i >= 0; i--) {
    world.splatters[i].alpha -= dt * 0.055;
    if (world.splatters[i].alpha <= 0.01) world.splatters.splice(i, 1);
  }
  for (let i = world.popups.length - 1; i >= 0; i--) {
    const pop = world.popups[i];
    pop.life += dt;
    pop.y -= 36 * dt;
    if (pop.life >= pop.maxLife) world.popups.splice(i, 1);
  }

  return events;
}
