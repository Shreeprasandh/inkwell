/**
 * Pure deterministic 4-Lane Classical Polyphonic Rhythm Engine for IVORY PULSE.
 * 100% Public-Domain compositions (Beethoven, Bach, Mozart, Pachelbel). Zero copyright risk.
 */
import type { Difficulty } from "@/lib/ai/types";

export const PULSE_W = 440;
export const PULSE_H = 620;
export const PULSE_LANES = 4;
export const LANE_W = PULSE_W / PULSE_LANES; // 110px
export const HIT_ZONE_Y = 518;
export const TILE_H = 104;

export type PulseSongId = "ode" | "elise" | "canon" | "turkish";

export interface NoteSpec {
  lane: 0 | 1 | 2 | 3;
  midi: number;
  beats: number;
}

export interface SongMovement {
  id: PulseSongId;
  title: string;
  composer: string;
  baseBpm: number;
  notes: readonly NoteSpec[];
}

export const CLASSICAL_CHARTS: readonly SongMovement[] = [
  {
    id: "ode",
    title: "ODE TO JOY",
    composer: "Beethoven (1824 · PD)",
    baseBpm: 122,
    notes: [
      { lane: 1, midi: 64, beats: 1 }, { lane: 1, midi: 64, beats: 1 },
      { lane: 2, midi: 65, beats: 1 }, { lane: 3, midi: 67, beats: 1 },
      { lane: 3, midi: 67, beats: 1 }, { lane: 2, midi: 65, beats: 1 },
      { lane: 1, midi: 64, beats: 1 }, { lane: 0, midi: 62, beats: 1 },
      { lane: 0, midi: 60, beats: 1 }, { lane: 0, midi: 60, beats: 1 },
      { lane: 1, midi: 62, beats: 1 }, { lane: 2, midi: 64, beats: 1 },
      { lane: 2, midi: 64, beats: 1.5 }, { lane: 1, midi: 62, beats: 0.5 },
      { lane: 1, midi: 62, beats: 2 },
      { lane: 1, midi: 64, beats: 1 }, { lane: 1, midi: 64, beats: 1 },
      { lane: 2, midi: 65, beats: 1 }, { lane: 3, midi: 67, beats: 1 },
      { lane: 3, midi: 67, beats: 1 }, { lane: 2, midi: 65, beats: 1 },
      { lane: 1, midi: 64, beats: 1 }, { lane: 0, midi: 62, beats: 1 },
      { lane: 0, midi: 60, beats: 1 }, { lane: 0, midi: 60, beats: 1 },
      { lane: 1, midi: 62, beats: 1 }, { lane: 2, midi: 64, beats: 1 },
      { lane: 1, midi: 62, beats: 1.5 }, { lane: 0, midi: 60, beats: 0.5 },
      { lane: 0, midi: 60, beats: 2 },
    ],
  },
  {
    id: "elise",
    title: "FUR ELISE",
    composer: "Beethoven (1810 · PD)",
    baseBpm: 136,
    notes: [
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 2, midi: 75, beats: 0.75 },
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 2, midi: 75, beats: 0.75 },
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 1, midi: 71, beats: 0.75 },
      { lane: 2, midi: 74, beats: 0.75 }, { lane: 1, midi: 72, beats: 0.75 },
      { lane: 0, midi: 69, beats: 1.5 },
      { lane: 0, midi: 60, beats: 0.75 }, { lane: 1, midi: 64, beats: 0.75 },
      { lane: 2, midi: 69, beats: 0.75 }, { lane: 3, midi: 71, beats: 1.5 },
      { lane: 0, midi: 64, beats: 0.75 }, { lane: 1, midi: 68, beats: 0.75 },
      { lane: 2, midi: 71, beats: 0.75 }, { lane: 3, midi: 72, beats: 1.5 },
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 2, midi: 75, beats: 0.75 },
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 2, midi: 75, beats: 0.75 },
      { lane: 3, midi: 76, beats: 0.75 }, { lane: 1, midi: 71, beats: 0.75 },
      { lane: 2, midi: 74, beats: 0.75 }, { lane: 1, midi: 72, beats: 0.75 },
      { lane: 0, midi: 69, beats: 2 },
    ],
  },
  {
    id: "canon",
    title: "CANON IN D",
    composer: "Pachelbel (c.1680 · PD)",
    baseBpm: 118,
    notes: [
      { lane: 3, midi: 78, beats: 1 }, { lane: 2, midi: 76, beats: 1 },
      { lane: 1, midi: 74, beats: 1 }, { lane: 0, midi: 73, beats: 1 },
      { lane: 0, midi: 71, beats: 1 }, { lane: 1, midi: 69, beats: 1 },
      { lane: 2, midi: 71, beats: 1 }, { lane: 3, midi: 73, beats: 1 },
      { lane: 3, midi: 74, beats: 0.75 }, { lane: 2, midi: 73, beats: 0.75 },
      { lane: 1, midi: 71, beats: 0.75 }, { lane: 0, midi: 69, beats: 0.75 },
      { lane: 0, midi: 67, beats: 0.75 }, { lane: 1, midi: 66, beats: 0.75 },
      { lane: 2, midi: 67, beats: 0.75 }, { lane: 3, midi: 69, beats: 0.75 },
      { lane: 1, midi: 74, beats: 1 }, { lane: 2, midi: 76, beats: 1 },
      { lane: 3, midi: 78, beats: 1 }, { lane: 2, midi: 74, beats: 1 },
      { lane: 1, midi: 71, beats: 1 }, { lane: 3, midi: 78, beats: 1 },
      { lane: 2, midi: 79, beats: 1 }, { lane: 3, midi: 81, beats: 1.5 },
    ],
  },
  {
    id: "turkish",
    title: "TURKISH MARCH",
    composer: "Mozart (1783 · PD)",
    baseBpm: 148,
    notes: [
      { lane: 2, midi: 71, beats: 0.65 }, { lane: 1, midi: 69, beats: 0.65 },
      { lane: 0, midi: 68, beats: 0.65 }, { lane: 1, midi: 69, beats: 0.65 },
      { lane: 3, midi: 72, beats: 1.3 },
      { lane: 3, midi: 74, beats: 0.65 }, { lane: 2, midi: 72, beats: 0.65 },
      { lane: 1, midi: 71, beats: 0.65 }, { lane: 2, midi: 72, beats: 0.65 },
      { lane: 3, midi: 76, beats: 1.3 },
      { lane: 3, midi: 77, beats: 0.65 }, { lane: 2, midi: 76, beats: 0.65 },
      { lane: 1, midi: 75, beats: 0.65 }, { lane: 2, midi: 76, beats: 0.65 },
      { lane: 3, midi: 83, beats: 0.65 }, { lane: 2, midi: 81, beats: 0.65 },
      { lane: 1, midi: 80, beats: 0.65 }, { lane: 2, midi: 81, beats: 0.65 },
      { lane: 3, midi: 84, beats: 1.5 },
      { lane: 2, midi: 81, beats: 0.75 }, { lane: 3, midi: 84, beats: 0.75 },
      { lane: 1, midi: 76, beats: 1.5 },
    ],
  },
] as const;

export interface FallingNote {
  id: number;
  lane: 0 | 1 | 2 | 3;
  midi: number;
  /** Top Y position of note rectangle; strikes at center when y + TILE_H/2 crosses HIT_ZONE_Y */
  y: number;
  h: number;
  hit: boolean;
  missed: boolean;
}

export interface PulsePopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

export interface PulseEvent {
  type: "hit" | "miss" | "encore" | "gameover";
  midi?: number;
  pan?: number;
  value?: number;
  label?: string;
}

export interface PulseWorld {
  song: SongMovement;
  difficulty: Difficulty;
  encoreLevel: number;
  scrollSpeed: number; // px/s
  timeSec: number;
  score: number;
  combo: number;
  bestCombo: number;
  multiplier: number;
  notesHit: number;
  perfectCount: number;
  lives: number;
  maxLives: number;
  started: boolean;
  laneFlash: [number, number, number, number];
  notes: FallingNote[];
  chartCursor: number;
  nextSpawnGapPx: number;
  nextId: number;
  popups: PulsePopup[];
  over: boolean;
  overReason: string;
}

export function getChartById(id: PulseSongId): SongMovement {
  return CLASSICAL_CHARTS.find((c) => c.id === id) ?? CLASSICAL_CHARTS[0];
}

export function createPulseWorld(songId: PulseSongId, difficulty: Difficulty): PulseWorld {
  const song = getChartById(songId);
  const diffSpeed = difficulty === "casual" ? 0.86 : difficulty === "ruthless" ? 1.15 : 1.0;
  const baseSpeed = Math.round((song.baseBpm * 2.15) * diffSpeed);

  const world: PulseWorld = {
    song,
    difficulty,
    encoreLevel: 1,
    scrollSpeed: baseSpeed,
    timeSec: 0,
    score: 0,
    combo: 0,
    bestCombo: 0,
    multiplier: 1,
    notesHit: 0,
    perfectCount: 0,
    lives: 3,
    maxLives: 3,
    started: false,
    laneFlash: [0, 0, 0, 0],
    notes: [],
    chartCursor: 0,
    nextSpawnGapPx: 0,
    nextId: 1,
    popups: [],
    over: false,
    overReason: "",
  };

  // Pre-seed opening 4 visible notes neatly above the receptor bar!
  let yCursor = HIT_ZONE_Y - TILE_H * 0.85;
  for (let i = 0; i < 6; i++) {
    const spec = song.notes[world.chartCursor % song.notes.length];
    world.chartCursor++;
    const stepH = Math.round(spec.beats * 124);
    world.notes.push({
      id: world.nextId++,
      lane: spec.lane,
      midi: spec.midi,
      y: yCursor - TILE_H,
      h: TILE_H,
      hit: false,
      missed: false,
    });
    yCursor -= stepH;
  }
  world.nextSpawnGapPx = Math.max(20, -yCursor);

  return world;
}

export function pressPulseLane(world: PulseWorld, lane: 0 | 1 | 2 | 3): PulseEvent[] {
  if (world.over) return [];
  const events: PulseEvent[] = [];
  world.laneFlash[lane] = 1.0;

  // Find lowest unhit visible note in this lane
  let target: FallingNote | null = null;
  for (const n of world.notes) {
    if (n.hit || n.missed || n.lane !== lane) continue;
    if (n.y + n.h < 110 || n.y > PULSE_H + 10) continue;
    if (!target || n.y > target.y) target = n;
  }

  if (!target) {
    // Only penalize mis-taps after the player starts actively playing
    if (world.started) {
      world.combo = 0;
      world.multiplier = 1;
      world.lives = Math.max(0, world.lives - 1);
      world.popups.push({
        x: lane * LANE_W + LANE_W / 2,
        y: HIT_ZONE_Y - 24,
        text: "OFF BEAT!",
        color: "#fb7185",
        life: 0,
        maxLife: 0.7,
      });
      events.push({ type: "miss", label: "OFF-BEAT TAP" });
      if (world.lives <= 0) {
        world.over = true;
        world.overReason = "LOST RHYTHM TEMPO";
        events.push({ type: "gameover", label: world.overReason });
      }
    }
    return events;
  }

  world.started = true;
  target.hit = true;

  const center = target.y + target.h * 0.5;
  const err = Math.abs(center - HIT_ZONE_Y);
  const isPerfect = err <= 48;
  const basePts = isPerfect ? 50 : 30;

  world.combo += 1;
  world.bestCombo = Math.max(world.bestCombo, world.combo);
  world.notesHit += 1;
  if (isPerfect) world.perfectCount += 1;
  world.multiplier =
    world.combo >= 30 ? 4 : world.combo >= 18 ? 3 : world.combo >= 8 ? 2 : 1;

  const pts = basePts * world.multiplier;
  world.score += pts;

  world.popups.push({
    x: lane * LANE_W + LANE_W / 2,
    y: Math.max(90, center - 16),
    text: isPerfect ? `PERFECT +${pts}` : `GOOD +${pts}`,
    color: isPerfect ? "#fde047" : "#6ee7b7",
    life: 0,
    maxLife: 0.65,
  });

  const pan = (lane / 3) * 1.4 - 0.7;
  events.push({ type: "hit", midi: target.midi, pan, value: pts });

  // Encore loop escalation after each complete pass through the movement!
  if (world.notesHit > 0 && world.notesHit % world.song.notes.length === 0) {
    world.encoreLevel += 1;
    const diffSpeed = world.difficulty === "casual" ? 0.86 : world.difficulty === "ruthless" ? 1.15 : 1.0;
    world.scrollSpeed = Math.round(
      world.song.baseBpm * 2.15 * diffSpeed * (1 + Math.min(0.75, (world.encoreLevel - 1) * 0.14)),
    );
    world.score += 300;
    events.push({
      type: "encore",
      value: 300,
      label: `ENCORE ${world.encoreLevel}× TEMPO! +300`,
    });
  }

  return events;
}

export function stepPulseWorld(world: PulseWorld, dt: number): PulseEvent[] {
  const events: PulseEvent[] = [];

  for (let i = 0; i < 4; i++) {
    world.laneFlash[i] = Math.max(0, world.laneFlash[i] - dt * 5.2);
  }
  for (let i = world.popups.length - 1; i >= 0; i--) {
    const p = world.popups[i];
    p.life += dt;
    p.y -= 34 * dt;
    if (p.life >= p.maxLife) world.popups.splice(i, 1);
  }

  if (world.over || !world.started) return events;

  world.timeSec += dt;
  const dy = world.scrollSpeed * dt;

  for (const n of world.notes) {
    if (!n.hit && !n.missed) {
      n.y += dy;
      if (n.y > PULSE_H - 12) {
        n.missed = true;
        world.combo = 0;
        world.multiplier = 1;
        world.lives = Math.max(0, world.lives - 1);
        world.popups.push({
          x: n.lane * LANE_W + LANE_W / 2,
          y: HIT_ZONE_Y,
          text: "MISSED NOTE",
          color: "#fb7185",
          life: 0,
          maxLife: 0.75,
        });
        events.push({ type: "miss", label: "MISSED NOTE" });
        if (world.lives <= 0) {
          world.over = true;
          world.overReason = `FINISHED AT ${world.notesHit} NOTES`;
          events.push({ type: "gameover", label: world.overReason });
          return events;
        }
      }
    } else if (n.hit) {
      n.y += dy;
    }
  }

  // Continuously spawn notes at exact beat intervals above top edge
  world.nextSpawnGapPx -= dy;
  while (world.nextSpawnGapPx <= 0) {
    const spec = world.song.notes[world.chartCursor % world.song.notes.length];
    world.chartCursor++;
    const spawnY = world.nextSpawnGapPx - TILE_H;
    world.notes.push({
      id: world.nextId++,
      lane: spec.lane,
      midi: spec.midi,
      y: spawnY,
      h: TILE_H,
      hit: false,
      missed: false,
    });
    world.nextSpawnGapPx += Math.round(spec.beats * 124);
  }

  world.notes = world.notes.filter((n) => n.y < PULSE_H + 80);
  return events;
}
