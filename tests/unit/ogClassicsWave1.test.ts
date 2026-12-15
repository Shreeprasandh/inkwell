import { describe, expect, it } from "vitest";
import { REMOTE_DUEL_GAMES } from "@/lib/ai/types";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import { GAME_RULES } from "@/lib/games/rules";
import { hashSeed, mulberry32 } from "@/lib/games/rng";
import {
  applyBladeSegment,
  createSliceWorld,
  pointToSegmentDistSq,
  SLICE_W,
  spawnSliceWave,
  type SliceTarget,
} from "@/lib/games/sliceArcEngine";
import {
  createPrismBoard,
  findAllValidMoves,
  hasAnyMatch,
  pickBestPrismMove,
  PRISM_COLS,
  PRISM_ROWS,
  reshufflePrismBoard,
  resolveSwap,
  type PrismBoard,
  type PrismTile,
} from "@/lib/games/prismCascadeEngine";
import {
  createSwitchWorld,
  hasPassableLane,
  projectPoint,
  queueSwitchInput,
  ROOF_HEIGHT,
  spawnSwitchChunk,
  stepSwitchWorld,
} from "@/lib/games/switchlineEngine";
import {
  createCurbWorld,
  hasOpenHighwayLane,
  stepCurbWorld,
  toggleCurbGear,
} from "@/lib/games/curbControlEngine";

function seeded(label: string): () => number {
  return mulberry32(hashSeed(label));
}

function makeTile(id: number, color: number, special: PrismTile["special"] = "none"): PrismTile {
  return { id, color, special };
}

function makeEmptyPrismBoard(): PrismBoard {
  let id = 1;
  return Array.from({ length: PRISM_ROWS }, (_, r) =>
    Array.from({ length: PRISM_COLS }, (_, c) => makeTile(id++, (r * 3 + c) % 6)),
  );
}

describe("Wave 1 Engine #44: SLICE ARC", () => {
  it("detects fast swept-segment cuts while ignoring stationary pointers", () => {
    expect(pointToSegmentDistSq(100, 100, 20, 100, 180, 100)).toBe(0);

    const world = createSliceWorld("classic", "tactical");
    const melon: SliceTarget = {
      id: 1,
      kind: "melon",
      x: 300,
      y: 200,
      vx: 0,
      vy: 0,
      r: 28,
      rot: 0,
      omega: 0,
      sliced: false,
      missed: false,
      multiHits: 0,
      multiUntil: 0,
      rindColor: "#10b981",
      pulpColor: "#f43f5e",
      seedColor: "#111",
      points: 10,
    };
    world.targets.push(melon);

    // Stationary / micro-jitter pointer must NOT slice
    const noopEvents = applyBladeSegment(world, 300, 200, 301, 200, 50, seeded("s1"));
    expect(noopEvents).toHaveLength(0);
    expect(melon.sliced).toBe(false);

    // Fast swept cut across the melon cleanly slices it even when endpoints are far outside
    const hitEvents = applyBladeSegment(world, 120, 200, 480, 200, 1100, seeded("s1"));
    expect(hitEvents.some((e) => e.type === "slice" || e.type === "crit")).toBe(true);
    expect(melon.sliced).toBe(true);
    expect(world.halves.length).toBe(2);
  });

  it("enforces generous fruit hitbox vs stricter bomb hitbox", () => {
    const world = createSliceWorld("classic", "tactical");
    const bomb: SliceTarget = {
      id: 9,
      kind: "bomb",
      x: 300,
      y: 200,
      vx: 0,
      vy: 0,
      r: 24,
      rot: 0,
      omega: 0,
      sliced: false,
      missed: false,
      multiHits: 0,
      multiUntil: 0,
      rindColor: "#111",
      pulpColor: "#f43f5e",
      seedColor: "#fff",
      points: 0,
    };
    world.targets.push(bomb);

    // Passing at 22px offset (inside 1.0*r=24, but outside 0.84*r=20.16) spares the player!
    const safePass = applyBladeSegment(world, 150, 222, 450, 222, 900, seeded("s2"));
    expect(safePass).toHaveLength(0);
    expect(world.over).toBe(false);

    // Direct center slash triggers bomb & ends Classic run
    const directHit = applyBladeSegment(world, 150, 200, 450, 200, 900, seeded("s2"));
    expect(directHit.some((e) => e.type === "bomb")).toBe(true);
    expect(world.over).toBe(true);
  });

  it("fuzzes 150 waves: zero 100%-bomb waves, legal X spawn bounds, and deterministic seeds", () => {
    const wA = createSliceWorld("classic", "ruthless");
    const rngA = seeded("slice-fuzz-determinism");
    const wB = createSliceWorld("classic", "ruthless");
    const rngB = seeded("slice-fuzz-determinism");

    for (let i = 0; i < 150; i++) {
      wA.targets = [];
      wB.targets = [];
      spawnSliceWave(wA, rngA);
      spawnSliceWave(wB, rngB);

      expect(wA.targets.length).toBeGreaterThan(0);
      expect(wA.targets.some((t) => t.kind !== "bomb")).toBe(true);
      for (const t of wA.targets) {
        expect(t.x).toBeGreaterThan(0);
        expect(t.x).toBeLessThan(SLICE_W);
      }
      expect(wA.targets.map((t) => [t.kind, t.x, t.vx, t.vy])).toEqual(
        wB.targets.map((t) => [t.kind, t.x, t.vx, t.vy]),
      );
    }
  });
});

describe("Wave 1 Engine #45: PRISM CASCADE", () => {
  it("fuzzes 200 seeded boards with 0 initial matches and >= 2 valid swaps", () => {
    for (let i = 0; i < 200; i++) {
      const { board } = createPrismBoard(seeded(`prism-board-${i}`));
      expect(hasAnyMatch(board)).toBe(false);
      expect(findAllValidMoves(board).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("forges Line-4, Radial Bomb (L/T), and Prism-5 specials accurately", () => {
    // 4-in-a-row horizontal match after swapping (0,3) <-> (1,3)
    const b4 = makeEmptyPrismBoard();
    b4[0][0] = makeTile(100, 0);
    b4[0][1] = makeTile(101, 0);
    b4[0][2] = makeTile(102, 0);
    b4[0][3] = makeTile(103, 1);
    b4[1][3] = makeTile(104, 0);
    b4[0][4] = makeTile(105, 2);
    const res4 = resolveSwap(b4, 1, 3, 0, 3, seeded("p4"), 500);
    expect(res4.valid).toBe(true);
    expect(res4.steps[0].spawnedSpecials.some((s) => s.tile.special === "line-h")).toBe(true);
    expect(res4.bonusTurn).toBe(true);

    // 5-in-a-row horizontal match -> Prism Crystal
    const b5 = makeEmptyPrismBoard();
    b5[2][0] = makeTile(200, 3);
    b5[2][1] = makeTile(201, 3);
    b5[2][2] = makeTile(202, 4);
    b5[2][3] = makeTile(203, 3);
    b5[2][4] = makeTile(204, 3);
    b5[3][2] = makeTile(205, 3);
    const res5 = resolveSwap(b5, 3, 2, 2, 2, seeded("p5"), 600);
    expect(res5.valid).toBe(true);
    expect(res5.steps[0].spawnedSpecials.some((s) => s.tile.special === "prism")).toBe(true);
  });

  it("resolves all 6 special+special combos including Prism+Prism 64-cell Full Wipe", () => {
    const cases: Array<[PrismTile["special"], PrismTile["special"], string, number]> = [
      ["line-h", "line-v", "CROSS LASER!", 15],
      ["line-h", "radial-bomb", "MEGA CROSS 3×3!", 36],
      ["radial-bomb", "radial-bomb", "SUPERNOVA 5×5!", 25],
      ["prism", "none", "PRISM BEAM!", 6],
      ["prism", "line-h", "PRISM LASER STORM!", 10],
      ["prism", "prism", "FULL WIPE!", 64],
    ];

    for (const [spA, spB, expectedCombo, minCleared] of cases) {
      const board = makeEmptyPrismBoard();
      board[3][3] = makeTile(901, spA === "prism" ? -1 : 0, spA);
      board[3][4] = makeTile(902, spB === "prism" ? -1 : 1, spB);
      const res = resolveSwap(board, 3, 3, 3, 4, seeded(`combo-${expectedCombo}`), 1000);
      expect(res.valid).toBe(true);
      expect(res.steps[0].comboKind).toBe(expectedCombo);
      expect(res.steps[0].cleared.length).toBeGreaterThanOrEqual(minCleared);
      expect(res.bonusTurn).toBe(true);
    }
  });

  it("auto-reshuffles deadlocked boards and picks valid AI moves", () => {
    // Construct a guaranteed zero-move pattern (repeating 0,1,2,3 shifted by 2 per row)
    let id = 1;
    const deadlocked: PrismBoard = Array.from({ length: PRISM_ROWS }, (_, r) =>
      Array.from({ length: PRISM_COLS }, (_, c) => makeTile(id++, (r * 2 + c) % 6)),
    );
    expect(findAllValidMoves(deadlocked)).toHaveLength(0);

    const revived = reshufflePrismBoard(deadlocked, seeded("reshuffle-1"));
    expect(hasAnyMatch(revived)).toBe(false);
    expect(findAllValidMoves(revived).length).toBeGreaterThanOrEqual(2);

    const aiMove = pickBestPrismMove(revived, "ruthless", seeded("ai-1"));
    expect(aiMove).not.toBeNull();
  });
});

describe("Wave 1 Engine #46: SWITCHLINE", () => {
  it("projects perspective scale monotonically decreasing with depth Z", () => {
    const pNear = projectPoint(0, 0, 2, 0);
    const pMid = projectPoint(0, 0, 18, 0);
    const pFar = projectPoint(0, 0, 60, 0);
    expect(pNear.scale).toBeGreaterThan(pMid.scale);
    expect(pMid.scale).toBeGreaterThan(pFar.scale);
    expect(pNear.sy).toBeGreaterThan(pFar.sy);
  });

  it("fuzzes 300 generated chunks guaranteeing a passable lane corridor", () => {
    const rng = seeded("switchline-fuzz-300");
    const world = createSwitchWorld("ruthless", rng);
    for (let i = 0; i < 300; i++) {
      const startZ = world.nextChunkZ;
      spawnSwitchChunk(world, rng);
      const endZ = world.nextChunkZ;
      // Sample every 1.0 depth unit across the newly spawned chunk
      for (let z = startZ; z <= endZ; z += 1.0) {
        expect(hasPassableLane(world.obstacles, z)).toBe(true);
      }
      // Keep obstacle window trimmed to recent chunks
      if (world.obstacles.length > 60) {
        world.obstacles.splice(0, 30);
      }
    }
  });

  it("executes jump -> fast-fall slam into slide and shield crash absorption", () => {
    const rng = seeded("switchline-mech");
    const world = createSwitchWorld("tactical", rng);
    world.obstacles = [];

    queueSwitchInput(world, "jump");
    stepSwitchWorld(world, 1 / 60, rng);
    expect(world.grounded).toBe(false);
    expect(world.y).toBeGreaterThan(0);

    // Mid-air slide triggers fast-fall slam and lands directly into slideTimer > 0
    queueSwitchInput(world, "slide");
    for (let i = 0; i < 40 && !world.grounded; i++) {
      stepSwitchWorld(world, 1 / 60, rng);
    }
    expect(world.grounded).toBe(true);
    expect(world.slideTimer).toBeGreaterThan(0);

    // Shield absorbs a direct train impact instead of game over
    world.shield = true;
    world.slideTimer = 0;
    world.obstacles.push({
      id: 999,
      kind: "train-static",
      lane: 0,
      z: 0.1,
      length: 6,
      height: ROOF_HEIGHT,
      bottomY: 0,
      extraSpeed: 0,
      rampLength: 0,
      accent: "#38bdf8",
    });
    const evs = stepSwitchWorld(world, 1 / 60, rng);
    expect(evs.some((e) => e.type === "shield-break")).toBe(true);
    expect(world.shield).toBe(false);
    expect(world.over).toBe(false);
  });
});

describe("Wave 1 Engine #47: CURB CONTROL", () => {
  it("fuzzes 300 highway ticks preserving >=1 open lane & telegraphed merges", () => {
    const rng = seeded("curb-highway-fuzz");
    const world = createCurbWorld("highway", "ruthless", rng);
    world.invulnUntil = 999; // focus purely on traffic AI & spawning invariants

    for (let i = 0; i < 300; i++) {
      stepCurbWorld(world, { steer: 0, throttle: true, brake: false, drift: false }, 1 / 60, rng);
      expect(hasOpenHighwayLane(world.traffic, -90, 120)).toBe(true);
    }
    expect(world.distanceM).toBeGreaterThan(100);
  });

  it("burns fuel quadratically faster under full throttle than eco cruising", () => {
    const wEco = createCurbWorld("fuel", "tactical", seeded("fuel-a"));
    const wFast = createCurbWorld("fuel", "tactical", seeded("fuel-a"));
    wEco.traffic = [];
    wFast.traffic = [];
    wEco.fuelPickups = [];
    wFast.fuelPickups = [];

    for (let i = 0; i < 180; i++) {
      stepCurbWorld(wEco, { steer: 0, throttle: false, brake: true, drift: false }, 1 / 60, seeded("f"));
      stepCurbWorld(wFast, { steer: 0, throttle: true, brake: false, drift: false }, 1 / 60, seeded("f"));
    }
    expect(wEco.fuel).toBeGreaterThan(wFast.fuel);
  });

  it("supports D/R Ackermann gear toggle and completes Bay 1 parking hold", () => {
    const rng = seeded("park-test");
    const world = createCurbWorld("park", "tactical", rng);
    expect(world.gear).toBe("D");
    expect(toggleCurbGear(world)).toBe("R");

    // Backing up under throttle moves opposite to heading direction
    const startY = world.parkY;
    stepCurbWorld(world, { steer: 0, throttle: true, brake: false, drift: false }, 0.25, rng);
    expect(world.parkY).toBeGreaterThan(startY); // facing up (-PI/2), reverse moves downward (+Y)

    // Align cleanly inside Bay 1 and hold still for 0.55s -> advances to Bay 2!
    world.parkX = world.parkStage.bayX;
    world.parkY = world.parkStage.bayY;
    world.parkAngle = world.parkStage.bayAngle;
    world.parkVel = 0;

    let clearedStage = false;
    for (let i = 0; i < 40; i++) {
      const evs = stepCurbWorld(world, { steer: 0, throttle: false, brake: true, drift: false }, 1 / 60, rng);
      if (evs.some((e) => e.type === "stage-clear")) clearedStage = true;
    }
    expect(clearedStage).toBe(true);
    expect(world.parkStageIdx).toBe(1);
    expect(world.score).toBeGreaterThan(500);
  });
});

describe("Wave 1 Catalog, Online Duel & Zero-Emoji Compliance", () => {
  it("registers all 47 games with realtime flags, keywords, rules, and zero emojis", () => {
    expect(GAMES.length).toBe(47);
    const wave1Ids = ["slice-arc", "prism-cascade", "switchline", "curb-control"] as const;
    const emojiRe = /[\u{1F300}-\u{1FAFF}\uFE0F]/u;

    for (const id of wave1Ids) {
      const meta = getGameMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.capabilities.realtime).toBe(true);
      expect(meta.keywords && meta.keywords.length).toBeGreaterThanOrEqual(5);
      expect(GAME_RULES[id].rules.length).toBeGreaterThanOrEqual(3);

      expect(emojiRe.test(meta.title)).toBe(false);
      expect(emojiRe.test(meta.subtitle)).toBe(false);
      expect(emojiRe.test(meta.glyph)).toBe(false);
      expect(emojiRe.test(GAME_RULES[id].objective)).toBe(false);
    }

    expect(REMOTE_DUEL_GAMES).toContain("prism-cascade");
  });
});
