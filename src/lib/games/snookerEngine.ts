import {
  applyShotInput,
  createSixPocketTable,
  quantizeCoord,
  quantizeVel,
  type CueBody,
  type CueBodyKind,
  type PhysicsEvent,
  type ShotInput,
  type TableGeometry,
} from "@/lib/games/cuePhysics";

export type SnookerPreset = "15-red" | "6-red";
export type SnookerColorKind = "yellow" | "green" | "brown" | "blue" | "pink" | "black";
export type SnookerTargetMode = "RED" | "COLOR" | "CLEARANCE" | "RESPOTTED_BLACK";
export type SnookerPhase = "AIMING" | "SHOOTING" | "FOUL_CHOICE" | "GAME_OVER";

export interface SnookerSnapshot {
  v: 1;
  preset: SnookerPreset;
  phase: SnookerPhase;
  turnIdx: 0 | 1;
  scores: [number, number];
  currentBreak: number;
  highestBreak: [number, number];
  targetMode: SnookerTargetMode;
  nominatedColor: SnookerColorKind | null;
  clearanceIdx: number; // 0..5 -> CLEARANCE_ORDER
  ballInHand: boolean;
  isFreeBall: boolean;
  foulPoints: number;
  foulReason: string;
  hasShotOnce: boolean;
  winnerIdx: 0 | 1 | null;
  banner: string;
  bodies: Array<{
    id: number;
    kind: CueBodyKind;
    value: number;
    x: number;
    y: number;
    pocketed: boolean;
  }>;
}

export const SNOOKER_BALL_RADIUS = 7.35;
export const BAULK_LINE_X = 205;
export const D_CENTER_X = 205;
export const D_CENTER_Y = 250;
export const D_RADIUS = 82;
export const SNOOKER_MAX_SPEED = 1580;

export const CLEARANCE_ORDER: readonly SnookerColorKind[] = [
  "yellow",
  "green",
  "brown",
  "blue",
  "pink",
  "black",
] as const;

export const SNOOKER_COLOR_SPOTS: Record<SnookerColorKind, { x: number; y: number; value: number; hex: string; label: string }> = {
  yellow: { x: 205, y: 332, value: 2, hex: "#facc15", label: "YELLOW" },
  green: { x: 205, y: 168, value: 3, hex: "#22c55e", label: "GREEN" },
  brown: { x: 205, y: 250, value: 4, hex: "#a16207", label: "BROWN" },
  blue: { x: 500, y: 250, value: 5, hex: "#3b82f6", label: "BLUE" },
  pink: { x: 745, y: 250, value: 6, hex: "#f472b6", label: "PINK" },
  black: { x: 909, y: 250, value: 7, hex: "#171717", label: "BLACK" },
};

export function createSnookerTable(preset: SnookerPreset): TableGeometry {
  return createSixPocketTable(preset === "15-red" ? "snooker-15" : "snooker-6");
}

function makeBody(
  id: number,
  kind: CueBodyKind,
  value: number,
  x: number,
  y: number,
  pocketed = false,
): CueBody {
  return {
    id,
    kind,
    value,
    x: quantizeCoord(x),
    y: quantizeCoord(y),
    vx: 0,
    vy: 0,
    wx: 0,
    wy: 0,
    sz: 0,
    r: SNOOKER_BALL_RADIUS,
    m: 1,
    pocketed,
  };
}

export function createInitialSnookerState(preset: SnookerPreset = "6-red"): {
  snapshot: SnookerSnapshot;
  bodies: CueBody[];
} {
  const bodies: CueBody[] = [];
  // id 0 = cue ball in the "D"
  bodies.push(makeBody(0, "cue", 0, 162, 274));

  // ids 1..6 = colors
  CLEARANCE_ORDER.forEach((color, idx) => {
    const spec = SNOOKER_COLOR_SPOTS[color];
    bodies.push(makeBody(idx + 1, color, spec.value, spec.x, spec.y));
  });

  // Reds triangle apex just behind Pink spot
  const rows = preset === "15-red" ? 5 : 3;
  const r = SNOOKER_BALL_RADIUS;
  const rowStepX = Math.sqrt(3) * r + 0.55;
  const colStepY = 2 * r + 0.55;
  const apexX = SNOOKER_COLOR_SPOTS.pink.x + 2 * r + 1.8;
  let redId = 10;

  for (let row = 0; row < rows; row++) {
    const count = row + 1;
    const x = apexX + row * rowStepX;
    const startY = 250 - ((count - 1) * colStepY) / 2;
    for (let k = 0; k < count; k++) {
      bodies.push(makeBody(redId++, "red", 1, x, startY + k * colStepY));
    }
  }

  const snapshot: SnookerSnapshot = {
    v: 1,
    preset,
    phase: "AIMING",
    turnIdx: 0,
    scores: [0, 0],
    currentBreak: 0,
    highestBreak: [0, 0],
    targetMode: "RED",
    nominatedColor: null,
    clearanceIdx: 0,
    ballInHand: true,
    isFreeBall: false,
    foulPoints: 0,
    foulReason: "",
    hasShotOnce: false,
    winnerIdx: null,
    banner: `${preset === "15-red" ? "15-RED CLASSIC" : "6-RED QUICK"} · P1 BREAK FROM D`,
    bodies: bodies.map((b) => ({
      id: b.id,
      kind: b.kind,
      value: b.value,
      x: b.x,
      y: b.y,
      pocketed: b.pocketed,
    })),
  };

  return { snapshot, bodies };
}

export function hydrateSnookerBodies(snap: SnookerSnapshot): CueBody[] {
  return snap.bodies.map((b) => makeBody(b.id, b.kind, b.value, b.x, b.y, b.pocketed));
}

export function serializeBodiesToSnapshot(
  prev: SnookerSnapshot,
  bodies: CueBody[],
): SnookerSnapshot {
  return {
    ...prev,
    bodies: bodies.map((b) => ({
      id: b.id,
      kind: b.kind,
      value: b.value,
      x: quantizeCoord(b.x),
      y: quantizeCoord(b.y),
      pocketed: b.pocketed,
    })),
  };
}

export function isSpotOccupied(
  bodies: CueBody[],
  x: number,
  y: number,
  ignoreId = -1,
): boolean {
  const minDist = SNOOKER_BALL_RADIUS * 2 + 0.6;
  const minDistSq = minDist * minDist;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === ignoreId) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minDistSq) return true;
  }
  return false;
}

export function clampCueToDZone(
  bodies: CueBody[],
  rawX: number,
  rawY: number,
): { x: number; y: number } | null {
  let x = Math.min(BAULK_LINE_X, rawX);
  let y = rawY;
  const dx = x - D_CENTER_X;
  const dy = y - D_CENTER_Y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const maxD = D_RADIUS - 1;
  if (d > maxD && d > 1e-6) {
    x = D_CENTER_X + (dx / d) * maxD;
    y = D_CENTER_Y + (dy / d) * maxD;
  }
  if (x < SNOOKER_BALL_RADIUS + 1) x = SNOOKER_BALL_RADIUS + 1;
  if (isSpotOccupied(bodies, x, y, 0)) return null;
  return { x: quantizeCoord(x), y: quantizeCoord(y) };
}

export function findOpenSpotInD(bodies: CueBody[]): { x: number; y: number } {
  const candidates: Array<[number, number]> = [
    [162, 274],
    [162, 226],
    [145, 250],
    [180, 290],
    [180, 210],
    [135, 270],
    [135, 230],
    [195, 250],
  ];
  for (const [cx, cy] of candidates) {
    if (!isSpotOccupied(bodies, cx, cy, 0)) {
      return { x: cx, y: cy };
    }
  }
  for (let r = 10; r < D_RADIUS - 2; r += 10) {
    for (let deg = 110; deg <= 250; deg += 20) {
      const rad = (deg * Math.PI) / 180;
      const cx = D_CENTER_X + Math.cos(rad) * r;
      const cy = D_CENTER_Y + Math.sin(rad) * r;
      if (!isSpotOccupied(bodies, cx, cy, 0)) {
        return { x: quantizeCoord(cx), y: quantizeCoord(cy) };
      }
    }
  }
  return { x: 150, y: 250 };
}

/**
 * Official Snooker respot priority:
 * Own spot -> highest-value vacant spot (Black..Yellow) -> closest unobstructed spot toward top cushion (1000, 250).
 */
export function respotSnookerColor(bodies: CueBody[], kind: SnookerColorKind): void {
  const ball = bodies.find((b) => b.kind === kind);
  if (!ball) return;

  const own = SNOOKER_COLOR_SPOTS[kind];
  if (!isSpotOccupied(bodies, own.x, own.y, ball.id)) {
    ball.pocketed = false;
    ball.x = own.x;
    ball.y = own.y;
    ball.vx = ball.vy = ball.wx = ball.wy = ball.sz = 0;
    return;
  }

  for (let i = CLEARANCE_ORDER.length - 1; i >= 0; i--) {
    const alt = SNOOKER_COLOR_SPOTS[CLEARANCE_ORDER[i]];
    if (!isSpotOccupied(bodies, alt.x, alt.y, ball.id)) {
      ball.pocketed = false;
      ball.x = alt.x;
      ball.y = alt.y;
      ball.vx = ball.vy = ball.wx = ball.wy = ball.sz = 0;
      return;
    }
  }

  // Fallback: along centerline toward top cushion (1000, 250), else forward
  for (let step = 4; step <= 400; step += 4) {
    const rightX = own.x + step;
    if (rightX <= 1000 - SNOOKER_BALL_RADIUS - 2 && !isSpotOccupied(bodies, rightX, own.y, ball.id)) {
      ball.pocketed = false;
      ball.x = rightX;
      ball.y = own.y;
      ball.vx = ball.vy = ball.wx = ball.wy = ball.sz = 0;
      return;
    }
    const leftX = own.x - step;
    if (leftX >= SNOOKER_BALL_RADIUS + 2 && !isSpotOccupied(bodies, leftX, own.y, ball.id)) {
      ball.pocketed = false;
      ball.x = leftX;
      ball.y = own.y;
      ball.vx = ball.vy = ball.wx = ball.wy = ball.sz = 0;
      return;
    }
  }
}

export function getLegalTargetKinds(snap: SnookerSnapshot): CueBodyKind[] {
  if (snap.targetMode === "RED") return ["red"];
  if (snap.targetMode === "COLOR") {
    return snap.nominatedColor ? [snap.nominatedColor] : [...CLEARANCE_ORDER];
  }
  if (snap.targetMode === "RESPOTTED_BLACK") return ["black"];
  const clr = CLEARANCE_ORDER[snap.clearanceIdx];
  return clr ? [clr] : ["black"];
}

export function getCurrentTargetLabel(snap: SnookerSnapshot): string {
  if (snap.isFreeBall) return "FREE BALL";
  if (snap.targetMode === "RED") return "ON RED (1 PT)";
  if (snap.targetMode === "COLOR") {
    return snap.nominatedColor
      ? `ON ${SNOOKER_COLOR_SPOTS[snap.nominatedColor].label} (${SNOOKER_COLOR_SPOTS[snap.nominatedColor].value})`
      : "ON ANY COLOR (2–7)";
  }
  if (snap.targetMode === "RESPOTTED_BLACK") return "RE-SPOTTED BLACK (7)";
  const c = CLEARANCE_ORDER[snap.clearanceIdx] ?? "black";
  return `CLEARANCE: ${SNOOKER_COLOR_SPOTS[c].label} (${SNOOKER_COLOR_SPOTS[c].value})`;
}

/**
 * Checks if zero legal target balls have clear direct path to BOTH outer edges (full-ball view)
 * from the cue ball -> triggers official Snooker Free Ball after a foul.
 */
export function detectFreeBall(bodies: CueBody[], snap: SnookerSnapshot): boolean {
  const cue = bodies.find((b) => b.kind === "cue" && !b.pocketed);
  if (!cue) return false;
  const legalKinds = getLegalTargetKinds(snap);
  const targets = bodies.filter((b) => !b.pocketed && legalKinds.includes(b.kind));
  if (targets.length === 0) return false;

  const r = SNOOKER_BALL_RADIUS;
  for (const t of targets) {
    const dx = t.x - cue.x;
    const dy = t.y - cue.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 1e-4) continue;
    const nx = -dy / dist;
    const ny = dx / dist;
    // Left and right outer edges of target ball
    const leftClear = isLineClearBetweenBalls(bodies, cue.x, cue.y, t.x + nx * r, t.y + ny * r, cue.id, t.id);
    const rightClear = isLineClearBetweenBalls(bodies, cue.x, cue.y, t.x - nx * r, t.y - ny * r, cue.id, t.id);
    if (leftClear && rightClear) {
      return false; // At least one legal ball is fully visible
    }
  }
  return true;
}

function isLineClearBetweenBalls(
  bodies: CueBody[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ignoreA: number,
  ignoreB: number,
): boolean {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return true;
  const blockDist = SNOOKER_BALL_RADIUS * 1.92;
  const blockSq = blockDist * blockDist;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === ignoreA || b.id === ignoreB) continue;
    const wx = b.x - x1;
    const wy = b.y - y1;
    const proj = (wx * vx + wy * vy) / lenSq;
    if (proj <= 0 || proj >= 1) continue;
    const cx = x1 + proj * vx;
    const cy = y1 + proj * vy;
    const dSq = (b.x - cx) * (b.x - cx) + (b.y - cy) * (b.y - cy);
    if (dSq < blockSq) return false;
  }
  return true;
}

/**
 * Resolves a completed Snooker shot from all physics collision/pocket events.
 */
export function resolveSnookerShot(
  prevSnap: SnookerSnapshot,
  restingBodies: CueBody[],
  events: PhysicsEvent[],
  seatLabelFn: (idx: 0 | 1) => string,
): SnookerSnapshot {
  const bodies = restingBodies.map((b) => ({ ...b }));
  const turn = prevSnap.turnIdx;
  const opp: 0 | 1 = turn === 0 ? 1 : 0;
  const shooterName = seatLabelFn(turn);

  // Determine first ball struck by cue ball
  let firstHitId: number | null = null;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === "ball-ball" && (ev.aId === 0 || ev.bId === 0)) {
      firstHitId = ev.aId === 0 ? (ev.bId ?? null) : ev.aId;
      break;
    }
  }
  const firstHitBall = firstHitId !== null ? bodies.find((b) => b.id === firstHitId) ?? null : null;

  // Gather pocketed balls this shot
  let cueScratched = false;
  const pottedBalls: CueBody[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === "pocket") {
      if (ev.aId === 0) cueScratched = true;
      else {
        const b = bodies.find((x) => x.id === ev.aId);
        if (b && !pottedBalls.some((p) => p.id === b.id)) pottedBalls.push(b);
      }
    }
  }

  const legalKinds = getLegalTargetKinds(prevSnap);
  const redsBeforeShot = prevSnap.bodies.filter((b) => b.kind === "red" && !b.pocketed).length;
  const isFree = prevSnap.isFreeBall;
  const freeTargetVal =
    prevSnap.targetMode === "RED"
      ? 1
      : prevSnap.targetMode === "CLEARANCE"
        ? SNOOKER_COLOR_SPOTS[CLEARANCE_ORDER[prevSnap.clearanceIdx] ?? "yellow"].value
        : 7;

  // Evaluate fouls
  let foulReason = "";
  let foulVal = 4;

  if (cueScratched) {
    foulReason = "IN-OFF SCRATCH";
  }
  if (!firstHitBall) {
    if (!foulReason) foulReason = "MISSED ALL BALLS";
  } else if (!isFree && !legalKinds.includes(firstHitBall.kind)) {
    foulReason = `HIT ${firstHitBall.kind.toUpperCase()} FIRST`;
    foulVal = Math.max(foulVal, firstHitBall.value);
  }

  // Check legality of potted balls
  if (pottedBalls.length > 0) {
    if (isFree) {
      // Legal if potted only free-ball or target ball(s), otherwise foul
      const nonCueLegalCount = pottedBalls.length;
      if (nonCueLegalCount > 1 && prevSnap.targetMode !== "RED") {
        foulReason = "MULTIPLE BALLS ON FREE BALL";
      }
    } else if (prevSnap.targetMode === "RED") {
      const bad = pottedBalls.find((b) => b.kind !== "red");
      if (bad) {
        foulReason = `POTTED ${bad.kind.toUpperCase()} ON RED`;
        foulVal = Math.max(foulVal, bad.value);
      }
    } else {
      // Single color expected (either nominated color, or one color during COLOR mode, or exact clearance color)
      const uniqueKinds = new Set(pottedBalls.map((b) => b.kind));
      const allowedSingle =
        pottedBalls.length === 1 &&
        (prevSnap.targetMode === "COLOR"
          ? pottedBalls[0].kind !== "red" &&
            (!prevSnap.nominatedColor || prevSnap.nominatedColor === pottedBalls[0].kind)
          : legalKinds.includes(pottedBalls[0].kind));
      if (!allowedSingle || uniqueKinds.size > 1) {
        const worst = pottedBalls.reduce((mx, b) => Math.max(mx, b.value), 4);
        foulReason = `ILLEGAL POT`;
        foulVal = Math.max(foulVal, worst);
      }
    }
  }

  if (foulReason) {
    foulVal = Math.max(
      foulVal,
      firstHitBall ? firstHitBall.value : 0,
      ...pottedBalls.map((b) => b.value),
    );

    // Respot all colors (never respot reds)
    pottedBalls.forEach((b) => {
      if (b.kind !== "red") respotSnookerColor(bodies, b.kind as SnookerColorKind);
    });

    if (cueScratched) {
      const cue = bodies.find((b) => b.id === 0);
      const spot = findOpenSpotInD(bodies);
      if (cue) {
        cue.pocketed = false;
        cue.x = spot.x;
        cue.y = spot.y;
        cue.vx = cue.vy = cue.wx = cue.wy = cue.sz = 0;
      }
    }

    const redsLeft = bodies.filter((b) => b.kind === "red" && !b.pocketed).length;
    let nextMode = prevSnap.targetMode;
    let nextClrIdx = prevSnap.clearanceIdx;
    if (nextMode !== "RESPOTTED_BLACK") {
      if (redsLeft > 0) {
        nextMode = "RED";
      } else {
        nextMode = "CLEARANCE";
        while (
          nextClrIdx < CLEARANCE_ORDER.length &&
          bodies.find((b) => b.kind === CLEARANCE_ORDER[nextClrIdx])?.pocketed
        ) {
          nextClrIdx += 1;
        }
      }
    }

    const scores: [number, number] = [...prevSnap.scores];
    scores[opp] += foulVal;

    // Special check: foul during Re-spotted Black sudden death ends frame immediately!
    if (prevSnap.targetMode === "RESPOTTED_BLACK") {
      const nextSnap = serializeBodiesToSnapshot(
        {
          ...prevSnap,
          phase: "GAME_OVER",
          turnIdx: opp,
          scores,
          currentBreak: 0,
          foulPoints: foulVal,
          foulReason,
          hasShotOnce: true,
          winnerIdx: opp,
          banner: `FOUL (${foulReason}) — ${seatLabelFn(opp)} WINS RE-SPOTTED BLACK!`,
        },
        bodies,
      );
      return nextSnap;
    }

    const basePostFoul: SnookerSnapshot = {
      ...prevSnap,
      phase: "FOUL_CHOICE",
      turnIdx: opp,
      scores,
      currentBreak: 0,
      targetMode: nextMode,
      nominatedColor: null,
      clearanceIdx: Math.min(5, nextClrIdx),
      ballInHand: cueScratched,
      isFreeBall: false,
      foulPoints: foulVal,
      foulReason,
      hasShotOnce: true,
      banner: `FOUL +${foulVal} TO ${seatLabelFn(opp)} (${foulReason}) · PLAY OR PASS BACK`,
    };
    const isFreeNow = detectFreeBall(bodies, basePostFoul);
    basePostFoul.isFreeBall = isFreeNow;
    return serializeBodiesToSnapshot(basePostFoul, bodies);
  }

  // Legal Shot!
  let scoredPts = 0;
  if (pottedBalls.length > 0) {
    if (isFree) {
      // Free ball potted respots immediately and earns target value
      pottedBalls.forEach((b) => {
        if (b.kind !== "red") respotSnookerColor(bodies, b.kind as SnookerColorKind);
        else {
          // Respot free-ball red shouldn't happen in Red phase; if another ball somehow potted, keep off
        }
      });
      scoredPts = freeTargetVal;
    } else {
      scoredPts = pottedBalls.reduce((sum, b) => sum + b.value, 0);
    }
  }

  const nextScores: [number, number] = [...prevSnap.scores];
  nextScores[turn] += scoredPts;
  const nextBreak = pottedBalls.length > 0 ? prevSnap.currentBreak + scoredPts : 0;
  const nextHigh: [number, number] = [
    Math.max(prevSnap.highestBreak[0], turn === 0 ? nextBreak : 0),
    Math.max(prevSnap.highestBreak[1], turn === 1 ? nextBreak : 0),
  ];

  // Respot colors during COLOR mode (including color right after final Red)
  if (prevSnap.targetMode === "COLOR" && pottedBalls.length > 0 && !isFree) {
    pottedBalls.forEach((b) => {
      if (b.kind !== "red") respotSnookerColor(bodies, b.kind as SnookerColorKind);
    });
  }

  const redsLeft = bodies.filter((b) => b.kind === "red" && !b.pocketed).length;
  let nextMode: SnookerTargetMode = prevSnap.targetMode;
  let nextClrIdx = prevSnap.clearanceIdx;
  let nextTurn: 0 | 1 = pottedBalls.length > 0 ? turn : opp;

  if (prevSnap.targetMode === "RESPOTTED_BLACK") {
    if (pottedBalls.some((b) => b.kind === "black")) {
      return serializeBodiesToSnapshot(
        {
          ...prevSnap,
          phase: "GAME_OVER",
          turnIdx: turn,
          scores: nextScores,
          currentBreak: nextBreak,
          highestBreak: nextHigh,
          winnerIdx: turn,
          hasShotOnce: true,
          banner: `${shooterName} SANK RE-SPOTTED BLACK!`,
        },
        bodies,
      );
    }
    nextMode = "RESPOTTED_BLACK";
    nextTurn = opp;
  } else if (pottedBalls.length > 0) {
    if (isFree) {
      nextMode = prevSnap.targetMode === "RED" ? "COLOR" : prevSnap.targetMode;
    } else if (prevSnap.targetMode === "RED") {
      nextMode = "COLOR";
    } else if (prevSnap.targetMode === "COLOR") {
      if (redsLeft > 0) {
        nextMode = "RED";
      } else {
        nextMode = "CLEARANCE";
        nextClrIdx = 0;
      }
    } else if (prevSnap.targetMode === "CLEARANCE") {
      nextClrIdx += 1;
      while (
        nextClrIdx < CLEARANCE_ORDER.length &&
        bodies.find((b) => b.kind === CLEARANCE_ORDER[nextClrIdx])?.pocketed
      ) {
        nextClrIdx += 1;
      }
      if (nextClrIdx >= CLEARANCE_ORDER.length) {
        // All balls cleared! Check scores for win vs Re-spotted Black tiebreak
        if (nextScores[0] === nextScores[1]) {
          respotSnookerColor(bodies, "black");
          const cue = bodies.find((b) => b.id === 0);
          const spot = findOpenSpotInD(bodies);
          if (cue) {
            cue.pocketed = false;
            cue.x = spot.x;
            cue.y = spot.y;
          }
          return serializeBodiesToSnapshot(
            {
              ...prevSnap,
              phase: "AIMING",
              turnIdx: opp,
              scores: nextScores,
              currentBreak: 0,
              highestBreak: nextHigh,
              targetMode: "RESPOTTED_BLACK",
              nominatedColor: "black",
              clearanceIdx: 5,
              ballInHand: true,
              isFreeBall: false,
              foulPoints: 0,
              foulReason: "",
              hasShotOnce: true,
              banner: `TIE AT ${nextScores[0]}–${nextScores[1]}! RE-SPOTTED BLACK SUDDEN DEATH`,
            },
            bodies,
          );
        }
        const winIdx: 0 | 1 = nextScores[0] > nextScores[1] ? 0 : 1;
        return serializeBodiesToSnapshot(
          {
            ...prevSnap,
            phase: "GAME_OVER",
            turnIdx: turn,
            scores: nextScores,
            currentBreak: nextBreak,
            highestBreak: nextHigh,
            winnerIdx: winIdx,
            hasShotOnce: true,
            banner: `${seatLabelFn(winIdx)} CLEARED TABLE (${nextScores[0]}–${nextScores[1]})`,
          },
          bodies,
        );
      }
    }
  } else {
    // Legal safe shot with no pot: switch turn & set target for incoming player
    if (prevSnap.targetMode === "COLOR" || redsLeft === 0) {
      if (redsLeft > 0) {
        nextMode = "RED";
      } else {
        nextMode = "CLEARANCE";
        nextClrIdx = 0;
        while (
          nextClrIdx < CLEARANCE_ORDER.length &&
          bodies.find((b) => b.kind === CLEARANCE_ORDER[nextClrIdx])?.pocketed
        ) {
          nextClrIdx += 1;
        }
      }
    } else if (redsBeforeShot > 0) {
      nextMode = "RED";
    }
  }

  const nextActor = seatLabelFn(nextTurn);
  const banner =
    pottedBalls.length > 0
      ? `${shooterName} +${scoredPts} (BREAK ${nextBreak}) · ${
          nextMode === "RED" ? "ON RED" : nextMode === "COLOR" ? "NOMINATE COLOR" : "CLEARANCE"
        }`
      : `SAFE SHOT · ${nextActor} ${nextMode === "RED" ? "ON RED" : "CLEARANCE"}`;

  return serializeBodiesToSnapshot(
    {
      ...prevSnap,
      phase: "AIMING",
      turnIdx: nextTurn,
      scores: nextScores,
      currentBreak: nextBreak,
      highestBreak: nextHigh,
      targetMode: nextMode,
      nominatedColor: nextMode === "COLOR" ? "black" : null,
      clearanceIdx: Math.min(5, nextClrIdx),
      ballInHand: false,
      isFreeBall: false,
      foulPoints: 0,
      foulReason: "",
      hasShotOnce: true,
      banner,
    },
    bodies,
  );
}

/**
 * AI Shot Finder (cut-angle + swept capsule clear + positional/power + safety fallback).
 */
export function computeSnookerAiShot(
  snap: SnookerSnapshot,
  bodies: CueBody[],
  table: TableGeometry,
  difficulty: "casual" | "tactical" | "ruthless",
  rng: () => number,
): { shot: ShotInput; nominatedColor: SnookerColorKind | null } {
  const cue = bodies.find((b) => b.id === 0 && !b.pocketed);
  if (!cue) {
    return { shot: { strikerId: 0, vx: 600, vy: 0, spinX: 0, spinY: 0 }, nominatedColor: snap.nominatedColor };
  }

  const r = SNOOKER_BALL_RADIUS;
  const legalKinds = getLegalTargetKinds(snap);
  const targets = snap.isFreeBall
    ? bodies.filter((b) => !b.pocketed && b.id !== 0)
    : bodies.filter((b) => !b.pocketed && legalKinds.includes(b.kind));

  let bestScore = -Infinity;
  let bestAngle = 0;
  let bestSpeed = 760;
  let bestColor: SnookerColorKind | null = snap.nominatedColor;
  let foundPot = false;

  for (const target of targets) {
    for (const pocket of table.pockets) {
      const dxBP = pocket.x - target.x;
      const dyBP = pocket.y - target.y;
      const distBP = Math.sqrt(dxBP * dxBP + dyBP * dyBP);
      if (distBP < 1e-4) continue;
      const ubx = dxBP / distBP;
      const uby = dyBP / distBP;

      const gx = target.x - 2 * r * ubx;
      const gy = target.y - 2 * r * uby;
      if (gx < r + 2 || gx > table.width - r - 2 || gy < r + 2 || gy > table.height - r - 2) continue;

      const dxCG = gx - cue.x;
      const dyCG = gy - cue.y;
      const distCG = Math.sqrt(dxCG * dxCG + dyCG * dyCG);
      if (distCG < 1e-4) continue;
      const ucx = dxCG / distCG;
      const ucy = dyCG / distCG;

      const cutCos = ucx * ubx + ucy * uby;
      if (cutCos < 0.28) continue; // Reject extreme >73° cut

      const clearCue = isLineClearBetweenBalls(bodies, cue.x, cue.y, gx, gy, cue.id, target.id);
      const clearObj = isLineClearBetweenBalls(bodies, target.x, target.y, pocket.x, pocket.y, cue.id, target.id);
      if (!clearCue || !clearObj) continue;

      const valueBonus = snap.targetMode === "COLOR" ? target.value * 9 : target.value * 14;
      const score = valueBonus + cutCos * 65 - (distCG + distBP) * 0.045;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = Math.atan2(ucy, ucx);
        bestSpeed = Math.min(SNOOKER_MAX_SPEED * 0.85, Math.max(540, 480 + (distCG + distBP) * 0.55));
        bestColor = target.kind !== "red" ? (target.kind as SnookerColorKind) : snap.nominatedColor;
        foundPot = true;
      }
    }
  }

  // Fallback: graze any unobstructed legal ball cleanly (avoid foul!)
  if (!foundPot) {
    let bestHitScore = -Infinity;
    for (const target of targets) {
      const dx = target.x - cue.x;
      const dy = target.y - cue.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-4) continue;
      const clear = isLineClearBetweenBalls(bodies, cue.x, cue.y, target.x, target.y, cue.id, target.id);
      const hitScore = (clear ? 200 : 0) - d * 0.1;
      if (hitScore > bestHitScore) {
        bestHitScore = hitScore;
        bestAngle = Math.atan2(dy, dx);
        bestSpeed = snap.hasShotOnce ? 580 : 1220; // Hard break on shot 1
        bestColor = target.kind !== "red" ? (target.kind as SnookerColorKind) : snap.nominatedColor;
      }
    }
  }

  // Difficulty angular jitter (Box-Muller clamped)
  const sigmaDeg = difficulty === "casual" ? 2.4 : difficulty === "tactical" ? 0.85 : 0.18;
  const jitterRad = ((rng() + rng() - 1) * sigmaDeg * Math.PI) / 180;
  const finalAngle = bestAngle + jitterRad;
  const shot: ShotInput = {
    strikerId: 0,
    vx: quantizeVel(Math.cos(finalAngle) * bestSpeed),
    vy: quantizeVel(Math.sin(finalAngle) * bestSpeed),
    spinX: 0,
    spinY: foundPot ? 0.15 : 0,
  };

  return {
    shot,
    nominatedColor: snap.targetMode === "COLOR" ? (bestColor ?? "black") : snap.nominatedColor,
  };
}

export function buildCueShotFromPolar(
  angleRad: number,
  power01: number,
  spinX: number,
  spinY: number,
): ShotInput {
  const clampedP = Math.max(0.05, Math.min(1, power01));
  const curved = Math.pow(clampedP, 1.35); // Surgical control for soft positional pots
  const speed = 150 + curved * (SNOOKER_MAX_SPEED - 150);
  return {
    strikerId: 0,
    vx: quantizeVel(Math.cos(angleRad) * speed),
    vy: quantizeVel(Math.sin(angleRad) * speed),
    spinX,
    spinY,
  };
}

export function computeSnookerAiConcedeDecision(
  snap: SnookerSnapshot,
): "play" | "pass-back" {
  // If snookered/free ball, pass back to opponent unless clear pot exists
  return snap.isFreeBall ? "play" : snap.foulPoints >= 5 ? "play" : "pass-back";
}

export function applySnookerShotPreviewCommit(
  bodies: CueBody[],
  shot: ShotInput,
): boolean {
  return applyShotInput(bodies, shot, true);
}
