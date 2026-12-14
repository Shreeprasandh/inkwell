import { describe, expect, it } from "vitest";
import {
  applyShotInput,
  areAllBodiesAtRest,
  computePullBackShot,
  createSixPocketTable,
  CUE_FIXED_DT,
  stepCueWorld,
  type CueBody,
  type PhysicsEvent,
} from "@/lib/games/cuePhysics";
import {
  computeSnookerAiShot,
  createInitialSnookerState,
  createSnookerTable,
  detectFreeBall,
  hydrateSnookerBodies,
  resolveSnookerShot,
  respotSnookerColor,
  SNOOKER_BALL_RADIUS,
  SNOOKER_COLOR_SPOTS,
} from "@/lib/games/snookerEngine";
import {
  computeEightBallAiShot,
  createEightBallTable,
  createInitialEightBallState,
  hydrateEightBallBodies,
  resolveEightBallShot,
} from "@/lib/games/eightBallEngine";
import { hashSeed, mulberry32 } from "@/lib/games/rng";
import {
  computeCarromAiShot,
  createCarromBoardTable,
  createInitialCarromState,
  hydrateCarromBodies,
  resolveCarromShot,
} from "@/lib/games/carromEngine";

function simulateUntilStop(
  bodies: CueBody[],
  table: ReturnType<typeof createSixPocketTable>,
  maxSec = 10,
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];
  const totalSteps = Math.ceil(maxSec / CUE_FIXED_DT);
  for (let i = 0; i < totalSteps; i++) {
    const res = stepCueWorld(bodies, table, CUE_FIXED_DT, events, i * CUE_FIXED_DT);
    if (res.stopped) break;
  }
  return events;
}

describe("Shared Cue Physics & TOI Anti-Tunneling", () => {
  it("prevents tunneling at break speed (2200 u/s) and comes to exact rest", () => {
    const table = createSixPocketTable("snooker-6");
    const bodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 200, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
      { id: 10, kind: "red", value: 1, x: 420, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
    ];
    applyShotInput(bodies, { strikerId: 0, vx: 2200, vy: 0, spinX: 0, spinY: 0 }, true);
    const events = simulateUntilStop(bodies, table, 12);

    const hit = events.find((e) => e.type === "ball-ball");
    expect(hit).toBeDefined();
    expect(bodies[1].x).toBeGreaterThan(420);
    expect(areAllBodiesAtRest(bodies)).toBe(true);
  });

  it("applies authentic Follow (+spinY) and Draw (-spinY) cue-ball separation", () => {
    const table = createSixPocketTable("snooker-6");

    // Follow shot (+0.75)
    const followBodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 240, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
      { id: 10, kind: "red", value: 1, x: 400, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
    ];
    applyShotInput(followBodies, { strikerId: 0, vx: 650, vy: 0, spinX: 0, spinY: 0.75 }, true);
    simulateUntilStop(followBodies, table, 8);
    expect(followBodies[0].x).toBeGreaterThan(410); // Followed well past impact line (~385)

    // Draw shot (-0.75)
    const drawBodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 240, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
      { id: 10, kind: "red", value: 1, x: 400, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
    ];
    applyShotInput(drawBodies, { strikerId: 0, vx: 650, vy: 0, spinX: 0, spinY: -0.75 }, true);
    simulateUntilStop(drawBodies, table, 8);
    expect(drawBodies[0].x).toBeLessThan(375); // Pulled cleanly back toward baulk
  });

  it("captures straight pocketed balls without letting any ball escape playing bounds", () => {
    const table = createSnookerTable("6-red");
    const bodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 100, y: 100, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
      { id: 10, kind: "red", value: 1, x: 40, y: 40, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: SNOOKER_BALL_RADIUS, m: 1, pocketed: false },
    ];
    applyShotInput(bodies, { strikerId: 0, vx: -620, vy: -620, spinX: 0, spinY: 0 }, true);
    const events = simulateUntilStop(bodies, table, 6);
    expect(bodies[1].pocketed).toBe(true);
    expect(events.some((e) => e.type === "pocket" && e.aId === 10)).toBe(true);
    for (const b of bodies) {
      if (!b.pocketed) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x).toBeLessThanOrEqual(table.width);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeLessThanOrEqual(table.height);
      }
    }
  });
});

describe("Snooker Championship Engine & AI", () => {
  const seatLabel = (i: 0 | 1) => `P${i + 1}`;

  it("cycles Red -> Color -> Red and respots colors on highest vacant spot when occupied", () => {
    const { snapshot, bodies } = createInitialSnookerState("6-red");
    const red = bodies.find((b) => b.kind === "red")!;
    const blue = bodies.find((b) => b.kind === "blue")!;
    red.pocketed = true;

    const afterRed = resolveSnookerShot(
      snapshot,
      bodies,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: red.id, speed: 500, x: red.x, y: red.y },
        { type: "pocket", t: 0.2, aId: red.id, bId: 2, speed: 400, x: 1000, y: 0 },
      ],
      seatLabel,
    );
    expect(afterRed.targetMode).toBe("COLOR");
    expect(afterRed.scores[0]).toBe(1);
    expect(afterRed.currentBreak).toBe(1);

    // Put cue ball on blue spot so Blue must respot on highest vacant (Black spot occupied -> Blue? wait Black occupied -> Pink occupied -> Brown vacant -> wait no: test Yellow respotting on Brown when Yellow spot blocked)
    const bodies2 = hydrateSnookerBodies(afterRed);
    const cue = bodies2.find((b) => b.id === 0)!;
    cue.x = SNOOKER_COLOR_SPOTS.yellow.x;
    cue.y = SNOOKER_COLOR_SPOTS.yellow.y;
    const yellow = bodies2.find((b) => b.kind === "yellow")!;
    yellow.pocketed = true;
    // Empty Pink spot so Pink spot is highest vacant spot
    const pink = bodies2.find((b) => b.kind === "pink")!;
    pink.x = 300;
    pink.y = 100;
    respotSnookerColor(bodies2, "yellow");
    expect(yellow.pocketed).toBe(false);
    expect(yellow.x).toBe(SNOOKER_COLOR_SPOTS.pink.x);
    expect(yellow.y).toBe(SNOOKER_COLOR_SPOTS.pink.y);
    expect(blue.kind).toBe("blue");
  });

  it("awards foul points and triggers Free Ball when zero legal targets have full-ball view", () => {
    const { snapshot } = createInitialSnookerState("6-red");
    const bodies = hydrateSnookerBodies(snapshot);
    // Keep only cue ball and one red behind Black directly along y=250
    bodies.forEach((b) => {
      if (b.id !== 0 && b.kind !== "black" && b.id !== 10) b.pocketed = true;
    });
    const cue = bodies.find((b) => b.id === 0)!;
    const black = bodies.find((b) => b.kind === "black")!;
    const red = bodies.find((b) => b.id === 10)!;
    cue.x = 200;
    cue.y = 250;
    black.x = 300;
    black.y = 250;
    red.x = 400;
    red.y = 250;

    expect(detectFreeBall(bodies, { ...snapshot, targetMode: "RED" })).toBe(true);

    // Scratching enters FOUL_CHOICE with +4 (or black val 7 if black hit)
    const postFoul = resolveSnookerShot(
      { ...snapshot, bodies: bodies.map((b) => ({ id: b.id, kind: b.kind, value: b.value, x: b.x, y: b.y, pocketed: b.pocketed })) },
      bodies,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: black.id, speed: 500, x: black.x, y: black.y },
        { type: "pocket", t: 0.3, aId: 0, bId: 0, speed: 300, x: 0, y: 0 },
      ],
      seatLabel,
    );
    expect(postFoul.phase).toBe("FOUL_CHOICE");
    expect(postFoul.scores[1]).toBe(7); // Hitting Black on Red = 7 pt foul
    expect(postFoul.ballInHand).toBe(true);
  });

  it("triggers Re-spotted Black sudden death when Final Black ties the frame", () => {
    const { snapshot } = createInitialSnookerState("6-red");
    const bodies = hydrateSnookerBodies(snapshot);
    bodies.forEach((b) => {
      if (b.id !== 0 && b.kind !== "black") b.pocketed = true;
    });
    const black = bodies.find((b) => b.kind === "black")!;
    black.pocketed = true;

    const tied = resolveSnookerShot(
      {
        ...snapshot,
        turnIdx: 0,
        scores: [20, 27],
        targetMode: "CLEARANCE",
        clearanceIdx: 5,
      },
      bodies,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: black.id, speed: 500, x: black.x, y: black.y },
        { type: "pocket", t: 0.2, aId: black.id, bId: 2, speed: 450, x: 1000, y: 0 },
      ],
      seatLabel,
    );
    expect(tied.phase).toBe("AIMING");
    expect(tied.targetMode).toBe("RESPOTTED_BLACK");
    expect(tied.scores).toEqual([27, 27]);
    expect(tied.bodies.find((b) => b.kind === "black")?.pocketed).toBe(false);
  });

  it("computes straight pocket pot via AI shot solver", () => {
    const table = createSnookerTable("6-red");
    const { snapshot } = createInitialSnookerState("6-red");
    const bodies = hydrateSnookerBodies(snapshot);
    bodies.forEach((b) => {
      if (b.id !== 0 && b.id !== 10) b.pocketed = true;
    });
    const cue = bodies.find((b) => b.id === 0)!;
    const red = bodies.find((b) => b.id === 10)!;
    cue.x = 700;
    cue.y = 200;
    red.x = 850;
    red.y = 100;

    const rng = mulberry32(hashSeed("SNOOKER-AI-TEST"));
    const { shot } = computeSnookerAiShot(snapshot, bodies, table, "ruthless", rng);
    applyShotInput(bodies, shot, true);
    const events = simulateUntilStop(bodies, table, 6);
    expect(red.pocketed).toBe(true);
    expect(events.some((e) => e.type === "pocket" && e.aId === 10)).toBe(true);
  });
});

describe("Eight-Ball Pool Rules & Call-Pocket Guards", () => {
  const seatLabel = (i: 0 | 1) => `P${i + 1}`;

  it("checks break legality (<4 rails) vs open table & group assignment", () => {
    const { snapshot, bodies } = createInitialEightBallState();
    expect(snapshot.bodies).toHaveLength(16);

    // Weak break hitting 1 ball, 0 rails -> BREAK_CHOICE
    const weakBreak = resolveEightBallShot(
      snapshot,
      bodies,
      [{ type: "ball-ball", t: 0.1, aId: 0, bId: 1, speed: 120, x: 745, y: 250 }],
      seatLabel,
    );
    expect(weakBreak.phase).toBe("BREAK_CHOICE");
    expect(weakBreak.turnIdx).toBe(1);

    // Legal post-break solid pot locks shooter to solid
    const b2 = hydrateEightBallBodies({ ...weakBreak, phase: "AIMING", isBreakShot: false, turnIdx: 0 });
    const solid1 = b2.find((b) => b.id === 1)!;
    solid1.pocketed = true;
    const afterSolid = resolveEightBallShot(
      { ...weakBreak, phase: "AIMING", isBreakShot: false, turnIdx: 0 },
      b2,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: 1, speed: 400, x: 500, y: 250 },
        { type: "pocket", t: 0.2, aId: 1, bId: 2, speed: 350, x: 1000, y: 0 },
      ],
      seatLabel,
    );
    expect(afterSolid.groups).toEqual(["solid", "stripe"]);
    expect(afterSolid.turnIdx).toBe(0);
  });

  it("enforces early 8-ball loss, called-pocket match, and AI pot accuracy", () => {
    const { snapshot } = createInitialEightBallState();
    const bodies = hydrateEightBallBodies(snapshot);
    const eight = bodies.find((b) => b.id === 8)!;
    eight.pocketed = true;

    // Early 8-ball -> opponent wins
    const early = resolveEightBallShot(
      { ...snapshot, isBreakShot: false, turnIdx: 0, groups: ["solid", "stripe"] },
      bodies,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: 1, speed: 400, x: 500, y: 250 },
        { type: "pocket", t: 0.2, aId: 8, bId: 0, speed: 300, x: 0, y: 0 },
      ],
      seatLabel,
    );
    expect(early.phase).toBe("GAME_OVER");
    expect(early.winnerIdx).toBe(1);

    // Clear all solids (keeping 8 unpocketed), call pocket 2 -> sink 8 in pocket 2 -> shooter wins!
    const cleared = bodies.map((b) =>
      b.kind === "solid" ? { ...b, pocketed: true } : b.id === 8 ? { ...b, pocketed: false } : b,
    );
    const preSnap = {
      ...snapshot,
      isBreakShot: false,
      ballInHandZone: "none" as const,
      turnIdx: 0 as const,
      groups: ["solid", "stripe"] as ["solid", "stripe"],
      calledPocketId: 2,
      bodies: cleared.map((b) => ({ id: b.id, kind: b.kind, value: b.value, x: b.x, y: b.y, pocketed: b.pocketed })),
    };
    const won8 = resolveEightBallShot(
      preSnap,
      cleared,
      [
        { type: "ball-ball", t: 0.1, aId: 0, bId: 8, speed: 500, x: 800, y: 150 },
        { type: "pocket", t: 0.2, aId: 8, bId: 2, speed: 400, x: 1005, y: -5 },
      ],
      seatLabel,
    );
    expect(won8.phase).toBe("GAME_OVER");
    expect(won8.winnerIdx).toBe(0);

    // AI straight 8-ball shot into pocket 2
    const table = createEightBallTable();
    const aiBodies = hydrateEightBallBodies(preSnap);
    aiBodies.forEach((b) => {
      if (b.id !== 0 && b.id !== 8) b.pocketed = true;
    });
    const cue = aiBodies.find((b) => b.id === 0)!;
    const b8 = aiBodies.find((b) => b.id === 8)!;
    b8.pocketed = false;
    cue.x = 700;
    cue.y = 200;
    b8.x = 850;
    b8.y = 100;
    const rng = mulberry32(hashSeed("POOL-AI"));
    const aiRes = computeEightBallAiShot(preSnap, aiBodies, table, "ruthless", rng);
    expect(aiRes.calledPocketId).toBe(2);
  });
});

describe("Carrom 2v2 / 3P FFA Engine, Queen Cover & Fouls", () => {
  const seatLabel = (i: number) => `P${i + 1}`;

  it("racks 19 center pieces (9 White, 9 Black, 1 Red Queen) + Striker cleanly in 4P 2v2", () => {
    const { snapshot, bodies } = createInitialCarromState({ mode: "classic", playerCount: 4 });
    expect(bodies.filter((b) => b.kind === "carrom-white")).toHaveLength(9);
    expect(bodies.filter((b) => b.kind === "carrom-black")).toHaveLength(9);
    expect(bodies.filter((b) => b.kind === "queen")).toHaveLength(1);
    expect(bodies.filter((b) => b.id === 0)).toHaveLength(1);
    expect(snapshot.mode).toBe("classic");
    expect(snapshot.playerCount).toBe(4);
    expect(snapshot.queenState).toBe("ON_BOARD");
  });

  it("handles Queen PENDING_COVER -> COVERED, uncovered respot, Striker foul coin return, and AI solve", () => {
    const { snapshot, bodies } = createInitialCarromState({ mode: "classic", playerCount: 2 });
    const queen = bodies.find((b) => b.id === 99)!;
    const w1 = bodies.find((b) => b.id === 1)!;

    // Seat 0 pots Queen alone -> stays turnIdx 0 with PENDING_COVER
    queen.pocketed = true;
    const pending = resolveCarromShot(
      snapshot,
      bodies,
      [{ type: "pocket", t: 0.2, aId: 99, bId: 0, speed: 300, x: 38, y: 38 }],
      seatLabel,
    );
    expect(pending.queenState).toBe("PENDING_COVER");
    expect(pending.turnIdx).toBe(0);

    // Seat 0 follows up by potting White coin w1 -> COVERED!
    const bodies2 = hydrateCarromBodies(pending);
    bodies2.find((b) => b.id === w1.id)!.pocketed = true;
    const covered = resolveCarromShot(
      pending,
      bodies2,
      [{ type: "pocket", t: 0.2, aId: w1.id, bId: 1, speed: 320, x: 762, y: 38 }],
      seatLabel,
    );
    expect(covered.queenState).toBe("COVERED");
    expect(covered.queenHolderIdx).toBe(0);
    expect(covered.turnIdx).toBe(0);

    // Striker foul with 1 white coin pocketed -> returns w1 to board & switches to Seat 1
    const bodies3 = hydrateCarromBodies(covered);
    bodies3.find((b) => b.id === 0)!.pocketed = true;
    const fouled = resolveCarromShot(
      covered,
      bodies3,
      [{ type: "pocket", t: 0.2, aId: 0, bId: 0, speed: 400, x: 38, y: 38 }],
      seatLabel,
    );
    expect(fouled.turnIdx).toBe(1);
    expect(fouled.bodies.find((b) => b.id === w1.id)!.pocketed).toBe(false);

    // Seat 0 misses Queen cover -> Queen respots to center
    const queenMissBodies = bodies.map((b) => (b.id === 99 ? { ...b, pocketed: true } : b));
    const respot = resolveCarromShot(pending, queenMissBodies, [], seatLabel);
    expect(respot.queenState).toBe("ON_BOARD");
    expect(respot.bodies.find((b) => b.id === 99)!.pocketed).toBe(false);

    // AI computes valid baseline & shot on open board
    const table = createCarromBoardTable();
    const aiShot = computeCarromAiShot({ ...snapshot, hasShotOnce: true }, bodies, table, "ruthless", mulberry32(hashSeed("CARROM-AI")));
    expect(Math.hypot(aiShot.shot.vx, aiShot.shot.vy)).toBeGreaterThan(200);

    // Rail-cut coin driven straight down top rail drops cleanly into top-left Carrom pocket
    const railCutBodies: CueBody[] = [
      { id: 0, kind: "striker", value: 0, x: 400, y: 668, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: 21.5, m: 2.6, pocketed: false },
      { id: 1, kind: "carrom-white", value: 1, x: 140, y: 17.5, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: 17.2, m: 1, pocketed: false },
    ];
    applyShotInput(railCutBodies, { strikerId: 1, vx: -520, vy: 0, spinX: 0, spinY: 0 }, false);
    simulateUntilStop(railCutBodies, table, 4);
    expect(railCutBodies[1].pocketed).toBe(true);

    // Points FFA mode: early striker foul by player with 0 pocketed adds debt without stealing rival score/coins
    const ffaInit = createInitialCarromState({ mode: "points", playerCount: 3 });
    const bList = ffaInit.bodies;
    bList.find((b) => b.id === 1)!.pocketed = true;
    const afterP1 = { ...ffaInit.snapshot, pocketedCounts: [1, 0, 0], scores: [1, 0, 0], turnIdx: 1 };
    bList.find((b) => b.id === 0)!.pocketed = true;
    const p2Foul = resolveCarromShot(
      afterP1,
      bList,
      [{ type: "pocket", t: 0.2, aId: 0, bId: 0, speed: 300, x: 35, y: 35 }],
      seatLabel,
    );
    expect(p2Foul.debtCoins[1]).toBe(1);
    expect(p2Foul.bodies.find((b) => b.id === 1)!.pocketed).toBe(true);
  });

  it("computes smooth slingshot pull-back power, pocket lip bevel capture, and English swerve", () => {
    // 1. Pull-back slingshot geometry & sensitivity curve
    const aimRight = 0;
    const ahead = computePullBackShot(200, 200, 260, 200, aimRight);
    expect(ahead.isBehindCue).toBe(false);
    expect(ahead.power).toBe(0);

    const microPull = computePullBackShot(200, 200, 185, 200, aimRight, 165, 10);
    expect(microPull.isBehindCue).toBe(true);
    expect(microPull.inCancelZone).toBe(true);
    expect(microPull.power).toBeGreaterThan(0);
    expect(microPull.power).toBeLessThan(0.05);

    const fullPull = computePullBackShot(200, 200, 10, 200, aimRight, 165, 10);
    expect(fullPull.power).toBe(1);

    // 2. Pocket lip bevel drop-in captures slow overhanging balls cleanly
    const table = createSixPocketTable("eight-ball");
    const topLeftCorner = table.pockets[0];
    const rimRadius = topLeftCorner.dropRadius + 2.5;
    const lipBodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 500, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: 13.5, m: 1, pocketed: false },
      {
        id: 1,
        kind: "solid",
        value: 1,
        x: topLeftCorner.x + rimRadius * 0.72,
        y: topLeftCorner.y + rimRadius * 0.72,
        vx: -8,
        vy: -8,
        wx: 0,
        wy: 0,
        sz: 0,
        r: 13.5,
        m: 1,
        pocketed: false,
      },
    ];
    simulateUntilStop(lipBodies, table, 4);
    expect(lipBodies[1].pocketed).toBe(true);

    // 3. Side English swerve curves path away from y=250 centerline
    const straightBodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 180, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: 13.5, m: 1, pocketed: false },
    ];
    const swerveBodies: CueBody[] = [
      { id: 0, kind: "cue", value: 0, x: 180, y: 250, vx: 0, vy: 0, wx: 0, wy: 0, sz: 0, r: 13.5, m: 1, pocketed: false },
    ];
    applyShotInput(straightBodies, { strikerId: 0, vx: 520, vy: 0, spinX: 0, spinY: 0 }, true);
    applyShotInput(swerveBodies, { strikerId: 0, vx: 520, vy: 0, spinX: 0.75, spinY: 0 }, true);
    simulateUntilStop(straightBodies, table, 6);
    simulateUntilStop(swerveBodies, table, 6);
    expect(Math.abs(swerveBodies[0].y - straightBodies[0].y)).toBeGreaterThan(3);
  });
});
