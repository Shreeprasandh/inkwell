/**
 * Pure deterministic top-down city driving, drift & Ackermann reverse bay parking engine
 * for CURB CONTROL (Dr. Driving-inspired, 100% original geometry & mission rules).
 */
import type { Difficulty } from "@/lib/ai/types";

export const CURB_W = 480;
export const CURB_H = 680;
export const ROAD_VIEW_H = 540;
export const DASH_H = CURB_H - ROAD_VIEW_H; // 140px cockpit dash

export const ROAD_WIDTH = 312;
export const LANE_COUNT = 4;
export const LANE_W = ROAD_WIDTH / LANE_COUNT; // 78px
export const PLAYER_ROAD_Y = 415;

export type CurbMission = "highway" | "fuel" | "speed" | "drift" | "park";
export type CurbGear = "D" | "R";

export interface CurbInput {
  /** Desired steering axis in [-1, 1] */
  steer: number;
  throttle: boolean;
  brake: boolean;
  drift: boolean;
}

export interface TrafficCar {
  id: number;
  kind: "sedan" | "sport" | "truck";
  lane: number;
  targetLane: number;
  /** Lateral offset from road center in px */
  latX: number;
  /** Screen-space Y in road viewport (increases downward as player overtakes) */
  y: number;
  w: number;
  h: number;
  /** Forward speed in px/s */
  speed: number;
  signalDir: -1 | 0 | 1;
  signalTimer: number;
  laneShiftCooldown: number;
  color: string;
  grazed: boolean;
}

export interface FuelPickup {
  id: number;
  lane: number;
  latX: number;
  y: number;
  collected: boolean;
}

export interface SkidSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  alpha: number;
}

export interface ParkObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "curb" | "car";
  color: string;
}

export interface ParkStage {
  index: number;
  startX: number;
  startY: number;
  startAngle: number;
  bayX: number;
  bayY: number;
  bayAngle: number;
  bayW: number;
  bayH: number;
  obstacles: ParkObstacle[];
}

export interface CurbEvent {
  type:
    | "near-miss"
    | "fuel"
    | "drift-tick"
    | "bump"
    | "stage-clear"
    | "mission-clear"
    | "gameover";
  label?: string;
  value?: number;
  pan?: number;
}

export interface CurbWorld {
  mission: CurbMission;
  difficulty: Difficulty;
  timeSec: number;
  score: number;
  distanceM: number;
  /** Highway forward speed in px/s (1 km/h ≈ 3.1 px/s) */
  speed: number;
  rpm01: number;
  steerAngle: number; // smoothed [-1, 1]
  // Highway player lateral offset from road center
  playerLatX: number;
  playerHeading: number;
  driftSlip: number;
  integrity: number; // 3 hits max
  invulnUntil: number;
  // Mission-specific telemetry
  fuel: number; // 0..100
  speedQuota: number; // 0..100 for speed mission
  timeLeftSec: number;
  nearMissCount: number;
  nearMissStreak: number;
  lastNearMissAt: number;
  driftPoints: number;
  skids: SkidSegment[];
  // Entities
  traffic: TrafficCar[];
  fuelPickups: FuelPickup[];
  nextSpawnDist: number;
  nextFuelDist: number;
  nextId: number;
  // Precision Park mode (Ackermann bicycle model)
  gear: CurbGear;
  parkX: number;
  parkY: number;
  parkAngle: number; // radians, -PI/2 = facing up
  parkVel: number; // signed px/s (+ forward, - reverse)
  parkStage: ParkStage;
  parkHoldSec: number;
  parkStageIdx: number;
  // Status
  missionCleared: boolean;
  over: boolean;
  overReason: string;
}

export const CURB_MISSIONS: readonly { id: CurbMission; label: string; short: string }[] = [
  { id: "highway", label: "HIGHWAY", short: "Weave traffic & score near-misses" },
  { id: "fuel", label: "FUEL ECO", short: "Conserve gas & grab green fuel cans" },
  { id: "speed", label: "SPEED RUN", short: "Hold 165+ km/h before clock hits 0" },
  { id: "drift", label: "DRIFT", short: "Carve curved highway bends for slip pts" },
  { id: "park", label: "BAY PARK", short: "D/R Ackermann steering into glowing bay" },
] as const;

export function laneToLatX(lane: number): number {
  return -ROAD_WIDTH / 2 + LANE_W * (lane + 0.5);
}

/**
 * Deterministic curved road center X offset for Drift Alley (0 for straight missions).
 */
export function getRoadCenterX(mission: CurbMission, distPx: number): number {
  if (mission !== "drift") return CURB_W / 2;
  const wave =
    Math.sin(distPx * 0.0024) * 58 + Math.sin(distPx * 0.0053 + 1.1) * 24;
  return CURB_W / 2 + wave;
}

function buildParkStage(stageIdx: number): ParkStage {
  if (stageIdx === 0) {
    // Stage 1: Clean diagonal pull-in / reverse-in right bay
    return {
      index: 0,
      startX: 140,
      startY: 430,
      startAngle: -Math.PI / 2,
      bayX: 356,
      bayY: 162,
      bayAngle: 0,
      bayW: 84,
      bayH: 50,
      obstacles: [
        { x: 356, y: 92, w: 72, h: 36, kind: "car", color: "#334155" },
        { x: 356, y: 232, w: 72, h: 36, kind: "car", color: "#475569" },
        { x: 112, y: 180, w: 42, h: 170, kind: "curb", color: "#1e293b" },
      ],
    };
  }
  if (stageIdx === 1) {
    // Stage 2: Classic Parallel Curb Park (reverse into gap between two sedans!)
    return {
      index: 1,
      startX: 225,
      startY: 448,
      startAngle: -Math.PI / 2,
      bayX: 366,
      bayY: 256,
      bayAngle: -Math.PI / 2,
      bayW: 50,
      bayH: 92,
      obstacles: [
        { x: 366, y: 132, w: 38, h: 74, kind: "car", color: "#3b82f6" },
        { x: 366, y: 382, w: 38, h: 74, kind: "car", color: "#64748b" },
        { x: 118, y: 256, w: 54, h: 250, kind: "curb", color: "#1e293b" },
      ],
    };
  }
  // Stage 3: Tight Back-In Chicane Garage
  return {
    index: 2,
    startX: 352,
    startY: 452,
    startAngle: -Math.PI / 2,
    bayX: 132,
    bayY: 126,
    bayAngle: -Math.PI / 2,
    bayW: 52,
    bayH: 88,
    obstacles: [
      { x: 222, y: 126, w: 38, h: 72, kind: "car", color: "#ef4444" },
      { x: 256, y: 295, w: 185, h: 36, kind: "curb", color: "#1e293b" },
      { x: 64, y: 295, w: 54, h: 165, kind: "curb", color: "#1e293b" },
    ],
  };
}

export function createCurbWorld(
  mission: CurbMission,
  difficulty: Difficulty,
  rng: () => number,
): CurbWorld {
  const stage0 = buildParkStage(0);
  const world: CurbWorld = {
    mission,
    difficulty,
    timeSec: 0,
    score: 0,
    distanceM: 0,
    speed: mission === "park" ? 0 : 250,
    rpm01: 0.25,
    steerAngle: 0,
    playerLatX: laneToLatX(1),
    playerHeading: 0,
    driftSlip: 0,
    integrity: 3,
    invulnUntil: -1,
    fuel: 100,
    speedQuota: 0,
    timeLeftSec: mission === "speed" ? 60 : mission === "park" ? 95 : 90,
    nearMissCount: 0,
    nearMissStreak: 0,
    lastNearMissAt: -10,
    driftPoints: 0,
    skids: [],
    traffic: [],
    fuelPickups: [],
    nextSpawnDist: 160,
    nextFuelDist: 380,
    nextId: 1,
    gear: "D",
    parkX: stage0.startX,
    parkY: stage0.startY,
    parkAngle: stage0.startAngle,
    parkVel: 0,
    parkStage: stage0,
    parkHoldSec: 0,
    parkStageIdx: 0,
    missionCleared: false,
    over: false,
    overReason: "",
  };

  if (mission !== "park") {
    // Seed initial traffic nicely ahead so the road immediately feels alive
    for (let i = 0; i < 3; i++) {
      spawnTrafficCar(world, -90 - i * 150, rng);
    }
  }

  return world;
}

export function toggleCurbGear(world: CurbWorld): CurbGear {
  if (world.over) return world.gear;
  world.gear = world.gear === "D" ? "R" : "D";
  return world.gear;
}

/**
 * Guarantees at least one of the 4 highway lanes is unobstructed within a Y band.
 */
export function hasOpenHighwayLane(
  traffic: readonly TrafficCar[],
  yCenter: number,
  bandHalf = 135,
): boolean {
  const blocked = new Set<number>();
  for (const car of traffic) {
    if (Math.abs(car.y - yCenter) <= bandHalf) {
      blocked.add(car.lane);
      blocked.add(car.targetLane);
    }
  }
  return blocked.size < LANE_COUNT;
}

function spawnTrafficCar(world: CurbWorld, yPos: number, rng: () => number): void {
  const occupiedNear = new Set<number>();
  for (const car of world.traffic) {
    if (Math.abs(car.y - yPos) < 255) {
      occupiedNear.add(car.lane);
      occupiedNear.add(car.targetLane);
    }
  }
  // Never block all 4 lanes! Always keep at least 1 lane completely free
  if (occupiedNear.size >= LANE_COUNT - 1) return;

  const freeLanes: number[] = [];
  for (let l = 0; l < LANE_COUNT; l++) {
    if (!occupiedNear.has(l)) freeLanes.push(l);
  }
  if (freeLanes.length === 0) return;

  const lane = freeLanes[Math.floor(rng() * freeLanes.length)];
  const kindRoll = rng();
  const kind: TrafficCar["kind"] =
    kindRoll < 0.56 ? "sedan" : kindRoll < 0.82 ? "sport" : "truck";

  const spec =
    kind === "truck"
      ? { w: 46, h: 108, spd: 125 + rng() * 35, colors: ["#475569", "#334155", "#64748b"] }
      : kind === "sport"
        ? { w: 36, h: 66, spd: 215 + rng() * 55, colors: ["#0284c7", "#7c3aed", "#e11d48"] }
        : { w: 38, h: 72, spd: 155 + rng() * 50, colors: ["#1e3a5f", "#3f3f46", "#0f766e", "#9a3412"] };

  world.traffic.push({
    id: world.nextId++,
    kind,
    lane,
    targetLane: lane,
    latX: laneToLatX(lane),
    y: yPos,
    w: spec.w,
    h: spec.h,
    speed: spec.spd,
    signalDir: 0,
    signalTimer: 0,
    laneShiftCooldown: 2.2 + rng() * 3.5,
    color: spec.colors[Math.floor(rng() * spec.colors.length)],
    grazed: false,
  });
}

function normalizeAngleDiff(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function stepParkMission(
  world: CurbWorld,
  input: CurbInput,
  dt: number,
  events: CurbEvent[],
): void {
  world.timeLeftSec = Math.max(0, world.timeLeftSec - dt);
  if (world.timeLeftSec <= 0) {
    world.over = true;
    world.overReason = "PARKING CLOCK EXPIRED";
    events.push({ type: "gameover", label: world.overReason });
    return;
  }

  // Smooth steering wheel
  const steerLerp = 1 - Math.exp(-13 * dt);
  world.steerAngle += (input.steer - world.steerAngle) * steerLerp;

  // Longitudinal Ackermann propulsion
  const maxFwd = 138;
  const maxRev = 95;
  const accel = 210;
  const brakeDecel = 310;
  const coastDecel = 120;

  if (input.brake) {
    if (Math.abs(world.parkVel) <= brakeDecel * dt) world.parkVel = 0;
    else world.parkVel -= Math.sign(world.parkVel) * brakeDecel * dt;
  } else if (input.throttle) {
    if (world.gear === "D") {
      world.parkVel = Math.min(maxFwd, world.parkVel + accel * dt);
    } else {
      world.parkVel = Math.max(-maxRev, world.parkVel - accel * dt);
    }
  } else {
    if (Math.abs(world.parkVel) <= coastDecel * dt) world.parkVel = 0;
    else world.parkVel -= Math.sign(world.parkVel) * coastDecel * dt;
  }

  // True bicycle Ackermann turning (reverses yaw direction naturally when backing up!)
  const wheelbase = 48;
  const maxWheelRad = 0.62;
  const delta = world.steerAngle * maxWheelRad;
  const nextAngle = world.parkAngle + (world.parkVel / wheelbase) * Math.tan(delta) * dt;
  const nextX = world.parkX + Math.cos(nextAngle) * world.parkVel * dt;
  const nextY = world.parkY + Math.sin(nextAngle) * world.parkVel * dt;

  // Plaza wall bounds + obstacle AABB collision check (car radius ~22px)
  const margin = 24;
  let collided =
    nextX < margin ||
    nextX > CURB_W - margin ||
    nextY < margin ||
    nextY > ROAD_VIEW_H - margin;

  if (!collided) {
    for (const obs of world.parkStage.obstacles) {
      const halfW = obs.w / 2 + 17;
      const halfH = obs.h / 2 + 17;
      if (Math.abs(nextX - obs.x) < halfW && Math.abs(nextY - obs.y) < halfH) {
        collided = true;
        break;
      }
    }
  }

  if (collided) {
    world.parkVel = -world.parkVel * 0.25;
    if (world.timeSec >= world.invulnUntil) {
      world.integrity = Math.max(0, world.integrity - 1);
      world.invulnUntil = world.timeSec + 0.85;
      events.push({ type: "bump", label: "CURB SCRAPE!" });
      if (world.integrity <= 0) {
        world.over = true;
        world.overReason = "TOO MANY BUMPS";
        events.push({ type: "gameover", label: world.overReason });
        return;
      }
    }
  } else {
    world.parkX = nextX;
    world.parkY = nextY;
    world.parkAngle = nextAngle;
  }

  world.speed = Math.abs(world.parkVel);
  world.rpm01 = Math.min(1, 0.14 + (Math.abs(world.parkVel) / maxFwd) * 0.65);

  // Check bay alignment (accepts either nose-in or reverse-in parallel alignment!)
  const st = world.parkStage;
  const dist = Math.hypot(world.parkX - st.bayX, world.parkY - st.bayY);
  const diffFwd = Math.abs(normalizeAngleDiff(world.parkAngle, st.bayAngle));
  const diffRev = Math.abs(normalizeAngleDiff(world.parkAngle, st.bayAngle + Math.PI));
  const angleErrDeg = (Math.min(diffFwd, diffRev) * 180) / Math.PI;

  if (dist < 16 && angleErrDeg < 12 && Math.abs(world.parkVel) < 20) {
    world.parkHoldSec += dt;
    if (world.parkHoldSec >= 0.5) {
      const stageBonus = 600 + Math.round(world.timeLeftSec * 12) + world.integrity * 100;
      world.score += stageBonus;
      world.parkHoldSec = 0;

      if (world.parkStageIdx < 2) {
        world.parkStageIdx += 1;
        const nextStage = buildParkStage(world.parkStageIdx);
        world.parkStage = nextStage;
        world.parkX = nextStage.startX;
        world.parkY = nextStage.startY;
        world.parkAngle = nextStage.startAngle;
        world.parkVel = 0;
        world.gear = "D";
        events.push({
          type: "stage-clear",
          label: `BAY ${world.parkStageIdx} PARKED! +${stageBonus}`,
          value: stageBonus,
        });
      } else {
        world.missionCleared = true;
        world.over = true;
        world.overReason = "ALL 3 BAYS PARKED PERFECTLY!";
        events.push({ type: "mission-clear", label: world.overReason, value: world.score });
      }
    }
  } else {
    world.parkHoldSec = Math.max(0, world.parkHoldSec - dt * 2);
  }
}

export function stepCurbWorld(
  world: CurbWorld,
  input: CurbInput,
  dt: number,
  rng: () => number,
): CurbEvent[] {
  const events: CurbEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;

  if (world.mission === "park") {
    stepParkMission(world, input, dt, events);
    return events;
  }

  // Smooth progressive steering (~110ms full lock)
  const steerRamp = 1 - Math.exp(-15 * dt);
  world.steerAngle += (input.steer - world.steerAngle) * steerRamp;

  // Longitudinal speed integration
  const maxSpeed =
    world.mission === "speed"
      ? 680
      : world.difficulty === "ruthless"
        ? 630
        : world.difficulty === "casual"
          ? 520
          : 585;
  const minSpeed = 120;

  if (input.brake) {
    world.speed = Math.max(minSpeed, world.speed - 430 * dt);
  } else if (input.throttle) {
    world.speed = Math.min(maxSpeed, world.speed + 265 * dt);
  } else {
    // Natural cruise velocity around 310 px/s (~100 km/h) so driving feels responsive even one-handed
    const cruise = world.mission === "fuel" ? 265 : 335;
    if (world.speed < cruise) world.speed = Math.min(cruise, world.speed + 125 * dt);
    else world.speed = Math.max(cruise, world.speed - 75 * dt);
  }

  const speedRatio = Math.max(0, Math.min(1, (world.speed - minSpeed) / (maxSpeed - minSpeed)));
  world.rpm01 = Math.min(1, 0.2 + speedRatio * 0.8);

  const prevDistPx = world.distanceM * 14;
  const dPx = world.speed * dt;
  world.distanceM += dPx / 14;
  const distPx = world.distanceM * 14;

  // Lateral steering & Drift physics
  const isDrifting = (input.drift || world.mission === "drift") && Math.abs(world.steerAngle) > 0.35 && world.speed > 260;
  const latSpeed = (isDrifting ? 345 : 295) * (0.65 + speedRatio * 0.45);
  world.playerLatX += world.steerAngle * latSpeed * dt;

  // In Drift Alley, road curve imparts slight centrifugal pull so steering into bends feels juicy
  if (world.mission === "drift") {
    const curveDelta = getRoadCenterX("drift", distPx) - getRoadCenterX("drift", prevDistPx);
    world.playerLatX -= curveDelta * 0.82;
  }

  // Soft curb clamping
  const maxLat = ROAD_WIDTH / 2 - 22;
  let curbScrape = false;
  if (world.playerLatX < -maxLat) {
    world.playerLatX = -maxLat;
    curbScrape = true;
  } else if (world.playerLatX > maxLat) {
    world.playerLatX = maxLat;
    curbScrape = true;
  }
  if (curbScrape) {
    world.speed = Math.max(minSpeed, world.speed - 210 * dt);
  }

  // Heading & slip angle
  const targetSlip = isDrifting ? world.steerAngle * 0.38 : world.steerAngle * 0.14;
  world.driftSlip += (targetSlip - world.driftSlip) * (1 - Math.exp(-10 * dt));
  world.playerHeading = world.driftSlip;

  // Record twin tire skid marks during drifts
  const roadCx = getRoadCenterX(world.mission, distPx);
  const playerScreenX = roadCx + world.playerLatX;
  for (let i = world.skids.length - 1; i >= 0; i--) {
    world.skids[i].y1 += dPx;
    world.skids[i].y2 += dPx;
    world.skids[i].alpha -= dt * 0.55;
    if (world.skids[i].alpha <= 0 || world.skids[i].y1 > ROAD_VIEW_H + 40) {
      world.skids.splice(i, 1);
    }
  }
  if (Math.abs(world.driftSlip) > 0.22 && !curbScrape) {
    const pts = Math.round(dt * 95 * (1 + speedRatio));
    world.driftPoints += pts;
    world.score += pts;
    const prevCx = getRoadCenterX(world.mission, prevDistPx) + world.playerLatX;
    for (const tireOff of [-12, 12]) {
      world.skids.push({
        x1: prevCx + tireOff,
        y1: PLAYER_ROAD_Y + 22,
        x2: playerScreenX + tireOff,
        y2: PLAYER_ROAD_Y + 22 - dPx,
        alpha: 0.62,
      });
    }
    if (world.skids.length > 120) {
      world.skids.splice(0, world.skids.length - 120);
    }
  }

  // Base distance scoring
  world.score += Math.round((dPx / 14) * (1.2 + speedRatio * 2.2));

  // Mission-specific rules
  if (world.mission === "fuel") {
    // Quadratic fuel economy: smooth cruising sips fuel, full throttle burns fast
    const burnRate = 1.6 + speedRatio * speedRatio * 5.8;
    world.fuel = Math.max(0, world.fuel - burnRate * dt);
    if (world.fuel <= 0) {
      world.over = true;
      world.overReason = "OUT OF FUEL";
      events.push({ type: "gameover", label: world.overReason });
      return events;
    }
    if (!world.missionCleared && world.distanceM >= 1400) {
      world.missionCleared = true;
      world.score += 1000;
      events.push({ type: "mission-clear", label: "ECO TARGET 1400M! +1000" });
    }
  } else if (world.mission === "speed") {
    world.timeLeftSec = Math.max(0, world.timeLeftSec - dt);
    const kmh = world.speed / 3.1;
    if (kmh >= 165) {
      world.speedQuota = Math.min(100, world.speedQuota + dt * 5.4);
      world.score += Math.round(dt * 85);
    }
    if (world.speedQuota >= 100 && !world.missionCleared) {
      world.missionCleared = true;
      const bonus = 1200 + Math.round(world.timeLeftSec * 25);
      world.score += bonus;
      world.over = true;
      world.overReason = `SPEED RUN CLEARED! +${bonus}`;
      events.push({ type: "mission-clear", label: world.overReason, value: world.score });
      return events;
    }
    if (world.timeLeftSec <= 0) {
      world.over = true;
      world.overReason = `TIME UP · ${Math.round(world.speedQuota)}% QUOTA`;
      events.push({ type: "gameover", label: world.overReason });
      return events;
    }
  }

  // Update AI traffic cars with car-following, anti-4-lane-wall pacing & 1.1s turn-signal telegraph
  for (const car of world.traffic) {
    // 1. Same-lane car-following so faster AI cars never overlap slower trucks in front of them
    for (const lead of world.traffic) {
      if (lead.id === car.id) continue;
      if (lead.lane === car.lane && lead.y < car.y && car.y - lead.y < 140) {
        car.speed = Math.min(car.speed, lead.speed);
      }
    }

    const prevY = car.y;
    car.y += (world.speed - car.speed) * dt;

    // 2. Anti-4-lane rolling-wall governor: if closing into a 3-lane pack across the band, yield pace
    if (!hasOpenHighwayLane(world.traffic, car.y, 135)) {
      // Find average speed of neighboring cars in that band and stay cleanly staggered outside it
      let avgSpd = car.speed;
      let cnt = 0;
      for (const other of world.traffic) {
        if (other.id !== car.id && Math.abs(other.y - car.y) <= 135) {
          avgSpd += other.speed;
          cnt++;
        }
      }
      if (cnt > 0) car.speed = avgSpd / (cnt + 1);
      // Keep car on its prior side of the pack so the 4th lane remains passable
      car.y = prevY + (world.speed - car.speed) * dt;
      if (!hasOpenHighwayLane(world.traffic, car.y, 135)) {
        car.y = prevY <= car.y ? prevY - 4 : prevY + 4;
      }
    }

    if (car.signalTimer > 0) {
      car.signalTimer -= dt;
      if (car.signalTimer <= 0 && car.signalDir !== 0) {
        const desired = car.lane + car.signalDir;
        if (desired >= 0 && desired < LANE_COUNT) {
          // Only commit lane shift if lane is still clear & leaves >=1 highway lane open
          const laneBlocked = world.traffic.some(
            (o) =>
              o.id !== car.id &&
              (o.lane === desired || o.targetLane === desired) &&
              Math.abs(o.y - car.y) < 135,
          );
          if (!laneBlocked) {
            const origTarget = car.targetLane;
            car.targetLane = desired;
            if (!hasOpenHighwayLane(world.traffic, car.y, 130)) {
              car.targetLane = origTarget;
            }
          }
        }
        car.signalDir = 0;
      }
    } else if (car.lane !== car.targetLane) {
      const destX = laneToLatX(car.targetLane);
      const step = 115 * dt;
      if (Math.abs(destX - car.latX) <= step) {
        car.latX = destX;
        car.lane = car.targetLane;
      } else {
        car.latX += Math.sign(destX - car.latX) * step;
      }
    } else {
      // Consider starting a telegraphed lane shift only while well ahead of player
      car.laneShiftCooldown -= dt;
      if (
        car.laneShiftCooldown <= 0 &&
        car.y > -20 &&
        car.y < PLAYER_ROAD_Y - 140 &&
        car.kind !== "truck"
      ) {
        car.laneShiftCooldown = 4.0 + rng() * 3.5;
        if (rng() < 0.28) {
          const dir: -1 | 1 =
            car.lane === 0
              ? 1
              : car.lane === LANE_COUNT - 1
                ? -1
                : rng() < 0.5
                  ? -1
                  : 1;
          const desired = car.lane + dir;
          const busy = world.traffic.some(
            (o) =>
              o.id !== car.id &&
              (o.lane === desired || o.targetLane === desired) &&
              Math.abs(o.y - car.y) < 160,
          );
          if (!busy) {
            car.signalDir = dir;
            car.signalTimer = 1.1;
          }
        }
      }
    }

    // Collision & Near-Miss detection against player (36x66 hitbox)
    const dx = Math.abs(world.playerLatX - car.latX);
    const dy = Math.abs(PLAYER_ROAD_Y - car.y);
    const hitX = (34 + car.w) * 0.5 - 3;
    const hitY = (64 + car.h) * 0.5 - 4;

    if (dx < hitX && dy < hitY) {
      if (world.timeSec >= world.invulnUntil) {
        world.integrity = Math.max(0, world.integrity - 1);
        world.invulnUntil = world.timeSec + 1.25;
        world.nearMissStreak = 0;
        world.speed = Math.max(minSpeed, world.speed * 0.52);
        // Push car cleanly away so player isn't double-hit
        car.y -= 95;
        events.push({
          type: "bump",
          label: world.integrity > 0 ? `IMPACT! ${world.integrity} LEFT` : "TOTALED!",
          pan: Math.max(-1, Math.min(1, car.latX / (ROAD_WIDTH / 2))),
        });
        if (world.integrity <= 0) {
          world.over = true;
          world.overReason = "VEHICLE DISABLED IN TRAFFIC";
          events.push({ type: "gameover", label: world.overReason });
          return events;
        }
      }
    } else if (
      !car.grazed &&
      world.speed > 275 &&
      dy < hitY + 12 &&
      dx >= hitX &&
      dx <= hitX + 24
    ) {
      car.grazed = true;
      world.nearMissCount += 1;
      world.nearMissStreak =
        world.timeSec - world.lastNearMissAt < 4.0 ? world.nearMissStreak + 1 : 1;
      world.lastNearMissAt = world.timeSec;
      const bonus = 50 + Math.min(150, (world.nearMissStreak - 1) * 25);
      world.score += bonus;
      if (world.mission === "speed") {
        world.speedQuota = Math.min(100, world.speedQuota + 4.5);
      }
      events.push({
        type: "near-miss",
        label:
          world.nearMissStreak >= 2
            ? `NEAR MISS ×${world.nearMissStreak} +${bonus}`
            : `NEAR MISS +${bonus}`,
        value: bonus,
        pan: Math.max(-1, Math.min(1, car.latX / (ROAD_WIDTH / 2))),
      });
    }
  }

  // Fuel pickup motion & collection (Fuel Saver mission)
  for (const fp of world.fuelPickups) {
    if (fp.collected) continue;
    fp.y += world.speed * dt;
    if (Math.abs(fp.latX - world.playerLatX) < 34 && Math.abs(fp.y - PLAYER_ROAD_Y) < 42) {
      fp.collected = true;
      world.fuel = Math.min(100, world.fuel + 28);
      world.score += 120;
      events.push({ type: "fuel", label: "+28% FUEL" });
    }
  }

  // Prune behind viewport
  world.traffic = world.traffic.filter((c) => c.y < ROAD_VIEW_H + 170 && c.y > -520);
  world.fuelPickups = world.fuelPickups.filter((f) => !f.collected && f.y < ROAD_VIEW_H + 80);

  // Distance-based traffic spawning
  world.nextSpawnDist -= dPx;
  if (world.nextSpawnDist <= 0) {
    spawnTrafficCar(world, -110, rng);
    const baseSpacing =
      world.mission === "speed"
        ? 145
        : world.mission === "drift"
          ? 245
          : world.difficulty === "ruthless"
            ? 145
            : world.difficulty === "casual"
              ? 220
              : 175;
    world.nextSpawnDist = baseSpacing + rng() * 95;
  }

  if (world.mission === "fuel") {
    world.nextFuelDist -= dPx;
    if (world.nextFuelDist <= 0) {
      const lane = Math.floor(rng() * LANE_COUNT);
      world.fuelPickups.push({
        id: world.nextId++,
        lane,
        latX: laneToLatX(lane),
        y: -80,
        collected: false,
      });
      world.nextFuelDist = 620 + rng() * 260;
    }
  }

  return events;
}
