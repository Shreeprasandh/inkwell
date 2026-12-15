/**
 * Pure deterministic 2D Spring-Damper Suspension & Multi-Biome Terrain Physics Engine
 * for RIDGE TORQUE (Hill Climb-inspired, 100% original rover & biome physics).
 */
import type { Difficulty } from "@/lib/ai/types";

export const RIDGE_W = 640;
export const RIDGE_H = 420;
export const WHEEL_HALF_BASE = 32;
export const WHEEL_RADIUS = 16;
export const SUSP_REST_LEN = 22;

export type RidgeBiomeId = "canyon" | "lunar" | "arctic" | "dunes";

export interface RidgeBiomeSpec {
  id: RidgeBiomeId;
  label: string;
  gravity: number;
  grip: number;
  ampScale: number;
  skyTop: string;
  skyBot: string;
  soilTop: string;
  soilDeep: string;
  crust: string;
  accent: string;
}

export const RIDGE_BIOMES: readonly RidgeBiomeSpec[] = [
  {
    id: "canyon",
    label: "RUST CANYON",
    gravity: 540,
    grip: 1.0,
    ampScale: 1.0,
    skyTop: "#0a070d",
    skyBot: "#2c1816",
    soilTop: "#452019",
    soilDeep: "#180b0a",
    crust: "#d97706",
    accent: "#f59e0b",
  },
  {
    id: "lunar",
    label: "LUNAR RIDGE",
    gravity: 245,
    grip: 0.88,
    ampScale: 1.15,
    skyTop: "#03050a",
    skyBot: "#111827",
    soilTop: "#334155",
    soilDeep: "#0f172a",
    crust: "#94a3b8",
    accent: "#38bdf8",
  },
  {
    id: "arctic",
    label: "ARCTIC PASS",
    gravity: 540,
    grip: 0.66,
    ampScale: 1.12,
    skyTop: "#040b14",
    skyBot: "#132c3d",
    soilTop: "#1e3a52",
    soilDeep: "#091724",
    crust: "#bae6fd",
    accent: "#38bdf8",
  },
  {
    id: "dunes",
    label: "SOLAR DUNES",
    gravity: 510,
    grip: 0.92,
    ampScale: 1.24,
    skyTop: "#120906",
    skyBot: "#3b1f12",
    soilTop: "#6b3e1b",
    soilDeep: "#241307",
    crust: "#fbbf24",
    accent: "#fde047",
  },
] as const;

export interface RidgePickup {
  id: number;
  kind: "coin" | "battery";
  x: number;
  y: number;
  taken: boolean;
}

export interface RidgeParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface RidgeEvent {
  type: "coin" | "battery" | "flip" | "airtime" | "gameover";
  value?: number;
  label?: string;
}

export interface RidgeInput {
  gas: boolean;
  brake: boolean;
}

export interface RidgeWorld {
  biome: RidgeBiomeSpec;
  difficulty: Difficulty;
  seedPhase: number;
  timeSec: number;
  score: number;
  distanceM: number;
  maxDistM: number;
  coins: number;
  flips: number;
  battery: number; // 0..100
  rpm01: number;
  // Chassis rigid-body kinematics (world coordinates: +X right, +Y down)
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  // Suspension telemetry (for realistic animated springs & spinning tires!)
  rearWheelY: number;
  frontWheelY: number;
  rearCompression: number; // 0..1
  frontCompression: number; // 0..1
  wheelSpin: number;
  rearGrounded: boolean;
  frontGrounded: boolean;
  // Trick tracking
  airTimeSec: number;
  airAccumAngle: number;
  upsideDownSec: number;
  // World pickups & dust
  pickups: RidgePickup[];
  particles: RidgeParticle[];
  nextPickupX: number;
  nextBatteryX: number;
  nextId: number;
  over: boolean;
  overReason: string;
}

export function getBiomeSpec(id: RidgeBiomeId): RidgeBiomeSpec {
  return RIDGE_BIOMES.find((b) => b.id === id) ?? RIDGE_BIOMES[0];
}

/**
 * Smooth multi-octave procedural terrain heightfield (in world Y, +Y is downward).
 * Gentle flat launchpad for first 220px, then progressively steeper ridges!
 */
export function sampleTerrainY(
  biome: RidgeBiomeSpec,
  seedPhase: number,
  worldX: number,
): number {
  const baseLine = 290;
  if (worldX <= 180) return baseLine;

  const t = worldX - 180;
  // Smoothly ramp amplitude from 0 -> 1 over first 500px, then gently grow with distance
  const introRamp = Math.min(1, t / 480);
  const distScale = (1 + Math.min(1.45, t / 8500)) * biome.ampScale * introRamp;

  const h1 = Math.sin(t * 0.0052 + seedPhase) * 56;
  const h2 = Math.sin(t * 0.0118 + seedPhase * 1.7 + 1.3) * 28;
  const h3 = Math.sin(t * 0.0235 + seedPhase * 0.6 + 2.4) * 11;
  return baseLine - (h1 + h2 + h3) * distScale;
}

export function sampleTerrainSlope(
  biome: RidgeBiomeSpec,
  seedPhase: number,
  worldX: number,
): number {
  const eps = 3;
  const y1 = sampleTerrainY(biome, seedPhase, worldX - eps);
  const y2 = sampleTerrainY(biome, seedPhase, worldX + eps);
  return (y2 - y1) / (eps * 2);
}

export function createRidgeWorld(
  biomeId: RidgeBiomeId,
  difficulty: Difficulty,
  rng: () => number,
): RidgeWorld {
  const biome = getBiomeSpec(biomeId);
  const seedPhase = rng() * Math.PI * 2;
  const startX = 110;
  const groundY = sampleTerrainY(biome, seedPhase, startX);

  const world: RidgeWorld = {
    biome,
    difficulty,
    seedPhase,
    timeSec: 0,
    score: 0,
    distanceM: 0,
    maxDistM: 0,
    coins: 0,
    flips: 0,
    battery: 100,
    rpm01: 0.15,
    x: startX,
    y: groundY - SUSP_REST_LEN - WHEEL_RADIUS,
    vx: 0,
    vy: 0,
    angle: 0,
    omega: 0,
    rearWheelY: groundY - WHEEL_RADIUS,
    frontWheelY: groundY - WHEEL_RADIUS,
    rearCompression: 0.25,
    frontCompression: 0.25,
    wheelSpin: 0,
    rearGrounded: true,
    frontGrounded: true,
    airTimeSec: 0,
    airAccumAngle: 0,
    upsideDownSec: 0,
    pickups: [],
    particles: [],
    nextPickupX: 340,
    nextBatteryX: 1180,
    nextId: 1,
    over: false,
    overReason: "",
  };

  seedAheadPickups(world, rng);
  return world;
}

function seedAheadPickups(world: RidgeWorld, rng: () => number): void {
  const horizonX = world.x + 1600;
  while (world.nextPickupX < horizonX) {
    const cluster = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < cluster; i++) {
      const cx = world.nextPickupX + i * 36;
      const gy = sampleTerrainY(world.biome, world.seedPhase, cx);
      world.pickups.push({
        id: world.nextId++,
        kind: "coin",
        x: cx,
        y: gy - 32 - Math.sin((i / Math.max(1, cluster - 1)) * Math.PI) * 18,
        taken: false,
      });
    }
    world.nextPickupX += 340 + rng() * 260;
  }

  while (world.nextBatteryX < horizonX) {
    const bx = world.nextBatteryX;
    const gy = sampleTerrainY(world.biome, world.seedPhase, bx);
    world.pickups.push({
      id: world.nextId++,
      kind: "battery",
      x: bx,
      y: gy - 28,
      taken: false,
    });
    const gap = world.difficulty === "ruthless" ? 1320 : 1120;
    world.nextBatteryX += gap + rng() * 240;
  }
}

export function stepRidgeWorld(
  world: RidgeWorld,
  input: RidgeInput,
  dt: number,
  rng: () => number,
): RidgeEvent[] {
  const events: RidgeEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;

  // Battery drain (burns slightly faster under heavy throttle)
  const drainRate =
    (world.difficulty === "ruthless" ? 3.8 : 3.0) + (input.gas ? 1.55 : input.brake ? 0.8 : 0.2);
  world.battery = Math.max(0, world.battery - drainRate * dt);
  if (world.battery <= 0 && Math.abs(world.vx) < 22) {
    world.over = true;
    world.overReason = "BATTERY DEPLETED";
    events.push({ type: "gameover", label: world.overReason });
    return events;
  }

  const hasPower = world.battery > 0;
  const cosA = Math.cos(world.angle);
  const sinA = Math.sin(world.angle);

  // Gravity
  let fx = 0;
  let fy = world.biome.gravity;
  let torque = 0;

  // Evaluate spring-damper struts for Rear (-WHEEL_HALF_BASE) and Front (+WHEEL_HALF_BASE)
  const evaluateWheel = (localX: number) => {
    const mountX = world.x + cosA * localX;
    const mountY = world.y + sinA * localX;
    // Wheel hangs downward along chassis down vector (-sinA, cosA) up to SUSP_REST_LEN
    const downX = -sinA;
    const downY = cosA;
    const restWheelX = mountX + downX * SUSP_REST_LEN;
    const restWheelY = mountY + downY * SUSP_REST_LEN;

    const terrainY = sampleTerrainY(world.biome, world.seedPhase, restWheelX);
    const pen = restWheelY + WHEEL_RADIUS - terrainY;

    if (pen > 0 && cosA > -0.25) {
      const slope = sampleTerrainSlope(world.biome, world.seedPhase, restWheelX);
      const invLen = 1 / Math.hypot(1, slope);
      // Terrain unit tangent & upward normal
      const tx = invLen;
      const ty = slope * invLen;
      const nx = slope * invLen;
      const ny = -invLen;

      // Wheel mount velocity including angular lever arm
      const rx = restWheelX - world.x;
      const ry = restWheelY - world.y;
      const wvx = world.vx - world.omega * ry;
      const wvy = world.vy + world.omega * rx;
      const vNormal = wvx * nx + wvy * ny;

      const kSpring = 36;
      const cDamp = 6.2;
      const fn = Math.max(0, pen * kSpring - vNormal * cDamp);

      fx += nx * fn;
      fy += ny * fn;
      torque += (rx * (ny * fn) - ry * (nx * fn)) * 0.00145;

      // Drive / brake traction along surface tangent
      const vTan = wvx * tx + wvy * ty;
      const maxSpd = world.biome.id === "lunar" ? 390 : 450;
      let driveForce = 0;
      if (hasPower && input.gas) {
        driveForce = vTan < maxSpd ? 340 * world.biome.grip : 0;
      } else if (hasPower && input.brake) {
        driveForce = vTan > -185 ? -295 * world.biome.grip : 0;
      } else {
        driveForce = -vTan * 0.45 * world.biome.grip;
      }
      fx += tx * driveForce;
      fy += ty * driveForce;
      // Realistic wheelie reaction torque when accelerating hard on rear wheel!
      if (localX < 0 && hasPower && input.gas) {
        torque -= 2.4 * world.biome.grip;
      }

      // Kick up dust rooster-tail particles under powered acceleration!
      if (localX < 0 && hasPower && input.gas && Math.abs(vTan) > 40 && rng() < 0.45) {
        world.particles.push({
          x: restWheelX - 8,
          y: terrainY - 2,
          vx: -tx * (55 + rng() * 65),
          vy: -35 - rng() * 55,
          size: 2.5 + rng() * 3.5,
          color: world.biome.crust,
          life: 0,
          maxLife: 0.35 + rng() * 0.2,
        });
      }

      return {
        grounded: true,
        wheelY: terrainY - WHEEL_RADIUS,
        comp: Math.min(1, pen / (SUSP_REST_LEN * 0.95)),
      };
    }

    return {
      grounded: false,
      wheelY: restWheelY,
      comp: 0,
    };
  };

  const rear = evaluateWheel(-WHEEL_HALF_BASE);
  const front = evaluateWheel(WHEEL_HALF_BASE);
  world.rearGrounded = rear.grounded;
  world.frontGrounded = front.grounded;
  world.rearWheelY = rear.wheelY;
  world.frontWheelY = front.wheelY;
  world.rearCompression = rear.comp;
  world.frontCompression = front.comp;

  // Mid-air pitch control (signature Hill Climb backflip/frontflip feel!)
  const airborne = !rear.grounded && !front.grounded;
  if (airborne) {
    world.airTimeSec += dt;
    if (hasPower && input.gas) torque -= 9.2; // pitch nose UP (backflip)
    if (hasPower && input.brake) torque += 9.2; // pitch nose DOWN (frontflip)
  } else {
    // Award airtime bonus on clean landing!
    if (world.airTimeSec >= 1.15) {
      const airBonus = Math.round(world.airTimeSec * 120);
      world.score += airBonus;
      events.push({
        type: "airtime",
        value: airBonus,
        label: `AIR TIME ${world.airTimeSec.toFixed(1)}S +${airBonus}`,
      });
    }
    world.airTimeSec = 0;
    world.airAccumAngle = 0;
  }

  // Integrate velocity & position
  world.vx += fx * dt;
  world.vy += fy * dt;
  world.vx *= Math.exp(-0.22 * dt); // gentle aerodynamic drag
  world.vy *= Math.exp(-0.18 * dt);
  world.x += world.vx * dt;
  world.y += world.vy * dt;

  // Hard left start barrier
  if (world.x < 65) {
    world.x = 65;
    if (world.vx < 0) world.vx = 0;
  }

  // Keep chassis floor cleanly above terrain
  const centerGround = sampleTerrainY(world.biome, world.seedPhase, world.x);
  if (world.y > centerGround - 12) {
    world.y = centerGround - 12;
    if (world.vy > 0) world.vy = 0;
  }

  // Integrate rotation & angular damping
  world.omega += torque * dt;
  world.omega *= Math.exp(-(airborne ? 1.8 : 4.2) * dt);
  world.omega = Math.max(-7.5, Math.min(7.5, world.omega));
  const dAngle = world.omega * dt;
  world.angle += dAngle;

  // Track full 360-degree flips while airborne!
  if (airborne) {
    world.airAccumAngle += dAngle;
    if (Math.abs(world.airAccumAngle) >= Math.PI * 1.82) {
      const isBack = world.airAccumAngle < 0;
      world.airAccumAngle = 0;
      world.flips += 1;
      world.score += 350;
      events.push({
        type: "flip",
        value: 350,
        label: isBack ? "BACKFLIP +350!" : "FRONTFLIP +350!",
      });
    }
  }

  // Roll-cage roof impact detection (upside down touching ground!)
  const roofX = world.x + sinA * 24;
  const roofY = world.y - cosA * 24;
  const roofGround = sampleTerrainY(world.biome, world.seedPhase, roofX);
  if (cosA < -0.35 && roofY >= roofGround - 6) {
    world.upsideDownSec += dt;
    world.vx *= 0.9;
    if (world.upsideDownSec >= 0.35) {
      world.over = true;
      world.overReason = "ROVER ROLLED OVER";
      events.push({ type: "gameover", label: world.overReason });
      return events;
    }
  } else {
    world.upsideDownSec = Math.max(0, world.upsideDownSec - dt * 2);
  }

  // Wheel rotation & engine RPM
  world.wheelSpin += (world.vx / WHEEL_RADIUS) * dt;
  const targetRpm =
    hasPower && input.gas
      ? Math.min(1, 0.45 + Math.abs(world.vx) / 480)
      : hasPower && input.brake
        ? 0.35
        : Math.min(0.45, 0.14 + Math.abs(world.vx) / 700);
  world.rpm01 += (targetRpm - world.rpm01) * (1 - Math.exp(-8 * dt));

  // Distance scoring
  world.distanceM = Math.max(0, (world.x - 110) / 14);
  if (world.distanceM > world.maxDistM) {
    world.score += Math.floor((world.distanceM - world.maxDistM) * 4);
    world.maxDistM = world.distanceM;
  }

  // Collect coins & emerald battery cells
  for (const pk of world.pickups) {
    if (pk.taken) continue;
    if (Math.hypot(pk.x - world.x, pk.y - world.y) < 38) {
      pk.taken = true;
      if (pk.kind === "coin") {
        world.coins += 1;
        world.score += 25;
        events.push({ type: "coin", value: 25 });
      } else {
        world.battery = Math.min(100, world.battery + 58);
        world.score += 100;
        events.push({ type: "battery", value: 58, label: "+58% BATTERY" });
      }
    }
  }

  // Update dust particles & prune far behind
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) world.particles.splice(i, 1);
    else {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 220 * dt;
    }
  }
  if (world.particles.length > 60) world.particles.splice(0, world.particles.length - 60);
  world.pickups = world.pickups.filter((p) => !p.taken && p.x > world.x - 400);
  seedAheadPickups(world, rng);

  return events;
}
