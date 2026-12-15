/**
 * Pure deterministic Offset-Hex Ricochet Orb Shooter Engine for ORB CANNON.
 * Supports Solo Endless Waves, vs Luna AI, Pass & Play, and Live 2P Online Duel.
 */
import type { Difficulty } from "@/lib/ai/types";

export const ORB_W = 460;
export const ORB_H = 620;
export const ORB_R = 20;
export const ORB_ROW_H = Math.round(ORB_R * Math.sqrt(3)); // 35px hex vertical pitch
export const ORB_MAX_ROWS = 13;
export const ORB_EVEN_COLS = 11;
export const ORB_ODD_COLS = 10;
export const ORB_TOP_Y = 34;
export const CANNON_X = ORB_W / 2;
export const CANNON_Y = ORB_H - 54;
export const DANGER_LINE_Y = ORB_TOP_Y + (ORB_MAX_ROWS - 1) * ORB_ROW_H;
export const ORB_COLORS = 6;

export type OrbSpecial = "none" | "wild" | "nova" | "iron";

export interface HexOrb {
  id: number;
  /** 0..5 standard colors; -1 wild/nova/iron */
  color: number;
  special: OrbSpecial;
}

export type OrbGrid = Array<Array<HexOrb | null>>;

export interface OrbColorSpec {
  name: string;
  fill: string;
  hi: string;
  deep: string;
  sigil: "diamond" | "circle" | "triangle" | "square" | "plus" | "star";
}

export const ORB_SPECS: readonly OrbColorSpec[] = [
  { name: "Ruby", fill: "#e11d48", hi: "#fecdd3", deep: "#881337", sigil: "diamond" },
  { name: "Amber", fill: "#d97706", hi: "#fef3c7", deep: "#78350f", sigil: "circle" },
  { name: "Emerald", fill: "#059669", hi: "#d1fae5", deep: "#064e3b", sigil: "triangle" },
  { name: "Sapphire", fill: "#0284c7", hi: "#e0f2fe", deep: "#0c4a6e", sigil: "square" },
  { name: "Amethyst", fill: "#9333ea", hi: "#f3e8ff", deep: "#581c87", sigil: "plus" },
  { name: "Coral", fill: "#ea580c", hi: "#ffedd5", deep: "#7c2d12", sigil: "star" },
] as const;

export interface ShotResult {
  landedRow: number;
  landedCol: number;
  popped: Array<{ r: number; c: number; color: number; special: OrbSpecial; x: number; y: number }>;
  dropped: Array<{ r: number; c: number; color: number; special: OrbSpecial; x: number; y: number }>;
  points: number;
  boardCleared: boolean;
  overflowed: boolean;
  ceilingShifted: boolean;
}

export function colsInRow(row: number, rowParity: number): number {
  return (row + rowParity) % 2 === 0 ? ORB_EVEN_COLS : ORB_ODD_COLS;
}

export function hexCellCenter(row: number, col: number, rowParity: number): { x: number; y: number } {
  const isOdd = (row + rowParity) % 2 === 1;
  const leftMargin = (ORB_W - ORB_EVEN_COLS * ORB_R * 2) / 2;
  const x = leftMargin + ORB_R + col * ORB_R * 2 + (isOdd ? ORB_R : 0);
  const y = ORB_TOP_Y + row * ORB_ROW_H;
  return { x, y };
}

export function getHexNeighbors(row: number, col: number, rowParity: number): Array<[number, number]> {
  const isOdd = (row + rowParity) % 2 === 1;
  const offsets: Array<[number, number]> = isOdd
    ? [
        [0, -1],
        [0, 1],
        [-1, 0],
        [-1, 1],
        [1, 0],
        [1, 1],
      ]
    : [
        [0, -1],
        [0, 1],
        [-1, -1],
        [-1, 0],
        [1, -1],
        [1, 0],
      ];
  const out: Array<[number, number]> = [];
  for (const [dr, dc] of offsets) {
    const nr = row + dr;
    const nc = col + dc;
    if (nr >= 0 && nr < ORB_MAX_ROWS && nc >= 0 && nc < colsInRow(nr, rowParity)) {
      out.push([nr, nc]);
    }
  }
  return out;
}

export function cloneOrbGrid(grid: OrbGrid): OrbGrid {
  return grid.map((row) => row.map((c) => (c ? { ...c } : null)));
}

export function createOrbGrid(
  rowsToFill: number,
  rowParity: number,
  rng: () => number,
  startId = 1,
  includeIron = false,
): { grid: OrbGrid; nextId: number } {
  let id = startId;
  const grid: OrbGrid = Array.from({ length: ORB_MAX_ROWS }, (_, r) =>
    Array<HexOrb | null>(colsInRow(r, rowParity)).fill(null),
  );

  // Use 5 vibrant colors initially for satisfying chains, expanding smoothly
  const paletteSize = Math.min(ORB_COLORS, rowsToFill >= 6 ? 6 : 5);
  for (let r = 0; r < Math.min(rowsToFill, ORB_MAX_ROWS - 4); r++) {
    const cols = colsInRow(r, rowParity);
    for (let c = 0; c < cols; c++) {
      // Cluster bias so formations feel structured & rewarding instead of random confetti
      const leftColor = c > 0 ? grid[r][c - 1]?.color : undefined;
      const upColor = r > 0 ? grid[r - 1][Math.min(c, grid[r - 1].length - 1)]?.color : undefined;
      if (includeIron && r >= 2 && r <= rowsToFill - 2 && (c === 2 || c === cols - 3) && rng() < 0.4) {
        grid[r][c] = { id: id++, color: -1, special: "iron" };
        continue;
      }
      let color: number;
      if (leftColor !== undefined && leftColor >= 0 && rng() < 0.34) {
        color = leftColor;
      } else if (upColor !== undefined && upColor >= 0 && rng() < 0.25) {
        color = upColor;
      } else {
        color = Math.floor(rng() * paletteSize);
      }
      grid[r][c] = { id: id++, color, special: "none" };
    }
  }

  return { grid, nextId: id };
}

export function getActiveGridColors(grid: OrbGrid): number[] {
  const set = new Set<number>();
  for (const row of grid) {
    for (const cell of row) {
      if (cell && cell.color >= 0) set.add(cell.color);
    }
  }
  return set.size > 0 ? Array.from(set) : [0, 1, 2, 3];
}

export function rollNextOrb(
  grid: OrbGrid,
  rng: () => number,
  id: number,
  allowSpecials = true,
): HexOrb {
  if (allowSpecials) {
    const roll = rng();
    if (roll < 0.055) return { id, color: -1, special: "wild" };
    if (roll < 0.095) return { id, color: -1, special: "nova" };
  }
  const active = getActiveGridColors(grid);
  const color = active[Math.floor(rng() * active.length)] ?? 0;
  return { id, color, special: "none" };
}

/**
 * Ray-traces a ricochet bank-shot trajectory from the cannon for laser aiming & AI evaluation.
 */
export function traceOrbTrajectory(
  grid: OrbGrid,
  rowParity: number,
  angleRad: number,
): { points: Array<{ x: number; y: number }>; snapCell: { r: number; c: number } | null } {
  const clampedAngle = Math.max(-Math.PI + 0.16, Math.min(-0.16, angleRad));
  let x = CANNON_X;
  let y = CANNON_Y;
  let vx = Math.cos(clampedAngle);
  const vy = Math.sin(clampedAngle);

  const minX = (ORB_W - ORB_EVEN_COLS * ORB_R * 2) / 2 + ORB_R;
  const maxX = ORB_W - minX;
  const points: Array<{ x: number; y: number }> = [{ x, y }];

  const step = 4.5;
  const hitDistSq = (ORB_R * 1.82) * (ORB_R * 1.82);

  for (let i = 0; i < 320; i++) {
    x += vx * step;
    y += vy * step;

    if (x <= minX) {
      x = minX + (minX - x);
      vx = Math.abs(vx);
      points.push({ x: minX, y });
    } else if (x >= maxX) {
      x = maxX - (x - maxX);
      vx = -Math.abs(vx);
      points.push({ x: maxX, y });
    }

    // Ceiling contact
    if (y <= ORB_TOP_Y) {
      points.push({ x, y: ORB_TOP_Y });
      return { points, snapCell: findNearestEmptyCell(grid, rowParity, x, ORB_TOP_Y) };
    }

    // Collision with any occupied hex cell
    for (let r = 0; r < ORB_MAX_ROWS; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        if (!grid[r][c]) continue;
        const ctr = hexCellCenter(r, c, rowParity);
        const dx = x - ctr.x;
        const dy = y - ctr.y;
        if (dx * dx + dy * dy <= hitDistSq) {
          points.push({ x, y });
          return { points, snapCell: findNearestEmptyCell(grid, rowParity, x, y) };
        }
      }
    }
  }

  points.push({ x, y });
  return { points, snapCell: findNearestEmptyCell(grid, rowParity, x, y) };
}

export function findNearestEmptyCell(
  grid: OrbGrid,
  rowParity: number,
  px: number,
  py: number,
): { r: number; c: number } | null {
  let best: { r: number; c: number } | null = null;
  let bestDist = Infinity;
  for (let r = 0; r < ORB_MAX_ROWS; r++) {
    const cols = colsInRow(r, rowParity);
    for (let c = 0; c < cols; c++) {
      if (grid[r][c]) continue;
      // Must anchor either to ceiling (row 0) or an existing neighbor
      const anchored =
        r === 0 ||
        getHexNeighbors(r, c, rowParity).some(([nr, nc]) => Boolean(grid[nr][nc]));
      if (!anchored) continue;
      const ctr = hexCellCenter(r, c, rowParity);
      const d = (px - ctr.x) * (px - ctr.x) + (py - ctr.y) * (py - ctr.y);
      if (d < bestDist) {
        bestDist = d;
        best = { r, c };
      }
    }
  }
  return best;
}

/**
 * Resolves placing a fired orb into `(landR, landC)`, evaluating matches, specials,
 * and ceiling-anchored BFS avalanche drops. Mutates `grid` cleanly in place.
 */
export function resolveOrbLanding(
  grid: OrbGrid,
  rowParity: number,
  landR: number,
  landC: number,
  orb: HexOrb,
): ShotResult {
  grid[landR][landC] = { ...orb };
  const popped: ShotResult["popped"] = [];
  const dropped: ShotResult["dropped"] = [];

  const popSet = new Set<string>();
  const key = (r: number, c: number) => `${r},${c}`;

  if (orb.special === "nova") {
    // Radial 2-ring Nova explosion blasts orbs & Iron Blockers alike!
    popSet.add(key(landR, landC));
    const ring1 = getHexNeighbors(landR, landC, rowParity);
    for (const [nr, nc] of ring1) {
      if (grid[nr][nc]) popSet.add(key(nr, nc));
      for (const [nnr, nnc] of getHexNeighbors(nr, nc, rowParity)) {
        if (grid[nnr][nnc]) popSet.add(key(nnr, nnc));
      }
    }
  } else if (orb.special === "wild") {
    // Rainbow Wild adopts every adjacent color cluster >= 2!
    const adjColors = new Set<number>();
    for (const [nr, nc] of getHexNeighbors(landR, landC, rowParity)) {
      const n = grid[nr][nc];
      if (n && n.color >= 0) adjColors.add(n.color);
    }
    let matchedAny = false;
    for (const targetColor of adjColors) {
      const cluster = collectColorCluster(grid, rowParity, landR, landC, targetColor);
      if (cluster.length >= 3) {
        matchedAny = true;
        for (const [rr, cc] of cluster) popSet.add(key(rr, cc));
      }
    }
    if (!matchedAny && adjColors.size > 0) {
      // Wild orb adopts first adjacent color so it remains useful on future shots
      grid[landR][landC]!.color = Array.from(adjColors)[0];
      grid[landR][landC]!.special = "none";
    }
  } else {
    const cluster = collectColorCluster(grid, rowParity, landR, landC, orb.color);
    if (cluster.length >= 3) {
      for (const [rr, cc] of cluster) popSet.add(key(rr, cc));
    }
  }

  for (const k of popSet) {
    const [r, c] = k.split(",").map(Number);
    const cell = grid[r][c];
    if (cell) {
      const ctr = hexCellCenter(r, c, rowParity);
      popped.push({ r, c, color: cell.color, special: cell.special, x: ctr.x, y: ctr.y });
      grid[r][c] = null;
    }
  }

  // Ceiling-anchored BFS: drop every orb disconnected from row 0!
  if (popped.length > 0) {
    const anchored = new Set<string>();
    const q: Array<[number, number]> = [];
    for (let c = 0; c < grid[0].length; c++) {
      if (grid[0][c]) {
        anchored.add(key(0, c));
        q.push([0, c]);
      }
    }
    while (q.length > 0) {
      const [r, c] = q.shift()!;
      for (const [nr, nc] of getHexNeighbors(r, c, rowParity)) {
        const nk = key(nr, nc);
        if (grid[nr][nc] && !anchored.has(nk)) {
          anchored.add(nk);
          q.push([nr, nc]);
        }
      }
    }

    for (let r = 0; r < ORB_MAX_ROWS; r++) {
      for (let c = 0; c < grid[r].length; c++) {
        const cell = grid[r][c];
        if (cell && !anchored.has(key(r, c))) {
          const ctr = hexCellCenter(r, c, rowParity);
          dropped.push({ r, c, color: cell.color, special: cell.special, x: ctr.x, y: ctr.y });
          grid[r][c] = null;
        }
      }
    }
  }

  let remaining = 0;
  let overflowed = false;
  for (let r = 0; r < ORB_MAX_ROWS; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      if (grid[r][c]) {
        remaining++;
        if (r >= ORB_MAX_ROWS - 1) overflowed = true;
      }
    }
  }

  const boardCleared = remaining === 0;
  const points =
    popped.length * 30 +
    dropped.length * 65 +
    (popped.length >= 5 ? 120 : 0) +
    (boardCleared ? 650 : 0);

  return {
    landedRow: landR,
    landedCol: landC,
    popped,
    dropped,
    points,
    boardCleared,
    overflowed,
    ceilingShifted: false,
  };
}

function collectColorCluster(
  grid: OrbGrid,
  rowParity: number,
  startR: number,
  startC: number,
  targetColor: number,
): Array<[number, number]> {
  const visited = new Set<string>([`${startR},${startC}`]);
  const q: Array<[number, number]> = [[startR, startC]];
  const out: Array<[number, number]> = [[startR, startC]];

  while (q.length > 0) {
    const [r, c] = q.shift()!;
    for (const [nr, nc] of getHexNeighbors(r, c, rowParity)) {
      const k = `${nr},${nc}`;
      if (visited.has(k)) continue;
      const cell = grid[nr][nc];
      if (!cell || cell.special === "iron") continue;
      if (cell.color === targetColor || cell.special === "wild") {
        visited.add(k);
        q.push([nr, nc]);
        out.push([nr, nc]);
      }
    }
  }
  return out;
}

/**
 * Inserts a fresh seeded ceiling row at row 0 (shifting all existing orbs down 1 hex row)
 * and flips rowParity so offset alignment remains geometrically exact.
 */
export function pushCeilingRow(
  grid: OrbGrid,
  rowParity: number,
  rng: () => number,
  startId: number,
  includeIron: boolean,
): { grid: OrbGrid; nextParity: number; nextId: number; overflowed: boolean } {
  const nextParity = rowParity ^ 1;
  let id = startId;
  const nextGrid: OrbGrid = Array.from({ length: ORB_MAX_ROWS }, (_, r) =>
    Array<HexOrb | null>(colsInRow(r, nextParity)).fill(null),
  );

  // Shift old rows r -> r+1
  let overflowed = false;
  for (let r = ORB_MAX_ROWS - 1; r >= 0; r--) {
    const oldRow = grid[r];
    if (r === ORB_MAX_ROWS - 1) {
      if (oldRow.some(Boolean)) overflowed = true;
      continue;
    }
    const destLen = colsInRow(r + 1, nextParity);
    for (let c = 0; c < Math.min(oldRow.length, destLen); c++) {
      nextGrid[r + 1][c] = oldRow[c] ? { ...oldRow[c]! } : null;
    }
    if (r + 1 >= ORB_MAX_ROWS - 1 && nextGrid[r + 1].some(Boolean)) {
      overflowed = true;
    }
  }

  // Populate new top ceiling row
  const active = getActiveGridColors(grid);
  const topCols = colsInRow(0, nextParity);
  for (let c = 0; c < topCols; c++) {
    if (includeIron && rng() < 0.08) {
      nextGrid[0][c] = { id: id++, color: -1, special: "iron" };
    } else {
      const col = active[Math.floor(rng() * active.length)] ?? Math.floor(rng() * 5);
      nextGrid[0][c] = { id: id++, color: col, special: "none" };
    }
  }

  return { grid: nextGrid, nextParity, nextId: id, overflowed };
}

/**
 * AI angle evaluation for Luna in 2P Shared-Vault Orb Duel.
 */
export function pickBestOrbAngle(
  grid: OrbGrid,
  rowParity: number,
  orb: HexOrb,
  difficulty: Difficulty,
  rng: () => number,
): number {
  const candidates: Array<{ angle: number; score: number }> = [];
  const steps = difficulty === "ruthless" ? 36 : 24;

  for (let i = 0; i < steps; i++) {
    const angle = -Math.PI + 0.22 + (i / (steps - 1)) * (Math.PI - 0.44);
    const trace = traceOrbTrajectory(grid, rowParity, angle);
    if (!trace.snapCell) continue;
    const probe = cloneOrbGrid(grid);
    const res = resolveOrbLanding(probe, rowParity, trace.snapCell.r, trace.snapCell.c, orb);
    const value =
      res.points +
      res.dropped.length * 40 +
      (res.popped.length > 0 ? 100 : -trace.snapCell.r * 5);
    candidates.push({ angle, score: value });
  }

  if (candidates.length === 0) return -Math.PI / 2;
  candidates.sort((a, b) => b.score - a.score);

  if (difficulty === "ruthless") return candidates[0].angle;
  if (difficulty === "tactical") {
    const pick = candidates[Math.floor(rng() * Math.min(3, candidates.length))];
    return pick.angle + (rng() - 0.5) * 0.03;
  }
  const pick = candidates[Math.floor(rng() * Math.min(7, candidates.length))];
  return pick.angle + (rng() - 0.5) * 0.08;
}
