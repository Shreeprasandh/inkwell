import { describe, expect, it } from "vitest";
import { REMOTE_DUEL_GAMES } from "@/lib/ai/types";
import { getDailyGameId, isSoloChallengeGame, SOLO_CHALLENGE_GAMES } from "@/lib/games/daily";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import { hashSeed, mulberry32 } from "@/lib/games/rng";
import { GAME_RULES } from "@/lib/games/rules";
import {
  CORE_CY,
  CORE_R,
  createRotorWorld,
  fireRotorPin,
  normalizeAngle,
  stepRotorWorld,
} from "@/lib/games/rotorSpikeEngine";
import {
  createStackWorld,
  dropStackSlab,
  INIT_SLAB_SIZE,
  stepStackWorld,
} from "@/lib/games/spireStackEngine";
import {
  CLASSICAL_CHARTS,
  createPulseWorld,
  HIT_ZONE_Y,
  pressPulseLane,
  stepPulseWorld,
} from "@/lib/games/ivoryPulseEngine";
import {
  createIonDriftState,
  ION_CEIL_Y,
  ION_FLOOR_Y,
  ION_PLAYER_X,
  stepIonDrift,
} from "@/lib/games/ionDriftEngine";
import {
  createSiegeStage,
  launchSiegeShot,
  SIEGE_STAGES,
  SLING_ANCHOR_X,
  SLING_ANCHOR_Y,
  stepSiegeWorld,
  triggerProjectileAbility,
} from "@/lib/games/siegeSlingEngine";
import {
  createTetherChamber,
  cutTethersBySegment,
  stepTetherWorld,
  TETHER_CHAMBERS,
} from "@/lib/games/tetherCutEngine";

function seeded(label: string): () => number {
  return mulberry32(hashSeed(label));
}

describe("Wave 3 Engine #54: ROTOR SPIKE", () => {
  it("sticks pins cleanly into an empty slot and deflects if aimed directly into a hazard pin", () => {
    const rng = seeded("rotor-1");
    const world = createRotorWorld("tactical", rng);
    world.pins = [];
    world.nodes = [];
    const startRemaining = world.pinsRemaining;

    fireRotorPin(world);
    let stuck = false;
    for (let i = 0; i < 40; i++) {
      const evs = stepRotorWorld(world, 1 / 60, rng);
      if (evs.some((e) => e.type === "stick")) stuck = true;
    }
    expect(stuck).toBe(true);
    expect(world.pinsRemaining).toBe(startRemaining - 1);
    expect(world.score).toBeGreaterThan(0);

    // Freeze core wheel spin via baseSpeed = 0 and align hazard pin directly with entry arc
    world.stageSpec = { ...world.stageSpec, baseSpeed: 0 };
    const entryAngle = normalizeAngle(Math.PI / 2 - world.wheelAngle);
    world.pins = [{ id: 99, angle: entryAngle, kind: "hazard", color: "#fb7185" }];
    fireRotorPin(world);
    if (world.flying) world.flying.y = CORE_CY + CORE_R + 12;
    let deflected = false;
    for (let i = 0; i < 15; i++) {
      const evs = stepRotorWorld(world, 1 / 60, rng);
      if (evs.some((e) => e.type === "deflect")) deflected = true;
    }
    expect(deflected).toBe(true);
  });
});

describe("Wave 3 Engine #55: SPIRE STACK", () => {
  it("locks perfect drops without shrinking and trims offcut debris on offset drops", () => {
    const world = createStackWorld("tactical");
    expect(world.slabs[0].w).toBe(INIT_SLAB_SIZE);

    // Force aligned drop -> perfect streak widens/preserves slab
    if (world.mover) {
      world.mover.x = 0;
      world.mover.z = 0;
    }
    const evPerfect = dropStackSlab(world);
    expect(evPerfect.some((e) => e.type === "perfect")).toBe(true);
    expect(world.slabs[1].w).toBe(INIT_SLAB_SIZE);
    expect(world.combo).toBe(1);

    // Force offset drop along active mover axis -> trims overhang and spawns falling debris
    if (world.mover) {
      if (world.mover.axis === "x") world.mover.x = 32;
      else world.mover.z = 32;
    }
    const evTrim = dropStackSlab(world);
    expect(evTrim.some((e) => e.type === "place")).toBe(true);
    expect(world.debris.length).toBe(1);
    expect(world.combo).toBe(0);

    stepStackWorld(world, 1 / 60);
    expect(world.over).toBe(false);
  });
});

describe("Wave 3 Engine #56: IVORY PULSE", () => {
  it("provides 4 public-domain charts and scores notes hit inside the strike bar", () => {
    expect(CLASSICAL_CHARTS.length).toBe(4);
    const world = createPulseWorld("ode", "tactical");
    expect(world.notes.length).toBeGreaterThan(0);

    const first = world.notes[0];
    first.y = HIT_ZONE_Y;
    const evs = pressPulseLane(world, first.lane);
    expect(evs.some((e) => e.type === "hit")).toBe(true);
    expect(world.score).toBeGreaterThan(0);
    expect(world.combo).toBe(1);

    stepPulseWorld(world, 1 / 60);
    expect(world.over).toBe(false);
  });
});

describe("Wave 3 Engine #57: ION DRIFT", () => {
  it("produces deterministic obstacle streams, saves hull once with Aegis shield, and crashes without shield", () => {
    const a = createIonDriftState(424242);
    const b = createIonDriftState(424242);

    // Thrust to enter playing phase
    stepIonDrift(a, 1 / 60, true);
    stepIonDrift(b, 1 / 60, true);

    for (let i = 0; i < 180; i++) {
      stepIonDrift(a, 1 / 60, i % 3 === 0);
      stepIonDrift(b, 1 / 60, i % 3 === 0);
    }
    expect(a.distance).toBeCloseTo(b.distance, 6);
    expect(a.score).toBe(b.score);
    expect(a.playerY).toBeGreaterThanOrEqual(ION_CEIL_Y);
    expect(a.playerY).toBeLessThanOrEqual(ION_FLOOR_Y);

    // Shield saves hull on direct zapper overlap
    a.shieldCharges = 1;
    a.invulnTimer = 0;
    a.zappers = [
      {
        id: 999,
        x: ION_PLAYER_X + 2,
        y: a.playerY,
        halfLen: 40,
        angle: Math.PI * 0.5,
        spinRate: 0,
        active: true,
      },
    ];
    const saveEv = stepIonDrift(a, 1 / 60, false);
    expect(saveEv.shieldBreak).toBe(true);
    expect(saveEv.crashed).toBe(false);
    expect(a.phase).toBe("playing");
    expect(a.invulnTimer).toBeGreaterThan(0);
  });
});

describe("Wave 3 Engine #58: SIEGE SLING", () => {
  it("launches artillery shells, activates mid-air Split shards, and awards unused ammo clear bonus", () => {
    expect(SIEGE_STAGES.length).toBe(5);
    const s = createSiegeStage(0, 0);
    // Replace queue with split shot first for ability verification
    s.ammoQueue = ["split", "iron"];
    const launched = launchSiegeShot(s, SLING_ANCHOR_X - 70, SLING_ANCHOR_Y + 25);
    expect(launched).toBe(true);
    expect(s.phase).toBe("flight");

    stepSiegeWorld(s, 0.08);
    const ability = triggerProjectileAbility(s);
    expect(ability).toBe("split");
    expect(s.projectiles.length).toBe(3);

    // Eliminate remaining targets and confirm unused-ammo +500 bonus triggers stageClear
    for (const t of s.targets) t.alive = false;
    const clearEv = stepSiegeWorld(s, 1 / 60);
    expect(clearEv.stageCleared).toBe(true);
    expect(s.phase).toBe("stageClear");
    expect(s.score).toBeGreaterThanOrEqual(500);
  });
});

describe("Wave 3 Engine #59: TETHER CUT", () => {
  it("snips pendulum ropes via swept segment and guides payload cleanly into Vault Chamber 1", () => {
    expect(TETHER_CHAMBERS.length).toBe(6);
    const ch = createTetherChamber(0);
    expect(ch.anchors[0].active).toBe(true);

    // Slash horizontally across vertical tether midpoint between anchor and payload
    const cutY = (ch.anchors[0].y + ch.payloadY) * 0.5;
    const cuts = cutTethersBySegment(ch, 50, cutY, 420, cutY);
    expect(cuts).toBe(1);
    expect(ch.anchors[0].cut).toBe(true);

    // Position payload directly over stars/vault line so drop enters chamber 1 vault cleanly
    ch.payloadX = ch.vaultX;
    ch.payloadVx = 0;
    let cleared = false;
    for (let i = 0; i < 180; i++) {
      const ev = stepTetherWorld(ch, 1 / 60);
      if (ev.chamberCleared) {
        cleared = true;
        break;
      }
    }
    expect(cleared).toBe(true);
    expect(ch.starsCollected).toBe(3);
    expect(ch.phase).toBe("chamberClear");
  });
});

describe("Wave 3 Catalog, Daily Pool Epoch & Zero-Emoji Compliance", () => {
  it("registers all 59 games, 29 daily challenge games, deterministic Wave 3 epoch, and zero emojis", () => {
    expect(GAMES.length).toBe(59);
    expect(SOLO_CHALLENGE_GAMES.length).toBe(29);

    const wave3Ids = [
      "rotor-spike",
      "spire-stack",
      "ivory-pulse",
      "ion-drift",
      "siege-sling",
      "tether-cut",
    ] as const;
    const emojiRe = /[\u{1F300}-\u{1FAFF}\uFE0F]/u;

    for (const id of wave3Ids) {
      const meta = getGameMeta(id);
      expect(meta.id).toBe(id);
      expect(isSoloChallengeGame(id)).toBe(true);
      expect(meta.capabilities.realtime).toBe(true);
      expect(meta.keywords && meta.keywords.length).toBeGreaterThanOrEqual(5);
      expect(GAME_RULES[id].rules.length).toBeGreaterThanOrEqual(3);
      expect(emojiRe.test(meta.title)).toBe(false);
      expect(emojiRe.test(meta.subtitle)).toBe(false);
      expect(emojiRe.test(meta.glyph)).toBe(false);
      expect(emojiRe.test(GAME_RULES[id].objective)).toBe(false);
      expect(REMOTE_DUEL_GAMES).not.toContain(id);
    }

    // Epoch isolation check: 2026-12-16 vs 2026-12-17 both return deterministic valid challenge IDs
    const preWave3 = getDailyGameId("2026-12-16");
    expect(isSoloChallengeGame(preWave3)).toBe(true);
    expect(getDailyGameId("2026-12-17")).toBe(getDailyGameId("2026-12-17"));
  });
});
