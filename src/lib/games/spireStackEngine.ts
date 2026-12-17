/**
 * Pure deterministic Isometric Architectural Slab Slicer Engine for SPIRE STACK.
 * Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32 compatible.
 */
import type { Difficulty } from "@/lib/ai/types";

export const STACK_W = 460;
export const STACK_H = 620;
export const INIT_SLAB_SIZE = 172;
export const SLAB_THICKNESS = 22;
export const PERFECT_TOLERANCE = 4.8;

export interface StackSlab {
  level: number;
  x: number; // center world X
  z: number; // center world Z
  w: number; // size along X
  d: number; // size along Z
  hue: number;
}

export interface StackDebris {
  x: number;
  z: number;
  y: number; // vertical stack level units above base
  w: number;
  d: number;
  vx: number;
  vz: number;
  vy: number;
  rot: number;
  vRot: number;
  hue: number;
  alpha: number;
}

export interface PerfectPulse {
  x: number;
  z: number;
  w: number;
  d: number;
  level: number;
  life: number;
  maxLife: number;
}

export interface StackActiveMover {
  level: number;
  axis: "x" | "z";
  x: number;
  z: number;
  w: number;
  d: number;
  dir: -1 | 1;
  speed: number;
  hue: number;
}

export interface StackEvent {
  type: "place" | "perfect" | "widen" | "gameover";
  combo?: number;
  value?: number;
  label?: string;
}

export interface StackWorld {
  difficulty: Difficulty;
  timeSec: number;
  score: number;
  floor: number;
  combo: number;
  bestCombo: number;
  cameraLevel: number;
  slabs: StackSlab[];
  mover: StackActiveMover | null;
  debris: StackDebris[];
  pulses: PerfectPulse[];
  over: boolean;
  overReason: string;
}

export function hslFromLevel(level: number, offset = 0): number {
  return (34 + level * 11 + offset) % 360;
}

export function createStackWorld(difficulty: Difficulty, seedOffset = 0): StackWorld {
  const baseHue = hslFromLevel(0, seedOffset);
  const slabs: StackSlab[] = [
    { level: 0, x: 0, z: 0, w: INIT_SLAB_SIZE, d: INIT_SLAB_SIZE, hue: baseHue },
  ];

  const world: StackWorld = {
    difficulty,
    timeSec: 0,
    score: 0,
    floor: 0,
    combo: 0,
    bestCombo: 0,
    cameraLevel: 0,
    slabs,
    mover: null,
    debris: [],
    pulses: [],
    over: false,
    overReason: "",
  };

  spawnNextMover(world, seedOffset);
  return world;
}

function spawnNextMover(world: StackWorld, seedOffset = 0): void {
  const top = world.slabs[world.slabs.length - 1];
  const nextLevel = top.level + 1;
  const axis: "x" | "z" = nextLevel % 2 === 1 ? "x" : "z";
  const span = 215;
  const diffMult =
    world.difficulty === "casual" ? 0.85 : world.difficulty === "ruthless" ? 1.15 : 1.0;
  const speed = Math.min(355, (148 + nextLevel * 4.2) * diffMult);
  const startDir: -1 | 1 = nextLevel % 4 < 2 ? 1 : -1;

  world.mover = {
    level: nextLevel,
    axis,
    x: axis === "x" ? -startDir * span : top.x,
    z: axis === "z" ? -startDir * span : top.z,
    w: top.w,
    d: top.d,
    dir: startDir,
    speed,
    hue: hslFromLevel(nextLevel, seedOffset),
  };
}

export function dropStackSlab(world: StackWorld): StackEvent[] {
  if (world.over || !world.mover) return [];
  const events: StackEvent[] = [];
  const top = world.slabs[world.slabs.length - 1];
  const m = world.mover;

  const delta = m.axis === "x" ? m.x - top.x : m.z - top.z;
  const absDelta = Math.abs(delta);
  const size = m.axis === "x" ? m.w : m.d;

  // Completely missed the tower -> entire active slab tumbles!
  if (absDelta >= size) {
    world.debris.push({
      x: m.x,
      z: m.z,
      y: m.level,
      w: m.w,
      d: m.d,
      vx: m.axis === "x" ? Math.sign(delta || 1) * 55 : 0,
      vz: m.axis === "z" ? Math.sign(delta || 1) * 55 : 0,
      vy: 0,
      rot: 0,
      vRot: 3.5,
      hue: m.hue,
      alpha: 1,
    });
    world.mover = null;
    world.over = true;
    world.overReason = `MISSED TOWER AT FLOOR ${top.level}`;
    events.push({ type: "gameover", label: world.overReason });
    return events;
  }

  let nextX = m.x;
  let nextZ = m.z;
  let nextW = m.w;
  let nextD = m.d;

  if (absDelta <= PERFECT_TOLERANCE) {
    // Perfect lock-in!
    nextX = top.x;
    nextZ = top.z;
    world.combo += 1;
    world.bestCombo = Math.max(world.bestCombo, world.combo);

    // Every 5-streak widens the platform slightly (up to INIT_SLAB_SIZE)!
    let widened = false;
    if (world.combo >= 5 && world.combo % 5 === 0) {
      if (m.axis === "x" && nextW < INIT_SLAB_SIZE) {
        nextW = Math.min(INIT_SLAB_SIZE, nextW + 14);
        widened = true;
      } else if (m.axis === "z" && nextD < INIT_SLAB_SIZE) {
        nextD = Math.min(INIT_SLAB_SIZE, nextD + 14);
        widened = true;
      }
    }

    const pts = 25 + world.combo * 15;
    world.score += pts;
    world.pulses.push({
      x: nextX,
      z: nextZ,
      w: nextW,
      d: nextD,
      level: m.level,
      life: 0,
      maxLife: 0.48,
    });
    events.push({
      type: widened ? "widen" : "perfect",
      combo: world.combo,
      value: pts,
      label: widened ? `EXPAND ×${world.combo}! +${pts}` : `PERFECT ×${world.combo} +${pts}`,
    });
  } else {
    // Slice overhang cleanly into falling physical debris!
    world.combo = 0;
    const remain = size - absDelta;
    if (m.axis === "x") {
      nextW = remain;
      nextX = top.x + delta / 2;
      const cutX = delta > 0 ? nextX + remain / 2 + absDelta / 2 : nextX - remain / 2 - absDelta / 2;
      world.debris.push({
        x: cutX,
        z: m.z,
        y: m.level,
        w: absDelta,
        d: m.d,
        vx: Math.sign(delta) * 72,
        vz: 0,
        vy: -20,
        rot: 0,
        vRot: Math.sign(delta) * 3.8,
        hue: m.hue,
        alpha: 1,
      });
    } else {
      nextD = remain;
      nextZ = top.z + delta / 2;
      const cutZ = delta > 0 ? nextZ + remain / 2 + absDelta / 2 : nextZ - remain / 2 - absDelta / 2;
      world.debris.push({
        x: m.x,
        z: cutZ,
        y: m.level,
        w: m.w,
        d: absDelta,
        vx: 0,
        vz: Math.sign(delta) * 72,
        vy: -20,
        rot: 0,
        vRot: -Math.sign(delta) * 3.8,
        hue: m.hue,
        alpha: 1,
      });
    }

    world.score += 10;
    events.push({ type: "place", value: 10 });
  }

  world.floor = m.level;
  world.slabs.push({
    level: m.level,
    x: nextX,
    z: nextZ,
    w: nextW,
    d: nextD,
    hue: m.hue,
  });

  // Retain last 28 architectural floors for fast crisp rendering
  if (world.slabs.length > 28) world.slabs.shift();

  spawnNextMover(world, m.hue - hslFromLevel(m.level, 0));
  return events;
}

export function stepStackWorld(world: StackWorld, dt: number): void {
  world.timeSec += dt;

  // Smooth exponential camera rise tracking tower top
  const targetCam = Math.max(0, world.floor - 4);
  world.cameraLevel += (targetCam - world.cameraLevel) * (1 - Math.exp(-8 * dt));

  if (!world.over && world.mover) {
    const m = world.mover;
    const limit = 215;
    if (m.axis === "x") {
      m.x += m.dir * m.speed * dt;
      if (m.x > limit) {
        m.x = limit;
        m.dir = -1;
      } else if (m.x < -limit) {
        m.x = -limit;
        m.dir = 1;
      }
    } else {
      m.z += m.dir * m.speed * dt;
      if (m.z > limit) {
        m.z = limit;
        m.dir = -1;
      } else if (m.z < -limit) {
        m.z = -limit;
        m.dir = 1;
      }
    }
  }

  // Advance sliced tumbling offcuts
  for (let i = world.debris.length - 1; i >= 0; i--) {
    const d = world.debris[i];
    d.vy -= 22 * dt; // fall downward in level units
    d.x += d.vx * dt;
    d.z += d.vz * dt;
    d.y += d.vy * dt;
    d.rot += d.vRot * dt;
    d.alpha -= dt * 0.85;
    if (d.alpha <= 0) world.debris.splice(i, 1);
  }

  // Advance harmonic expansion pulses
  for (let i = world.pulses.length - 1; i >= 0; i--) {
    const p = world.pulses[i];
    p.life += dt;
    if (p.life >= p.maxLife) world.pulses.splice(i, 1);
  }
}
