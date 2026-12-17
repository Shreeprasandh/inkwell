/**
 * Pure deterministic Spinning Core Needle-Pinning & Boss Stage Engine for ROTOR SPIKE.
 * Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32 compatible.
 */
import type { Difficulty } from "@/lib/ai/types";

export const ROTOR_W = 460;
export const ROTOR_H = 580;
export const CORE_CX = ROTOR_W / 2;
export const CORE_CY = 216;
export const CORE_R = 76;
export const LAUNCH_Y = 486;
export const PIN_LEN = 58;
export const PIN_MIN_SEP_RAD = 0.215; // ~12.3 deg arc separation around rim

export type PinPatternMode = "steady" | "pulse" | "reverse" | "erratic";

export interface EmbeddedPin {
  id: number;
  angle: number; // relative angle on core wheel [0, 2*PI)
  kind: "hazard" | "player";
  color: string;
}

export interface RimBonusNode {
  id: number;
  angle: number;
  taken: boolean;
}

export interface FlyingPin {
  x: number;
  y: number;
  vy: number;
  color: string;
  deflecting: boolean;
  vx: number;
  rot: number;
  vRot: number;
}

export interface RotorShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface RotorEvent {
  type: "fire" | "stick" | "node" | "stage-clear" | "deflect" | "gameover";
  value?: number;
  label?: string;
}

export interface RotorStageSpec {
  stage: number;
  isBoss: boolean;
  name: string;
  pinsRequired: number;
  baseSpeed: number;
  pattern: PinPatternMode;
  accent: string;
}

const BOSS_SPECS: readonly { name: string; accent: string; pattern: PinPatternMode }[] = [
  { name: "CHRONOS CORE", accent: "#f59e0b", pattern: "reverse" },
  { name: "OBSIDIAN SAW", accent: "#fb7185", pattern: "pulse" },
  { name: "SOLAR REACTOR", accent: "#facc15", pattern: "erratic" },
  { name: "TIDAL GYRO", accent: "#38bdf8", pattern: "reverse" },
  { name: "IRON SINGULARITY", accent: "#c084fc", pattern: "erratic" },
];

export interface RotorWorld {
  difficulty: Difficulty;
  stageSpec: RotorStageSpec;
  wheelAngle: number;
  wheelAngularVel: number;
  coreRecoilY: number;
  coreFlash: number;
  timeSec: number;
  stageTimeSec: number;
  pinsRemaining: number;
  pinsTotal: number;
  score: number;
  nodesCollected: number;
  streak: number;
  pins: EmbeddedPin[];
  nodes: RimBonusNode[];
  flying: FlyingPin | null;
  shards: RotorShard[];
  nextId: number;
  stageClearTimer: number;
  over: boolean;
  overReason: string;
}

export function normalizeAngle(a: number): number {
  const tau = Math.PI * 2;
  return ((a % tau) + tau) % tau;
}

export function angularDistance(a: number, b: number): number {
  const diff = Math.abs(normalizeAngle(a) - normalizeAngle(b));
  return Math.min(diff, Math.PI * 2 - diff);
}

export function buildStageSpec(stage: number, difficulty: Difficulty): RotorStageSpec {
  const isBoss = stage % 5 === 0;
  const boss = BOSS_SPECS[(Math.floor(stage / 5) - 1 + BOSS_SPECS.length) % BOSS_SPECS.length];
  const diffMult = difficulty === "casual" ? 0.85 : difficulty === "ruthless" ? 1.15 : 1.0;

  const pinsRequired = isBoss
    ? Math.min(13, 9 + Math.floor(stage / 5))
    : Math.min(12, 6 + Math.floor(stage * 0.7));

  const baseSpeed = Math.min(3.5, (1.45 + stage * 0.14) * diffMult);
  let pattern: PinPatternMode = "steady";
  if (isBoss) pattern = boss.pattern;
  else if (stage >= 4 && stage % 3 === 0) pattern = "reverse";
  else if (stage >= 3 && stage % 2 === 0) pattern = "pulse";

  return {
    stage,
    isBoss,
    name: isBoss ? `BOSS · ${boss.name}` : `CORE CIRCUIT ${stage}`,
    pinsRequired,
    baseSpeed,
    pattern,
    accent: isBoss ? boss.accent : stage % 2 === 0 ? "#38bdf8" : "#d4a84f",
  };
}

export function populateStage(world: RotorWorld, stage: number, rng: () => number): void {
  const spec = buildStageSpec(stage, world.difficulty);
  world.stageSpec = spec;
  world.stageTimeSec = 0;
  world.wheelAngle = 0;
  world.pinsRemaining = spec.pinsRequired;
  world.pinsTotal = spec.pinsRequired;
  world.pins = [];
  world.nodes = [];
  world.flying = null;
  world.stageClearTimer = 0;

  // Seed pre-pinned hazard needles on stage >= 2 (Bosses carry 3-4)
  const hazardCount = spec.isBoss ? 3 : stage === 1 ? 0 : Math.min(4, 1 + Math.floor(stage / 3));
  for (let i = 0; i < hazardCount; i++) {
    let candidate = (i / Math.max(1, hazardCount)) * Math.PI * 2 + rng() * 0.4;
    let ok = false;
    for (let t = 0; t < 16; t++) {
      if (world.pins.every((p) => angularDistance(p.angle, candidate) >= PIN_MIN_SEP_RAD * 2.1)) {
        ok = true;
        break;
      }
      candidate += 0.35;
    }
    if (ok) {
      world.pins.push({
        id: world.nextId++,
        angle: normalizeAngle(candidate),
        kind: "hazard",
        color: "#94a3b8",
      });
    }
  }

  // Place 1–2 golden bonus rim nodes far from hazard spikes
  const nodeCount = spec.isBoss ? 2 : 1;
  for (let i = 0; i < nodeCount; i++) {
    let ang = rng() * Math.PI * 2;
    for (let t = 0; t < 20; t++) {
      const clearPins = world.pins.every((p) => angularDistance(p.angle, ang) >= 0.34);
      const clearNodes = world.nodes.every((n) => angularDistance(n.angle, ang) >= 0.65);
      if (clearPins && clearNodes) break;
      ang += 0.32;
    }
    world.nodes.push({ id: world.nextId++, angle: normalizeAngle(ang), taken: false });
  }
}

export function createRotorWorld(difficulty: Difficulty, rng: () => number): RotorWorld {
  const spec = buildStageSpec(1, difficulty);
  const world: RotorWorld = {
    difficulty,
    stageSpec: spec,
    wheelAngle: 0,
    wheelAngularVel: spec.baseSpeed,
    coreRecoilY: 0,
    coreFlash: 0,
    timeSec: 0,
    stageTimeSec: 0,
    pinsRemaining: spec.pinsRequired,
    pinsTotal: spec.pinsRequired,
    score: 0,
    nodesCollected: 0,
    streak: 0,
    pins: [],
    nodes: [],
    flying: null,
    shards: [],
    nextId: 1,
    stageClearTimer: 0,
    over: false,
    overReason: "",
  };
  populateStage(world, 1, rng);
  return world;
}

export function fireRotorPin(world: RotorWorld, color = "#f5d796"): RotorEvent[] {
  if (world.over || world.flying || world.pinsRemaining <= 0 || world.stageClearTimer > 0) {
    return [];
  }
  world.flying = {
    x: 0,
    y: LAUNCH_Y,
    vy: -1580,
    color,
    deflecting: false,
    vx: 0,
    rot: 0,
    vRot: 0,
  };
  return [{ type: "fire" }];
}

function computeAngularVel(spec: RotorStageSpec, t: number): number {
  const dir = spec.stage % 2 === 1 ? 1 : -1;
  if (spec.pattern === "steady") {
    return dir * spec.baseSpeed;
  }
  if (spec.pattern === "pulse") {
    return dir * spec.baseSpeed * (0.62 + 0.58 * Math.sin(t * 2.1));
  }
  if (spec.pattern === "reverse") {
    // Smooth sinusoidal reversal every ~3.4s
    return dir * spec.baseSpeed * 1.15 * Math.sin(t * 1.35 + 0.6);
  }
  // Erratic reactor burst
  return dir * spec.baseSpeed * (0.75 * Math.sin(t * 1.8) + 0.55 * Math.cos(t * 3.1));
}

export function stepRotorWorld(
  world: RotorWorld,
  dt: number,
  rng: () => number,
): RotorEvent[] {
  const events: RotorEvent[] = [];
  world.timeSec += dt;

  // Update shards & recoil smoothly even after crash
  for (let i = world.shards.length - 1; i >= 0; i--) {
    const s = world.shards[i];
    s.life += dt;
    if (s.life >= s.maxLife) world.shards.splice(i, 1);
    else {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 420 * dt;
    }
  }
  world.coreRecoilY *= Math.exp(-22 * dt);
  world.coreFlash = Math.max(0, world.coreFlash - dt * 5);

  if (world.over) {
    if (world.flying && world.flying.deflecting) {
      world.flying.x += world.flying.vx * dt;
      world.flying.y += world.flying.vy * dt;
      world.flying.vy += 980 * dt;
      world.flying.rot += world.flying.vRot * dt;
    }
    return events;
  }

  // Stage-clear shatter celebration pause before next core appears
  if (world.stageClearTimer > 0) {
    world.stageClearTimer -= dt;
    world.wheelAngle = normalizeAngle(world.wheelAngle + world.wheelAngularVel * 0.35 * dt);
    if (world.stageClearTimer <= 0) {
      populateStage(world, world.stageSpec.stage + 1, rng);
    }
    return events;
  }

  world.stageTimeSec += dt;
  world.wheelAngularVel = computeAngularVel(world.stageSpec, world.stageTimeSec);
  world.wheelAngle = normalizeAngle(world.wheelAngle + world.wheelAngularVel * dt);

  if (world.flying) {
    if (world.flying.deflecting) {
      world.flying.x += world.flying.vx * dt;
      world.flying.y += world.flying.vy * dt;
      world.flying.vy += 980 * dt;
      world.flying.rot += world.flying.vRot * dt;
      if (world.flying.y > ROTOR_H + 80) {
        world.over = true;
        world.overReason = `STRUCK EXISTING SPIKE AT STAGE ${world.stageSpec.stage}`;
        events.push({ type: "gameover", label: world.overReason });
      }
      return events;
    }

    world.flying.y += world.flying.vy * dt;
    // Bottom of wheel is at angle +PI/2 in screen coords (0=right, PI/2=down)
    const impactY = CORE_CY + CORE_R;
    if (world.flying.y <= impactY) {
      const hitRelAngle = normalizeAngle(Math.PI / 2 - world.wheelAngle);
      const collidedPin = world.pins.some(
        (p) => angularDistance(p.angle, hitRelAngle) < PIN_MIN_SEP_RAD,
      );

      if (collidedPin) {
        // Steel-on-steel ricochet!
        world.flying.y = impactY + 4;
        world.flying.deflecting = true;
        world.flying.vx = (rng() < 0.5 ? -1 : 1) * (160 + rng() * 90);
        world.flying.vy = 210;
        world.flying.vRot = (world.flying.vx > 0 ? 1 : -1) * 14;
        world.streak = 0;
        world.coreFlash = 1.0;
        for (let i = 0; i < 10; i++) {
          const a = rng() * Math.PI * 2;
          world.shards.push({
            x: CORE_CX,
            y: impactY,
            vx: Math.cos(a) * 180,
            vy: Math.sin(a) * 180,
            size: 3,
            color: "#fb7185",
            life: 0,
            maxLife: 0.35,
          });
        }
        events.push({ type: "deflect", label: "NEEDLE RICOCHET!" });
        return events;
      }

      // Clean embed!
      world.pins.push({
        id: world.nextId++,
        angle: hitRelAngle,
        kind: "player",
        color: world.flying.color,
      });
      world.flying = null;
      world.pinsRemaining = Math.max(0, world.pinsRemaining - 1);
      world.coreRecoilY = -8;
      world.coreFlash = 0.45;
      world.streak += 1;
      const pts = 25 + Math.min(25, world.stageSpec.stage * 3);
      world.score += pts;

      // Check Bonus Rim Nodes
      for (const node of world.nodes) {
        if (!node.taken && angularDistance(node.angle, hitRelAngle) < 0.24) {
          node.taken = true;
          world.nodesCollected += 1;
          world.score += 100;
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            world.shards.push({
              x: CORE_CX,
              y: impactY,
              vx: Math.cos(a) * 130,
              vy: Math.sin(a) * 130,
              size: 3.5,
              color: "#fbbf24",
              life: 0,
              maxLife: 0.4,
            });
          }
          events.push({ type: "node", value: 100, label: "GOLD NODE +100!" });
        }
      }

      events.push({ type: "stick", value: pts });

      if (world.pinsRemaining <= 0) {
        const clearBonus = world.stageSpec.isBoss ? 400 : 180 + world.stageSpec.stage * 20;
        world.score += clearBonus;
        world.stageClearTimer = 0.72;
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          world.shards.push({
            x: CORE_CX + Math.cos(a) * CORE_R * 0.6,
            y: CORE_CY + Math.sin(a) * CORE_R * 0.6,
            vx: Math.cos(a) * 240,
            vy: Math.sin(a) * 240,
            size: 4.5,
            color: world.stageSpec.accent,
            life: 0,
            maxLife: 0.55,
          });
        }
        events.push({
          type: "stage-clear",
          value: clearBonus,
          label: `${world.stageSpec.name} SHATTERED! +${clearBonus}`,
        });
      }
    }
  }

  return events;
}
