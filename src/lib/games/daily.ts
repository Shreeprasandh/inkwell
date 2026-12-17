import type { Difficulty, GameId } from "@/lib/ai/types";
import { hashSeed } from "@/lib/games/rng";
import { sanitizePlayerName } from "@/lib/games/stats";
import { isDesktopApp } from "@/lib/platform/device";

const LEGACY_SOLO_CHALLENGE_GAMES: readonly GameId[] = [
  "tetris",
  "game2048",
  "sudoku",
  "minesweeper",
  "snake",
  "breakout",
  "starfighter",
  "jumpman",
  "blackjack",
  "five-dice",
  "darts501",
  "word-clusters",
  "solitaire",
] as const;

const WAVE1_SOLO_CHALLENGE_GAMES: readonly GameId[] = [
  ...LEGACY_SOLO_CHALLENGE_GAMES,
  "slice-arc",
  "prism-cascade",
  "switchline",
  "curb-control",
  "wingbeat",
  "sentinel-maze",
  "orb-cannon",
  "ridge-torque",
  "spring-vault",
  "signal-cross",
] as const;

export const SOLO_CHALLENGE_GAMES: readonly GameId[] = [
  ...WAVE1_SOLO_CHALLENGE_GAMES,
  "rotor-spike",
  "spire-stack",
  "ivory-pulse",
  "ion-drift",
  "siege-sling",
  "tether-cut",
] as const;

/** Versioned date epochs so appending new waves never mutates historic/in-progress UTC Daily Challenges */
const WAVE1_DAILY_EPOCH = "2026-12-16";
const WAVE3_DAILY_EPOCH = "2026-12-17";

const SOLO_CHALLENGE_SET = new Set<GameId>(SOLO_CHALLENGE_GAMES);

export function isSoloChallengeGame(id: GameId): boolean {
  return SOLO_CHALLENGE_SET.has(id);
}

export function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function getDailyGameId(dateKey: string = getUtcDateKey()): GameId {
  const pool =
    dateKey < WAVE1_DAILY_EPOCH
      ? LEGACY_SOLO_CHALLENGE_GAMES
      : dateKey < WAVE3_DAILY_EPOCH
        ? WAVE1_SOLO_CHALLENGE_GAMES
        : SOLO_CHALLENGE_GAMES;
  const idx = hashSeed(`INKWELL-DAILY-GAME:${dateKey}`) % pool.length;
  return pool[idx];
}

export function getDailySeed(dateKey: string = getUtcDateKey()): string {
  return `DAILY-${dateKey}`;
}

export interface ScoreDuelChallenge {
  gameId: GameId;
  seed: string;
  targetScore: number;
  challengerName: string;
  difficulty?: Difficulty;
  dailyDateKey?: string;
}

export type ActiveRunMode =
  | { kind: "standard"; seed: string }
  | { kind: "daily"; dateKey: string; seed: string }
  | { kind: "duel"; duel: ScoreDuelChallenge; seed: string };

export function sanitizeSeedToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return cleaned.length >= 3 ? cleaned : null;
}

function isValidDifficulty(val: string | null): val is Difficulty {
  return val === "casual" || val === "tactical" || val === "ruthless";
}

function isValidDateKey(val: string | null): val is string {
  return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

export function parseScoreDuelParams(input: string | URLSearchParams): ScoreDuelChallenge | null {
  const params = typeof input === "string" ? new URLSearchParams(input) : input;
  const rawGame = params.get("game");
  if (!rawGame || !SOLO_CHALLENGE_SET.has(rawGame as GameId)) return null;

  const seed = sanitizeSeedToken(params.get("seed"));
  if (!seed) return null;

  const rawTarget = params.get("target");
  if (!rawTarget || !/^\d{1,9}$/.test(rawTarget.trim())) return null;
  const targetScore = Number(rawTarget.trim());
  if (!Number.isSafeInteger(targetScore) || targetScore < 0) return null;

  const challengerName = sanitizePlayerName(params.get("by") ?? "", "CHALLENGER");
  const rawDiff = params.get("diff");
  const rawDaily = params.get("daily");

  return {
    gameId: rawGame as GameId,
    seed,
    targetScore,
    challengerName,
    difficulty: isValidDifficulty(rawDiff) ? rawDiff : undefined,
    dailyDateKey: isValidDateKey(rawDaily) ? rawDaily : undefined,
  };
}

export function resolvePublicAppOrigin(): string {
  if (typeof window !== "undefined" && !isDesktopApp() && /^https?:/.test(window.location.origin)) {
    return window.location.origin;
  }
  return (process.env.NEXT_PUBLIC_APP_URL || "https://playinkwell.vercel.app").replace(/\/$/, "");
}

export function buildDuelShareUrl(opts: {
  baseOrigin?: string;
  gameId: GameId;
  seed: string;
  score: number;
  challengerName: string;
  difficulty?: Difficulty;
  dailyDateKey?: string;
}): string {
  const origin = (opts.baseOrigin || resolvePublicAppOrigin()).replace(/\/$/, "");
  const cleanSeed = sanitizeSeedToken(opts.seed) ?? "SEED-0000";
  const cleanTarget = Math.max(0, Math.round(opts.score));
  const cleanBy = sanitizePlayerName(opts.challengerName, "PLAYER");

  const params = new URLSearchParams();
  params.set("game", opts.gameId);
  params.set("seed", cleanSeed);
  params.set("target", String(cleanTarget));
  params.set("by", cleanBy);
  if (opts.difficulty) params.set("diff", opts.difficulty);
  if (opts.dailyDateKey && isValidDateKey(opts.dailyDateKey)) params.set("daily", opts.dailyDateKey);

  return `${origin}/?${params.toString()}`;
}
