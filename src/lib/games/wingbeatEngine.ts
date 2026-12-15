/**
 * Pure deterministic one-tap pillar glider engine for WINGBEAT.
 * Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32 compatible.
 */
import type { Difficulty } from "@/lib/ai/types";

export const WING_W = 460;
export const WING_H = 620;
export const GROUND_Y = 568;
export const BIRD_X = 132;
export const BIRD_R = 14;
export const PILLAR_W = 62;

export const WING_GRAVITY = 1260;
export const FLAP_VELOCITY = -386;
export const MAX_FALL_SPEED = 520;

export interface PillarGate {
  id: number;
  x: number;
  baseGapY: number;
  gapY: number;
  gapH: number;
  passed: boolean;
  oscAmp: number;
  oscSpeed: number;
  oscPhase: number;
  /** Optional golden bonus ring centered inside the gap */
  hasRing: boolean;
  ringTaken: boolean;
}

export interface WingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface WingEvent {
  type: "flap" | "pass" | "ring" | "crash";
  value?: number;
  label?: string;
}

export interface WingWorld {
  difficulty: Difficulty;
  state: "ready" | "playing" | "over";
  timeSec: number;
  scrollX: number;
  speed: number;
  score: number;
  gatesCleared: number;
  ringsCollected: number;
  // Swift kinematics
  birdY: number;
  birdVy: number;
  birdAngle: number;
  wingPhase: number;
  // Pillars
  gates: PillarGate[];
  lastGapY: number;
  nextGateId: number;
  // FX
  particles: WingParticle[];
  flashAlpha: number;
  shakeTimer: number;
  overReason: string;
}

export function getWingMedal(score: number): string {
  if (score >= 75) return "OBSIDIAN";
  if (score >= 45) return "GOLD";
  if (score >= 25) return "SILVER";
  if (score >= 10) return "BRONZE";
  return "NONE";
}

export function createWingWorld(difficulty: Difficulty): WingWorld {
  const baseSpeed = difficulty === "casual" ? 156 : difficulty === "ruthless" ? 186 : 170;
  return {
    difficulty,
    state: "ready",
    timeSec: 0,
    scrollX: 0,
    speed: baseSpeed,
    score: 0,
    gatesCleared: 0,
    ringsCollected: 0,
    birdY: GROUND_Y * 0.46,
    birdVy: 0,
    birdAngle: 0,
    wingPhase: 0,
    gates: [],
    lastGapY: GROUND_Y * 0.46,
    nextGateId: 1,
    particles: [],
    flashAlpha: 0,
    shakeTimer: 0,
    overReason: "",
  };
}

export function spawnWingGate(world: WingWorld, xPos: number, rng: () => number): PillarGate {
  const startGap =
    world.difficulty === "casual" ? 154 : world.difficulty === "ruthless" ? 128 : 140;
  const minGap =
    world.difficulty === "casual" ? 124 : world.difficulty === "ruthless" ? 104 : 112;
  const gapH = Math.max(minGap, startGap - Math.floor(world.gatesCleared / 4) * 3);

  const minCenter = 92 + gapH * 0.5;
  const maxCenter = GROUND_Y - 92 - gapH * 0.5;
  // Clamp vertical step from previous gate so every single gate transition is fair & reachable
  const maxDelta = 152;
  const lo = Math.max(minCenter, world.lastGapY - maxDelta);
  const hi = Math.min(maxCenter, world.lastGapY + maxDelta);
  const baseGapY = lo + rng() * Math.max(10, hi - lo);
  world.lastGapY = baseGapY;

  const canOsc = world.nextGateId >= 10 && rng() < (world.difficulty === "ruthless" ? 0.36 : 0.24);
  const oscAmp = canOsc ? 24 + rng() * 20 : 0;
  const oscSpeed = canOsc ? 1.5 + rng() * 0.8 : 0;
  const oscPhase = rng() * Math.PI * 2;
  const hasRing = world.nextGateId >= 3 && world.nextGateId % 4 === 0;

  const gate: PillarGate = {
    id: world.nextGateId++,
    x: xPos,
    baseGapY,
    gapY: baseGapY,
    gapH,
    passed: false,
    oscAmp,
    oscSpeed,
    oscPhase,
    hasRing,
    ringTaken: false,
  };
  world.gates.push(gate);
  return gate;
}

export function flapWing(world: WingWorld, rng: () => number): WingEvent[] {
  if (world.state === "over") return [];

  if (world.state === "ready") {
    world.state = "playing";
    // Pre-seed 3 upcoming obsidian monolith calipers cleanly ahead
    if (world.gates.length === 0) {
      const spacing = 228;
      spawnWingGate(world, WING_W + 90, rng);
      spawnWingGate(world, WING_W + 90 + spacing, rng);
      spawnWingGate(world, WING_W + 90 + spacing * 2, rng);
    }
  }

  world.birdVy = FLAP_VELOCITY;
  world.wingPhase = 1.0;

  // Feather/ink burst particles behind swift
  for (let i = 0; i < 5; i++) {
    world.particles.push({
      x: BIRD_X - 10,
      y: world.birdY + 4 + (rng() - 0.5) * 10,
      vx: -65 - rng() * 55,
      vy: 30 + rng() * 75,
      size: 2.5 + rng() * 2.2,
      color: i % 2 === 0 ? "#f5d796" : "#e2e8f0",
      life: 0,
      maxLife: 0.28 + rng() * 0.16,
    });
  }

  return [{ type: "flap" }];
}

function circleIntersectsRect(
  cx: number,
  cy: number,
  r: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): boolean {
  const closestX = Math.max(rx, Math.min(cx, rx + rw));
  const closestY = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

export function stepWingWorld(
  world: WingWorld,
  dt: number,
  rng: () => number,
): WingEvent[] {
  const events: WingEvent[] = [];
  world.timeSec += dt;

  // Update particles & flashes even after crash for crisp impact tail
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) world.particles.splice(i, 1);
    else {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }
  if (world.flashAlpha > 0) world.flashAlpha = Math.max(0, world.flashAlpha - dt * 3.2);
  if (world.shakeTimer > 0) world.shakeTimer = Math.max(0, world.shakeTimer - dt);
  if (world.wingPhase > 0) world.wingPhase = Math.max(0, world.wingPhase - dt * 4.5);

  if (world.state === "ready") {
    world.scrollX += world.speed * 0.45 * dt;
    world.birdY = GROUND_Y * 0.46 + Math.sin(world.timeSec * 4.2) * 10;
    world.birdAngle = Math.cos(world.timeSec * 4.2) * 0.1;
    return events;
  }

  if (world.state === "over") return events;

  // Progressive cruise speed
  const baseSpeed =
    world.difficulty === "casual" ? 156 : world.difficulty === "ruthless" ? 186 : 170;
  world.speed = Math.min(baseSpeed + 72, baseSpeed + world.gatesCleared * 1.45);
  world.scrollX += world.speed * dt;

  // Vertical kinematics
  world.birdVy = Math.min(MAX_FALL_SPEED, world.birdVy + WING_GRAVITY * dt);
  world.birdY += world.birdVy * dt;

  // Smooth pitch tilt: crisp nose-up on flap, gradual dive pitch on fall
  const targetAngle =
    world.birdVy < 0
      ? -0.44
      : Math.min(1.15, (world.birdVy / MAX_FALL_SPEED) * 1.25);
  world.birdAngle += (targetAngle - world.birdAngle) * (1 - Math.exp(-12 * dt));

  // Ceiling soft bump
  if (world.birdY < BIRD_R + 4) {
    world.birdY = BIRD_R + 4;
    if (world.birdVy < 0) world.birdVy = 0;
  }

  // Advance gates & check collisions/scoring
  const hitR = BIRD_R * 0.8;
  for (const g of world.gates) {
    g.x -= world.speed * dt;
    if (g.oscAmp > 0) {
      const clamped = Math.max(
        96 + g.gapH * 0.5,
        Math.min(
          GROUND_Y - 96 - g.gapH * 0.5,
          g.baseGapY + Math.sin(world.timeSec * g.oscSpeed + g.oscPhase) * g.oscAmp,
        ),
      );
      g.gapY = clamped;
    }

    // Score on passing gate center
    if (!g.passed && g.x + PILLAR_W * 0.5 < BIRD_X) {
      g.passed = true;
      world.gatesCleared += 1;
      world.score += 1;
      events.push({ type: "pass", value: world.score });
    }

    // Bonus Slipstream Ring inside gap
    if (g.hasRing && !g.ringTaken) {
      const rx = g.x + PILLAR_W * 0.5;
      const ry = g.gapY;
      if (Math.hypot(BIRD_X - rx, world.birdY - ry) < BIRD_R + 16) {
        g.ringTaken = true;
        world.ringsCollected += 1;
        world.score += 3;
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          world.particles.push({
            x: rx,
            y: ry,
            vx: Math.cos(a) * 110,
            vy: Math.sin(a) * 110,
            size: 3.5,
            color: "#fbbf24",
            life: 0,
            maxLife: 0.42,
          });
        }
        events.push({ type: "ring", value: 3, label: "SLIPSTREAM +3!" });
      }
    }

    // Top & bottom monolith caliper collision
    const topH = g.gapY - g.gapH * 0.5;
    const botY = g.gapY + g.gapH * 0.5;
    if (
      circleIntersectsRect(BIRD_X, world.birdY, hitR, g.x, 0, PILLAR_W, topH) ||
      circleIntersectsRect(BIRD_X, world.birdY, hitR, g.x, botY, PILLAR_W, GROUND_Y - botY)
    ) {
      triggerCrash(world, "CLIPPED OBSIDIAN MONOLITH", events, rng);
      return events;
    }
  }

  // Ground impact
  if (world.birdY + hitR >= GROUND_Y) {
    world.birdY = GROUND_Y - hitR;
    triggerCrash(world, "TOUCHED DECK FLOOR", events, rng);
    return events;
  }

  // Recycle off-screen gates & spawn ahead
  world.gates = world.gates.filter((g) => g.x + PILLAR_W > -40);
  const rightmostX = world.gates.reduce((mx, g) => Math.max(mx, g.x), 0);
  const spacing = world.difficulty === "ruthless" ? 210 : 228;
  if (rightmostX < WING_W + 60) {
    spawnWingGate(world, Math.max(WING_W + 40, rightmostX + spacing), rng);
  }

  return events;
}

function triggerCrash(
  world: WingWorld,
  reason: string,
  events: WingEvent[],
  rng: () => number,
) {
  world.state = "over";
  world.overReason = reason;
  world.flashAlpha = 0.65;
  world.shakeTimer = 0.28;
  for (let i = 0; i < 16; i++) {
    const a = rng() * Math.PI * 2;
    const spd = 70 + rng() * 170;
    world.particles.push({
      x: BIRD_X,
      y: world.birdY,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: 3 + rng() * 3.5,
      color: i % 2 === 0 ? "#f5d796" : "#fb7185",
      life: 0,
      maxLife: 0.5 + rng() * 0.25,
    });
  }
  events.push({ type: "crash", label: reason });
}
