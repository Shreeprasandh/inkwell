"use client";

import { useSyncExternalStore } from "react";
import type { GameId } from "@/lib/ai/types";

export type MatchOutcome = "win" | "loss" | "draw";

export interface GameStatEntry {
  wins: number;
  losses: number;
  draws: number;
  played: number;
  currentStreak: number;
  bestStreak: number;
  bestScore: number | null;
  lastScore: number | null;
  updatedAt: number;
}

export type GameStatsMap = Partial<Record<GameId, GameStatEntry>>;

export interface InkwellPrefs {
  sfxMuted: boolean;
  crtScanlines: boolean;
  favorites: GameId[];
  recent: GameId[];
}

const STATS_KEY = "inkwell.stats.v1";
const PREFS_KEY = "inkwell.prefs.v1";

const EMPTY_STATS: GameStatsMap = {};
const DEFAULT_PREFS: InkwellPrefs = {
  sfxMuted: false,
  crtScanlines: true,
  favorites: [],
  recent: [],
};

const DEFAULT_STAT_ENTRY: GameStatEntry = {
  wins: 0,
  losses: 0,
  draws: 0,
  played: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestScore: null,
  lastScore: null,
  updatedAt: 0,
};

let cachedStats: GameStatsMap = {};
let cachedPrefs: InkwellPrefs = DEFAULT_PREFS;
let initializedFromStorage = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

function safeReadStats(): GameStatsMap {
  if (typeof window === "undefined") return EMPTY_STATS;
  try {
    const raw = window.localStorage.getItem(STATS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const clean: GameStatsMap = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== "object") continue;
      const e = v as Partial<GameStatEntry>;
      clean[k as GameId] = {
        wins: typeof e.wins === "number" ? e.wins : 0,
        losses: typeof e.losses === "number" ? e.losses : 0,
        draws: typeof e.draws === "number" ? e.draws : 0,
        played: typeof e.played === "number" ? e.played : 0,
        currentStreak: typeof e.currentStreak === "number" ? e.currentStreak : 0,
        bestStreak: typeof e.bestStreak === "number" ? e.bestStreak : 0,
        bestScore: typeof e.bestScore === "number" ? e.bestScore : null,
        lastScore: typeof e.lastScore === "number" ? e.lastScore : null,
        updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : 0,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

function safeReadPrefs(): InkwellPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<InkwellPrefs>;
    return {
      sfxMuted: Boolean(parsed.sfxMuted),
      crtScanlines: parsed.crtScanlines !== false,
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function ensureInit() {
  if (initializedFromStorage || typeof window === "undefined") return;
  initializedFromStorage = true;
  cachedStats = safeReadStats();
  cachedPrefs = safeReadPrefs();
}

function persistStats(next: GameStatsMap) {
  cachedStats = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STATS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  notify();
}

function persistPrefs(next: InkwellPrefs) {
  cachedPrefs = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  notify();
}

function subscribe(listener: () => void): () => void {
  ensureInit();
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STATS_KEY) {
      cachedStats = safeReadStats();
      notify();
    } else if (e.key === PREFS_KEY) {
      cachedPrefs = safeReadPrefs();
      notify();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function getStatsSnapshot(): GameStatsMap {
  ensureInit();
  return cachedStats;
}

function getServerStatsSnapshot(): GameStatsMap {
  return EMPTY_STATS;
}

function getPrefsSnapshot(): InkwellPrefs {
  ensureInit();
  return cachedPrefs;
}

function getServerPrefsSnapshot(): InkwellPrefs {
  return DEFAULT_PREFS;
}

export function useGameStats(): GameStatsMap {
  return useSyncExternalStore(subscribe, getStatsSnapshot, getServerStatsSnapshot);
}

export function useInkwellPrefs(): InkwellPrefs {
  return useSyncExternalStore(subscribe, getPrefsSnapshot, getServerPrefsSnapshot);
}

export function getGameStat(id: GameId): GameStatEntry {
  ensureInit();
  return cachedStats[id] ?? DEFAULT_STAT_ENTRY;
}

export function recordMatchResult(
  id: GameId,
  outcome: MatchOutcome,
  score?: number | null,
): GameStatEntry {
  ensureInit();
  const prev = cachedStats[id] ?? DEFAULT_STAT_ENTRY;
  const currentStreak =
    outcome === "win" ? prev.currentStreak + 1 : outcome === "loss" ? 0 : prev.currentStreak;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const validScore = typeof score === "number" && Number.isFinite(score) ? score : null;
  const bestScore =
    validScore !== null
      ? prev.bestScore === null
        ? validScore
        : Math.max(prev.bestScore, validScore)
      : prev.bestScore;

  const entry: GameStatEntry = {
    wins: prev.wins + (outcome === "win" ? 1 : 0),
    losses: prev.losses + (outcome === "loss" ? 1 : 0),
    draws: prev.draws + (outcome === "draw" ? 1 : 0),
    played: prev.played + 1,
    currentStreak,
    bestStreak,
    bestScore,
    lastScore: validScore ?? prev.lastScore,
    updatedAt: Date.now(),
  };

  persistStats({ ...cachedStats, [id]: entry });
  return entry;
}

export function resetGameStats(id: GameId): void {
  ensureInit();
  const next = { ...cachedStats };
  delete next[id];
  persistStats(next);
}

export function resetAllStats(): void {
  ensureInit();
  persistStats({});
}

export function toggleFavoriteGame(id: GameId): void {
  ensureInit();
  const has = cachedPrefs.favorites.includes(id);
  const favorites = has
    ? cachedPrefs.favorites.filter((x) => x !== id)
    : [id, ...cachedPrefs.favorites];
  persistPrefs({ ...cachedPrefs, favorites });
}

export function recordRecentGame(id: GameId): void {
  ensureInit();
  const recent = [id, ...cachedPrefs.recent.filter((x) => x !== id)].slice(0, 6);
  persistPrefs({ ...cachedPrefs, recent });
}

export function setSfxPref(sfxMuted: boolean): void {
  ensureInit();
  if (cachedPrefs.sfxMuted === sfxMuted) return;
  persistPrefs({ ...cachedPrefs, sfxMuted });
}

export function setCrtPref(crtScanlines: boolean): void {
  ensureInit();
  if (cachedPrefs.crtScanlines === crtScanlines) return;
  persistPrefs({ ...cachedPrefs, crtScanlines });
}
