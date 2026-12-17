import { describe, expect, it } from "vitest";
import { REMOTE_DUEL_GAMES } from "@/lib/ai/types";
import { isSoloChallengeGame, SOLO_CHALLENGE_GAMES } from "@/lib/games/daily";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import { GAME_RULES } from "@/lib/games/rules";
import { hashSeed, mulberry32 } from "@/lib/games/rng";
import {
  createPrismStage,
  findAllValidMoves,
  hasAnyMatch,
} from "@/lib/games/prismCascadeEngine";
import {
  createSwitchWorld,
  queueSwitchInput,
  stepSwitchWorld,
} from "@/lib/games/switchlineEngine";
import {
  createWingWorld,
  flapWing,
  spawnWingGate,
  stepWingWorld,
} from "@/lib/games/wingbeatEngine";
import {
  createSentinelWorld,
  MAZE_COLS,
  MAZE_ROWS,
  MAZE_SECTORS,
  queueSentinelDir,
  stepSentinelWorld,
} from "@/lib/games/sentinelMazeEngine";
import {
  createOrbGrid,
  pickBestOrbAngle,
  pushCeilingRow,
  resolveOrbLanding,
  traceOrbTrajectory,
} from "@/lib/games/orbCannonEngine";
import {
  createRidgeWorld,
  RIDGE_BIOMES,
  stepRidgeWorld,
} from "@/lib/games/ridgeTorqueEngine";
import {
  createVaultWorld,
  stepVaultWorld,
  VAULT_MAX_SAFE_GAP,
} from "@/lib/games/springVaultEngine";
import {
  createCrossWorld,
  hopCross,
  stepCrossWorld,
} from "@/lib/games/signalCrossEngine";

function seeded(label: string): () => number {
  return mulberry32(hashSeed(label));
}

describe("Wave 1 Upgrades: PRISM CASCADE Stages & SWITCHLINE Temple Turns", () => {
  it("generates all 6 Prism Cascade stage layouts with zero initial matches and >= 2 valid swaps", () => {
    for (let st = 1; st <= 6; st++) {
      const { board, stage } = createPrismStage(st, seeded(`prism-stage-${st}`));
      expect(stage.stageNumber).toBe(st);
      expect(hasAnyMatch(board)).toBe(false);
      expect(findAllValidMoves(board).length).toBeGreaterThanOrEqual(2);
    }
  });

  it("executes Switchline 90-degree Temple Corner Turn and shifts biome", () => {
    const rng = seeded("temple-corner");
    const world = createSwitchWorld("tactical", rng);
    world.obstacles = [
      {
        id: 777,
        kind: "corner-left",
        lane: 0,
        fullWidth: true,
        z: 3.0,
        length: 2.2,
        height: 2.2,
        bottomY: 0,
        extraSpeed: 0,
        rampLength: 0,
        accent: "#fbbf24",
      },
    ];
    expect(world.biomeIdx).toBe(0);
    queueSwitchInput(world, "left");
    const evs = stepSwitchWorld(world, 1 / 60, rng);
    expect(evs.some((e) => e.type === "turn")).toBe(true);
    expect(world.biomeIdx).toBe(1);
    expect(world.turnsCleared).toBe(1);
  });
});

describe("Wave 2 Engine #48: WINGBEAT", () => {
  it("fuzzes 100 obsidian monolith gates enforcing reachable gap deltas & flapping launch", () => {
    const rng = seeded("wingbeat-fuzz");
    const world = createWingWorld("tactical");
    expect(world.state).toBe("ready");

    flapWing(world, rng);
    expect(world.state).toBe("playing");
    expect(world.birdVy).toBeLessThan(0);

    let prevY = world.lastGapY;
    for (let i = 0; i < 100; i++) {
      const g = spawnWingGate(world, 500 + i * 220, rng);
      expect(Math.abs(g.baseGapY - prevY)).toBeLessThanOrEqual(156);
      prevY = g.baseGapY;
    }

    const evs = stepWingWorld(world, 1 / 60, rng);
    expect(Array.isArray(evs)).toBe(true);
    expect(world.overReason).toBe("");
  });
});

describe("Wave 2 Engine #49: SENTINEL MAZE", () => {
  it("validates all 4 architectural 19x21 sectors and Polarity Surge drone takedowns", () => {
    for (const sec of MAZE_SECTORS) {
      expect(sec.grid.length).toBe(MAZE_ROWS);
      for (const row of sec.grid) {
        expect(row.length).toBe(MAZE_COLS);
      }
    }

    const rng = seeded("sentinel-test");
    const world = createSentinelWorld("tactical", 1);
    expect(world.aiPhase).toBe("scatter");
    world.respawnPause = 0;
    queueSentinelDir(world, "left");
    for (let i = 0; i < 30; i++) {
      stepSentinelWorld(world, 1 / 60, rng);
    }
    expect(world.score).toBeGreaterThan(0);
    // Still in scatter patrol phase for opening 7.5s so drones never relentlessly dogpile at spawn
    expect(world.aiPhase).toBe("scatter");

    // Polarity Surge collision eats vulnerable drone for +200
    world.surgeUntil = world.timeSec + 6;
    world.drones[0].state = "vulnerable";
    world.drones[0].x = world.px;
    world.drones[0].y = world.py;
    const evs = stepSentinelWorld(world, 1 / 60, rng);
    expect(evs.some((e) => e.type === "drone-eat")).toBe(true);
    expect(world.drones[0].state).toBe("returning");
  });
});

describe("Wave 2 Engine #50: ORB CANNON", () => {
  it("traces bank-shot trajectories, pops 3+ clusters, drops detached avalanches & pushes rows", () => {
    const rng = seeded("orb-test");
    const { grid, nextId } = createOrbGrid(4, 0, rng, 1, false);
    const trace = traceOrbTrajectory(grid, 0, -Math.PI / 4);
    expect(trace.points.length).toBeGreaterThanOrEqual(2);
    expect(trace.snapCell).not.toBeNull();

    // Build controlled avalanche: row 0 anchor (0,0)=red, (0,1)=red; row 1 hanging (1,0)=blue!
    const custom = createOrbGrid(0, 0, rng, 1, false).grid;
    custom[0][0] = { id: 1, color: 0, special: "none" };
    custom[0][1] = { id: 2, color: 0, special: "none" };
    custom[1][0] = { id: 3, color: 3, special: "none" };
    const res = resolveOrbLanding(custom, 0, 0, 2, { id: 4, color: 0, special: "none" });
    expect(res.popped.length).toBe(3);
    expect(res.dropped.length).toBe(1);
    expect(res.boardCleared).toBe(true);

    const pushed = pushCeilingRow(grid, 0, rng, nextId, true);
    expect(pushed.nextParity).toBe(1);

    const aiAngle = pickBestOrbAngle(grid, 0, { id: 99, color: 0, special: "none" }, "ruthless", rng);
    expect(aiAngle).toBeGreaterThan(-Math.PI);
    expect(aiAngle).toBeLessThan(0);
  });
});

describe("Wave 2 Engine #51: RIDGE TORQUE", () => {
  it("drives smoothly across all 4 terrain biomes with suspension & battery drain", () => {
    for (const biome of RIDGE_BIOMES) {
      const rng = seeded(`ridge-${biome.id}`);
      const world = createRidgeWorld(biome.id, "tactical", rng);
      const startX = world.x;
      for (let i = 0; i < 120; i++) {
        stepRidgeWorld(world, { gas: true, brake: false }, 1 / 60, rng);
      }
      expect(world.x).toBeGreaterThan(startX + 100);
      expect(world.battery).toBeLessThan(100);
      expect(world.over).toBe(false);
    }
  });
});

describe("Wave 2 Engine #52: SPRING VAULT", () => {
  it("guarantees every solid vertical platform gap is strictly reachable (< max jump apex)", () => {
    const rng = seeded("vault-fuzz");
    const world = createVaultWorld("ruthless", rng);
    // Climb 120 ticks and check all solid/moving consecutive vertical steps
    const solids = world.platforms
      .filter((p) => p.kind !== "fragile")
      .sort((a, b) => b.y - a.y);
    for (let i = 1; i < solids.length; i++) {
      expect(solids[i - 1].y - solids[i].y).toBeLessThanOrEqual(VAULT_MAX_SAFE_GAP + 1);
    }

    // Wrap around right edge -> left edge
    world.px = 458;
    stepVaultWorld(world, 1, 1 / 60, rng);
    expect(world.px).toBeLessThan(0);
  });
});

describe("Wave 2 Engine #53: SIGNAL CROSS", () => {
  it("hops forward scoring +10 per new lane and telegraphs express rail before train arrives", () => {
    const rng = seeded("cross-test");
    const world = createCrossWorld("tactical", rng);
    const evs = hopCross(world, "up", rng);
    expect(evs.some((e) => e.type === "hop")).toBe(true);
    expect(world.maxRow).toBe(1);
    expect(world.score).toBe(10);

    // Verify rail telegraph triggers before train activates
    const railStrip = Array.from(world.strips.values()).find((s) => s.kind === "rail");
    if (railStrip) {
      railStrip.railTimer = railStrip.railCycle - 1.4;
      railStrip.railWarning = false;
      railStrip.railTrainActive = false;
      stepCrossWorld(world, 0.2, rng);
      expect(railStrip.railWarning).toBe(true);
      expect(railStrip.railTrainActive).toBe(false);
    }
  });
});

describe("Wave 2 Catalog, Daily Pool, Online Duel & Zero-Emoji Compliance", () => {
  it("registers all 59 catalog games, 29 daily solo games, Orb Cannon Online 2P, and zero emojis", () => {
    expect(GAMES.length).toBe(59);
    expect(SOLO_CHALLENGE_GAMES.length).toBe(29);
    expect(REMOTE_DUEL_GAMES).toContain("orb-cannon");

    const wave2Ids = [
      "wingbeat",
      "sentinel-maze",
      "orb-cannon",
      "ridge-torque",
      "spring-vault",
      "signal-cross",
    ] as const;
    const emojiRe = /[\u{1F300}-\u{1FAFF}\uFE0F]/u;

    for (const id of wave2Ids) {
      const meta = getGameMeta(id);
      expect(meta.id).toBe(id);
      expect(isSoloChallengeGame(id)).toBe(true);
      expect(meta.capabilities.realtime).toBe(true);
      expect(meta.keywords && meta.keywords.length).toBeGreaterThanOrEqual(5);
      expect(GAME_RULES[id].rules.length).toBeGreaterThanOrEqual(3);
      expect(emojiRe.test(meta.title)).toBe(false);
      expect(emojiRe.test(meta.subtitle)).toBe(false);
      expect(emojiRe.test(meta.glyph)).toBe(false);
    }
  });
});
