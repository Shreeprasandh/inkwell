export const DARTBOARD_ORDER = [
  20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5,
] as const;

export const DART_RINGS = {
  doubleBull: 0.045,
  outerBull: 0.11,
  innerSingle: 0.565,
  triple: 0.64,
  outerSingle: 0.915,
  double: 1.0,
} as const;

export type DartModePoints = 501 | 301;

export interface DartHit {
  nx: number; // Normalized [-1.25..1.25] relative to Double-outer radius 1.0
  ny: number;
  points: number;
  multiplier: 0 | 1 | 2 | 3;
  sector: number; // 1..20 or 25 (bull) or 0 (miss)
  isDouble: boolean;
  label: string;
}

export interface DartsPlayerState {
  remaining: number;
  dartsThrown: number;
  totalScored: number; // Counts only non-bust legs
  visits: number;
  lastVisit: DartHit[];
}

export interface Darts501Snapshot {
  v: 1;
  startScore: DartModePoints;
  doubleOut: boolean;
  playerCount: number; // 1..4
  turnIdx: number;
  visitStartRemaining: number;
  dartsInVisit: DartHit[];
  players: DartsPlayerState[];
  throwSeq: number;
  hasStarted: boolean;
  phase: "PLAYING" | "GAME_OVER";
  winnerIndices: number[] | null;
  banner: string;
}

/**
 * Resolves exact polar coordinates (normalized by double-outer radius = 1.0)
 * onto the standard clockwise bristle dartboard.
 */
export function resolveDartHit(nx: number, ny: number): DartHit {
  const r = Math.hypot(nx, ny);
  if (r > DART_RINGS.double) {
    return { nx, ny, points: 0, multiplier: 0, sector: 0, isDouble: false, label: "MISS" };
  }
  if (r <= DART_RINGS.doubleBull) {
    return { nx, ny, points: 50, multiplier: 2, sector: 25, isDouble: true, label: "DBULL" };
  }
  if (r <= DART_RINGS.outerBull) {
    return { nx, ny, points: 25, multiplier: 1, sector: 25, isDouble: false, label: "BULL" };
  }

  // Angle starting straight up (0 rad at 12 o'clock), increasing clockwise
  let deg = ((Math.atan2(nx, -ny) * 180) / Math.PI + 360) % 360;
  deg = (deg + 9) % 360;
  const idx = Math.floor(deg / 18) % 20;
  const sector = DARTBOARD_ORDER[idx];

  if (r > DART_RINGS.innerSingle && r <= DART_RINGS.triple) {
    return { nx, ny, points: sector * 3, multiplier: 3, sector, isDouble: false, label: `T${sector}` };
  }
  if (r > DART_RINGS.outerSingle && r <= DART_RINGS.double) {
    return { nx, ny, points: sector * 2, multiplier: 2, sector, isDouble: true, label: `D${sector}` };
  }
  return { nx, ny, points: sector, multiplier: 1, sector, isDouble: false, label: `${sector}` };
}

/** Returns center normalized board coordinates for any target label like `T20`, `D16`, `DBULL`, `BULL`, `19`. */
export function getDartTargetCoords(label: string): { nx: number; ny: number } {
  if (label === "DBULL") return { nx: 0, ny: 0 };
  if (label === "BULL") return { nx: 0, ny: -((DART_RINGS.doubleBull + DART_RINGS.outerBull) * 0.5) };

  const prefix = label[0];
  const mult = prefix === "T" ? 3 : prefix === "D" ? 2 : 1;
  const sec = Number(mult === 1 ? label : label.slice(1));
  const idx = DARTBOARD_ORDER.indexOf(sec as (typeof DARTBOARD_ORDER)[number]);
  if (idx < 0) return { nx: 0, ny: -0.6 };

  const rad = (idx * 18 * Math.PI) / 180;
  const r =
    mult === 3
      ? (DART_RINGS.innerSingle + DART_RINGS.triple) * 0.5
      : mult === 2
        ? (DART_RINGS.outerSingle + DART_RINGS.double) * 0.5
        : (DART_RINGS.triple + DART_RINGS.outerSingle) * 0.5;
  return { nx: Math.sin(rad) * r, ny: -Math.cos(rad) * r };
}

interface TargetOption {
  label: string;
  pts: number;
  isDouble: boolean;
}

const TARGET_OPTIONS: TargetOption[] = (() => {
  const out: TargetOption[] = [
    { label: "DBULL", pts: 50, isDouble: true },
    { label: "BULL", pts: 25, isDouble: false },
  ];
  for (let s = 20; s >= 1; s--) {
    out.push({ label: `T${s}`, pts: s * 3, isDouble: false });
  }
  for (let s = 20; s >= 1; s--) {
    out.push({ label: `D${s}`, pts: s * 2, isDouble: true });
  }
  for (let s = 20; s >= 1; s--) {
    out.push({ label: `${s}`, pts: s, isDouble: false });
  }
  return out;
})();

// Finisher preference: D20, D16, D18, D10, D8, D12, DBULL first cleanly
const DOUBLE_FINISH_PRIORITY = [
  "D20", "D16", "D18", "D10", "D8", "D12", "DBULL", "D14", "D6", "D4", "D2",
  "D19", "D17", "D15", "D13", "D11", "D9", "D7", "D5", "D3", "D1",
];

/**
 * Finds the shortest clean championship finish path (<= 3 darts) for remaining score.
 */
export function findDartsCheckout(
  remaining: number,
  dartsLeft: number,
  doubleOut = true,
): string[] | null {
  if (remaining <= 0 || dartsLeft <= 0) return null;
  if (doubleOut && remaining > 170) return null;
  if (!doubleOut && remaining > 180) return null;

  const isLegalLast = (t: TargetOption) => (!doubleOut ? true : t.isDouble);
  const rankDouble = (lbl: string) => {
    const i = DOUBLE_FINISH_PRIORITY.indexOf(lbl);
    return i >= 0 ? i : 99;
  };

  // 1-dart finish
  const oneDart = TARGET_OPTIONS.filter((t) => t.pts === remaining && isLegalLast(t));
  if (oneDart.length > 0) {
    oneDart.sort((a, b) => rankDouble(a.label) - rankDouble(b.label));
    return [oneDart[0].label];
  }
  if (dartsLeft === 1) return null;

  // 2-dart finish
  const twoMatches: Array<[TargetOption, TargetOption]> = [];
  for (const first of TARGET_OPTIONS) {
    if (first.pts >= remaining) continue;
    const rem2 = remaining - first.pts;
    for (const second of TARGET_OPTIONS) {
      if (second.pts === rem2 && isLegalLast(second)) {
        twoMatches.push([first, second]);
      }
    }
  }
  if (twoMatches.length > 0) {
    twoMatches.sort((a, b) => rankDouble(a[1].label) - rankDouble(b[1].label));
    return [twoMatches[0][0].label, twoMatches[0][1].label];
  }
  if (dartsLeft === 2) return null;

  // 3-dart finish (1st dart high T20/T19/T18/etc.)
  const threeMatches: Array<[TargetOption, TargetOption, TargetOption]> = [];
  for (const d1 of TARGET_OPTIONS.slice(0, 26)) {
    if (d1.pts >= remaining - 1) continue;
    const r1 = remaining - d1.pts;
    if (r1 > 110) continue;
    for (const d2 of TARGET_OPTIONS) {
      if (d2.pts >= r1) continue;
      const r2 = r1 - d2.pts;
      for (const d3 of TARGET_OPTIONS) {
        if (d3.pts === r2 && isLegalLast(d3)) {
          threeMatches.push([d1, d2, d3]);
          break;
        }
      }
      if (threeMatches.length >= 12) break;
    }
  }
  if (threeMatches.length > 0) {
    threeMatches.sort((a, b) => rankDouble(a[2].label) - rankDouble(b[2].label));
    return [threeMatches[0][0].label, threeMatches[0][1].label, threeMatches[0][2].label];
  }
  return null;
}

export function getThreeDartAverage(player: DartsPlayerState): number {
  if (player.dartsThrown <= 0) return 0;
  return Math.round(((player.totalScored / player.dartsThrown) * 3) * 10) / 10;
}

export function computeDartsSoloScore(startScore: DartModePoints, player: DartsPlayerState): number {
  const avg = getThreeDartAverage(player);
  const parBonus = Math.round((startScore * 12) / Math.max(6, player.dartsThrown));
  return Math.max(100, Math.round(avg * 12 + parBonus));
}

export function createInitialDartsState(opts?: {
  startScore?: DartModePoints;
  doubleOut?: boolean;
  playerCount?: number;
}): Darts501Snapshot {
  const startScore = opts?.startScore ?? 501;
  const doubleOut = opts?.doubleOut ?? true;
  const playerCount = Math.max(1, Math.min(4, opts?.playerCount ?? 2));
  return {
    v: 1,
    startScore,
    doubleOut,
    playerCount,
    turnIdx: 0,
    visitStartRemaining: startScore,
    dartsInVisit: [],
    players: Array.from({ length: playerCount }, () => ({
      remaining: startScore,
      dartsThrown: 0,
      totalScored: 0,
      visits: 0,
      lastVisit: [],
    })),
    throwSeq: 0,
    hasStarted: false,
    phase: "PLAYING",
    winnerIndices: null,
    banner: `${startScore} ${doubleOut ? "DOUBLE-OUT" : "STRAIGHT-OUT"} · THROW DART 1/3`,
  };
}

export function applyDartThrow(
  prev: Darts501Snapshot,
  rawNx: number,
  rawNy: number,
  seatLabelFn: (idx: number) => string,
): Darts501Snapshot {
  if (prev.phase !== "PLAYING") return prev;
  const nx = Math.round(rawNx * 1000) / 1000;
  const ny = Math.round(rawNy * 1000) / 1000;
  const hit = resolveDartHit(nx, ny);

  const curPlayer = prev.players[prev.turnIdx];
  const nextRem = curPlayer.remaining - hit.points;
  const busted =
    nextRem < 0 ||
    (prev.doubleOut && (nextRem === 1 || (nextRem === 0 && !hit.isDouble)));

  const visitDarts = [...prev.dartsInVisit, hit];
  const n = prev.playerCount;
  const shooterName = seatLabelFn(prev.turnIdx);

  if (busted) {
    const nextTurn = (prev.turnIdx + 1) % n;
    const players = prev.players.map((p, i) =>
      i === prev.turnIdx
        ? {
            ...p,
            remaining: prev.visitStartRemaining,
            dartsThrown: p.dartsThrown + 1,
            totalScored: p.totalScored - (prev.visitStartRemaining - curPlayer.remaining),
            visits: p.visits + 1,
            lastVisit: visitDarts,
          }
        : p,
    );
    return {
      ...prev,
      turnIdx: nextTurn,
      visitStartRemaining: players[nextTurn].remaining,
      dartsInVisit: [],
      players,
      throwSeq: prev.throwSeq + 1,
      hasStarted: true,
      banner: `BUST (${hit.label})! RESET TO ${prev.visitStartRemaining} · ${seatLabelFn(nextTurn)} TURN`,
    };
  }

  // Legal non-bust dart
  const updatedPlayer: DartsPlayerState = {
    ...curPlayer,
    remaining: nextRem,
    dartsThrown: curPlayer.dartsThrown + 1,
    totalScored: curPlayer.totalScored + hit.points,
    visits: visitDarts.length >= 3 || nextRem === 0 ? curPlayer.visits + 1 : curPlayer.visits,
    lastVisit: visitDarts.length >= 3 || nextRem === 0 ? visitDarts : curPlayer.lastVisit,
  };

  if (nextRem === 0) {
    const players = prev.players.map((p, i) => (i === prev.turnIdx ? updatedPlayer : p));
    return {
      ...prev,
      players,
      dartsInVisit: visitDarts,
      throwSeq: prev.throwSeq + 1,
      hasStarted: true,
      phase: "GAME_OVER",
      winnerIndices: [prev.turnIdx],
      banner: `${shooterName} CHECKS OUT ON ${hit.label} (${updatedPlayer.dartsThrown} DARTS)!`,
    };
  }

  const visitDone = visitDarts.length >= 3;
  const nextTurn = visitDone ? (prev.turnIdx + 1) % n : prev.turnIdx;
  const players = prev.players.map((p, i) => (i === prev.turnIdx ? updatedPlayer : p));
  const visitSum = visitDarts.reduce((s, d) => s + d.points, 0);

  return {
    ...prev,
    turnIdx: nextTurn,
    visitStartRemaining: visitDone ? players[nextTurn].remaining : prev.visitStartRemaining,
    dartsInVisit: visitDone ? [] : visitDarts,
    players,
    throwSeq: prev.throwSeq + 1,
    hasStarted: true,
    banner: visitDone
      ? `${shooterName} SCORED ${visitSum} (${nextRem} LEFT) · ${seatLabelFn(nextTurn)} TURN`
      : `${shooterName} HIT ${hit.label} (+${hit.points}) · ${nextRem} LEFT`,
  };
}

export function computeDartsAiThrow(
  snap: Darts501Snapshot,
  difficulty: "casual" | "tactical" | "ruthless",
  rng: () => number,
): { nx: number; ny: number } {
  const cur = snap.players[snap.turnIdx];
  const dartsLeft = Math.max(1, 3 - snap.dartsInVisit.length);
  const path = findDartsCheckout(cur.remaining, dartsLeft, snap.doubleOut);

  let targetLabel = "T20";
  if (path && path.length > 0) {
    targetLabel = path[0];
  } else if (cur.remaining === 50 && snap.doubleOut) {
    targetLabel = "DBULL";
  } else if (cur.remaining <= 40 && cur.remaining % 2 === 0 && snap.doubleOut) {
    targetLabel = `D${cur.remaining / 2}`;
  } else if (cur.remaining < 60 && snap.doubleOut) {
    targetLabel = cur.remaining - 32 > 0 ? `${cur.remaining - 32}` : `${cur.remaining - 2}`;
  }

  const base = getDartTargetCoords(targetLabel);
  const sigma = difficulty === "casual" ? 0.145 : difficulty === "tactical" ? 0.068 : 0.028;
  // Box-Muller-like triangular spread
  const dx = (rng() + rng() - 1) * sigma;
  const dy = (rng() + rng() - 1) * sigma;
  return {
    nx: Math.max(-1.18, Math.min(1.18, base.nx + dx)),
    ny: Math.max(-1.18, Math.min(1.18, base.ny + dy)),
  };
}
