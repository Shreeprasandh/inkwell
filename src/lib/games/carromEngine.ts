import {
  applyShotInput,
  createCarromTable,
  quantizeCoord,
  quantizeVel,
  type CueBody,
  type CueBodyKind,
  type PhysicsEvent,
  type ShotInput,
  type TableGeometry,
} from "@/lib/games/cuePhysics";

export type CarromMode = "classic" | "points";
export type CarromPhase = "AIMING" | "SHOOTING" | "GAME_OVER";
export type CarromQueenState = "ON_BOARD" | "PENDING_COVER" | "COVERED";

export interface CarromSnapshot {
  v: 1;
  mode: CarromMode;
  playerCount: number; // 2, 3, or 4
  phase: CarromPhase;
  turnIdx: number;
  scores: number[]; // Points in FFA or board victory points per seat
  pocketedCounts: number[];
  debtCoins: number[];
  queenState: CarromQueenState;
  queenHolderIdx: number | null;
  lastShooterIdx: number | null;
  hasShotOnce: boolean;
  winnerSeatIndices: number[] | null;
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

export const CARROM_BOARD_SIZE = 800;
export const CARROM_COIN_RADIUS = 17.2;
export const CARROM_STRIKER_RADIUS = 21.5;
export const CARROM_STRIKER_MASS = 2.6;
export const CARROM_MAX_SPEED = 1860;
export const CARROM_BASELINE_MIN = 152;
export const CARROM_BASELINE_MAX = 648;
export const CARROM_BASELINE_OFFSET = 132;

export interface BaselineSpec {
  x: number;
  y: number;
  dx: number;
  dy: number;
  inwardAngle: number;
}

export function getCarromBaselineSpec(seatIdx: number, playerCount: number): BaselineSpec {
  const bBot = { x: CARROM_BASELINE_MIN, y: CARROM_BOARD_SIZE - CARROM_BASELINE_OFFSET, dx: 1, dy: 0, inwardAngle: -Math.PI / 2 };
  const bRight = { x: CARROM_BOARD_SIZE - CARROM_BASELINE_OFFSET, y: CARROM_BASELINE_MAX, dx: 0, dy: -1, inwardAngle: Math.PI };
  const bTop = { x: CARROM_BASELINE_MAX, y: CARROM_BASELINE_OFFSET, dx: -1, dy: 0, inwardAngle: Math.PI / 2 };
  const bLeft = { x: CARROM_BASELINE_OFFSET, y: CARROM_BASELINE_MIN, dx: 0, dy: 1, inwardAngle: 0 };

  if (playerCount <= 2) {
    return seatIdx % 2 === 0 ? bBot : bTop;
  }
  if (playerCount === 3) {
    if (seatIdx % 3 === 0) return bBot;
    if (seatIdx % 3 === 1) return bRight;
    return bLeft;
  }
  const ring = [bBot, bRight, bTop, bLeft];
  return ring[((seatIdx % 4) + 4) % 4];
}

export function getBaselinePoint(seatIdx: number, playerCount: number, sliderT: number): { x: number; y: number } {
  const spec = getCarromBaselineSpec(seatIdx, playerCount);
  const span = CARROM_BASELINE_MAX - CARROM_BASELINE_MIN;
  const clamped = Math.max(0, Math.min(1, sliderT));
  return {
    x: quantizeCoord(spec.x + spec.dx * span * clamped),
    y: quantizeCoord(spec.y + spec.dy * span * clamped),
  };
}

export function getSliderFromPoint(seatIdx: number, playerCount: number, x: number, y: number): number {
  const spec = getCarromBaselineSpec(seatIdx, playerCount);
  const span = CARROM_BASELINE_MAX - CARROM_BASELINE_MIN;
  const proj = ((x - spec.x) * spec.dx + (y - spec.y) * spec.dy) / span;
  return Math.max(0, Math.min(1, proj));
}

export function getCarromTeamIndex(seatIdx: number, mode: CarromMode, playerCount: number): number {
  if (mode === "points" || playerCount === 3) return seatIdx;
  return seatIdx % 2;
}

export function getSeatCoinKind(seatIdx: number, mode: CarromMode, playerCount: number): "carrom-white" | "carrom-black" | "any" {
  if (mode === "points" || playerCount === 3) return "any";
  return seatIdx % 2 === 0 ? "carrom-white" : "carrom-black";
}

export function createCarromBoardTable(): TableGeometry {
  return createCarromTable();
}

function makeCarromBody(
  id: number,
  kind: CueBodyKind,
  value: number,
  x: number,
  y: number,
  pocketed = false,
): CueBody {
  const isStriker = id === 0;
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
    r: isStriker ? CARROM_STRIKER_RADIUS : CARROM_COIN_RADIUS,
    m: isStriker ? CARROM_STRIKER_MASS : 1,
    pocketed,
  };
}

export function createInitialCarromState(opts?: {
  mode?: CarromMode;
  playerCount?: number;
}): {
  snapshot: CarromSnapshot;
  bodies: CueBody[];
} {
  const playerCount = Math.max(2, Math.min(4, opts?.playerCount ?? 2));
  const mode: CarromMode = playerCount === 3 ? "points" : (opts?.mode ?? "classic");
  const bodies: CueBody[] = [];

  const cx = CARROM_BOARD_SIZE / 2;
  const cy = CARROM_BOARD_SIZE / 2;
  const gap = CARROM_COIN_RADIUS * 2 + 1.0;

  const strikerPos = getBaselinePoint(0, playerCount, 0.5);
  bodies.push(makeCarromBody(0, "striker", 0, strikerPos.x, strikerPos.y, false));

  // Center Crimson Queen (id = 99)
  bodies.push(makeCarromBody(99, "queen", 3, cx, cy, false));

  // 6 Inner ring: strictly alternating White & Black
  let whiteId = 1;
  let blackId = 10;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 2;
    const isWhite = i % 2 === 0;
    const id = isWhite ? whiteId++ : blackId++;
    bodies.push(
      makeCarromBody(id, isWhite ? "carrom-white" : "carrom-black", 1, cx + Math.cos(a) * gap, cy + Math.sin(a) * gap, false),
    );
  }

  // 12 Outer ring: symmetrical corners (White) + edge midpoints (Black)
  for (let i = 0; i < 12; i++) {
    const seg = Math.floor(i / 2);
    const sub = i % 2;
    const a0 = (seg * Math.PI) / 3 - Math.PI / 2;
    const a1 = ((seg + 1) * Math.PI) / 3 - Math.PI / 2;
    const x0 = cx + Math.cos(a0) * (gap * 2);
    const y0 = cy + Math.sin(a0) * (gap * 2);
    const x1 = cx + Math.cos(a1) * (gap * 2);
    const y1 = cy + Math.sin(a1) * (gap * 2);
    const px = sub === 0 ? x0 : (x0 + x1) * 0.5;
    const py = sub === 0 ? y0 : (y0 + y1) * 0.5;
    const isWhite = i % 2 === 0 && whiteId <= 9;
    const id = isWhite ? whiteId++ : blackId++;
    bodies.push(makeCarromBody(id, id <= 9 ? "carrom-white" : "carrom-black", 1, px, py, false));
  }

  const snapshot: CarromSnapshot = {
    v: 1,
    mode,
    playerCount,
    phase: "AIMING",
    turnIdx: 0,
    scores: Array.from({ length: playerCount }, () => 0),
    pocketedCounts: Array.from({ length: playerCount }, () => 0),
    debtCoins: Array.from({ length: playerCount }, () => 0),
    queenState: "ON_BOARD",
    queenHolderIdx: null,
    lastShooterIdx: null,
    hasShotOnce: false,
    winnerSeatIndices: null,
    banner:
      mode === "classic"
        ? playerCount === 4
          ? "2V2 CLASSIC · WHITE TEAM BREAKS"
          : "CLASSIC CARROM · WHITE STRIKES FIRST"
        : `${playerCount}P POINTS FFA · BREAK`,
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

export function hydrateCarromBodies(snap: CarromSnapshot): CueBody[] {
  return snap.bodies.map((b) => makeCarromBody(b.id, b.kind, b.value, b.x, b.y, b.pocketed));
}

export function serializeCarromBodies(prev: CarromSnapshot, bodies: CueBody[]): CarromSnapshot {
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

export function isCarromSpotFree(bodies: CueBody[], x: number, y: number, r = CARROM_COIN_RADIUS, ignoreId = -1): boolean {
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === ignoreId) continue;
    const minD = b.r + r + 0.8;
    const dx = b.x - x;
    const dy = b.y - y;
    if (dx * dx + dy * dy < minD * minD) return false;
  }
  return true;
}

export function isStrikerPositionValid(bodies: CueBody[], x: number, y: number): boolean {
  return isCarromSpotFree(bodies, x, y, CARROM_STRIKER_RADIUS, 0);
}

export function findValidBaselineSlot(
  bodies: CueBody[],
  seatIdx: number,
  playerCount: number,
  preferredSlider = 0.5,
): { x: number; y: number; slider: number } {
  const pref = getBaselinePoint(seatIdx, playerCount, preferredSlider);
  if (isStrikerPositionValid(bodies, pref.x, pref.y)) {
    return { ...pref, slider: preferredSlider };
  }
  for (let delta = 0.04; delta <= 1.0; delta += 0.04) {
    for (const dir of [1, -1]) {
      const s = preferredSlider + dir * delta;
      if (s < 0 || s > 1) continue;
      const pt = getBaselinePoint(seatIdx, playerCount, s);
      if (isStrikerPositionValid(bodies, pt.x, pt.y)) return { ...pt, slider: s };
    }
  }
  return { ...pref, slider: preferredSlider };
}

function findCenterReturnSpot(bodies: CueBody[], radius = CARROM_COIN_RADIUS): { x: number; y: number } {
  const cx = CARROM_BOARD_SIZE / 2;
  const cy = CARROM_BOARD_SIZE / 2;
  if (isCarromSpotFree(bodies, cx, cy, radius, 0)) return { x: cx, y: cy };
  for (let ring = radius * 2 + 2; ring <= 240; ring += 8) {
    for (let k = 0; k < 16; k++) {
      const a = (k * Math.PI * 2) / 16;
      const px = cx + Math.cos(a) * ring;
      const py = cy + Math.sin(a) * ring;
      if (isCarromSpotFree(bodies, px, py, radius, 0)) {
        return { x: quantizeCoord(px), y: quantizeCoord(py) };
      }
    }
  }
  return { x: cx, y: cy };
}

function respotCoin(coin: CueBody, bodies: CueBody[]): void {
  const spot = findCenterReturnSpot(bodies, coin.r);
  coin.pocketed = false;
  coin.x = spot.x;
  coin.y = spot.y;
  coin.vx = 0;
  coin.vy = 0;
  coin.wx = 0;
  coin.wy = 0;
  coin.sz = 0;
}

function getWinningSeatsForTeam(teamIdx: number, playerCount: number): number[] {
  if (playerCount <= 2) return [teamIdx];
  if (playerCount === 4) return teamIdx === 0 ? [0, 2] : [1, 3];
  return [teamIdx];
}

export function resolveCarromShot(
  prevSnap: CarromSnapshot,
  restingBodies: CueBody[],
  events: PhysicsEvent[],
  seatLabelFn: (idx: number) => string,
): CarromSnapshot {
  const bodies = restingBodies.map((b) => ({ ...b }));
  const turn = prevSnap.turnIdx;
  const n = prevSnap.playerCount;
  const nextTurn = (turn + 1) % n;
  const mode = prevSnap.mode;
  const ownKind = getSeatCoinKind(turn, mode, n);
  const scores = [...prevSnap.scores];
  const pocketedCounts = [...prevSnap.pocketedCounts];
  const debtCoins = [...prevSnap.debtCoins];

  const shooterName = seatLabelFn(turn);

  let strikerFouled = false;
  const pocketedCoins: CueBody[] = [];

  for (const ev of events) {
    if (ev.type !== "pocket") continue;
    if (ev.aId === 0) {
      strikerFouled = true;
      continue;
    }
    const coin = bodies.find((b) => b.id === ev.aId);
    if (coin) pocketedCoins.push(coin);
  }

  const pottedQueen = pocketedCoins.some((c) => c.kind === "queen");
  const pottedOwnCoins = pocketedCoins.filter((c) =>
    ownKind === "any" ? c.kind === "carrom-white" || c.kind === "carrom-black" : c.kind === ownKind,
  );
  const pottedOppCoins = pocketedCoins.filter((c) =>
    ownKind === "any" ? false : c.kind !== ownKind && c.kind !== "queen",
  );

  let queenState = prevSnap.queenState;
  let queenHolderIdx = prevSnap.queenHolderIdx;

  const returnOnePenaltyCoin = (kind: "carrom-white" | "carrom-black" | "any", preferredShooter: number): boolean => {
    // In Points FFA mode, only return a coin if this player actually owns pocketed credit
    if (mode === "points" && pocketedCounts[preferredShooter] <= 0) {
      return false;
    }
    const candidate = bodies.find((c) => {
      if (!c.pocketed || c.id === 0 || c.kind === "queen") return false;
      if (kind === "any") return true;
      return c.kind === kind;
    });
    if (!candidate) return false;
    respotCoin(candidate, bodies);
    if (mode === "points") {
      scores[preferredShooter] = Math.max(0, scores[preferredShooter] - 1);
    }
    pocketedCounts[preferredShooter] = Math.max(0, pocketedCounts[preferredShooter] - 1);
    return true;
  };

  let remainingOwnSunk = pottedOwnCoins.length;
  if (mode === "points") {
    scores[turn] += remainingOwnSunk;
  }
  pocketedCounts[turn] += remainingOwnSunk;

  if (mode === "classic") {
    for (const oc of pottedOppCoins) {
      const oppSeat = oc.kind === "carrom-white" ? 0 : 1;
      pocketedCounts[oppSeat] += 1;
    }
  }

  let foulNote = "";
  if (strikerFouled) {
    foulNote = "STRIKER FOUL (-1 COIN)";
    if (queenState === "PENDING_COVER" || pottedQueen) {
      const q = bodies.find((b) => b.id === 99);
      if (q) respotCoin(q, bodies);
      queenState = "ON_BOARD";
      queenHolderIdx = null;
    }
    if (!returnOnePenaltyCoin(ownKind, turn)) {
      debtCoins[turn] += 1;
    }
  } else {
    while (debtCoins[turn] > 0 && remainingOwnSunk > 0) {
      if (returnOnePenaltyCoin(ownKind, turn)) {
        debtCoins[turn] -= 1;
        remainingOwnSunk -= 1;
      } else {
        break;
      }
    }
  }

  let queenJustCovered = false;
  let queenReturned = false;

  if (!strikerFouled) {
    if (pottedQueen) {
      if (pottedOwnCoins.length > 0) {
        queenState = "COVERED";
        queenHolderIdx = getCarromTeamIndex(turn, mode, n);
        if (mode === "points") scores[turn] += 3;
        queenJustCovered = true;
      } else {
        queenState = "PENDING_COVER";
        queenHolderIdx = turn;
      }
    } else if (queenState === "PENDING_COVER") {
      if (pottedOwnCoins.length > 0 && queenHolderIdx === turn) {
        queenState = "COVERED";
        queenHolderIdx = getCarromTeamIndex(turn, mode, n);
        if (mode === "points") scores[turn] += 3;
        queenJustCovered = true;
      } else {
        const q = bodies.find((b) => b.id === 99);
        if (q) respotCoin(q, bodies);
        queenState = "ON_BOARD";
        queenHolderIdx = null;
        queenReturned = true;
      }
    }
  }

  const whitesLeft = bodies.filter((b) => b.kind === "carrom-white" && !b.pocketed).length;
  const blacksLeft = bodies.filter((b) => b.kind === "carrom-black" && !b.pocketed).length;

  let winnerSeatIndices: number[] | null = null;
  let winBanner = "";

  if (mode === "classic") {
    if (whitesLeft === 0 || blacksLeft === 0) {
      if (queenState === "PENDING_COVER" && !strikerFouled && queenHolderIdx === turn) {
        queenState = "COVERED";
        queenHolderIdx = getCarromTeamIndex(turn, mode, n);
      }
      const whiteWon = whitesLeft === 0 && (blacksLeft > 0 || ownKind === "carrom-white");
      const winTeam = whiteWon ? 0 : 1;
      const oppLeft = whiteWon ? blacksLeft : whitesLeft;
      const queenBonus = queenState === "COVERED" && queenHolderIdx === winTeam ? 3 : 0;
      const boardPts = oppLeft + queenBonus;

      winnerSeatIndices = getWinningSeatsForTeam(winTeam, n);
      for (const sIdx of winnerSeatIndices) scores[sIdx] = boardPts;
      winBanner = `${whiteWon ? "WHITE" : "BLACK"} CLEARS BOARD (+${boardPts} PTS${queenBonus ? " INCL. QUEEN" : ""})!`;
    }
  } else if (whitesLeft === 0 && blacksLeft === 0) {
    if (queenState === "PENDING_COVER" && !strikerFouled && queenHolderIdx === turn) {
      queenState = "COVERED";
      queenHolderIdx = turn;
      scores[turn] += 3;
    }
    const maxPts = Math.max(...scores);
    winnerSeatIndices = scores.map((s, idx) => (s === maxPts ? idx : -1)).filter((x) => x >= 0);
    const names = winnerSeatIndices.map((idx) => seatLabelFn(idx)).join(" & ");
    winBanner = `${names} WINS BOARD (${maxPts} PTS)!`;
  }

  if (winnerSeatIndices) {
    const striker = bodies.find((b) => b.id === 0);
    if (striker) {
      striker.pocketed = false;
      const slot = findValidBaselineSlot(bodies, turn, n, 0.5);
      striker.x = slot.x;
      striker.y = slot.y;
    }
    return serializeCarromBodies(
      {
        ...prevSnap,
        phase: "GAME_OVER",
        turnIdx: turn,
        scores,
        pocketedCounts,
        debtCoins,
        queenState,
        queenHolderIdx,
        lastShooterIdx: turn,
        hasShotOnce: true,
        winnerSeatIndices,
        banner: winBanner,
      },
      bodies,
    );
  }

  const keepsTurn =
    !strikerFouled &&
    (pottedOwnCoins.length > 0 || (pottedQueen && queenState === "PENDING_COVER"));
  const activeSeat = keepsTurn ? turn : nextTurn;

  const striker = bodies.find((b) => b.id === 0);
  if (striker) {
    striker.pocketed = false;
    striker.vx = 0;
    striker.vy = 0;
    const slot = findValidBaselineSlot(bodies, activeSeat, n, 0.5);
    striker.x = slot.x;
    striker.y = slot.y;
  }

  let banner = `${seatLabelFn(activeSeat)} TURN`;
  if (strikerFouled) {
    banner = `${foulNote} · ${seatLabelFn(activeSeat)} TURN`;
  } else if (queenJustCovered) {
    banner = `${shooterName} COVERED QUEEN (+3) · SHOOT AGAIN!`;
  } else if (queenState === "PENDING_COVER" && pottedQueen) {
    banner = `${shooterName} POTTED QUEEN! SINK A COIN TO COVER`;
  } else if (queenReturned) {
    banner = `QUEEN UNCOVERED — RETURNED TO CENTER · ${seatLabelFn(activeSeat)} TURN`;
  } else if (keepsTurn) {
    banner = `${shooterName} POCKETS ${pottedOwnCoins.length} · SHOOT AGAIN!`;
  }

  return serializeCarromBodies(
    {
      ...prevSnap,
      phase: "AIMING",
      turnIdx: activeSeat,
      scores,
      pocketedCounts,
      debtCoins,
      queenState,
      queenHolderIdx,
      lastShooterIdx: turn,
      hasShotOnce: true,
      banner,
    },
    bodies,
  );
}

export function buildCarromShotFromPolar(
  angleRad: number,
  power01: number,
  strikerId = 0,
): ShotInput {
  const clampedP = Math.max(0.05, Math.min(1, power01));
  const curved = Math.pow(clampedP, 1.32);
  const speed = 210 + curved * (CARROM_MAX_SPEED - 210);
  return {
    strikerId,
    vx: quantizeVel(Math.cos(angleRad) * speed),
    vy: quantizeVel(Math.sin(angleRad) * speed),
    spinX: 0,
    spinY: 0,
  };
}

function isCarromPathClear(
  bodies: CueBody[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ignoreId: number,
): boolean {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return true;
  const blockR = CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS * 0.85;
  const blockSq = blockR * blockR;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed || b.id === 0 || b.id === ignoreId) continue;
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

export function computeCarromAiShot(
  snap: CarromSnapshot,
  bodies: CueBody[],
  table: TableGeometry,
  difficulty: "casual" | "tactical" | "ruthless",
  rng: () => number,
): { shot: ShotInput; strikerPos: { x: number; y: number } } {
  const seat = snap.turnIdx;
  const n = snap.playerCount;
  const ownKind = getSeatCoinKind(seat, snap.mode, n);
  const work = bodies.map((b) => ({ ...b }));

  if (!snap.hasShotOnce) {
    const slot = findValidBaselineSlot(work, seat, n, 0.5);
    const spec = getCarromBaselineSpec(seat, n);
    const jitter = ((rng() - 0.5) * 4 * Math.PI) / 180;
    return {
      strikerPos: { x: slot.x, y: slot.y },
      shot: buildCarromShotFromPolar(spec.inwardAngle + jitter, 0.92),
    };
  }

  const targets = work.filter((b) => {
    if (b.pocketed || b.id === 0) return false;
    if (snap.queenState === "ON_BOARD" && b.kind === "queen") return true;
    if (ownKind === "any") return b.kind === "carrom-white" || b.kind === "carrom-black" || b.kind === "queen";
    return b.kind === ownKind;
  });

  let bestScore = -Infinity;
  let bestSlot = findValidBaselineSlot(work, seat, n, 0.5);
  let bestAngle = getCarromBaselineSpec(seat, n).inwardAngle;
  let bestPower = 0.68;

  const sliderSamples = difficulty === "casual" ? [0.25, 0.5, 0.75] : [0.08, 0.25, 0.42, 0.5, 0.58, 0.75, 0.92];
  const reachDist = CARROM_COIN_RADIUS + CARROM_STRIKER_RADIUS;

  for (const sl of sliderSamples) {
    const pt = getBaselinePoint(seat, n, sl);
    if (!isStrikerPositionValid(work, pt.x, pt.y)) continue;

    for (const target of targets) {
      for (const p of table.pockets) {
        const dxBP = p.x - target.x;
        const dyBP = p.y - target.y;
        const distBP = Math.hypot(dxBP, dyBP);
        if (distBP < 1e-4) continue;
        const ubx = dxBP / distBP;
        const uby = dyBP / distBP;

        const gx = target.x - reachDist * ubx;
        const gy = target.y - reachDist * uby;
        if (gx < 26 || gx > CARROM_BOARD_SIZE - 26 || gy < 26 || gy > CARROM_BOARD_SIZE - 26) continue;

        const dxSG = gx - pt.x;
        const dySG = gy - pt.y;
        const distSG = Math.hypot(dxSG, dySG);
        if (distSG < 1e-4) continue;
        const ucx = dxSG / distSG;
        const ucy = dySG / distSG;

        const cutCos = ucx * ubx + ucy * uby;
        if (cutCos < 0.22) continue;

        if (!isCarromPathClear(work, pt.x, pt.y, gx, gy, target.id)) continue;
        if (!isCarromPathClear(work, target.x, target.y, p.x, p.y, target.id)) continue;

        const queenBias = target.kind === "queen" && snap.queenState === "ON_BOARD" ? 18 : 0;
        const score = cutCos * 85 - (distSG + distBP) * 0.045 + queenBias;
        if (score > bestScore) {
          bestScore = score;
          bestSlot = { ...pt, slider: sl };
          bestAngle = Math.atan2(ucy, ucx);
          bestPower = Math.min(0.92, Math.max(0.42, 0.36 + (distSG + distBP) / 1450));
        }
      }
    }
  }

  if (bestScore === -Infinity && targets.length > 0) {
    // Second pass: find an unobstructed striker->target shot pushing target toward any pocket hemisphere
    let fallbackScore = -Infinity;
    for (const sl of sliderSamples) {
      const pt = getBaselinePoint(seat, n, sl);
      if (!isStrikerPositionValid(work, pt.x, pt.y)) continue;
      for (const t of targets) {
        if (!isCarromPathClear(work, pt.x, pt.y, t.x, t.y, t.id)) continue;
        for (const p of table.pockets) {
          const dBP = Math.hypot(p.x - t.x, p.y - t.y) || 1;
          const dST = Math.hypot(t.x - pt.x, t.y - pt.y) || 1;
          const align = ((t.x - pt.x) / dST) * ((p.x - t.x) / dBP) + ((t.y - pt.y) / dST) * ((p.y - t.y) / dBP);
          if (align > fallbackScore) {
            fallbackScore = align;
            bestSlot = { ...pt, slider: sl };
            bestAngle = Math.atan2(t.y - pt.y, t.x - pt.x);
            bestPower = 0.72;
          }
        }
      }
    }
    if (fallbackScore === -Infinity) {
      const t = targets[0];
      bestAngle = Math.atan2(t.y - bestSlot.y, t.x - bestSlot.x);
      bestPower = 0.68;
    }
  }

  const sigmaDeg = difficulty === "casual" ? 3.2 : difficulty === "tactical" ? 1.0 : 0.2;
  const jitterRad = ((rng() + rng() - 1) * sigmaDeg * Math.PI) / 180;
  return {
    strikerPos: { x: bestSlot.x, y: bestSlot.y },
    shot: buildCarromShotFromPolar(bestAngle + jitterRad, bestPower),
  };
}

export function applyCarromShotCommit(bodies: CueBody[], shot: ShotInput): boolean {
  return applyShotInput(bodies, shot, false);
}
