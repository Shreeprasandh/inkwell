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

export type PoolGroup = "solid" | "stripe";
export type EightBallPhase = "AIMING" | "SHOOTING" | "BREAK_CHOICE" | "GROUP_CHOICE" | "GAME_OVER";
export type BallInHandZone = "none" | "kitchen" | "anywhere";

export interface EightBallSnapshot {
  v: 1;
  phase: EightBallPhase;
  turnIdx: 0 | 1;
  groups: [PoolGroup | null, PoolGroup | null];
  ballInHandZone: BallInHandZone;
  calledPocketId: number | null;
  hasShotOnce: boolean;
  isBreakShot: boolean;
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

export const EIGHT_BALL_RADIUS = 11.25;
export const HEAD_STRING_X = 250;
export const FOOT_SPOT_X = 745;
export const FOOT_SPOT_Y = 250;
export const EIGHT_BALL_MAX_SPEED = 1720;

export const POOL_POCKET_NAMES = [
  "TOP-LEFT",
  "TOP-MID",
  "TOP-RIGHT",
  "BOT-LEFT",
  "BOT-MID",
  "BOT-RIGHT",
] as const;

export const POOL_BALL_COLORS: Record<number, { fill: string; shade: string }> = {
  1: { fill: "#eab308", shade: "#854d0e" },
  2: { fill: "#2563eb", shade: "#1e3a8a" },
  3: { fill: "#dc2626", shade: "#7f1d1d" },
  4: { fill: "#9333ea", shade: "#581c87" },
  5: { fill: "#ea580c", shade: "#7c2d12" },
  6: { fill: "#16a34a", shade: "#14532d" },
  7: { fill: "#991b1b", shade: "#450a0a" },
  8: { fill: "#141416", shade: "#040405" },
  9: { fill: "#eab308", shade: "#854d0e" },
  10: { fill: "#2563eb", shade: "#1e3a8a" },
  11: { fill: "#dc2626", shade: "#7f1d1d" },
  12: { fill: "#9333ea", shade: "#581c87" },
  13: { fill: "#ea580c", shade: "#7c2d12" },
  14: { fill: "#16a34a", shade: "#14532d" },
  15: { fill: "#991b1b", shade: "#450a0a" },
};

export function createEightBallTable(): TableGeometry {
  return createSixPocketTable("eight-ball");
}

function makePoolBody(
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
    r: EIGHT_BALL_RADIUS,
    m: 1,
    pocketed,
  };
}

// Standard 5-row WPA rack order: 8 in center (row 3 middle), opposite corners are solid(7) and stripe(14)
const RACK_IDS = [
  1,
  9, 2,
  10, 8, 3,
  11, 4, 12, 5,
  7, 13, 6, 15, 14,
] as const;

export function createInitialEightBallState(): {
  snapshot: EightBallSnapshot;
  bodies: CueBody[];
} {
  const bodies: CueBody[] = [];
  bodies.push(makePoolBody(0, "cue", 0, 220, 250));

  const r = EIGHT_BALL_RADIUS;
  const stepX = Math.sqrt(3) * r + 0.6;
  const stepY = 2 * r + 0.6;
  let ptr = 0;

  for (let row = 0; row < 5; row++) {
    const count = row + 1;
    const x = FOOT_SPOT_X + row * stepX;
    const startY = FOOT_SPOT_Y - ((count - 1) * stepY) / 2;
    for (let k = 0; k < count; k++) {
      const id = RACK_IDS[ptr++];
      const kind: CueBodyKind = id === 8 ? "eight" : id < 8 ? "solid" : "stripe";
      bodies.push(makePoolBody(id, kind, id, x, startY + k * stepY));
    }
  }

  const snapshot: EightBallSnapshot = {
    v: 1,
    phase: "AIMING",
    turnIdx: 0,
    groups: [null, null],
    ballInHandZone: "kitchen",
    calledPocketId: null,
    hasShotOnce: false,
    isBreakShot: true,
    winnerIdx: null,
    banner: "OPEN BREAK · PLACE CUE IN KITCHEN & BREAK",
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

export function hydrateEightBallBodies(snap: EightBallSnapshot): CueBody[] {
  return snap.bodies.map((b) => makePoolBody(b.id, b.kind, b.value, b.x, b.y, b.pocketed));
}

export function serializeEightBallBodies(prev: EightBallSnapshot, bodies: CueBody[]): EightBallSnapshot {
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

export function isPoolSpotFree(bodies: CueBody[], x: number, y: number, ignoreId = -1): boolean {
  const minDist = EIGHT_BALL_RADIUS * 2 + 0.7;
  const minSq = minDist * minDist;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === ignoreId) continue;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minSq) return false;
  }
  return true;
}

export function clampPoolCuePosition(
  bodies: CueBody[],
  rawX: number,
  rawY: number,
  zone: BallInHandZone,
): { x: number; y: number } | null {
  const pad = EIGHT_BALL_RADIUS + 2;
  const maxX = zone === "kitchen" ? HEAD_STRING_X - EIGHT_BALL_RADIUS : 1000 - pad;
  const x = Math.max(pad, Math.min(maxX, rawX));
  const y = Math.max(pad, Math.min(500 - pad, rawY));
  if (!isPoolSpotFree(bodies, x, y, 0)) return null;
  return { x: quantizeCoord(x), y: quantizeCoord(y) };
}

export function findFreePoolSpot(bodies: CueBody[], zone: BallInHandZone): { x: number; y: number } {
  const startX = zone === "kitchen" ? 210 : 250;
  const limitX = zone === "kitchen" ? HEAD_STRING_X - EIGHT_BALL_RADIUS : 960;
  if (isPoolSpotFree(bodies, startX, 250, 0)) return { x: startX, y: 250 };
  for (let x = startX; x <= limitX; x += 28) {
    for (let y = 80; y <= 420; y += 30) {
      if (isPoolSpotFree(bodies, x, y, 0)) return { x, y };
    }
  }
  for (let x = 30; x <= limitX; x += 28) {
    for (let y = 50; y <= 450; y += 30) {
      if (isPoolSpotFree(bodies, x, y, 0)) return { x, y };
    }
  }
  return { x: 180, y: 250 };
}

export function respotEightBall(bodies: CueBody[]): void {
  const eight = bodies.find((b) => b.id === 8);
  if (!eight) return;
  if (isPoolSpotFree(bodies, FOOT_SPOT_X, FOOT_SPOT_Y, 8)) {
    eight.pocketed = false;
    eight.x = FOOT_SPOT_X;
    eight.y = FOOT_SPOT_Y;
    eight.vx = eight.vy = eight.wx = eight.wy = eight.sz = 0;
    return;
  }
  for (let dx = 4; dx <= 240; dx += 4) {
    const x = FOOT_SPOT_X + dx;
    if (x <= 980 && isPoolSpotFree(bodies, x, FOOT_SPOT_Y, 8)) {
      eight.pocketed = false;
      eight.x = x;
      eight.y = FOOT_SPOT_Y;
      eight.vx = eight.vy = eight.wx = eight.wy = eight.sz = 0;
      return;
    }
  }
}

export function isPlayerOnEight(snap: EightBallSnapshot, idx: 0 | 1): boolean {
  const g = snap.groups[idx];
  if (!g) return false;
  return snap.bodies.every((b) => b.kind !== g || b.pocketed);
}

export function getLegalPoolKinds(snap: EightBallSnapshot, idx: 0 | 1): CueBodyKind[] {
  const g = snap.groups[idx];
  if (!g) return ["solid", "stripe"];
  if (isPlayerOnEight(snap, idx)) return ["eight"];
  return [g];
}

export function resolveEightBallShot(
  prevSnap: EightBallSnapshot,
  restingBodies: CueBody[],
  events: PhysicsEvent[],
  seatLabelFn: (idx: 0 | 1) => string,
): EightBallSnapshot {
  const bodies = restingBodies.map((b) => ({ ...b }));
  const turn = prevSnap.turnIdx;
  const opp: 0 | 1 = turn === 0 ? 1 : 0;
  const shooterName = seatLabelFn(turn);

  let firstHitId: number | null = null;
  let firstHitIdx = -1;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === "ball-ball" && (ev.aId === 0 || ev.bId === 0)) {
      firstHitId = ev.aId === 0 ? (ev.bId ?? null) : ev.aId;
      firstHitIdx = i;
      break;
    }
  }
  const firstHitBall = firstHitId !== null ? bodies.find((b) => b.id === firstHitId) ?? null : null;

  let cueScratched = false;
  let eightPocketId: number | null = null;
  const pottedObjs: Array<{ body: CueBody; pocketId: number }> = [];
  const railObjectIds = new Set<number>();
  let anyRailAfterFirstContact = false;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === "pocket") {
      if (ev.aId === 0) {
        cueScratched = true;
      } else {
        const b = bodies.find((x) => x.id === ev.aId);
        if (b) {
          if (b.kind === "eight") eightPocketId = ev.bId ?? 0;
          else if (!pottedObjs.some((p) => p.body.id === b.id)) {
            pottedObjs.push({ body: b, pocketId: ev.bId ?? 0 });
          }
        }
      }
    } else if (ev.type === "rail") {
      if (ev.aId !== 0) railObjectIds.add(ev.aId);
      if (firstHitIdx !== -1 && i > firstHitIdx) {
        anyRailAfterFirstContact = true;
      }
    }
  }

  // Case A: Break Shot
  if (prevSnap.isBreakShot) {
    if (cueScratched) {
      if (eightPocketId !== null) respotEightBall(bodies);
      const cue = bodies.find((b) => b.id === 0);
      const spot = findFreePoolSpot(bodies, "kitchen");
      if (cue) {
        cue.pocketed = false;
        cue.x = spot.x;
        cue.y = spot.y;
      }
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "AIMING",
          turnIdx: opp,
          ballInHandZone: "kitchen",
          calledPocketId: null,
          hasShotOnce: true,
          isBreakShot: false,
          banner: `${shooterName} SCRATCHED ON BREAK · ${seatLabelFn(opp)} BALL IN KITCHEN`,
        },
        bodies,
      );
    }

    const totalPotted = pottedObjs.length + (eightPocketId !== null ? 1 : 0);
    if (eightPocketId !== null) {
      respotEightBall(bodies);
    }

    // Legal break check: >=1 potted OR >=4 object balls hit a cushion
    if (totalPotted === 0 && railObjectIds.size < 4) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "BREAK_CHOICE",
          turnIdx: opp,
          ballInHandZone: "none",
          calledPocketId: null,
          hasShotOnce: true,
          isBreakShot: false,
          banner: `ILLEGAL BREAK (<4 RAILS) · ${seatLabelFn(opp)} PLAY OR RE-RACK`,
        },
        bodies,
      );
    }

    const nextTurn: 0 | 1 = pottedObjs.length > 0 ? turn : opp;
    return serializeEightBallBodies(
      {
        ...prevSnap,
        phase: "AIMING",
        turnIdx: nextTurn,
        ballInHandZone: "none",
        calledPocketId: null,
        hasShotOnce: true,
        isBreakShot: false,
        banner:
          pottedObjs.length > 0
            ? `${shooterName} POTTED ON BREAK · TABLE STILL OPEN`
            : `LEGAL BREAK · ${seatLabelFn(opp)} TURN (OPEN TABLE)`,
      },
      bodies,
    );
  }

  // Case B: Regular Shot (evaluate 8-ball loss guards FIRST)
  const ownGroupBefore = prevSnap.groups[turn];
  const wasOnEightBefore =
    ownGroupBefore !== null && prevSnap.bodies.every((b) => b.kind !== ownGroupBefore || b.pocketed);

  // Check contact/rail foul first
  let foulMsg = "";
  const legalKinds = getLegalPoolKinds(prevSnap, turn);
  if (cueScratched) {
    foulMsg = "CUE SCRATCH";
  } else if (!firstHitBall) {
    foulMsg = "NO BALL HIT";
  } else if (!legalKinds.includes(firstHitBall.kind)) {
    foulMsg = `HIT WRONG GROUP (${firstHitBall.kind.toUpperCase()})`;
  } else if (pottedObjs.length === 0 && eightPocketId === null && !anyRailAfterFirstContact) {
    foulMsg = "NO RAIL AFTER CONTACT";
  }

  // 8-ball sunk?
  if (eightPocketId !== null) {
    if (!wasOnEightBefore) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "GAME_OVER",
          winnerIdx: opp,
          calledPocketId: null,
          hasShotOnce: true,
          banner: `EARLY 8-BALL BY ${shooterName} — ${seatLabelFn(opp)} CLAIMS FRAME!`,
        },
        bodies,
      );
    }
    if (foulMsg) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "GAME_OVER",
          winnerIdx: opp,
          calledPocketId: null,
          hasShotOnce: true,
          banner: `${foulMsg} ON 8-BALL — ${seatLabelFn(opp)} CLAIMS FRAME!`,
        },
        bodies,
      );
    }
    if (prevSnap.calledPocketId !== eightPocketId) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "GAME_OVER",
          winnerIdx: opp,
          calledPocketId: null,
          hasShotOnce: true,
          banner: `8-BALL IN WRONG POCKET — ${seatLabelFn(opp)} CLAIMS FRAME!`,
        },
        bodies,
      );
    }
    return serializeEightBallBodies(
      {
        ...prevSnap,
        phase: "GAME_OVER",
        winnerIdx: turn,
        calledPocketId: null,
        hasShotOnce: true,
        banner: `${shooterName} CALLED & SANK 8-BALL (${POOL_POCKET_NAMES[eightPocketId]})!`,
      },
      bodies,
    );
  }

  // Foul without sinking 8-ball -> Ball in Hand anywhere!
  if (foulMsg) {
    if (cueScratched) {
      const cue = bodies.find((b) => b.id === 0);
      const spot = findFreePoolSpot(bodies, "anywhere");
      if (cue) {
        cue.pocketed = false;
        cue.x = spot.x;
        cue.y = spot.y;
      }
    }
    return serializeEightBallBodies(
      {
        ...prevSnap,
        phase: "AIMING",
        turnIdx: opp,
        ballInHandZone: "anywhere",
        calledPocketId: null,
        hasShotOnce: true,
        banner: `FOUL (${foulMsg}) · ${seatLabelFn(opp)} BALL IN HAND ANYWHERE`,
      },
      bodies,
    );
  }

  // Legal shot! Handle Open Table group assignment vs continuing own group
  if (ownGroupBefore === null) {
    if (pottedObjs.length === 0) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "AIMING",
          turnIdx: opp,
          ballInHandZone: "none",
          calledPocketId: null,
          hasShotOnce: true,
          banner: `${seatLabelFn(opp)} TURN · TABLE OPEN`,
        },
        bodies,
      );
    }

    const hasSolids = pottedObjs.some((p) => p.body.kind === "solid");
    const hasStripes = pottedObjs.some((p) => p.body.kind === "stripe");
    if (hasSolids && hasStripes) {
      return serializeEightBallBodies(
        {
          ...prevSnap,
          phase: "GROUP_CHOICE",
          turnIdx: turn,
          ballInHandZone: "none",
          calledPocketId: null,
          hasShotOnce: true,
          banner: `${shooterName} POTTED BOTH — CLAIM SOLIDS OR STRIPES`,
        },
        bodies,
      );
    }

    const claimed: PoolGroup = hasSolids ? "solid" : "stripe";
    const other: PoolGroup = claimed === "solid" ? "stripe" : "solid";
    const groups: [PoolGroup | null, PoolGroup | null] =
      turn === 0 ? [claimed, other] : [other, claimed];

    return serializeEightBallBodies(
      {
        ...prevSnap,
        phase: "AIMING",
        turnIdx: turn,
        groups,
        ballInHandZone: "none",
        calledPocketId: null,
        hasShotOnce: true,
        banner: `${shooterName} CLAIMED ${claimed === "solid" ? "SOLIDS (1–7)" : "STRIPES (9–15)"}`,
      },
      bodies,
    );
  }

  // Groups already locked
  const sankOwn = pottedObjs.some((p) => p.body.kind === ownGroupBefore);
  const nextTurn: 0 | 1 = sankOwn ? turn : opp;
  const nextOnEight = isPlayerOnEight(
    { ...prevSnap, bodies: bodies.map((b) => ({ id: b.id, kind: b.kind, value: b.value, x: b.x, y: b.y, pocketed: b.pocketed })) },
    nextTurn,
  );
  return serializeEightBallBodies(
    {
      ...prevSnap,
      phase: "AIMING",
      turnIdx: nextTurn,
      ballInHandZone: "none",
      calledPocketId: null,
      hasShotOnce: true,
      banner: sankOwn
        ? `${shooterName} POTTED ${ownGroupBefore.toUpperCase()}${nextOnEight ? " · CALL POCKET FOR 8-BALL!" : " · SHOOT AGAIN"}`
        : `${seatLabelFn(opp)} TURN${nextOnEight ? " · CALL POCKET FOR 8-BALL!" : ""}`,
    },
    bodies,
  );
}

export function buildEightBallShotFromPolar(
  angleRad: number,
  power01: number,
  spinX: number,
  spinY: number,
): ShotInput {
  const clampedP = Math.max(0.05, Math.min(1, power01));
  const curved = Math.pow(clampedP, 1.35);
  const speed = 170 + curved * (EIGHT_BALL_MAX_SPEED - 170);
  return {
    strikerId: 0,
    vx: quantizeVel(Math.cos(angleRad) * speed),
    vy: quantizeVel(Math.sin(angleRad) * speed),
    spinX,
    spinY,
  };
}

function isPoolLineClear(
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
  const blockSq = (EIGHT_BALL_RADIUS * 1.92) ** 2;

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

export function computeEightBallAiShot(
  snap: EightBallSnapshot,
  bodies: CueBody[],
  table: TableGeometry,
  difficulty: "casual" | "tactical" | "ruthless",
  rng: () => number,
): { shot: ShotInput; calledPocketId: number | null; nextCuePos?: { x: number; y: number } } {
  let nextCuePos: { x: number; y: number } | undefined;
  const workBodies = bodies.map((b) => ({ ...b }));
  const cue = workBodies.find((b) => b.id === 0)!;
  cue.pocketed = false;

  if (snap.ballInHandZone !== "none") {
    nextCuePos = findFreePoolSpot(workBodies, snap.ballInHandZone);
    cue.x = nextCuePos.x;
    cue.y = nextCuePos.y;
  }

  if (snap.isBreakShot) {
    const jitter = ((rng() - 0.5) * 4 * Math.PI) / 180;
    return {
      shot: buildEightBallShotFromPolar(jitter, 0.94, 0, 0.15),
      calledPocketId: null,
      nextCuePos,
    };
  }

  const legalKinds = getLegalPoolKinds(snap, snap.turnIdx);
  const targets = workBodies.filter((b) => !b.pocketed && legalKinds.includes(b.kind));
  const r = EIGHT_BALL_RADIUS;

  let bestScore = -Infinity;
  let bestAngle = 0;
  let bestSpeed = 820;
  let bestPocketId = 0;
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
      if (cutCos < 0.25) continue;

      if (!isPoolLineClear(workBodies, cue.x, cue.y, gx, gy, 0, target.id)) continue;
      if (!isPoolLineClear(workBodies, target.x, target.y, pocket.x, pocket.y, 0, target.id)) continue;

      const score = cutCos * 75 - (distCG + distBP) * 0.05;
      if (score > bestScore) {
        bestScore = score;
        bestAngle = Math.atan2(ucy, ucx);
        bestSpeed = Math.min(EIGHT_BALL_MAX_SPEED * 0.82, Math.max(580, 500 + (distCG + distBP) * 0.6));
        bestPocketId = pocket.id;
        foundPot = true;
      }
    }
  }

  if (!foundPot) {
    let bestSafe = -Infinity;
    for (const t of targets) {
      const d = Math.hypot(t.x - cue.x, t.y - cue.y);
      const clear = isPoolLineClear(workBodies, cue.x, cue.y, t.x, t.y, 0, t.id);
      const s = (clear ? 200 : 0) - d * 0.1;
      if (s > bestSafe) {
        bestSafe = s;
        bestAngle = Math.atan2(t.y - cue.y, t.x - cue.x);
        bestSpeed = 620;
      }
    }
  }

  const sigmaDeg = difficulty === "casual" ? 2.5 : difficulty === "tactical" ? 0.9 : 0.2;
  const jitterRad = ((rng() + rng() - 1) * sigmaDeg * Math.PI) / 180;
  const finalAngle = bestAngle + jitterRad;
  return {
    shot: {
      strikerId: 0,
      vx: quantizeVel(Math.cos(finalAngle) * bestSpeed),
      vy: quantizeVel(Math.sin(finalAngle) * bestSpeed),
      spinX: 0,
      spinY: foundPot ? 0.12 : 0,
    },
    calledPocketId: legalKinds.includes("eight") ? bestPocketId : null,
    nextCuePos,
  };
}

export function applyEightBallShotCommit(bodies: CueBody[], shot: ShotInput): boolean {
  return applyShotInput(bodies, shot, true);
}
