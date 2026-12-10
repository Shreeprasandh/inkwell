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

export type FxColorMode = "prismatic" | "theme";
export type ReducedMotionPref = "system" | "on" | "off";

export interface InkwellPrefs {
  playerName: string;
  playerId: string;
  sfxMuted: boolean;
  musicMuted: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  fxColorMode: FxColorMode;
  crtScanlines: boolean;
  screenShake: boolean;
  reducedMotion: ReducedMotionPref;
  favorites: GameId[];
  recent: GameId[];
}

const STATS_KEY = "inkwell.stats.v1";
const PREFS_KEY = "inkwell.prefs.v1";

interface InkwellDesktopBridge {
  isDesktopApp?: boolean;
  readStore?: () => Record<string, unknown>;
  writeStore?: (patch: Record<string, unknown>) => void;
}

function getDesktopBridge(): InkwellDesktopBridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { inkwellDesktop?: InkwellDesktopBridge };
  return w.inkwellDesktop ?? null;
}

function readPersistedRaw(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const bridge = getDesktopBridge();
    if (bridge?.readStore) {
      const store = bridge.readStore();
      const val = store?.[key];
      if (typeof val === "string") return val;
      if (val && typeof val === "object") return JSON.stringify(val);
    }
  } catch {
    // Fallback to localStorage
  }
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePersistedRaw(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    getDesktopBridge()?.writeStore?.({ [key]: value });
  } catch {
    // Ignore desktop IPC write errors
  }
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota errors
  }
}

const EMPTY_STATS: GameStatsMap = {};
const DEFAULT_PREFS: InkwellPrefs = {
  playerName: "INK-PLAYER",
  playerId: "INK-0000",
  sfxMuted: false,
  musicMuted: false,
  masterVolume: 0.85,
  musicVolume: 0.52,
  sfxVolume: 0.85,
  fxColorMode: "prismatic",
  crtScanlines: true,
  screenShake: true,
  reducedMotion: "system",
  favorites: [],
  recent: [],
};

const HANDLE_WORDS = [
  "FOX",
  "KOI",
  "OWL",
  "LYNX",
  "HAWK",
  "WOLF",
  "CROW",
  "VEX",
  "PIX",
  "ARC",
  "SOL",
  "ZEN",
] as const;

function randomChoice<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function generateDefaultPlayerName(): string {
  const word = randomChoice(HANDLE_WORDS);
  const num = 100 + Math.floor(Math.random() * 900);
  return `INK-${word}-${num}`;
}

function generateDefaultPlayerId(): string {
  const bytes = new Uint8Array(2);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    bytes[0] = Math.floor(Math.random() * 256);
    bytes[1] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `INK-${hex}`;
}

export function sanitizePlayerName(raw: string, fallback = DEFAULT_PREFS.playerName): string {
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

function clampUnit(n: unknown, fallback: number): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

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
    const raw = readPersistedRaw(STATS_KEY);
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

function safeReadPrefs(): { prefs: InkwellPrefs; needsSave: boolean } {
  if (typeof window === "undefined") return { prefs: DEFAULT_PREFS, needsSave: false };
  try {
    const raw = readPersistedRaw(PREFS_KEY);
    if (!raw) {
      return {
        prefs: {
          ...DEFAULT_PREFS,
          playerName: generateDefaultPlayerName(),
          playerId: generateDefaultPlayerId(),
        },
        needsSave: true,
      };
    }
    const parsed = JSON.parse(raw) as Partial<InkwellPrefs>;
    const hasName = typeof parsed.playerName === "string" && parsed.playerName.trim().length > 0;
    const hasId = typeof parsed.playerId === "string" && parsed.playerId.trim().length > 0;
    const fxMode: FxColorMode = parsed.fxColorMode === "theme" ? "theme" : "prismatic";
    const reduced: ReducedMotionPref =
      parsed.reducedMotion === "on" || parsed.reducedMotion === "off" ? parsed.reducedMotion : "system";
    return {
      prefs: {
        playerName: hasName ? sanitizePlayerName(parsed.playerName!) : generateDefaultPlayerName(),
        playerId: hasId ? parsed.playerId!.trim().slice(0, 12) : generateDefaultPlayerId(),
        sfxMuted: Boolean(parsed.sfxMuted),
        musicMuted: Boolean(parsed.musicMuted),
        masterVolume: clampUnit(parsed.masterVolume, DEFAULT_PREFS.masterVolume),
        musicVolume: clampUnit(parsed.musicVolume, DEFAULT_PREFS.musicVolume),
        sfxVolume: clampUnit(parsed.sfxVolume, DEFAULT_PREFS.sfxVolume),
        fxColorMode: fxMode,
        crtScanlines: parsed.crtScanlines !== false,
        screenShake: parsed.screenShake !== false,
        reducedMotion: reduced,
        favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
        recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      },
      needsSave: !hasName || !hasId,
    };
  } catch {
    return {
      prefs: {
        ...DEFAULT_PREFS,
        playerName: generateDefaultPlayerName(),
        playerId: generateDefaultPlayerId(),
      },
      needsSave: true,
    };
  }
}

function syncDocumentMotionAttr(pref: ReducedMotionPref) {
  if (typeof document === "undefined") return;
  if (pref === "on") {
    document.documentElement.setAttribute("data-reduced-motion", "true");
  } else if (pref === "off") {
    document.documentElement.setAttribute("data-reduced-motion", "false");
  } else {
    document.documentElement.removeAttribute("data-reduced-motion");
  }
}

function ensureInit() {
  if (initializedFromStorage || typeof window === "undefined") return;
  initializedFromStorage = true;
  cachedStats = safeReadStats();
  const { prefs, needsSave } = safeReadPrefs();
  cachedPrefs = prefs;
  syncDocumentMotionAttr(prefs.reducedMotion);
  if (needsSave) {
    writePersistedRaw(PREFS_KEY, JSON.stringify(prefs));
  }
}

function persistStats(next: GameStatsMap) {
  cachedStats = next;
  writePersistedRaw(STATS_KEY, JSON.stringify(next));
  notify();
}

function persistPrefs(next: InkwellPrefs) {
  cachedPrefs = next;
  syncDocumentMotionAttr(next.reducedMotion);
  writePersistedRaw(PREFS_KEY, JSON.stringify(next));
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
      cachedPrefs = safeReadPrefs().prefs;
      syncDocumentMotionAttr(cachedPrefs.reducedMotion);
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

export function getPrefsSnapshot(): InkwellPrefs {
  ensureInit();
  return cachedPrefs;
}

export function subscribePrefs(listener: () => void): () => void {
  return subscribe(listener);
}

function getServerPrefsSnapshot(): InkwellPrefs {
  return DEFAULT_PREFS;
}

export function resolveReducedMotion(pref: ReducedMotionPref = getPrefsSnapshot().reducedMotion): boolean {
  if (pref === "on") return true;
  if (pref === "off") return false;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  return false;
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

export function setMusicPref(musicMuted: boolean): void {
  ensureInit();
  if (cachedPrefs.musicMuted === musicMuted) return;
  persistPrefs({ ...cachedPrefs, musicMuted });
}

export function setAudioVolumes(patch: Partial<Pick<InkwellPrefs, "masterVolume" | "musicVolume" | "sfxVolume">>): void {
  ensureInit();
  const next: InkwellPrefs = {
    ...cachedPrefs,
    masterVolume: patch.masterVolume !== undefined ? clampUnit(patch.masterVolume, cachedPrefs.masterVolume) : cachedPrefs.masterVolume,
    musicVolume: patch.musicVolume !== undefined ? clampUnit(patch.musicVolume, cachedPrefs.musicVolume) : cachedPrefs.musicVolume,
    sfxVolume: patch.sfxVolume !== undefined ? clampUnit(patch.sfxVolume, cachedPrefs.sfxVolume) : cachedPrefs.sfxVolume,
  };
  persistPrefs(next);
}

export function setPlayerName(name: string): void {
  ensureInit();
  const clean = sanitizePlayerName(name, cachedPrefs.playerName);
  if (clean === cachedPrefs.playerName) return;
  persistPrefs({ ...cachedPrefs, playerName: clean });
}

export function randomizePlayerName(): void {
  ensureInit();
  let next = generateDefaultPlayerName();
  if (next === cachedPrefs.playerName) next = generateDefaultPlayerName();
  persistPrefs({ ...cachedPrefs, playerName: next });
}

export function setFxColorMode(fxColorMode: FxColorMode): void {
  ensureInit();
  if (cachedPrefs.fxColorMode === fxColorMode) return;
  persistPrefs({ ...cachedPrefs, fxColorMode });
}

export function setCrtPref(crtScanlines: boolean): void {
  ensureInit();
  if (cachedPrefs.crtScanlines === crtScanlines) return;
  persistPrefs({ ...cachedPrefs, crtScanlines });
}

export function setScreenShakePref(screenShake: boolean): void {
  ensureInit();
  if (cachedPrefs.screenShake === screenShake) return;
  persistPrefs({ ...cachedPrefs, screenShake });
}

export function setReducedMotionPref(reducedMotion: ReducedMotionPref): void {
  ensureInit();
  if (cachedPrefs.reducedMotion === reducedMotion) return;
  persistPrefs({ ...cachedPrefs, reducedMotion });
}

export function buildStatsExportJson(): string {
  ensureInit();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      player: {
        name: cachedPrefs.playerName,
        id: cachedPrefs.playerId,
      },
      prefs: cachedPrefs,
      stats: cachedStats,
    },
    null,
    2,
  );
}
