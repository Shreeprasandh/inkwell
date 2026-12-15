/**
 * Pure deterministic 8x8 Match-3 & Special-Combo Cascade Engine for PRISM CASCADE.
 * Zero DOM/React dependencies — 100% reproducible from a seeded mulberry32 RNG.
 */
import type { Difficulty } from "@/lib/ai/types";

export const PRISM_ROWS = 8;
export const PRISM_COLS = 8;
export const PRISM_COLORS = 6;
export const MAX_CASCADE_DEPTH = 32;

export type SpecialKind = "none" | "line-h" | "line-v" | "radial-bomb" | "prism";
export type PrismGameMode = "classic" | "blitz" | "duel";

export interface PrismTile {
  id: number;
  /** 0..5 for standard geometric gems; -1 for chromatic Prism crystal */
  color: number;
  special: SpecialKind;
}

export type PrismBoard = Array<Array<PrismTile | null>>;

export interface PrismMove {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface ClearedTileInfo {
  r: number;
  c: number;
  color: number;
  special: SpecialKind;
  id: number;
}

export interface BeamEffect {
  kind: "h" | "v" | "radial" | "prism" | "supernova";
  r: number;
  c: number;
  color: number;
  targets?: Array<[number, number]>;
}

export interface FallInfo {
  id: number;
  fromR: number;
  toR: number;
  c: number;
  tile: PrismTile;
}

export interface CascadeStep {
  depth: number;
  cleared: ClearedTileInfo[];
  beams: BeamEffect[];
  spawnedSpecials: Array<{ r: number; c: number; tile: PrismTile }>;
  falls: FallInfo[];
  boardAfter: PrismBoard;
  points: number;
  comboKind?: string;
}

export interface SwapResolution {
  valid: boolean;
  steps: CascadeStep[];
  finalBoard: PrismBoard;
  totalScore: number;
  maxCascade: number;
  bonusTurn: boolean;
  reshuffled: boolean;
  nextId: number;
  specialCreatedCount: number;
}

export interface PrismVisualSpec {
  name: string;
  shape: "diamond" | "hex" | "triangle" | "square" | "orb" | "star";
  fill: string;
  hi: string;
  rim: string;
}

export const PRISM_SPECS: readonly PrismVisualSpec[] = [
  { name: "Ruby", shape: "diamond", fill: "#e11d48", hi: "#fda4af", rim: "#881337" },
  { name: "Amber", shape: "hex", fill: "#d97706", hi: "#fde68a", rim: "#78350f" },
  { name: "Emerald", shape: "triangle", fill: "#059669", hi: "#a7f3d0", rim: "#064e3b" },
  { name: "Sapphire", shape: "square", fill: "#0284c7", hi: "#bae6fd", rim: "#0c4a6e" },
  { name: "Amethyst", shape: "orb", fill: "#9333ea", hi: "#e9d5ff", rim: "#581c87" },
  { name: "Coral", shape: "star", fill: "#ea580c", hi: "#fed7aa", rim: "#7c2d12" },
] as const;

export function clonePrismBoard(board: PrismBoard): PrismBoard {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function inBounds(r: number, c: number): boolean {
  return r >= 0 && r < PRISM_ROWS && c >= 0 && c < PRISM_COLS;
}

export function areAdjacent(r1: number, c1: number, r2: number, c2: number): boolean {
  return (
    inBounds(r1, c1) &&
    inBounds(r2, c2) &&
    Math.abs(r1 - r2) + Math.abs(c1 - c2) === 1
  );
}

interface LineRun {
  orientation: "h" | "v";
  color: number;
  cells: Array<[number, number]>;
}

function findLineRuns(board: PrismBoard): LineRun[] {
  const runs: LineRun[] = [];

  // Horizontal runs
  for (let r = 0; r < PRISM_ROWS; r++) {
    let c = 0;
    while (c < PRISM_COLS) {
      const t = board[r][c];
      if (!t || t.color < 0) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < PRISM_COLS) {
        const next = board[r][end];
        if (!next || next.color !== t.color) break;
        end++;
      }
      if (end - c >= 3) {
        const cells: Array<[number, number]> = [];
        for (let k = c; k < end; k++) cells.push([r, k]);
        runs.push({ orientation: "h", color: t.color, cells });
      }
      c = end;
    }
  }

  // Vertical runs
  for (let c = 0; c < PRISM_COLS; c++) {
    let r = 0;
    while (r < PRISM_ROWS) {
      const t = board[r][c];
      if (!t || t.color < 0) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < PRISM_ROWS) {
        const next = board[end][c];
        if (!next || next.color !== t.color) break;
        end++;
      }
      if (end - r >= 3) {
        const cells: Array<[number, number]> = [];
        for (let k = r; k < end; k++) cells.push([k, c]);
        runs.push({ orientation: "v", color: t.color, cells });
      }
      r = end;
    }
  }

  return runs;
}

export function hasAnyMatch(board: PrismBoard): boolean {
  return findLineRuns(board).length > 0;
}

export function isValidSwap(
  board: PrismBoard,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
): boolean {
  if (!areAdjacent(r1, c1, r2, c2)) return false;
  const a = board[r1][c1];
  const b = board[r2][c2];
  if (!a || !b) return false;

  // Prism crystal can swap with ANY tile; any two specials can combine
  if (a.special === "prism" || b.special === "prism") return true;
  if (a.special !== "none" && b.special !== "none") return true;
  if (a.color === b.color) return false;

  // Test swap in-place and restore
  board[r1][c1] = b;
  board[r2][c2] = a;
  const matched = checkMatchAt(board, r1, c1) || checkMatchAt(board, r2, c2);
  board[r1][c1] = a;
  board[r2][c2] = b;
  return matched;
}

function checkMatchAt(board: PrismBoard, r: number, c: number): boolean {
  const t = board[r][c];
  if (!t || t.color < 0) return false;
  const col = t.color;

  let hCount = 1;
  for (let cc = c - 1; cc >= 0 && board[r][cc]?.color === col; cc--) hCount++;
  for (let cc = c + 1; cc < PRISM_COLS && board[r][cc]?.color === col; cc++) hCount++;
  if (hCount >= 3) return true;

  let vCount = 1;
  for (let rr = r - 1; rr >= 0 && board[rr][c]?.color === col; rr--) vCount++;
  for (let rr = r + 1; rr < PRISM_ROWS && board[rr][c]?.color === col; rr++) vCount++;
  return vCount >= 3;
}

export function findAllValidMoves(board: PrismBoard): PrismMove[] {
  const moves: PrismMove[] = [];
  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      if (c + 1 < PRISM_COLS && isValidSwap(board, r, c, r, c + 1)) {
        moves.push({ r1: r, c1: c, r2: r, c2: c + 1 });
      }
      if (r + 1 < PRISM_ROWS && isValidSwap(board, r, c, r + 1, c)) {
        moves.push({ r1: r, c1: c, r2: r + 1, c2: c });
      }
    }
  }
  return moves;
}

export function createPrismBoard(
  rng: () => number,
  startId = 1,
): { board: PrismBoard; nextId: number } {
  let idCounter = startId;
  for (let attempt = 0; attempt < 40; attempt++) {
    const board: PrismBoard = Array.from({ length: PRISM_ROWS }, () =>
      Array<PrismTile | null>(PRISM_COLS).fill(null),
    );
    for (let r = 0; r < PRISM_ROWS; r++) {
      for (let c = 0; c < PRISM_COLS; c++) {
        const forbidden = new Set<number>();
        if (
          c >= 2 &&
          board[r][c - 1] &&
          board[r][c - 2] &&
          board[r][c - 1]!.color === board[r][c - 2]!.color
        ) {
          forbidden.add(board[r][c - 1]!.color);
        }
        if (
          r >= 2 &&
          board[r - 1][c] &&
          board[r - 2][c] &&
          board[r - 1][c]!.color === board[r - 2][c]!.color
        ) {
          forbidden.add(board[r - 1][c]!.color);
        }
        const allowed: number[] = [];
        for (let k = 0; k < PRISM_COLORS; k++) {
          if (!forbidden.has(k)) allowed.push(k);
        }
        const color = allowed[Math.floor(rng() * allowed.length)] ?? 0;
        board[r][c] = { id: idCounter++, color, special: "none" };
      }
    }
    if (findAllValidMoves(board).length >= 2) {
      return { board, nextId: idCounter };
    }
  }

  // Deterministic fallback pattern guaranteed zero matches and abundant valid swaps
  const fallback: PrismBoard = Array.from({ length: PRISM_ROWS }, (_, r) =>
    Array.from({ length: PRISM_COLS }, (_, c) => ({
      id: idCounter++,
      color: (r * 2 + c + Math.floor(c / 2)) % PRISM_COLORS,
      special: "none" as SpecialKind,
    })),
  );
  // Seed a clean guaranteed L-shaped potential swap in the center
  fallback[3][3]!.color = 0;
  fallback[3][4]!.color = 0;
  fallback[4][5]!.color = 0;
  fallback[3][5]!.color = 1;
  return { board: fallback, nextId: idCounter };
}

/**
 * Shuffle board colors while preserving special tiles when zero valid moves exist.
 */
export function reshufflePrismBoard(
  board: PrismBoard,
  rng: () => number,
): PrismBoard {
  const flat: PrismTile[] = [];
  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      const t = board[r][c];
      if (t) flat.push({ ...t });
    }
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    // Fisher-Yates shuffle
    for (let i = flat.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = flat[i];
      flat[i] = flat[j];
      flat[j] = tmp;
    }
    const candidate: PrismBoard = Array.from({ length: PRISM_ROWS }, (_, r) =>
      Array.from({ length: PRISM_COLS }, (_, c) => ({ ...flat[r * PRISM_COLS + c] })),
    );
    if (!hasAnyMatch(candidate) && findAllValidMoves(candidate).length >= 2) {
      return candidate;
    }
  }

  // Guaranteed fresh safe colors preserving existing IDs and specials
  let maxId = 1;
  for (const t of flat) maxId = Math.max(maxId, t.id);
  const fresh = createPrismBoard(rng, maxId + 1).board;
  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      const orig = board[r][c];
      if (orig && orig.special !== "none") {
        fresh[r][c] = {
          id: orig.id,
          color: orig.special === "prism" ? -1 : fresh[r][c]!.color,
          special: orig.special,
        };
      }
    }
  }
  return fresh;
}

function keyOf(r: number, c: number): number {
  return r * PRISM_COLS + c;
}

function fromKey(k: number): [number, number] {
  return [Math.floor(k / PRISM_COLS), k % PRISM_COLS];
}

/**
 * Expand special tile detonations via a visited-cell BFS queue so chained specials
 * trigger cleanly without ever infinitely recursing.
 */
function expandDetonations(
  board: PrismBoard,
  initialKeys: Set<number>,
  beams: BeamEffect[],
  rng: () => number,
  skipKeys?: Set<number>,
): Set<number> {
  const toClear = new Set<number>(initialKeys);
  const detonated = new Set<number>();
  const queue: number[] = Array.from(initialKeys);

  while (queue.length > 0) {
    const k = queue.shift()!;
    if (detonated.has(k)) continue;
    detonated.add(k);
    if (skipKeys?.has(k)) continue;

    const [r, c] = fromKey(k);
    const tile = board[r][c];
    if (!tile || tile.special === "none") continue;

    const enqueue = (nr: number, nc: number) => {
      if (!inBounds(nr, nc) || !board[nr][nc]) return;
      const nk = keyOf(nr, nc);
      if (!toClear.has(nk)) {
        toClear.add(nk);
        queue.push(nk);
      }
    };

    if (tile.special === "line-h") {
      beams.push({ kind: "h", r, c, color: tile.color });
      for (let cc = 0; cc < PRISM_COLS; cc++) enqueue(r, cc);
    } else if (tile.special === "line-v") {
      beams.push({ kind: "v", r, c, color: tile.color });
      for (let rr = 0; rr < PRISM_ROWS; rr++) enqueue(rr, c);
    } else if (tile.special === "radial-bomb") {
      beams.push({ kind: "radial", r, c, color: tile.color });
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          enqueue(r + dr, c + dc);
        }
      }
    } else if (tile.special === "prism") {
      // Pick the most frequent color currently on board (deterministic tie-break via rng)
      const counts = new Array<number>(PRISM_COLORS).fill(0);
      for (let rr = 0; rr < PRISM_ROWS; rr++) {
        for (let cc = 0; cc < PRISM_COLS; cc++) {
          const ct = board[rr][cc];
          if (ct && ct.color >= 0) counts[ct.color]++;
        }
      }
      let bestColor = Math.floor(rng() * PRISM_COLORS);
      let bestCnt = -1;
      for (let col = 0; col < PRISM_COLORS; col++) {
        if (counts[col] > bestCnt) {
          bestCnt = counts[col];
          bestColor = col;
        }
      }
      const targets: Array<[number, number]> = [];
      for (let rr = 0; rr < PRISM_ROWS; rr++) {
        for (let cc = 0; cc < PRISM_COLS; cc++) {
          if (board[rr][cc]?.color === bestColor) {
            targets.push([rr, cc]);
            enqueue(rr, cc);
          }
        }
      }
      beams.push({ kind: "prism", r, c, color: bestColor, targets });
    }
  }

  return toClear;
}

function applyGravityAndRefill(
  board: PrismBoard,
  rng: () => number,
  idRef: { current: number },
): FallInfo[] {
  const falls: FallInfo[] = [];

  for (let c = 0; c < PRISM_COLS; c++) {
    let writeRow = PRISM_ROWS - 1;
    for (let r = PRISM_ROWS - 1; r >= 0; r--) {
      const tile = board[r][c];
      if (tile) {
        if (writeRow !== r) {
          board[writeRow][c] = tile;
          board[r][c] = null;
          falls.push({ id: tile.id, fromR: r, toR: writeRow, c, tile: { ...tile } });
        }
        writeRow--;
      }
    }

    // Spawn fresh tiles above top edge
    let spawnOffset = 1;
    for (let r = writeRow; r >= 0; r--) {
      const tile: PrismTile = {
        id: idRef.current++,
        color: Math.floor(rng() * PRISM_COLORS),
        special: "none",
      };
      board[r][c] = tile;
      falls.push({
        id: tile.id,
        fromR: -spawnOffset,
        toR: r,
        c,
        tile: { ...tile },
      });
      spawnOffset++;
    }
  }

  return falls;
}

/**
 * Evaluate and execute a full player swap including all special+special combos,
 * chained detonations, gravity cascades, and deadlock auto-shuffle.
 */
export function resolveSwap(
  initialBoard: PrismBoard,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  rng: () => number,
  startId: number,
): SwapResolution {
  if (!isValidSwap(initialBoard, r1, c1, r2, c2)) {
    return {
      valid: false,
      steps: [],
      finalBoard: clonePrismBoard(initialBoard),
      totalScore: 0,
      maxCascade: 0,
      bonusTurn: false,
      reshuffled: false,
      nextId: startId,
      specialCreatedCount: 0,
    };
  }

  const board = clonePrismBoard(initialBoard);
  const idRef = { current: startId };

  // Perform the swap
  const tileA = board[r1][c1]!;
  const tileB = board[r2][c2]!;
  board[r1][c1] = tileB;
  board[r2][c2] = tileA;

  const steps: CascadeStep[] = [];
  let totalScore = 0;
  let specialCreatedCount = 0;

  // Step 1 special+special or prism combo override
  const isSpecialA = tileA.special !== "none";
  const isSpecialB = tileB.special !== "none";
  const involvesPrism = tileA.special === "prism" || tileB.special === "prism";

  if (involvesPrism || (isSpecialA && isSpecialB)) {
    const beams: BeamEffect[] = [];
    const initialClear = new Set<number>([keyOf(r1, c1), keyOf(r2, c2)]);
    const skipDirect = new Set<number>([keyOf(r1, c1), keyOf(r2, c2)]);
    let comboKind = "SPECIAL COMBO";
    let bonusPts = 220;

    if (tileA.special === "prism" && tileB.special === "prism") {
      // Prism + Prism: Full 64-cell supernova wipe
      comboKind = "FULL WIPE!";
      bonusPts = 1200;
      const targets: Array<[number, number]> = [];
      for (let rr = 0; rr < PRISM_ROWS; rr++) {
        for (let cc = 0; cc < PRISM_COLS; cc++) {
          initialClear.add(keyOf(rr, cc));
          targets.push([rr, cc]);
        }
      }
      beams.push({ kind: "supernova", r: r2, c: c2, color: -1, targets });
    } else if (involvesPrism) {
      const other = tileA.special === "prism" ? tileB : tileA;
      const prismPos: [number, number] = tileA.special === "prism" ? [r2, c2] : [r1, c1];
      const targetColor = other.color;
      const targets: Array<[number, number]> = [];

      if (other.special === "none") {
        // Prism + Normal: clear all tiles of other.color
        comboKind = "PRISM BEAM!";
        bonusPts = 320;
        for (let rr = 0; rr < PRISM_ROWS; rr++) {
          for (let cc = 0; cc < PRISM_COLS; cc++) {
            if (board[rr][cc]?.color === targetColor) {
              initialClear.add(keyOf(rr, cc));
              targets.push([rr, cc]);
            }
          }
        }
        beams.push({
          kind: "prism",
          r: prismPos[0],
          c: prismPos[1],
          color: targetColor,
          targets,
        });
      } else {
        // Prism + Line/Bomb: mutate every tile of targetColor into that special & detonate all!
        comboKind =
          other.special === "radial-bomb" ? "PRISM NOVA STORM!" : "PRISM LASER STORM!";
        bonusPts = 640;
        for (let rr = 0; rr < PRISM_ROWS; rr++) {
          for (let cc = 0; cc < PRISM_COLS; cc++) {
            const cell = board[rr][cc];
            if (cell && cell.color === targetColor) {
              cell.special =
                other.special === "radial-bomb"
                  ? "radial-bomb"
                  : rng() < 0.5
                    ? "line-h"
                    : "line-v";
              const k = keyOf(rr, cc);
              initialClear.add(k);
              skipDirect.delete(k);
              targets.push([rr, cc]);
            }
          }
        }
        beams.push({
          kind: "prism",
          r: prismPos[0],
          c: prismPos[1],
          color: targetColor,
          targets,
        });
      }
    } else {
      const aLine = tileA.special === "line-h" || tileA.special === "line-v";
      const bLine = tileB.special === "line-h" || tileB.special === "line-v";
      const aBomb = tileA.special === "radial-bomb";
      const bBomb = tileB.special === "radial-bomb";

      if (aLine && bLine) {
        comboKind = "CROSS LASER!";
        bonusPts = 360;
        beams.push({ kind: "h", r: r2, c: c2, color: tileA.color });
        beams.push({ kind: "v", r: r2, c: c2, color: tileB.color });
        for (let cc = 0; cc < PRISM_COLS; cc++) initialClear.add(keyOf(r2, cc));
        for (let rr = 0; rr < PRISM_ROWS; rr++) initialClear.add(keyOf(rr, c2));
      } else if ((aLine && bBomb) || (bLine && aBomb)) {
        comboKind = "MEGA CROSS 3×3!";
        bonusPts = 520;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r2 + dr;
          if (rr >= 0 && rr < PRISM_ROWS) {
            beams.push({ kind: "h", r: rr, c: c2, color: tileA.color });
            for (let cc = 0; cc < PRISM_COLS; cc++) initialClear.add(keyOf(rr, cc));
          }
        }
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c2 + dc;
          if (cc >= 0 && cc < PRISM_COLS) {
            beams.push({ kind: "v", r: r2, c: cc, color: tileB.color });
            for (let rr = 0; rr < PRISM_ROWS; rr++) initialClear.add(keyOf(rr, cc));
          }
        }
      } else if (aBomb && bBomb) {
        comboKind = "SUPERNOVA 5×5!";
        bonusPts = 580;
        beams.push({ kind: "supernova", r: r2, c: c2, color: tileA.color });
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            if (inBounds(r2 + dr, c2 + dc)) {
              initialClear.add(keyOf(r2 + dr, c2 + dc));
            }
          }
        }
      }
    }

    const finalClear = expandDetonations(board, initialClear, beams, rng, skipDirect);
    const cleared: ClearedTileInfo[] = [];
    for (const k of finalClear) {
      const [rr, cc] = fromKey(k);
      const t = board[rr][cc];
      if (t) {
        cleared.push({ r: rr, c: cc, color: t.color, special: t.special, id: t.id });
        board[rr][cc] = null;
      }
    }

    const falls = applyGravityAndRefill(board, rng, idRef);
    const points = bonusPts + cleared.length * 35;
    totalScore += points;
    steps.push({
      depth: 1,
      cleared,
      beams,
      spawnedSpecials: [],
      falls,
      boardAfter: clonePrismBoard(board),
      points,
      comboKind,
    });
  }

  // Standard match & gravity cascade loop
  let depth = steps.length;
  while (depth < MAX_CASCADE_DEPTH) {
    const runs = findLineRuns(board);
    if (runs.length === 0) break;
    depth += 1;

    // Group overlapping runs of the same color into components for L/T/5-in-a-row detection
    const runParent = runs.map((_, idx) => idx);
    const findRoot = (x: number): number => {
      while (runParent[x] !== x) {
        runParent[x] = runParent[runParent[x]];
        x = runParent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra !== rb) runParent[rb] = ra;
    };

    const cellToRun = new Map<number, number>();
    for (let i = 0; i < runs.length; i++) {
      for (const [rr, cc] of runs[i].cells) {
        const k = keyOf(rr, cc);
        const existing = cellToRun.get(k);
        if (existing !== undefined && runs[existing].color === runs[i].color) {
          union(existing, i);
        } else {
          cellToRun.set(k, i);
        }
      }
    }

    const components = new Map<number, LineRun[]>();
    for (let i = 0; i < runs.length; i++) {
      const root = findRoot(i);
      const list = components.get(root);
      if (list) list.push(runs[i]);
      else components.set(root, [runs[i]]);
    }

    const initialClear = new Set<number>();
    const spawnedSpecials: Array<{ r: number; c: number; tile: PrismTile }> = [];

    for (const compRuns of components.values()) {
      const cellSet = new Set<number>();
      let maxH = 0;
      let maxV = 0;
      let hasH = false;
      let hasV = false;
      const color = compRuns[0].color;

      const cellHits = new Map<number, number>();
      for (const run of compRuns) {
        if (run.orientation === "h") {
          hasH = true;
          maxH = Math.max(maxH, run.cells.length);
        } else {
          hasV = true;
          maxV = Math.max(maxV, run.cells.length);
        }
        for (const [rr, cc] of run.cells) {
          const k = keyOf(rr, cc);
          cellSet.add(k);
          initialClear.add(k);
          cellHits.set(k, (cellHits.get(k) ?? 0) + 1);
        }
      }

      let spawnKind: SpecialKind = "none";
      if (maxH >= 5 || maxV >= 5) {
        spawnKind = "prism";
      } else if (hasH && hasV) {
        spawnKind = "radial-bomb";
      } else if (maxH === 4) {
        spawnKind = "line-h";
      } else if (maxV === 4) {
        spawnKind = "line-v";
      }

      if (spawnKind !== "none") {
        // Choose intuitive spawn anchor: prefer swapped tile on depth 1, else intersection or center
        let anchorKey: number | null = null;
        if (depth === 1) {
          const k2 = keyOf(r2, c2);
          const k1 = keyOf(r1, c1);
          if (cellSet.has(k2)) anchorKey = k2;
          else if (cellSet.has(k1)) anchorKey = k1;
        }
        if (anchorKey === null) {
          for (const [k, hits] of cellHits.entries()) {
            if (hits > 1) {
              anchorKey = k;
              break;
            }
          }
        }
        if (anchorKey === null) {
          const arr = Array.from(cellSet);
          anchorKey = arr[Math.floor(arr.length / 2)];
        }

        const [sr, sc] = fromKey(anchorKey);
        const newTile: PrismTile = {
          id: idRef.current++,
          color: spawnKind === "prism" ? -1 : color,
          special: spawnKind,
        };
        spawnedSpecials.push({ r: sr, c: sc, tile: newTile });
        specialCreatedCount++;
      }
    }

    const beams: BeamEffect[] = [];
    const finalClear = expandDetonations(board, initialClear, beams, rng);

    const cleared: ClearedTileInfo[] = [];
    for (const k of finalClear) {
      const [rr, cc] = fromKey(k);
      const t = board[rr][cc];
      if (t) {
        cleared.push({ r: rr, c: cc, color: t.color, special: t.special, id: t.id });
        board[rr][cc] = null;
      }
    }

    // Place newly forged specials back into the cleared slots before gravity
    for (const sp of spawnedSpecials) {
      board[sp.r][sp.c] = { ...sp.tile };
    }

    const falls = applyGravityAndRefill(board, rng, idRef);
    const mult = 1 + (depth - 1) * 0.55;
    const points = Math.round(
      (cleared.length * 25 + spawnedSpecials.length * 90 + beams.length * 60) * mult,
    );
    totalScore += points;

    steps.push({
      depth,
      cleared,
      beams,
      spawnedSpecials,
      falls,
      boardAfter: clonePrismBoard(board),
      points,
    });
  }

  let reshuffled = false;
  let finalBoard = board;
  if (findAllValidMoves(finalBoard).length === 0) {
    finalBoard = reshufflePrismBoard(finalBoard, rng);
    reshuffled = true;
  }

  const maxCascade = steps.length;
  const bonusTurn =
    maxCascade >= 2 ||
    specialCreatedCount > 0 ||
    steps.some((s) => Boolean(s.comboKind));

  return {
    valid: true,
    steps,
    finalBoard,
    totalScore,
    maxCascade,
    bonusTurn,
    reshuffled,
    nextId: idRef.current,
    specialCreatedCount,
  };
}

/**
 * AI opponent move evaluation for Luna in 2P Shared-Board Duel.
 * Uses a fast local dry-run RNG so it never mutates the match RNG stream.
 */
export function pickBestPrismMove(
  board: PrismBoard,
  difficulty: Difficulty,
  rng: () => number,
): PrismMove | null {
  const moves = findAllValidMoves(board);
  if (moves.length === 0) return null;

  if (difficulty === "casual" && rng() < 0.45) {
    return moves[Math.floor(rng() * moves.length)];
  }

  const scored = moves.map((move) => {
    // Deterministic lightweight probe RNG
    let s = (move.r1 * 73856093) ^ (move.c1 * 19349663) ^ (move.r2 * 83492791) ^ 0x9e3779b9;
    const probeRng = () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const res = resolveSwap(board, move.r1, move.c1, move.r2, move.c2, probeRng, 100000);
    const hasCombo = res.steps.some((st) => Boolean(st.comboKind));
    const value =
      res.totalScore +
      (res.bonusTurn ? 260 : 0) +
      res.specialCreatedCount * 180 +
      (hasCombo ? 400 : 0);
    return { move, value };
  });

  scored.sort((a, b) => b.value - a.value);

  if (difficulty === "ruthless") {
    return scored[0].move;
  }
  if (difficulty === "tactical") {
    const pool = scored.slice(0, Math.min(2, scored.length));
    return pool[Math.floor(rng() * pool.length)].move;
  }
  const pool = scored.slice(0, Math.min(5, scored.length));
  return pool[Math.floor(rng() * pool.length)].move;
}
