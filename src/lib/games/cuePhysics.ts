/**
 * Shared deterministic 2D fixed-timestep & continuous Time-of-Impact (TOI)
 * cue/striker rigid-body physics engine for Inkwell cue/parlor sports
 * (Snooker, Carrom, 8-Ball Pool).
 *
 * Uses strictly IEEE-754 deterministic `+ - * / Math.sqrt` inside simulation
 * steps (zero trig/exp/pow calls) so V8 and JavaScriptCore match bit-for-bit
 * when launched with Host-quantized velocity vectors.
 */

export type CueTablePreset = "snooker-15" | "snooker-6" | "eight-ball" | "carrom";

export type CueBodyKind =
  | "cue"
  | "striker"
  | "red"
  | "yellow"
  | "green"
  | "brown"
  | "blue"
  | "pink"
  | "black"
  | "solid"
  | "stripe"
  | "eight"
  | "carrom-white"
  | "carrom-black"
  | "queen";

export interface CueBody {
  id: number;
  kind: CueBodyKind;
  value: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  wx: number; // Radius-scaled rolling spin (u/s); unused when hasRollingSpin=false
  wy: number;
  sz: number; // Side English spin (u/s)
  r: number;
  m: number;
  pocketed: boolean;
}

export interface CushionSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  ux: number; // Unit tangent A -> B
  uy: number;
  len: number;
  nx: number; // Unit normal pointing into playing surface
  ny: number;
}

export interface PocketSpec {
  id: number;
  x: number;
  y: number;
  drawRadius: number;
  dropRadius: number;
}

export interface TableGeometry {
  preset: CueTablePreset;
  width: number;
  height: number;
  ballRadius: number;
  segments: CushionSegment[];
  knuckles: Array<{ x: number; y: number; r: number }>;
  pockets: PocketSpec[];
  hasRollingSpin: boolean;
  eBall: number;
  eRail: number;
  muSlide: number;
  muRoll: number;
  viscousDrag: number;
  gravity: number;
  stopSpeed: number;
}

export interface ShotInput {
  strikerId: number;
  vx: number;
  vy: number;
  spinX: number; // [-0.75, 0.75] side English
  spinY: number; // [-0.75, 0.75] follow (+) / draw (-)
}

export interface PhysicsEvent {
  type: "ball-ball" | "rail" | "pocket";
  t: number;
  aId: number;
  bId?: number;
  speed: number;
  x: number;
  y: number;
}

export const CUE_FIXED_DT = 1 / 120;
const MAX_SUBSTEPS_PER_FRAME = 6;
const MAX_TOI_ITERS = 20;
const GRAVITY_ACCEL = 980;

export function quantizeCoord(v: number): number {
  return Math.round(v * 1024) / 1024;
}

export function quantizeVel(v: number): number {
  return Math.round(v * 4096) / 4096;
}

function makeSegment(ax: number, ay: number, bx: number, by: number, nx: number, ny: number): CushionSegment {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.sqrt(dx * dx + dy * dy);
  const ux = len > 0 ? dx / len : 1;
  const uy = len > 0 ? dy / len : 0;
  const nLen = Math.sqrt(nx * nx + ny * ny) || 1;
  return { ax, ay, bx, by, ux, uy, len, nx: nx / nLen, ny: ny / nLen };
}

/**
 * Builds a parametric 6-pocket rectangular cue table with tangent rounded pocket knuckles
 * and angled throat catchers (prevents corner clipping at any shot speed).
 */
export function createSixPocketTable(
  preset: "snooker-15" | "snooker-6" | "eight-ball",
): TableGeometry {
  const isSnooker = preset !== "eight-ball";
  const W = 1000;
  const H = 500;
  const ballRadius = isSnooker ? 7.35 : 11.25;
  const cornerCut = isSnooker ? 25 : 37;
  const sideHalf = isSnooker ? 21 : 30;
  const cornerRk = isSnooker ? 10.5 : 4.5;
  const sideRk = isSnooker ? 11.5 : 4.5;

  const pockets: PocketSpec[] = isSnooker
    ? [
        { id: 0, x: -3, y: -3, drawRadius: 18, dropRadius: 17.5 },
        { id: 1, x: 500, y: -9, drawRadius: 19, dropRadius: 18.5 },
        { id: 2, x: 1003, y: -3, drawRadius: 18, dropRadius: 17.5 },
        { id: 3, x: -3, y: 503, drawRadius: 18, dropRadius: 17.5 },
        { id: 4, x: 500, y: 509, drawRadius: 19, dropRadius: 18.5 },
        { id: 5, x: 1003, y: 503, drawRadius: 18, dropRadius: 17.5 },
      ]
    : [
        { id: 0, x: -5, y: -5, drawRadius: 27, dropRadius: 26.5 },
        { id: 1, x: 500, y: -13, drawRadius: 28, dropRadius: 27.5 },
        { id: 2, x: 1005, y: -5, drawRadius: 27, dropRadius: 26.5 },
        { id: 3, x: -5, y: 505, drawRadius: 27, dropRadius: 26.5 },
        { id: 4, x: 500, y: 513, drawRadius: 28, dropRadius: 27.5 },
        { id: 5, x: 1005, y: 505, drawRadius: 27, dropRadius: 26.5 },
      ];

  // 6 straight inner cushion rails
  const segments: CushionSegment[] = [
    // Top-left, Top-right (inward normal +y)
    makeSegment(cornerCut, 0, 500 - sideHalf, 0, 0, 1),
    makeSegment(500 + sideHalf, 0, W - cornerCut, 0, 0, 1),
    // Bottom-left, Bottom-right (inward normal -y)
    makeSegment(cornerCut, H, 500 - sideHalf, H, 0, -1),
    makeSegment(500 + sideHalf, H, W - cornerCut, H, 0, -1),
    // Left (inward normal +x)
    makeSegment(0, cornerCut, 0, H - cornerCut, 1, 0),
    // Right (inward normal -x)
    makeSegment(W, cornerCut, W, H - cornerCut, -1, 0),
  ];

  // Rounded tangent knuckles centered just behind each cushion edge so curves join rails seamlessly
  const knuckles = [
    // Top-left corner
    { x: cornerCut, y: -cornerRk, r: cornerRk },
    { x: -cornerRk, y: cornerCut, r: cornerRk },
    // Top-center
    { x: 500 - sideHalf, y: -sideRk, r: sideRk },
    { x: 500 + sideHalf, y: -sideRk, r: sideRk },
    // Top-right corner
    { x: W - cornerCut, y: -cornerRk, r: cornerRk },
    { x: W + cornerRk, y: cornerCut, r: cornerRk },
    // Bottom-left corner
    { x: cornerCut, y: H + cornerRk, r: cornerRk },
    { x: -cornerRk, y: H - cornerCut, r: cornerRk },
    // Bottom-center
    { x: 500 - sideHalf, y: H + sideRk, r: sideRk },
    { x: 500 + sideHalf, y: H + sideRk, r: sideRk },
    // Bottom-right corner
    { x: W - cornerCut, y: H + cornerRk, r: cornerRk },
    { x: W + cornerRk, y: H - cornerCut, r: cornerRk },
  ];

  return {
    preset,
    width: W,
    height: H,
    ballRadius,
    segments,
    knuckles,
    pockets,
    hasRollingSpin: true,
    eBall: isSnooker ? 0.94 : 0.93,
    eRail: isSnooker ? 0.80 : 0.82,
    muSlide: isSnooker ? 0.21 : 0.20,
    muRoll: isSnooker ? 0.022 : 0.036,
    viscousDrag: isSnooker ? 0.08 : 0.16,
    gravity: GRAVITY_ACCEL,
    stopSpeed: isSnooker ? 2.2 : 4.2,
  };
}

export function createCarromTable(): TableGeometry {
  const S = 800;
  return {
    preset: "carrom",
    width: S,
    height: S,
    ballRadius: 17.2,
    segments: [
      makeSegment(0, 0, S, 0, 0, 1),
      makeSegment(0, S, S, S, 0, -1),
      makeSegment(0, 0, 0, S, 1, 0),
      makeSegment(S, 0, S, S, -1, 0),
    ],
    knuckles: [],
    pockets: [
      { id: 0, x: 35, y: 35, drawRadius: 25.5, dropRadius: 25.2 },
      { id: 1, x: S - 35, y: 35, drawRadius: 25.5, dropRadius: 25.2 },
      { id: 2, x: 35, y: S - 35, drawRadius: 25.5, dropRadius: 25.2 },
      { id: 3, x: S - 35, y: S - 35, drawRadius: 25.5, dropRadius: 25.2 },
    ],
    hasRollingSpin: false,
    eBall: 0.92,
    eRail: 0.84,
    muSlide: 0.062,
    muRoll: 0.062,
    viscousDrag: 0.032,
    gravity: GRAVITY_ACCEL,
    stopSpeed: 2.2,
  };
}

export function applyShotInput(
  bodies: CueBody[],
  shot: ShotInput,
  hasRollingSpin: boolean,
): boolean {
  const striker = bodies.find((b) => b.id === shot.strikerId && !b.pocketed);
  if (!striker) return false;
  const qvx = quantizeVel(shot.vx);
  const qvy = quantizeVel(shot.vy);
  striker.vx = qvx;
  striker.vy = qvy;

  if (hasRollingSpin) {
    // Clamp tip offset inside safe miscue radius <= 0.75
    const s2 = shot.spinX * shot.spinX + shot.spinY * shot.spinY;
    let sx = shot.spinX;
    let sy = shot.spinY;
    if (s2 > 0.75 * 0.75) {
      const k = 0.75 / Math.sqrt(s2);
      sx *= k;
      sy *= k;
    }
    const speed = Math.sqrt(qvx * qvx + qvy * qvy);
    const spinScale = 2.5 * sy;
    striker.wx = quantizeVel(spinScale * qvx);
    striker.wy = quantizeVel(spinScale * qvy);
    striker.sz = quantizeVel(2.5 * sx * speed);
  } else {
    striker.wx = 0;
    striker.wy = 0;
    striker.sz = 0;
  }
  return true;
}

function sweptCircleToCircleTOI(
  p1x: number,
  p1y: number,
  v1x: number,
  v1y: number,
  r1: number,
  p2x: number,
  p2y: number,
  v2x: number,
  v2y: number,
  r2: number,
  maxDt: number,
): number | null {
  const px = p1x - p2x;
  const py = p1y - p2y;
  const vx = v1x - v2x;
  const vy = v1y - v2y;
  const sumR = r1 + r2;

  const a = vx * vx + vy * vy;
  if (a < 1e-10) return null;
  const h = px * vx + py * vy;
  if (h >= 0) return null; // Not approaching
  const c = px * px + py * py - sumR * sumR;
  if (c <= 0) return 0; // Already overlapping & approaching
  const disc = h * h - a * c;
  if (disc < 0) return null;
  // Citardauq's cancellation-free root
  const t = c / (-h + Math.sqrt(disc));
  if (t >= 0 && t <= maxDt) return t;
  return null;
}

function sweptCircleToSegmentTOI(
  px: number,
  py: number,
  vx: number,
  vy: number,
  r: number,
  seg: CushionSegment,
  maxDt: number,
): number | null {
  const vn = vx * seg.nx + vy * seg.ny;
  if (vn >= -1e-9) return null;
  const d0 = (px - seg.ax) * seg.nx + (py - seg.ay) * seg.ny;
  if (d0 < r - 0.5) return null; // Behind or far past rail face (inside pocket opening)

  const t = d0 <= r ? 0 : (d0 - r) / -vn;
  if (t > maxDt) return null;
  const hitX = px + vx * t;
  const hitY = py + vy * t;
  const proj = (hitX - seg.ax) * seg.ux + (hitY - seg.ay) * seg.uy;
  if (proj >= 0 && proj <= seg.len) return t;
  return null;
}

function resolveBallBallCollision(
  a: CueBody,
  b: CueBody,
  table: TableGeometry,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const minDist = a.r + b.r;
  const nx = dist > 1e-8 ? dx / dist : 1;
  const ny = dist > 1e-8 ? dy / dist : 0;

  if (dist < minDist - 0.01) {
    const overlap = minDist - dist;
    const invSum = 1 / a.m + 1 / b.m;
    a.x -= nx * overlap * ((1 / a.m) / invSum);
    a.y -= ny * overlap * ((1 / a.m) / invSum);
    b.x += nx * overlap * ((1 / b.m) / invSum);
    b.y += ny * overlap * ((1 / b.m) / invSum);
  }

  const rvx = a.vx - b.vx;
  const rvy = a.vy - b.vy;
  const vn = rvx * nx + rvy * ny;
  if (vn <= 0) return 0;

  const invMassSum = 1 / a.m + 1 / b.m;
  const jn = (-(1 + table.eBall) * vn) / invMassSum;

  a.vx += (jn / a.m) * nx;
  a.vy += (jn / a.m) * ny;
  b.vx -= (jn / b.m) * nx;
  b.vy -= (jn / b.m) * ny;

  // Tangent throw + side-spin contact transfer
  if (table.hasRollingSpin) {
    const tx = -ny;
    const ty = nx;
    const vtPatch = rvx * tx + rvy * ty + 0.42 * (a.sz + b.sz);
    const maxJt = 0.045 * (jn < 0 ? -jn : jn);
    let jt = -vtPatch / invMassSum;
    if (jt > maxJt) jt = maxJt;
    else if (jt < -maxJt) jt = -maxJt;
    a.vx += (jt / a.m) * tx;
    a.vy += (jt / a.m) * ty;
    b.vx -= (jt / b.m) * tx;
    b.vy -= (jt / b.m) * ty;
    a.sz *= 0.85;
    b.sz *= 0.85;
  }

  return vn;
}

function resolveStaticCircleBounce(
  b: CueBody,
  kx: number,
  ky: number,
  kr: number,
  eRail: number,
): number {
  const dx = b.x - kx;
  const dy = b.y - ky;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const nx = dist > 1e-8 ? dx / dist : 0;
  const ny = dist > 1e-8 ? dy / dist : 1;
  const minDist = b.r + kr;
  if (dist < minDist) {
    b.x = kx + nx * (minDist + 0.02);
    b.y = ky + ny * (minDist + 0.02);
  }
  const vn = b.vx * nx + b.vy * ny;
  if (vn >= 0) return 0;
  // Pocket knuckle jaw absorption + normal bounce
  const tx = -ny;
  const ty = nx;
  const vt = (b.vx * tx + b.vy * ty) * 0.94;
  const nextVn = -eRail * 0.92 * vn;
  b.vx = nextVn * nx + vt * tx;
  b.vy = nextVn * ny + vt * ty;
  b.sz *= 0.88;
  return -vn;
}

function resolveSegmentBounce(
  b: CueBody,
  seg: CushionSegment,
  table: TableGeometry,
): number {
  const vn = b.vx * seg.nx + b.vy * seg.ny;
  if (vn >= 0) return 0;

  const tx = -seg.ny;
  const ty = seg.nx;
  const vt = b.vx * tx + b.vy * ty;
  const nextVn = -table.eRail * vn;
  let nextVt = vt;

  if (table.hasRollingSpin) {
    nextVt += 0.16 * b.sz;
    b.sz = 0.62 * b.sz - 0.18 * vt;
  }

  b.vx = nextVn * seg.nx + nextVt * tx;
  b.vy = nextVn * seg.ny + nextVt * ty;

  const d0 = (b.x - seg.ax) * seg.nx + (b.y - seg.ay) * seg.ny;
  if (d0 < b.r) {
    b.x += seg.nx * (b.r - d0 + 0.02);
    b.y += seg.ny * (b.r - d0 + 0.02);
  }
  return -vn;
}

function checkPocketCapture(
  bodies: CueBody[],
  table: TableGeometry,
  eventsOut: PhysicsEvent[],
  simClock: number,
): void {
  const padOut = 4;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed) continue;

    let hitPocket: PocketSpec | null = null;
    for (let k = 0; k < table.pockets.length; k++) {
      const p = table.pockets[k];
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      if (dx * dx + dy * dy <= p.dropRadius * p.dropRadius) {
        hitPocket = p;
        break;
      }
    }

    // Safety throat capture strictly near pocket openings if high speed overshot dropRadius in one sub-step
    if (
      !hitPocket &&
      table.preset !== "carrom" &&
      (b.x < -padOut || b.x > table.width + padOut || b.y < -padOut || b.y > table.height + padOut)
    ) {
      let bestDistSq = Infinity;
      let candidate: PocketSpec | null = null;
      for (let k = 0; k < table.pockets.length; k++) {
        const p = table.pockets[k];
        const dSq = (b.x - p.x) * (b.x - p.x) + (b.y - p.y) * (b.y - p.y);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          candidate = p;
        }
      }
      if (candidate && bestDistSq <= candidate.drawRadius * candidate.drawRadius * 4) {
        hitPocket = candidate;
      }
    }

    if (hitPocket) {
      const speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      b.pocketed = true;
      b.vx = 0;
      b.vy = 0;
      b.wx = 0;
      b.wy = 0;
      b.sz = 0;
      eventsOut.push({
        type: "pocket",
        t: simClock,
        aId: b.id,
        bId: hitPocket.id,
        speed,
        x: hitPocket.x,
        y: hitPocket.y,
      });
    }
  }
}

function applyClothFriction(bodies: CueBody[], table: TableGeometry, dt: number): void {
  const aSlide = table.muSlide * table.gravity;
  const aRoll = table.muRoll * table.gravity;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed) continue;

    if (!table.hasRollingSpin) {
      const spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (spd <= table.stopSpeed) {
        b.vx = 0;
        b.vy = 0;
      } else {
        const nextSpd = Math.max(0, spd * (1 - table.viscousDrag * dt) - aRoll * dt);
        if (nextSpd <= table.stopSpeed) {
          b.vx = 0;
          b.vy = 0;
        } else {
          const k = nextSpd / spd;
          b.vx *= k;
          b.vy *= k;
        }
      }
      continue;
    }

    // Two-regime sliding -> natural rolling sphere physics
    let dtRem = dt;
    const slipX = b.vx - b.wx;
    const slipY = b.vy - b.wy;
    const slip = Math.sqrt(slipX * slipX + slipY * slipY);

    if (slip > 0.5) {
      const slipRate = 3.5 * aSlide; // 1 + 5/2 = 7/2
      const tSync = slip / slipRate;
      const dtSlide = tSync < dtRem ? tSync : dtRem;
      const ux = slipX / slip;
      const uy = slipY / slip;
      b.vx -= aSlide * dtSlide * ux;
      b.vy -= aSlide * dtSlide * uy;
      b.wx += 2.5 * aSlide * dtSlide * ux;
      b.wy += 2.5 * aSlide * dtSlide * uy;
      dtRem -= dtSlide;
      if (dtRem > 0) {
        b.wx = b.vx;
        b.wy = b.vy;
      }
    } else {
      b.wx = b.vx;
      b.wy = b.vy;
    }

    if (dtRem > 0) {
      const spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (spd > 0) {
        const nextSpd = Math.max(0, spd * (1 - table.viscousDrag * dtRem) - aRoll * dtRem);
        if (nextSpd <= 0) {
          b.vx = 0;
          b.vy = 0;
          b.wx = 0;
          b.wy = 0;
        } else {
          const k = nextSpd / spd;
          b.vx *= k;
          b.vy *= k;
          b.wx = b.vx;
          b.wy = b.vy;
        }
      }
    }

    // Side English massé swerve & spin decay
    if (b.sz !== 0) {
      const spdNow = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
      if (spdNow > 8 && (b.sz > 25 || b.sz < -25)) {
        const perpX = -b.vy / spdNow;
        const perpY = b.vx / spdNow;
        const swerveAccel = 0.042 * b.sz * dt;
        b.vx += perpX * swerveAccel;
        b.vy += perpY * swerveAccel;
      }
      const sign = b.sz > 0 ? 1 : -1;
      const mag = Math.max(0, (b.sz > 0 ? b.sz : -b.sz) - 38 * dt);
      b.sz = mag < 1.0 ? 0 : sign * mag;
    }

    // Pocket bevel gravity pull when overhanging mouth (prevents hovering on pocket lips)
    let inPocketLip = false;
    for (let k = 0; k < table.pockets.length; k++) {
      const p = table.pockets[k];
      const pdx = p.x - b.x;
      const pdy = p.y - b.y;
      const pdSq = pdx * pdx + pdy * pdy;
      const lipR = p.dropRadius + b.r * 0.42;
      if (pdSq > 1e-6 && pdSq <= lipR * lipR) {
        const pd = Math.sqrt(pdSq);
        const depth = 1 - pd / lipR;
        const pull = (table.preset === "carrom" ? 210 : 280) * depth * dt;
        b.vx += (pdx / pd) * pull;
        b.vy += (pdy / pd) * pull;
        inPocketLip = true;
        break;
      }
    }

    const finalV = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    const finalW = Math.sqrt(b.wx * b.wx + b.wy * b.wy);
    if (!inPocketLip && finalV <= table.stopSpeed && finalW <= table.stopSpeed) {
      b.vx = 0;
      b.vy = 0;
      b.wx = 0;
      b.wy = 0;
    }
  }
}

function stepFixedSubstep(
  bodies: CueBody[],
  table: TableGeometry,
  dt: number,
  eventsOut: PhysicsEvent[],
  simClock: number,
): void {
  let rem = dt;
  let localT = simClock;

  for (let iter = 0; iter < MAX_TOI_ITERS && rem > 1e-7; iter++) {
    let minT = rem;
    let bestKind: "ball" | "seg" | "knuckle" | null = null;
    let bestA = -1;
    let bestB = -1;

    // 1. Swept Ball-Ball pairs
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.pocketed) continue;
      for (let j = i + 1; j < bodies.length; j++) {
        const b = bodies[j];
        if (b.pocketed) continue;
        if (a.vx === 0 && a.vy === 0 && b.vx === 0 && b.vy === 0) continue;
        const toi = sweptCircleToCircleTOI(a.x, a.y, a.vx, a.vy, a.r, b.x, b.y, b.vx, b.vy, b.r, minT);
        if (toi !== null && toi <= minT) {
          minT = toi;
          bestKind = "ball";
          bestA = i;
          bestB = j;
        }
      }
    }

    // 2. Swept Ball-Cushion segments & 3. Knuckles
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      if (a.pocketed || (a.vx === 0 && a.vy === 0)) continue;

      for (let s = 0; s < table.segments.length; s++) {
        const toi = sweptCircleToSegmentTOI(a.x, a.y, a.vx, a.vy, a.r, table.segments[s], minT);
        if (toi !== null && toi <= minT) {
          minT = toi;
          bestKind = "seg";
          bestA = i;
          bestB = s;
        }
      }

      for (let k = 0; k < table.knuckles.length; k++) {
        const kn = table.knuckles[k];
        const toi = sweptCircleToCircleTOI(a.x, a.y, a.vx, a.vy, a.r, kn.x, kn.y, 0, 0, kn.r, minT);
        if (toi !== null && toi <= minT) {
          minT = toi;
          bestKind = "knuckle";
          bestA = i;
          bestB = k;
        }
      }
    }

    // Advance active bodies to earliest event
    if (minT > 0) {
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.pocketed) continue;
        b.x += b.vx * minT;
        b.y += b.vy * minT;
      }
      localT += minT;
      rem -= minT;
      checkPocketCapture(bodies, table, eventsOut, localT);
    }

    if (!bestKind) break;

    if (bestKind === "ball") {
      const ba = bodies[bestA];
      const bb = bodies[bestB];
      if (!ba.pocketed && !bb.pocketed) {
        const spd = resolveBallBallCollision(ba, bb, table);
        if (spd > 2) {
          eventsOut.push({
            type: "ball-ball",
            t: localT,
            aId: ba.id,
            bId: bb.id,
            speed: spd,
            x: (ba.x + bb.x) * 0.5,
            y: (ba.y + bb.y) * 0.5,
          });
        }
      }
    } else if (bestKind === "seg") {
      const ba = bodies[bestA];
      if (!ba.pocketed) {
        const spd = resolveSegmentBounce(ba, table.segments[bestB], table);
        if (spd > 2) {
          eventsOut.push({ type: "rail", t: localT, aId: ba.id, speed: spd, x: ba.x, y: ba.y });
        }
      }
    } else if (bestKind === "knuckle") {
      const ba = bodies[bestA];
      const kn = table.knuckles[bestB];
      if (!ba.pocketed) {
        const spd = resolveStaticCircleBounce(ba, kn.x, kn.y, kn.r, table.eRail);
        if (spd > 2) {
          eventsOut.push({ type: "rail", t: localT, aId: ba.id, speed: spd, x: ba.x, y: ba.y });
        }
      }
    }
  }

  // Fallback positional projection if dense break exhausted TOI budget
  if (rem > 1e-7) {
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.pocketed) continue;
      b.x += b.vx * rem;
      b.y += b.vy * rem;
    }
    checkPocketCapture(bodies, table, eventsOut, localT + rem);
  }

  applyClothFriction(bodies, table, dt);
}

/**
 * Advances simulation by up to `MAX_SUBSTEPS_PER_FRAME` fixed `1/120s` steps.
 * Returns `{ stopped, consumed }` so external accumulator stays exact.
 */
export function stepCueWorld(
  bodies: CueBody[],
  table: TableGeometry,
  accumulatorSec: number,
  eventsOut: PhysicsEvent[],
  simClock = 0,
): { stopped: boolean; remainingAcc: number; stepsRun: number } {
  let acc = accumulatorSec;
  let steps = 0;
  let clk = simClock;

  while (acc >= CUE_FIXED_DT && steps < MAX_SUBSTEPS_PER_FRAME) {
    stepFixedSubstep(bodies, table, CUE_FIXED_DT, eventsOut, clk);
    acc -= CUE_FIXED_DT;
    clk += CUE_FIXED_DT;
    steps += 1;
    if (areAllBodiesAtRest(bodies)) {
      return { stopped: true, remainingAcc: 0, stepsRun: steps };
    }
  }

  // Clamp overflow accumulator on paused/slow frames
  if (steps === MAX_SUBSTEPS_PER_FRAME && acc > CUE_FIXED_DT) {
    acc = CUE_FIXED_DT * 0.5;
  }

  return { stopped: areAllBodiesAtRest(bodies), remainingAcc: acc, stepsRun: steps };
}

export function areAllBodiesAtRest(bodies: CueBody[]): boolean {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed) continue;
    if (b.vx !== 0 || b.vy !== 0 || b.wx !== 0 || b.wy !== 0) return false;
  }
  return true;
}

export interface AimRaycastResult {
  hitType: "ball" | "rail" | "pocket" | "none";
  ghostX: number;
  ghostY: number;
  hitBallId?: number;
  targetDirX?: number;
  targetDirY?: number;
  cueDeflectX?: number;
  cueDeflectY?: number;
  cutCos?: number;
}

/**
 * Swept-circle aim guide (finds exact first contact ghost ball, cut deflection,
 * and target-ball travel vector along contact normal).
 */
export function raycastCueAim(
  bodies: CueBody[],
  table: TableGeometry,
  strikerId: number,
  dirX: number,
  dirY: number,
): AimRaycastResult | null {
  const cue = bodies.find((b) => b.id === strikerId && !b.pocketed);
  if (!cue) return null;
  const len = Math.sqrt(dirX * dirX + dirY * dirY);
  if (len < 1e-8) return null;
  const ux = dirX / len;
  const uy = dirY / len;

  const maxDist = table.width + table.height;
  let bestT = maxDist;
  let bestBall: CueBody | null = null;
  let hitKind: "ball" | "rail" | "pocket" | "none" = "none";

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === strikerId) continue;
    const t = sweptCircleToCircleTOI(cue.x, cue.y, ux, uy, cue.r, b.x, b.y, 0, 0, b.r, bestT);
    if (t !== null && t < bestT) {
      bestT = t;
      bestBall = b;
      hitKind = "ball";
    }
  }

  for (let s = 0; s < table.segments.length; s++) {
    const t = sweptCircleToSegmentTOI(cue.x, cue.y, ux, uy, cue.r, table.segments[s], bestT);
    if (t !== null && t < bestT) {
      bestT = t;
      bestBall = null;
      hitKind = "rail";
    }
  }

  for (let k = 0; k < table.knuckles.length; k++) {
    const kn = table.knuckles[k];
    const t = sweptCircleToCircleTOI(cue.x, cue.y, ux, uy, cue.r, kn.x, kn.y, 0, 0, kn.r, bestT);
    if (t !== null && t < bestT) {
      bestT = t;
      bestBall = null;
      hitKind = "rail";
    }
  }

  const ghostX = cue.x + ux * bestT;
  const ghostY = cue.y + uy * bestT;

  if (hitKind === "ball" && bestBall) {
    const dx = bestBall.x - ghostX;
    const dy = bestBall.y - ghostY;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = dx / d;
    const ny = dy / d;
    const dot = ux * nx + uy * ny;
    let cx = ux - dot * nx;
    let cy = uy - dot * ny;
    const cLen = Math.sqrt(cx * cx + cy * cy);
    if (cLen > 1e-4) {
      cx /= cLen;
      cy /= cLen;
    } else {
      cx = 0;
      cy = 0;
    }
    return {
      hitType: "ball",
      ghostX,
      ghostY,
      hitBallId: bestBall.id,
      targetDirX: nx,
      targetDirY: ny,
      cueDeflectX: cx,
      cueDeflectY: cy,
      cutCos: Math.max(0, Math.min(1, dot)),
    };
  }

  return { hitType: hitKind, ghostX, ghostY };
}

export interface PullBackShotResult {
  power: number;
  inCancelZone: boolean;
  isBehindCue: boolean;
  pullDist: number;
}

/**
 * Computes normalized shot power [0, 1] for direct on-canvas cue/striker pull-back drag.
 * Projects pointer offset from optional drag anchor (or cue center) behind the aim vector
 * with perceptual soft-touch sensitivity.
 */
export function computePullBackShot(
  cueX: number,
  cueY: number,
  ptrX: number,
  ptrY: number,
  aimAngle: number,
  maxPullPx = 165,
  slackPx = 10,
  anchorX = cueX,
  anchorY = cueY,
): PullBackShotResult {
  const dx = ptrX - anchorX;
  const dy = ptrY - anchorY;
  const cueDx = ptrX - cueX;
  const cueDy = ptrY - cueY;
  const cueDist = Math.hypot(cueDx, cueDy);
  const ux = Math.cos(aimAngle);
  const uy = Math.sin(aimAngle);
  const backDot = -(dx * ux + dy * uy);
  const cueBackDot = -(cueDx * ux + cueDy * uy);
  const cosBehind = cueDist > 1e-4 ? cueBackDot / cueDist : 0;
  const isBehindCue = cosBehind > 0.65;
  const effectivePull = Math.max(0, backDot - slackPx);
  const linear = Math.max(0, Math.min(1, effectivePull / Math.max(20, maxPullPx)));
  const curved = linear <= 0 ? 0 : Math.min(1, Math.pow(linear, 1.15));
  return {
    power: Math.round(curved * 1000) / 1000,
    inCancelZone: curved > 0 && curved < 0.05,
    isBehindCue,
    pullDist: backDot,
  };
}
