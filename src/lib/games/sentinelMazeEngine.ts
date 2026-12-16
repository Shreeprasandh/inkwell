/**
 * Pure deterministic 19x21 4-Sector Maze Harvest & Polarity Chase engine for SENTINEL MAZE.
 * Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32 compatible.
 */
import type { Difficulty } from "@/lib/ai/types";

export const MAZE_COLS = 19;
export const MAZE_ROWS = 21;
export const MAZE_TILE = 26;
export const MAZE_W = MAZE_COLS * MAZE_TILE; // 494
export const MAZE_H = MAZE_ROWS * MAZE_TILE; // 546

export type MazeDir = "up" | "down" | "left" | "right" | "none";
export type MazeCell = "wall" | "empty" | "dot" | "power" | "door";
export type DroneRole = "pursuer" | "interceptor" | "flanker" | "patrol";

export interface SentinelDrone {
  id: number;
  role: DroneRole;
  color: string;
  x: number;
  y: number;
  dir: MazeDir;
  /** "active" hunts/patrols; "vulnerable" flees during Polarity Surge; "returning" returns to core dock */
  state: "docked" | "active" | "vulnerable" | "returning";
  releaseAt: number;
  /** Prevents re-evaluating random turns multiple frames inside the same tile center */
  lastDecisionTile: string;
}

export interface MazeEvent {
  type: "dot" | "power" | "drone-eat" | "relic" | "hit" | "sector-clear" | "gameover";
  value?: number;
  label?: string;
}

export interface MazeSectorDef {
  name: string;
  wallStroke: string;
  wallFill: string;
  grid: readonly string[];
}

// 4 completely original symmetric 19x21 architectural maze layouts (#=wall, .=node, O=power, -=dock door, ' '=empty)
export const MAZE_SECTORS: readonly MazeSectorDef[] = [
  {
    name: "SECTOR I · CITADEL",
    wallStroke: "#38bdf8",
    wallFill: "#0f1e30",
    grid: [
      "###################",
      "#O.......#.......O#",
      "#.##.###.#.###.##.#",
      "#.................#",
      "#.##.#.#####.#.##.#",
      "#....#...#...#....#",
      "####.### # ###.####",
      "   #.#       #.#   ",
      "####.# ##-## #.####",
      "    .  #   #  .    ",
      "####.# ##### #.####",
      "   #.#       #.#   ",
      "####.# ##### #.####",
      "#........#........#",
      "#.##.###.#.###.##.#",
      "#O.#..... .....#.O#",
      "##.#.#.#####.#.#.##",
      "#....#...#...#....#",
      "#.######.#.######.#",
      "#.................#",
      "###################",
    ],
  },
  {
    name: "SECTOR II · CROSSWAYS",
    wallStroke: "#10b981",
    wallFill: "#0b241d",
    grid: [
      "###################",
      "#O...#.......#...O#",
      "#.##.#.#####.#.##.#",
      "#.##...........##.#",
      "#....###.#.###....#",
      "####.#...#...#.####",
      "#....#.#####.#....#",
      "#.##.#       #.##.#",
      "####.# ##-## #.####",
      "    .  #   #  .    ",
      "####.# ##### #.####",
      "#....#       #....#",
      "#.##.#### ####.##.#",
      "#..#.....#.....#..#",
      "##.#.###.#.###.#.##",
      "#O....... .......O#",
      "#.##.###.#.###.##.#",
      "#....#...#...#....#",
      "#.####.#####.####.#",
      "#.................#",
      "###################",
    ],
  },
  {
    name: "SECTOR III · LABYRINTH",
    wallStroke: "#c084fc",
    wallFill: "#1a112b",
    grid: [
      "###################",
      "#O.......#.......O#",
      "#.###.##.#.##.###.#",
      "#.#.............#.#",
      "#.#.##.#####.##.#.#",
      "#......#...#......#",
      "####.### # ###.####",
      "   #.#       #.#   ",
      "####.# ##-## #.####",
      "    .  #   #  .    ",
      "####.# ##### #.####",
      "   #.#       #.#   ",
      "####.#.#####.#.####",
      "#....#...#...#....#",
      "#.##.###.#.###.##.#",
      "#O....... .......O#",
      "#.##.#.#####.#.##.#",
      "#.#..#...#...#..#.#",
      "#.##.###.#.###.##.#",
      "#.................#",
      "###################",
    ],
  },
  {
    name: "SECTOR IV · NEXUS",
    wallStroke: "#f59e0b",
    wallFill: "#24190c",
    grid: [
      "###################",
      "#O..#....#....#..O#",
      "#.#.#.##.#.##.#.#.#",
      "#.................#",
      "###.##.#####.##.###",
      "#......#...#......#",
      "#.##.### # ###.##.#",
      "#..#.#       #.#..#",
      "####.# ##-## #.####",
      "    .  #   #  .    ",
      "####.# ##### #.####",
      "#..#.#       #.#..#",
      "#.##.# ##### #.##.#",
      "#........#........#",
      "#.###.##.#.##.###.#",
      "#O....... .......O#",
      "#.##.#.#####.#.##.#",
      "#....#...#...#....#",
      "#.######.#.######.#",
      "#.................#",
      "###################",
    ],
  },
] as const;

export interface SentinelWorld {
  difficulty: Difficulty;
  sectorNum: number;
  sectorName: string;
  wallStroke: string;
  wallFill: string;
  cells: MazeCell[][];
  totalDots: number;
  dotsLeft: number;
  score: number;
  lives: number;
  timeSec: number;
  // Player runner (continuous tile coordinates)
  px: number;
  py: number;
  pDir: MazeDir;
  nextDir: MazeDir;
  // Polarity Surge & Bonus Relic
  surgeUntil: number;
  surgeEatChain: number;
  relicActive: boolean;
  relicSpawned: boolean;
  relicUntil: number;
  respawnPause: number;
  /** Alternates between "scatter" (patrol corners) and "chase" (hunt) so drones never relentlessly dogpile */
  aiPhase: "scatter" | "chase";
  phaseClock: number;
  // Drones
  drones: SentinelDrone[];
  over: boolean;
  overReason: string;
}

const DIR_VEC: Record<MazeDir, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  none: [0, 0],
};

const OPPOSITE: Record<MazeDir, MazeDir> = {
  up: "down",
  down: "up",
  left: "right",
  right: "left",
  none: "none",
};

const ALL_DIRS: readonly MazeDir[] = ["up", "left", "down", "right"] as const;

function parseSector(sectorNum: number): {
  def: MazeSectorDef;
  cells: MazeCell[][];
  totalDots: number;
} {
  const def = MAZE_SECTORS[(sectorNum - 1) % MAZE_SECTORS.length];
  let totalDots = 0;
  const cells: MazeCell[][] = def.grid.map((row) =>
    Array.from(row).map((ch) => {
      if (ch === "#") return "wall";
      if (ch === ".") {
        totalDots++;
        return "dot";
      }
      if (ch === "O") {
        totalDots++;
        return "power";
      }
      if (ch === "-") return "door";
      return "empty";
    }),
  );
  return { def, cells, totalDots };
}

function makeInitialDrones(now: number): SentinelDrone[] {
  return [
    { id: 1, role: "pursuer", color: "#f43f5e", x: 9, y: 7, dir: "left", state: "active", releaseAt: now, lastDecisionTile: "" },
    { id: 2, role: "interceptor", color: "#38bdf8", x: 9, y: 9, dir: "up", state: "docked", releaseAt: now + 3.5, lastDecisionTile: "" },
    { id: 3, role: "flanker", color: "#f59e0b", x: 8, y: 9, dir: "right", state: "docked", releaseAt: now + 7.5, lastDecisionTile: "" },
    { id: 4, role: "patrol", color: "#c084fc", x: 10, y: 9, dir: "left", state: "docked", releaseAt: now + 12.0, lastDecisionTile: "" },
  ];
}

export function createSentinelWorld(difficulty: Difficulty, sectorNum = 1): SentinelWorld {
  const parsed = parseSector(sectorNum);
  return {
    difficulty,
    sectorNum,
    sectorName: parsed.def.name,
    wallStroke: parsed.def.wallStroke,
    wallFill: parsed.def.wallFill,
    cells: parsed.cells,
    totalDots: parsed.totalDots,
    dotsLeft: parsed.totalDots,
    score: 0,
    lives: 3,
    timeSec: 0,
    px: 9,
    py: 15,
    pDir: "left",
    nextDir: "left",
    surgeUntil: -1,
    surgeEatChain: 0,
    relicActive: false,
    relicSpawned: false,
    relicUntil: -1,
    respawnPause: 0.5,
    aiPhase: "scatter",
    phaseClock: 0,
    drones: makeInitialDrones(0.5),
    over: false,
    overReason: "",
  };
}

export function loadSentinelSector(world: SentinelWorld, sectorNum: number): void {
  const parsed = parseSector(sectorNum);
  world.sectorNum = sectorNum;
  world.sectorName = parsed.def.name;
  world.wallStroke = parsed.def.wallStroke;
  world.wallFill = parsed.def.wallFill;
  world.cells = parsed.cells;
  world.totalDots = parsed.totalDots;
  world.dotsLeft = parsed.totalDots;
  world.px = 9;
  world.py = 15;
  world.pDir = "left";
  world.nextDir = "left";
  world.surgeUntil = -1;
  world.surgeEatChain = 0;
  world.relicActive = false;
  world.relicSpawned = false;
  world.relicUntil = -1;
  world.respawnPause = 0.7;
  world.aiPhase = "scatter";
  world.phaseClock = 0;
  world.drones = makeInitialDrones(world.timeSec + 0.7);
}

export function queueSentinelDir(world: SentinelWorld, dir: MazeDir): void {
  if (world.over || dir === "none") return;
  world.nextDir = dir;
}

export function isPassableForPlayer(cells: MazeCell[][], col: number, row: number): boolean {
  if (row === 9 && (col < 0 || col >= MAZE_COLS)) return true; // Warp tunnel!
  if (row < 0 || row >= MAZE_ROWS || col < 0 || col >= MAZE_COLS) return false;
  const c = cells[row][col];
  return c !== "wall" && c !== "door";
}

function isPassableForDrone(
  cells: MazeCell[][],
  col: number,
  row: number,
  canCrossDoor: boolean,
): boolean {
  if (row === 9 && (col < 0 || col >= MAZE_COLS)) return true;
  if (row < 0 || row >= MAZE_ROWS || col < 0 || col >= MAZE_COLS) return false;
  const c = cells[row][col];
  if (c === "wall") return false;
  if (c === "door") return canCrossDoor;
  return true;
}

const SCATTER_CORNERS: Record<DroneRole, [number, number]> = {
  pursuer: [MAZE_COLS - 2, 1],
  interceptor: [1, 1],
  flanker: [MAZE_COLS - 2, MAZE_ROWS - 2],
  patrol: [1, MAZE_ROWS - 2],
};

function getDroneTarget(world: SentinelWorld, drone: SentinelDrone): [number, number] {
  if (drone.state === "returning") return [9, 9];
  // During SCATTER/PATROL waves, every drone peels off to its own home quadrant!
  if (world.aiPhase === "scatter") {
    return SCATTER_CORNERS[drone.role];
  }
  const [pdx, pdy] = DIR_VEC[world.pDir];
  if (drone.role === "pursuer") {
    return [world.px, world.py];
  }
  if (drone.role === "interceptor") {
    return [world.px + pdx * 4, world.py + pdy * 4];
  }
  if (drone.role === "flanker") {
    const pursuer = world.drones[0];
    const ax = world.px + pdx * 2;
    const ay = world.py + pdy * 2;
    return [ax * 2 - pursuer.x, ay * 2 - pursuer.y];
  }
  const dist = Math.hypot(world.px - drone.x, world.py - drone.y);
  return dist > 6 ? [world.px, world.py] : SCATTER_CORNERS.patrol;
}

export function stepSentinelWorld(
  world: SentinelWorld,
  dt: number,
  rng: () => number,
): MazeEvent[] {
  const events: MazeEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;
  if (world.respawnPause > 0) {
    world.respawnPause = Math.max(0, world.respawnPause - dt);
    return events;
  }

  const surgeActive = world.timeSec < world.surgeUntil;

  // Classic arcade SCATTER (patrol corners) <-> CHASE (hunt) rhythm so drones never lock onto you nonstop!
  if (!surgeActive) {
    world.phaseClock += dt;
    const scatterDur =
      world.difficulty === "casual" ? 8.5 : world.difficulty === "ruthless" ? 5.5 : 7.5;
    const chaseDur =
      world.difficulty === "casual" ? 11.5 : world.difficulty === "ruthless" ? 16.5 : 13.5;
    const cycle = scatterDur + chaseDur;
    const nextPhase: "scatter" | "chase" =
      world.phaseClock % cycle < scatterDur ? "scatter" : "chase";
    if (nextPhase !== world.aiPhase) {
      world.aiPhase = nextPhase;
      for (const d of world.drones) {
        if (d.state === "active") {
          d.dir = OPPOSITE[d.dir];
          d.lastDecisionTile = "";
        }
      }
    }
  }

  const sectorBoost = Math.min(2.0, (world.sectorNum - 1) * 0.28);
  const playerSpeed = 6.6 + sectorBoost * 0.5;

  // --- 1. Player smooth sub-tile movement with generous corner buffering ---
  const nearestCol = Math.round(world.px);
  const nearestRow = Math.round(world.py);
  const nearCenter =
    Math.abs(world.px - nearestCol) <= 0.18 && Math.abs(world.py - nearestRow) <= 0.18;

  // Immediate 180-degree reversal is always allowed!
  if (world.nextDir !== "none" && world.nextDir === OPPOSITE[world.pDir]) {
    world.pDir = world.nextDir;
  } else if (nearCenter && world.nextDir !== "none" && world.nextDir !== world.pDir) {
    const [ndx, ndy] = DIR_VEC[world.nextDir];
    if (isPassableForPlayer(world.cells, nearestCol + ndx, nearestRow + ndy)) {
      world.px = nearestCol;
      world.py = nearestRow;
      world.pDir = world.nextDir;
    }
  }

  const [dx, dy] = DIR_VEC[world.pDir];
  const stepDist = playerSpeed * dt;
  const candX = world.px + dx * stepDist;
  const candY = world.py + dy * stepDist;

  // Check wall collision ahead of tile center
  const aheadCol = Math.round(candX + dx * 0.42);
  const aheadRow = Math.round(candY + dy * 0.42);
  if (isPassableForPlayer(world.cells, aheadCol, aheadRow)) {
    world.px = candX;
    world.py = candY;
    // Gently pull perpendicular axis onto lane centerline for zero-snag corridors
    if (dx !== 0) world.py += (Math.round(world.py) - world.py) * Math.min(1, dt * 18);
    if (dy !== 0) world.px += (Math.round(world.px) - world.px) * Math.min(1, dt * 18);
  } else {
    world.px = nearestCol;
    world.py = nearestRow;
  }

  // Horizontal warp tunnel
  if (world.px < -0.45) world.px = MAZE_COLS - 0.55;
  else if (world.px > MAZE_COLS - 0.55) world.px = -0.45;

  // --- 2. Node, Power Surge & Bonus Relic Collection ---
  const pCol = Math.max(0, Math.min(MAZE_COLS - 1, Math.round(world.px)));
  const pRow = Math.max(0, Math.min(MAZE_ROWS - 1, Math.round(world.py)));
  const cell = world.cells[pRow][pCol];

  if (cell === "dot" || cell === "power") {
    world.cells[pRow][pCol] = "empty";
    world.dotsLeft = Math.max(0, world.dotsLeft - 1);
    if (cell === "dot") {
      world.score += 10;
      events.push({ type: "dot", value: 10 });
    } else {
      world.score += 50;
      const surgeDur = Math.max(4.5, 8.0 - (world.sectorNum - 1) * 0.45);
      world.surgeUntil = world.timeSec + surgeDur;
      world.surgeEatChain = 0;
      for (const d of world.drones) {
        if (d.state === "active") {
          d.state = "vulnerable";
          d.dir = OPPOSITE[d.dir];
        }
      }
      events.push({ type: "power", value: 50, label: "POLARITY SURGE!" });
    }

    // Spawn bonus golden relic once 40% of nodes are harvested
    if (!world.relicSpawned && world.dotsLeft <= Math.floor(world.totalDots * 0.6)) {
      world.relicSpawned = true;
      world.relicActive = true;
      world.relicUntil = world.timeSec + 11;
    }

    // Sector Clear check!
    if (world.dotsLeft <= 0) {
      const clearBonus = 500 + world.sectorNum * 150;
      world.score += clearBonus;
      const nextSec = world.sectorNum + 1;
      loadSentinelSector(world, nextSec);
      events.push({
        type: "sector-clear",
        value: clearBonus,
        label: `SECTOR ${nextSec - 1} CLEARED! +${clearBonus}`,
      });
      return events;
    }
  }

  // Bonus Relic pickup at (9, 11)
  if (world.relicActive) {
    if (world.timeSec > world.relicUntil) {
      world.relicActive = false;
    } else if (Math.hypot(world.px - 9, world.py - 11) < 0.65) {
      world.relicActive = false;
      const bonus = 300 + world.sectorNum * 50;
      world.score += bonus;
      events.push({ type: "relic", value: bonus, label: `CORE RELIC +${bonus}!` });
    }
  }

  // --- 3. Sentinel Drone AI & Collision ---
  const baseDroneSpeed =
    world.difficulty === "casual" ? 4.35 : world.difficulty === "ruthless" ? 5.3 : 4.75;
  const wanderChance =
    world.difficulty === "casual" ? 0.34 : world.difficulty === "ruthless" ? 0.06 : 0.2;

  for (const d of world.drones) {
    if (d.state === "vulnerable" && !surgeActive) {
      d.state = "active";
    }

    if (d.state === "docked") {
      if (world.timeSec >= d.releaseAt) {
        d.x = 9;
        d.y = 7;
        d.dir = rng() < 0.5 ? "left" : "right";
        d.state = surgeActive ? "vulnerable" : "active";
        d.lastDecisionTile = "";
      }
      continue;
    }

    const dCol = Math.round(d.x);
    const dRow = Math.round(d.y);
    const inTunnel = dRow === 9 && (dCol <= 3 || dCol >= MAZE_COLS - 4);
    const rawActiveSpeed = (baseDroneSpeed + sectorBoost * 0.42) * (inTunnel ? 0.58 : 1.0);
    const dSpeed =
      d.state === "returning"
        ? 9.8
        : d.state === "vulnerable"
          ? 3.4 + sectorBoost * 0.2
          : rawActiveSpeed;

    const atCenter = Math.abs(d.x - dCol) <= 0.14 && Math.abs(d.y - dRow) <= 0.14;
    const tileKey = `${dCol},${dRow}`;

    if (d.state === "returning" && Math.hypot(d.x - 9, d.y - 9) < 0.35) {
      d.x = 9;
      d.y = 9;
      d.state = "docked";
      d.releaseAt = world.timeSec + 1.8;
      d.lastDecisionTile = "";
      continue;
    }

    const canCrossDoor = d.state === "returning" || (dRow >= 8 && dRow <= 9 && dCol === 9);
    if (atCenter && d.lastDecisionTile !== tileKey) {
      d.lastDecisionTile = tileKey;
      const candidates = ALL_DIRS.filter((dir) => {
        if (dir === OPPOSITE[d.dir]) return false;
        const [vx, vy] = DIR_VEC[dir];
        return isPassableForDrone(world.cells, dCol + vx, dRow + vy, canCrossDoor);
      });
      const legal =
        candidates.length > 0
          ? candidates
          : ALL_DIRS.filter((dir) => {
              const [vx, vy] = DIR_VEC[dir];
              return isPassableForDrone(world.cells, dCol + vx, dRow + vy, canCrossDoor);
            });

      if (legal.length > 0) {
        let chosen = legal[0];
        if (d.state === "vulnerable") {
          chosen = legal[Math.floor(rng() * legal.length)];
          let bestDist = -1;
          for (const dir of legal) {
            const [vx, vy] = DIR_VEC[dir];
            const dist = Math.hypot(dCol + vx - world.px, dRow + vy - world.py);
            if (dist > bestDist && rng() < 0.72) {
              bestDist = dist;
              chosen = dir;
            }
          }
        } else if (
          d.state === "active" &&
          legal.length > 1 &&
          rng() < wanderChance
        ) {
          // Organic occasional side-branch choice so drones feel jukable & never robotic
          chosen = legal[Math.floor(rng() * legal.length)];
        } else {
          const [tx, ty] = getDroneTarget(world, d);
          let bestScore = Infinity;
          for (const dir of legal) {
            const [vx, vy] = DIR_VEC[dir];
            const dist = Math.hypot(dCol + vx - tx, dRow + vy - ty);
            if (dist < bestScore) {
              bestScore = dist;
              chosen = dir;
            }
          }
        }
        if (chosen !== d.dir) {
          d.x = dCol;
          d.y = dRow;
          d.dir = chosen;
        }
      }
    }

    const [vx, vy] = DIR_VEC[d.dir];
    const nx = d.x + vx * dSpeed * dt;
    const ny = d.y + vy * dSpeed * dt;
    const checkCol = Math.round(nx + vx * 0.42);
    const checkRow = Math.round(ny + vy * 0.42);
    if (isPassableForDrone(world.cells, checkCol, checkRow, canCrossDoor)) {
      d.x = nx;
      d.y = ny;
    } else {
      d.x = dCol;
      d.y = dRow;
      d.dir = OPPOSITE[d.dir];
      d.lastDecisionTile = "";
    }

    if (d.x < -0.45) d.x = MAZE_COLS - 0.55;
    else if (d.x > MAZE_COLS - 0.55) d.x = -0.45;

    // Asymmetric fair collision radius: generous 0.78 when eating vulnerable drones, tight 0.50 when dodging active drones!
    const distToPlayer = Math.hypot(d.x - world.px, d.y - world.py);
    if (d.state === "vulnerable" && distToPlayer < 0.78) {
      d.state = "returning";
      world.surgeEatChain += 1;
      const pts = 200 * Math.pow(2, Math.min(3, world.surgeEatChain - 1));
      world.score += pts;
      events.push({ type: "drone-eat", value: pts, label: `DRONE NEUTRALIZED +${pts}!` });
    } else if (d.state === "active" && distToPlayer < 0.5) {
      world.lives = Math.max(0, world.lives - 1);
      if (world.lives <= 0) {
        world.over = true;
        world.overReason = "INTERCEPTED BY SENTINEL DRONE";
        events.push({ type: "gameover", label: world.overReason });
        return events;
      }
      world.px = 9;
      world.py = 15;
      world.pDir = "left";
      world.nextDir = "left";
      world.surgeUntil = -1;
      world.respawnPause = 0.85;
      world.aiPhase = "scatter";
      world.phaseClock = 0;
      world.drones = makeInitialDrones(world.timeSec + 0.85);
      events.push({ type: "hit", label: `DRONE HIT! ${world.lives} LIVES LEFT` });
      return events;
    }
  }

  return events;
}
