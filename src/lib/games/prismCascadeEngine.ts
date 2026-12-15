/**
 * Pure deterministic 8x8 Match-3, Stage Cutouts, Frost Blockers, Relic Drops &
 * Special-Combo Cascade Engine for PRISM CASCADE.
 * Zero DOM/React dependencies — 100% reproducible from a seeded mulberry32 RNG.
 */
import type { Difficulty } from "@/lib/ai/types";

export const PRISM_ROWS = 8;
export const PRISM_COLS = 8;
export const PRISM_COLORS = 6;
export const MAX_CASCADE_DEPTH = 32;

export type SpecialKind = "none" | "line-h" | "line-v" | "radial-bomb" | "prism";
export type PrismGameMode = "stages" | "classic" | "blitz" | "duel";

export interface PrismTile {
  id: number;
  /** 0..5 for standard geometric gems; -1 for chromatic Prism crystal; -2 for Golden Relic */
  color: number;
  special: SpecialKind;
  /** Golden Relic drops cannot be matched; guide them to any bottom exit slot! */
  isRelic?: boolean;
}

export type PrismBoard = Array<Array<PrismTile | null>>;
export type PrismMask = boolean[][];
export type PrismFrostGrid = number[][];

export type PrismStageGoal =
  | { kind: "frost"; target: number; progress: number; label: string }
  | { kind: "collect"; colors: [number, number]; targets: [number, number]; progress: [number, number]; label: string }
  | { kind: "relics"; target: number; progress: number; label: string };

export interface PrismStageState {
  stageNumber: number;
  layoutName: string;
  mask: PrismMask;
  frost: PrismFrostGrid;
  goal: PrismStageGoal;
  movesLimit: number;
}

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
  frostAfter: PrismFrostGrid;
  frostBroken: number;
  relicsExited: Array<{ r: number; c: number; id: number }>;
  points: number;
  comboKind?: string;
}

export interface SwapResolution {
  valid: boolean;
  steps: CascadeStep[];
  finalBoard: PrismBoard;
  finalFrost: PrismFrostGrid;
  totalScore: number;
  maxCascade: number;
  bonusTurn: boolean;
  reshuffled: boolean;
  nextId: number;
  specialCreatedCount: number;
  totalFrostBroken: number;
  totalRelicsExited: number;
  clearedByColor: number[];
}

export interface PrismVisualSpec {
  name: string;
  shape: "diamond" | "hex" | "triangle" | "square" | "orb" | "star";
  fill: string;
  hi: string;
  deep: string;
  rim: string;
}

export const PRISM_SPECS: readonly PrismVisualSpec[] = [
  { name: "Ruby", shape: "diamond", fill: "#e11d48", hi: "#fecdd3", deep: "#9f1239", rim: "#4c0519" },
  { name: "Amber", shape: "hex", fill: "#d97706", hi: "#fef3c7", deep: "#92400e", rim: "#451a03" },
  { name: "Emerald", shape: "triangle", fill: "#059669", hi: "#d1fae5", deep: "#065f46", rim: "#022c22" },
  { name: "Sapphire", shape: "square", fill: "#0284c7", hi: "#e0f2fe", deep: "#075985", rim: "#082f49" },
  { name: "Amethyst", shape: "orb", fill: "#9333ea", hi: "#f3e8ff", deep: "#6b21a8", rim: "#3b0764" },
  { name: "Coral", shape: "star", fill: "#ea580c", hi: "#ffedd5", deep: "#9a3412", rim: "#431407" },
] as const;

export function createFullMask(): PrismMask {
  return Array.from({ length: PRISM_ROWS }, () => Array<boolean>(PRISM_COLS).fill(true));
}

export function createEmptyFrost(): PrismFrostGrid {
  return Array.from({ length: PRISM_ROWS }, () => Array<number>(PRISM_COLS).fill(0));
}

export function cloneFrostGrid(frost: PrismFrostGrid): PrismFrostGrid {
  return frost.map((row) => [...row]);
}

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

/**
 * 6 distinct architectural board cutout layouts so stages evolve continuously
 * and gravity flows shift from level to level.
 */
interface LayoutTemplate {
  name: string;
  mask: PrismMask;
  frostCoords: Array<[number, number, number]>; // [r, c, layers]
}

function parseMask(rows: readonly string[]): PrismMask {
  return rows.map((line) => Array.from(line).map((ch) => ch !== "."));
}

const STAGE_LAYOUTS: readonly LayoutTemplate[] = [
  {
    name: "OPEN VAULT",
    mask: parseMask([
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
    ]),
    frostCoords: [
      [2, 2, 1], [2, 3, 1], [2, 4, 1], [2, 5, 1],
      [3, 2, 1], [3, 5, 1],
      [4, 2, 1], [4, 5, 1],
      [5, 2, 1], [5, 3, 1], [5, 4, 1], [5, 5, 1],
    ],
  },
  {
    name: "CORNER ALCOVES",
    mask: parseMask([
      ".XXXXXX.",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      ".XXXXXX.",
    ]),
    frostCoords: [
      [1, 3, 1], [1, 4, 1],
      [2, 2, 2], [2, 3, 1], [2, 4, 1], [2, 5, 2],
      [5, 2, 2], [5, 3, 1], [5, 4, 1], [5, 5, 2],
      [6, 3, 1], [6, 4, 1],
    ],
  },
  {
    name: "TWIN PILLARS",
    mask: parseMask([
      "XXXXXXXX",
      "XXXXXXXX",
      "XX.XX.XX",
      "XX.XX.XX",
      "XX.XX.XX",
      "XX.XX.XX",
      "XXXXXXXX",
      "XXXXXXXX",
    ]),
    frostCoords: [
      [1, 0, 1], [1, 1, 1], [1, 6, 1], [1, 7, 1],
      [3, 3, 2], [3, 4, 2], [4, 3, 2], [4, 4, 2],
      [6, 2, 1], [6, 5, 1],
    ],
  },
  {
    name: "DIAMOND CHAMBER",
    mask: parseMask([
      "..XXXX..",
      ".XXXXXX.",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      "XXXXXXXX",
      ".XXXXXX.",
      "..XXXX..",
    ]),
    frostCoords: [
      [2, 3, 2], [2, 4, 2],
      [3, 2, 2], [3, 3, 1], [3, 4, 1], [3, 5, 2],
      [4, 2, 2], [4, 3, 1], [4, 4, 1], [4, 5, 2],
      [5, 3, 2], [5, 4, 2],
    ],
  },
  {
    name: "HOURGLASS BRIDGE",
    mask: parseMask([
      "XXXXXXXX",
      "XXXXXXXX",
      ".XXXXXX.",
      "..XXXX..",
      "..XXXX..",
      ".XXXXXX.",
      "XXXXXXXX",
      "XXXXXXXX",
    ]),
    frostCoords: [
      [1, 2, 1], [1, 5, 1],
      [3, 2, 2], [3, 3, 2], [3, 4, 2], [3, 5, 2],
      [4, 2, 2], [4, 3, 2], [4, 4, 2], [4, 5, 2],
      [6, 2, 1], [6, 5, 1],
    ],
  },
  {
    name: "CROSS SANCTUM",
    mask: parseMask([
      "XXXXXXXX",
      "X..XX..X",
      "X..XX..X",
      "XXXXXXXX",
      "XXXXXXXX",
      "X..XX..X",
      "X..XX..X",
      "XXXXXXXX",
    ]),
    frostCoords: [
      [0, 3, 1], [0, 4, 1],
      [3, 1, 2], [3, 2, 1], [3, 5, 1], [3, 6, 2],
      [4, 1, 2], [4, 2, 1], [4, 5, 1], [4, 6, 2],
      [7, 3, 1], [7, 4, 1],
    ],
  },
];

export function getBottomPlayableRow(mask: PrismMask, c: number): number {
  for (let r = PRISM_ROWS - 1; r >= 0; r--) {
    if (mask[r][c]) return r;
  }
  return PRISM_ROWS - 1;
}

export function countRemainingFrost(frost: PrismFrostGrid): number {
  let total = 0;
  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      total += frost[r][c];
    }
  }
  return total;
}

export function createPrismStage(
  stageNumber: number,
  rng: () => number,
  startId = 1,
): { board: PrismBoard; stage: PrismStageState; nextId: number } {
  const layoutIdx = (stageNumber - 1) % STAGE_LAYOUTS.length;
  const tpl = STAGE_LAYOUTS[layoutIdx];
  const mask = tpl.mask.map((r) => [...r]);
  const frost = createEmptyFrost();

  // Rotate stage goal types cleanly: 1=Frost, 2=Color Collect, 3=Relic Drop, repeat with scaling
  const goalCycle = (stageNumber - 1) % 3;
  let goal: PrismStageGoal;

  const { board, nextId: afterBoardId } = createPrismBoard(rng, startId, mask);
  let idCounter = afterBoardId;

  if (goalCycle === 0) {
    // Frost Shatter stage
    let totalLayers = 0;
    const extraLayer = stageNumber >= 4 ? 1 : 0;
    for (const [r, c, layers] of tpl.frostCoords) {
      if (mask[r][c]) {
        const l = Math.min(2, layers + (extraLayer && rng() < 0.4 ? 1 : 0));
        frost[r][c] = l;
        totalLayers += l;
      }
    }
    goal = {
      kind: "frost",
      target: totalLayers,
      progress: 0,
      label: "SHATTER ALL FROST",
    };
  } else if (goalCycle === 1) {
    // Dual Prism Color Harvest stage (plus light decorative frost!)
    const c1 = Math.floor(rng() * PRISM_COLORS);
    const c2 = (c1 + 1 + Math.floor(rng() * (PRISM_COLORS - 1))) % PRISM_COLORS;
    const quota = Math.min(34, 14 + stageNumber * 2);
    for (let i = 0; i < tpl.frostCoords.length; i += 2) {
      const [r, c] = tpl.frostCoords[i];
      if (mask[r][c]) frost[r][c] = 1;
    }
    goal = {
      kind: "collect",
      colors: [c1, c2],
      targets: [quota, quota],
      progress: [0, 0],
      label: `HARVEST ${PRISM_SPECS[c1].name.toUpperCase()} & ${PRISM_SPECS[c2].name.toUpperCase()}`,
    };
  } else {
    // Golden Relic Drop stage — place 2–3 gleaming relics near top row to guide to bottom exit chutes!
    const relicCount = stageNumber >= 6 ? 3 : 2;
    const candidateCols = [1, 3, 4, 6].filter((c) => mask[0][c] || mask[1][c]);
    let placed = 0;
    for (let i = 0; i < candidateCols.length && placed < relicCount; i++) {
      const c = candidateCols[(i + stageNumber) % candidateCols.length];
      const topR = mask[0][c] ? 0 : 1;
      board[topR][c] = { id: idCounter++, color: -2, special: "none", isRelic: true };
      placed++;
    }
    // Add light frost across mid-board so clearing paths feels tactical
    for (let i = 0; i < Math.min(8, tpl.frostCoords.length); i++) {
      const [r, c] = tpl.frostCoords[i];
      if (mask[r][c] && !board[r][c]?.isRelic) frost[r][c] = 1;
    }
    goal = {
      kind: "relics",
      target: Math.max(1, placed),
      progress: 0,
      label: `DROP ${Math.max(1, placed)} GOLDEN RELICS`,
    };
  }

  const movesLimit = Math.max(18, 26 - Math.floor((stageNumber - 1) / 4));

  return {
    board,
    nextId: idCounter,
    stage: {
      stageNumber,
      layoutName: tpl.name,
      mask,
      frost,
      goal,
      movesLimit,
    },
  };
}

export function isStageGoalComplete(stage: PrismStageState): boolean {
  const g = stage.goal;
  if (g.kind === "frost") return countRemainingFrost(stage.frost) === 0;
  if (g.kind === "relics") return g.progress >= g.target;
  return g.progress[0] >= g.targets[0] && g.progress[1] >= g.targets[1];
}

interface LineRun {
  orientation: "h" | "v";
  color: number;
  cells: Array<[number, number]>;
}

function findLineRuns(board: PrismBoard): LineRun[] {
  const runs: LineRun[] = [];

  for (let r = 0; r < PRISM_ROWS; r++) {
    let c = 0;
    while (c < PRISM_COLS) {
      const t = board[r][c];
      if (!t || t.color < 0 || t.isRelic) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < PRISM_COLS) {
        const next = board[r][end];
        if (!next || next.isRelic || next.color !== t.color) break;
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

  for (let c = 0; c < PRISM_COLS; c++) {
    let r = 0;
    while (r < PRISM_ROWS) {
      const t = board[r][c];
      if (!t || t.color < 0 || t.isRelic) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < PRISM_ROWS) {
        const next = board[end][c];
        if (!next || next.isRelic || next.color !== t.color) break;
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

  // Relics can be swapped to create a normal match, but cannot combo with specials
  if (!a.isRelic && !b.isRelic) {
    if (a.special === "prism" || b.special === "prism") return true;
    if (a.special !== "none" && b.special !== "none") return true;
    if (a.color === b.color) return false;
  } else if (a.isRelic && b.isRelic) {
    return false;
  }

  board[r1][c1] = b;
  board[r2][c2] = a;
  const matched = checkMatchAt(board, r1, c1) || checkMatchAt(board, r2, c2);
  board[r1][c1] = a;
  board[r2][c2] = b;
  return matched;
}

function checkMatchAt(board: PrismBoard, r: number, c: number): boolean {
  const t = board[r][c];
  if (!t || t.color < 0 || t.isRelic) return false;
  const col = t.color;

  let hCount = 1;
  for (let cc = c - 1; cc >= 0 && board[r][cc]?.color === col && !board[r][cc]?.isRelic; cc--) hCount++;
  for (let cc = c + 1; cc < PRISM_COLS && board[r][cc]?.color === col && !board[r][cc]?.isRelic; cc++) hCount++;
  if (hCount >= 3) return true;

  let vCount = 1;
  for (let rr = r - 1; rr >= 0 && board[rr][c]?.color === col && !board[rr][c]?.isRelic; rr--) vCount++;
  for (let rr = r + 1; rr < PRISM_ROWS && board[rr][c]?.color === col && !board[rr][c]?.isRelic; rr++) vCount++;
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
  mask?: PrismMask,
): { board: PrismBoard; nextId: number } {
  const activeMask = mask ?? createFullMask();
  let idCounter = startId;

  for (let attempt = 0; attempt < 45; attempt++) {
    const board: PrismBoard = Array.from({ length: PRISM_ROWS }, () =>
      Array<PrismTile | null>(PRISM_COLS).fill(null),
    );
    for (let r = 0; r < PRISM_ROWS; r++) {
      for (let c = 0; c < PRISM_COLS; c++) {
        if (!activeMask[r][c]) continue;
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

  // Deterministic masked fallback
  const fallback: PrismBoard = Array.from({ length: PRISM_ROWS }, (_, r) =>
    Array.from({ length: PRISM_COLS }, (_, c) =>
      activeMask[r][c]
        ? {
            id: idCounter++,
            color: (r * 2 + c + Math.floor(c / 2)) % PRISM_COLORS,
            special: "none" as SpecialKind,
          }
        : null,
    ),
  );
  if (activeMask[3][3] && activeMask[3][4] && activeMask[4][5] && activeMask[3][5]) {
    fallback[3][3]!.color = 0;
    fallback[3][4]!.color = 0;
    fallback[4][5]!.color = 0;
    fallback[3][5]!.color = 1;
  }
  return { board: fallback, nextId: idCounter };
}

export function reshufflePrismBoard(
  board: PrismBoard,
  rng: () => number,
  mask?: PrismMask,
): PrismBoard {
  const activeMask = mask ?? createFullMask();
  const coords: Array<[number, number]> = [];
  const movable: PrismTile[] = [];

  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      const t = board[r][c];
      if (t && !t.isRelic) {
        coords.push([r, c]);
        movable.push({ ...t });
      }
    }
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    for (let i = movable.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = movable[i];
      movable[i] = movable[j];
      movable[j] = tmp;
    }
    const candidate = clonePrismBoard(board);
    for (let i = 0; i < coords.length; i++) {
      const [r, c] = coords[i];
      candidate[r][c] = { ...movable[i] };
    }
    if (!hasAnyMatch(candidate) && findAllValidMoves(candidate).length >= 2) {
      return candidate;
    }
  }

  let maxId = 1;
  for (const t of movable) maxId = Math.max(maxId, t.id);
  const fresh = createPrismBoard(rng, maxId + 1, activeMask).board;
  for (let r = 0; r < PRISM_ROWS; r++) {
    for (let c = 0; c < PRISM_COLS; c++) {
      const orig = board[r][c];
      if (orig?.isRelic) {
        fresh[r][c] = { ...orig };
      } else if (orig && orig.special !== "none" && fresh[r][c]) {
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
    if (!tile || tile.special === "none" || tile.isRelic) continue;

    const enqueue = (nr: number, nc: number) => {
      if (!inBounds(nr, nc) || !board[nr][nc] || board[nr][nc]?.isRelic) return;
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
        for (let dc = -1; dc <= 1; dc++) enqueue(r + dr, c + dc);
      }
    } else if (tile.special === "prism") {
      const counts = new Array<number>(PRISM_COLORS).fill(0);
      for (let rr = 0; rr < PRISM_ROWS; rr++) {
        for (let cc = 0; cc < PRISM_COLS; cc++) {
          const ct = board[rr][cc];
          if (ct && !ct.isRelic && ct.color >= 0) counts[ct.color]++;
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
          if (board[rr][cc]?.color === bestColor && !board[rr][cc]?.isRelic) {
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
  mask: PrismMask,
): { falls: FallInfo[]; relicsExited: Array<{ r: number; c: number; id: number }> } {
  const falls: FallInfo[] = [];
  const relicsExited: Array<{ r: number; c: number; id: number }> = [];

  for (let c = 0; c < PRISM_COLS; c++) {
    const playableRows: number[] = [];
    for (let r = PRISM_ROWS - 1; r >= 0; r--) {
      if (mask[r][c]) playableRows.push(r);
    }
    if (playableRows.length === 0) continue;

    // Gather existing tiles bottom-to-top skipping cutout voids
    const existing: Array<{ fromR: number; tile: PrismTile }> = [];
    for (const r of playableRows) {
      const tile = board[r][c];
      if (tile) {
        existing.push({ fromR: r, tile });
        board[r][c] = null;
      }
    }

    // Drop any Golden Relics that reached the bottom exit slot!
    const bottomExitRow = playableRows[0];
    while (existing.length > 0 && existing[0].tile.isRelic) {
      const exited = existing.shift()!;
      relicsExited.push({ r: bottomExitRow, c, id: exited.tile.id });
    }

    // Place surviving tiles into bottom-most playable slots
    let idx = 0;
    for (; idx < existing.length; idx++) {
      const destR = playableRows[idx];
      const item = existing[idx];
      board[destR][c] = item.tile;
      if (item.fromR !== destR) {
        falls.push({ id: item.tile.id, fromR: item.fromR, toR: destR, c, tile: { ...item.tile } });
      }
    }

    // Fill remaining upper playable slots with fresh gems from above
    let spawnOffset = 1;
    for (; idx < playableRows.length; idx++) {
      const destR = playableRows[idx];
      const tile: PrismTile = {
        id: idRef.current++,
        color: Math.floor(rng() * PRISM_COLORS),
        special: "none",
      };
      board[destR][c] = tile;
      falls.push({ id: tile.id, fromR: -spawnOffset, toR: destR, c, tile: { ...tile } });
      spawnOffset++;
    }
  }

  return { falls, relicsExited };
}

function damageFrostForClears(
  frost: PrismFrostGrid,
  cleared: readonly ClearedTileInfo[],
): number {
  let broken = 0;
  const touched = new Set<number>();
  for (const cl of cleared) {
    // Clearing a gem directly on a frosted cell cracks that cell's frost!
    const k = keyOf(cl.r, cl.c);
    if (frost[cl.r][cl.c] > 0 && !touched.has(k)) {
      touched.add(k);
      frost[cl.r][cl.c] -= 1;
      broken++;
    }
  }
  return broken;
}

export function resolveSwap(
  initialBoard: PrismBoard,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  rng: () => number,
  startId: number,
  mask?: PrismMask,
  initialFrost?: PrismFrostGrid,
): SwapResolution {
  const activeMask = mask ?? createFullMask();
  const frost = initialFrost ? cloneFrostGrid(initialFrost) : createEmptyFrost();
  const clearedByColor = new Array<number>(PRISM_COLORS).fill(0);

  if (!isValidSwap(initialBoard, r1, c1, r2, c2)) {
    return {
      valid: false,
      steps: [],
      finalBoard: clonePrismBoard(initialBoard),
      finalFrost: frost,
      totalScore: 0,
      maxCascade: 0,
      bonusTurn: false,
      reshuffled: false,
      nextId: startId,
      specialCreatedCount: 0,
      totalFrostBroken: 0,
      totalRelicsExited: 0,
      clearedByColor,
    };
  }

  const board = clonePrismBoard(initialBoard);
  const idRef = { current: startId };

  const tileA = board[r1][c1]!;
  const tileB = board[r2][c2]!;
  board[r1][c1] = tileB;
  board[r2][c2] = tileA;

  const steps: CascadeStep[] = [];
  let totalScore = 0;
  let specialCreatedCount = 0;
  let totalFrostBroken = 0;
  let totalRelicsExited = 0;

  const isSpecialA = !tileA.isRelic && tileA.special !== "none";
  const isSpecialB = !tileB.isRelic && tileB.special !== "none";
  const involvesPrism =
    (!tileA.isRelic && tileA.special === "prism") ||
    (!tileB.isRelic && tileB.special === "prism");

  if (!tileA.isRelic && !tileB.isRelic && (involvesPrism || (isSpecialA && isSpecialB))) {
    const beams: BeamEffect[] = [];
    const initialClear = new Set<number>([keyOf(r1, c1), keyOf(r2, c2)]);
    const skipDirect = new Set<number>([keyOf(r1, c1), keyOf(r2, c2)]);
    let comboKind = "SPECIAL COMBO";
    let bonusPts = 220;

    if (tileA.special === "prism" && tileB.special === "prism") {
      comboKind = "FULL WIPE!";
      bonusPts = 1200;
      const targets: Array<[number, number]> = [];
      for (let rr = 0; rr < PRISM_ROWS; rr++) {
        for (let cc = 0; cc < PRISM_COLS; cc++) {
          if (board[rr][cc] && !board[rr][cc]!.isRelic) {
            initialClear.add(keyOf(rr, cc));
            targets.push([rr, cc]);
          }
        }
      }
      beams.push({ kind: "supernova", r: r2, c: c2, color: -1, targets });
    } else if (involvesPrism) {
      const other = tileA.special === "prism" ? tileB : tileA;
      const prismPos: [number, number] = tileA.special === "prism" ? [r2, c2] : [r1, c1];
      const targetColor = other.color;
      const targets: Array<[number, number]> = [];

      if (other.special === "none") {
        comboKind = "PRISM BEAM!";
        bonusPts = 320;
        for (let rr = 0; rr < PRISM_ROWS; rr++) {
          for (let cc = 0; cc < PRISM_COLS; cc++) {
            if (board[rr][cc]?.color === targetColor && !board[rr][cc]?.isRelic) {
              initialClear.add(keyOf(rr, cc));
              targets.push([rr, cc]);
            }
          }
        }
        beams.push({ kind: "prism", r: prismPos[0], c: prismPos[1], color: targetColor, targets });
      } else {
        comboKind = other.special === "radial-bomb" ? "PRISM NOVA STORM!" : "PRISM LASER STORM!";
        bonusPts = 640;
        for (let rr = 0; rr < PRISM_ROWS; rr++) {
          for (let cc = 0; cc < PRISM_COLS; cc++) {
            const cell = board[rr][cc];
            if (cell && !cell.isRelic && cell.color === targetColor) {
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
        beams.push({ kind: "prism", r: prismPos[0], c: prismPos[1], color: targetColor, targets });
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
        for (let cc = 0; cc < PRISM_COLS; cc++) if (board[r2][cc] && !board[r2][cc]!.isRelic) initialClear.add(keyOf(r2, cc));
        for (let rr = 0; rr < PRISM_ROWS; rr++) if (board[rr][c2] && !board[rr][c2]!.isRelic) initialClear.add(keyOf(rr, c2));
      } else if ((aLine && bBomb) || (bLine && aBomb)) {
        comboKind = "MEGA CROSS 3×3!";
        bonusPts = 520;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = r2 + dr;
          if (rr >= 0 && rr < PRISM_ROWS) {
            beams.push({ kind: "h", r: rr, c: c2, color: tileA.color });
            for (let cc = 0; cc < PRISM_COLS; cc++) if (board[rr][cc] && !board[rr][cc]!.isRelic) initialClear.add(keyOf(rr, cc));
          }
        }
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c2 + dc;
          if (cc >= 0 && cc < PRISM_COLS) {
            beams.push({ kind: "v", r: r2, c: cc, color: tileB.color });
            for (let rr = 0; rr < PRISM_ROWS; rr++) if (board[rr][cc] && !board[rr][cc]!.isRelic) initialClear.add(keyOf(rr, cc));
          }
        }
      } else if (aBomb && bBomb) {
        comboKind = "SUPERNOVA 5×5!";
        bonusPts = 580;
        beams.push({ kind: "supernova", r: r2, c: c2, color: tileA.color });
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            if (inBounds(r2 + dr, c2 + dc) && board[r2 + dr][c2 + dc] && !board[r2 + dr][c2 + dc]!.isRelic) {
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
      if (t && !t.isRelic) {
        cleared.push({ r: rr, c: cc, color: t.color, special: t.special, id: t.id });
        if (t.color >= 0 && t.color < PRISM_COLORS) clearedByColor[t.color]++;
        board[rr][cc] = null;
      }
    }

    const frostBroken = damageFrostForClears(frost, cleared);
    totalFrostBroken += frostBroken;
    const { falls, relicsExited } = applyGravityAndRefill(board, rng, idRef, activeMask);
    totalRelicsExited += relicsExited.length;

    const points = bonusPts + cleared.length * 35 + frostBroken * 60 + relicsExited.length * 350;
    totalScore += points;
    steps.push({
      depth: 1,
      cleared,
      beams,
      spawnedSpecials: [],
      falls,
      boardAfter: clonePrismBoard(board),
      frostAfter: cloneFrostGrid(frost),
      frostBroken,
      relicsExited,
      points,
      comboKind,
    });
  }

  let depth = steps.length;
  while (depth < MAX_CASCADE_DEPTH) {
    const runs = findLineRuns(board);
    if (runs.length === 0) break;
    depth += 1;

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
      if (maxH >= 5 || maxV >= 5) spawnKind = "prism";
      else if (hasH && hasV) spawnKind = "radial-bomb";
      else if (maxH === 4) spawnKind = "line-h";
      else if (maxV === 4) spawnKind = "line-v";

      if (spawnKind !== "none") {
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
      if (t && !t.isRelic) {
        cleared.push({ r: rr, c: cc, color: t.color, special: t.special, id: t.id });
        if (t.color >= 0 && t.color < PRISM_COLORS) clearedByColor[t.color]++;
        board[rr][cc] = null;
      }
    }

    const frostBroken = damageFrostForClears(frost, cleared);
    totalFrostBroken += frostBroken;

    for (const sp of spawnedSpecials) {
      board[sp.r][sp.c] = { ...sp.tile };
    }

    const { falls, relicsExited } = applyGravityAndRefill(board, rng, idRef, activeMask);
    totalRelicsExited += relicsExited.length;
    const mult = 1 + (depth - 1) * 0.55;
    const points = Math.round(
      (cleared.length * 25 +
        spawnedSpecials.length * 90 +
        beams.length * 60 +
        frostBroken * 55 +
        relicsExited.length * 350) *
        mult,
    );
    totalScore += points;

    steps.push({
      depth,
      cleared,
      beams,
      spawnedSpecials,
      falls,
      boardAfter: clonePrismBoard(board),
      frostAfter: cloneFrostGrid(frost),
      frostBroken,
      relicsExited,
      points,
    });
  }

  let reshuffled = false;
  let finalBoard = board;
  if (findAllValidMoves(finalBoard).length === 0) {
    finalBoard = reshufflePrismBoard(finalBoard, rng, activeMask);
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
    finalFrost: frost,
    totalScore,
    maxCascade,
    bonusTurn,
    reshuffled,
    nextId: idRef.current,
    specialCreatedCount,
    totalFrostBroken,
    totalRelicsExited,
    clearedByColor,
  };
}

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
    let s =
      (move.r1 * 73856093) ^
      (move.c1 * 19349663) ^
      (move.r2 * 83492791) ^
      0x9e3779b9;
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

  if (difficulty === "ruthless") return scored[0].move;
  if (difficulty === "tactical") {
    const pool = scored.slice(0, Math.min(2, scored.length));
    return pool[Math.floor(rng() * pool.length)].move;
  }
  const pool = scored.slice(0, Math.min(5, scored.length));
  return pool[Math.floor(rng() * pool.length)].move;
}
