import { describe, expect, it } from "vitest";
import {
  applyShotInput,
  areAllBodiesAtRest,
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
import { hashSeed, mulberry32 } from "@/lib/games/rng";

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
