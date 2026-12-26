"use client";

import { useSyncExternalStore } from "react";
import type { GameId } from "@/lib/ai/types";
import type { ExtendedFeltTheme, FxSkinId, ProfileFrameId, SoundPackId } from "@/lib/economy/catalog";
import { resolveFeltStageStyle } from "@/lib/economy/catalog";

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

export interface DailyAttempt {
  dateKey: string;
  gameId: GameId;
  seed: string;
  attempts: number;
  bestScore: number | null;
  won: boolean;
  completedAt: number;
}

export interface DailyStats {
  currentStreak: number;
  bestStreak: number;
  lastCompletedDate: string | null;
  lastShieldDate?: string | null;
  lastShieldedMissedDate?: string | null;
  history: Record<string, DailyAttempt>;
}

export type FxColorMode = "prismatic" | "theme";
export type ReducedMotionPref = "system" | "on" | "off";
export type FeltTheme = ExtendedFeltTheme;

export const PLAYER_SIGNETS = ["#", "A", "K", "*", "8", "O", "+", "6"] as const;

export interface InkwellPrefs {
  playerName: string;
  playerId: string;
  sfxMuted: boolean;
  musicMuted: boolean;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  fxColorMode: FxColorMode;
  feltTheme: FeltTheme;
  fxSkin: FxSkinId;
  profileFrame: ProfileFrameId;
  profileTitle: string | null;
  soundPack: SoundPackId;
  signet: string;
  crtScanlines: boolean;
  screenShake: boolean;
  reducedMotion: ReducedMotionPref;
  favorites: GameId[];
  recent: GameId[];
}

const STATS_KEY = "inkwell.stats.v1";
const PREFS_KEY = "inkwell.prefs.v1";
const DAILY_KEY = "inkwell.daily.v1";
const TAB_PID_KEY = "inkwell.tabPlayerId.v1";

/**
 * Returns a per-tab session ID stored in sessionStorage so two tabs in the
 * same browser never collide or kick each other, while surviving page reloads.
 */
export function getTabPlayerId(): string {
  const basePid = getPrefsSnapshot().playerId;
  if (typeof window === "undefined") return basePid;
  try {
    const existing = window.sessionStorage.getItem(TAB_PID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing.trim().slice(0, 32);
    }
    const suffix =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID().slice(0, 6).toUpperCase()
        : Math.random().toString(36).slice(2, 8).toUpperCase();
    const tabId = `${basePid}-${suffix}`.slice(0, 32);
    window.sessionStorage.setItem(TAB_PID_KEY, tabId);
    return tabId;
  } catch {
    return basePid;
  }
}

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
  feltTheme: "obsidian",
  fxSkin: "default",
  profileFrame: "default",
  profileTitle: null,
  soundPack: "standard",
  signet: "◈",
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

const EMPTY_DAILY: DailyStats = {
  currentStreak: 0,
  bestStreak: 0,
  lastCompletedDate: null,
  lastShieldDate: null,
  lastShieldedMissedDate: null,
  history: {},
};

let cachedStats: GameStatsMap = {};
let cachedPrefs: InkwellPrefs = DEFAULT_PREFS;
let cachedDaily: DailyStats = EMPTY_DAILY;
let initializedFromStorage = false;
const listeners = new Set<() => void>();

function safeReadDaily(): DailyStats {
  if (typeof window === "undefined") return EMPTY_DAILY;
  try {
    const raw = readPersistedRaw(DAILY_KEY);
    if (!raw) return EMPTY_DAILY;
    const parsed = JSON.parse(raw) as Partial<DailyStats>;
    if (!parsed || typeof parsed !== "object") return EMPTY_DAILY;
    const history: Record<string, DailyAttempt> = {};
    if (parsed.history && typeof parsed.history === "object") {
      for (const [k, v] of Object.entries(parsed.history)) {
        if (!v || typeof v !== "object") continue;
        const e = v as Partial<DailyAttempt>;
        if (typeof e.dateKey !== "string" || typeof e.gameId !== "string" || typeof e.seed !== "string") {
          continue;
        }
        history[k] = {
          dateKey: e.dateKey,
          gameId: e.gameId,
          seed: e.seed,
          attempts: typeof e.attempts === "number" ? e.attempts : 0,
          bestScore: typeof e.bestScore === "number" ? e.bestScore : null,
          won: Boolean(e.won),
          completedAt: typeof e.completedAt === "number" ? e.completedAt : 0,
        };
      }
    }
    return {
      currentStreak: typeof parsed.currentStreak === "number" ? parsed.currentStreak : 0,
      bestStreak: typeof parsed.bestStreak === "number" ? parsed.bestStreak : 0,
      lastCompletedDate: typeof parsed.lastCompletedDate === "string" ? parsed.lastCompletedDate : null,
      lastShieldDate: typeof parsed.lastShieldDate === "string" ? parsed.lastShieldDate : null,
      lastShieldedMissedDate:
        typeof parsed.lastShieldedMissedDate === "string" ? parsed.lastShieldedMissedDate : null,
      history,
    };
  } catch {
    return EMPTY_DAILY;
  }
}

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
    const VALID_FELTS = new Set<FeltTheme>([
      "obsidian",
      "emerald",
      "amber",
      "paper",
      "crimson_velvet",
      "midnight_blueprint",
      "gilded_obsidian",
      "royal_violet",
    ]);
    const feltTheme: FeltTheme =
      typeof parsed.feltTheme === "string" && VALID_FELTS.has(parsed.feltTheme as FeltTheme)
        ? (parsed.feltTheme as FeltTheme)
        : "obsidian";
    const fxSkin: FxSkinId =
      parsed.fxSkin === "solar_flare" || parsed.fxSkin === "cyber_cascade" || parsed.fxSkin === "synth_arc"
        ? parsed.fxSkin
        : "default";
    const profileFrame: ProfileFrameId =
      parsed.profileFrame === "double_gold" ||
      parsed.profileFrame === "crown_sigil" ||
      parsed.profileFrame === "arcade_crt" ||
      parsed.profileFrame === "founder_crest"
        ? parsed.profileFrame
        : "default";
    const profileTitle =
      typeof parsed.profileTitle === "string" && parsed.profileTitle.trim().length > 0
        ? parsed.profileTitle.trim().slice(0, 24)
        : null;
    const soundPack: SoundPackId =
      parsed.soundPack === "mechanical" ||
      parsed.soundPack === "parlor_wood" ||
      parsed.soundPack === "chiptune_8bit"
        ? parsed.soundPack
        : "standard";
    const signet =
      typeof parsed.signet === "string" && parsed.signet.trim().length > 0
        ? parsed.signet.trim().slice(0, 2)
        : "◈";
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
        feltTheme,
        fxSkin,
        profileFrame,
        profileTitle,
        soundPack,
        signet,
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

function syncDocumentFeltAttrs(feltTheme: FeltTheme) {
  if (typeof document === "undefined") return;
  const resolved = resolveFeltStageStyle(feltTheme, "#070707");
  document.documentElement.style.setProperty("--ink-felt-bg", resolved.backgroundColor);
  document.documentElement.style.setProperty("--ink-felt-accent", resolved.borderTint ?? "#f5c451");
}

function ensureInit() {
  if (initializedFromStorage || typeof window === "undefined") return;
  initializedFromStorage = true;
  cachedStats = safeReadStats();
  cachedDaily = safeReadDaily();
  const { prefs, needsSave } = safeReadPrefs();
  cachedPrefs = prefs;
  syncDocumentMotionAttr(prefs.reducedMotion);
  syncDocumentFeltAttrs(prefs.feltTheme);
  if (needsSave) {
    writePersistedRaw(PREFS_KEY, JSON.stringify(prefs));
  }
}

function persistStats(next: GameStatsMap) {
  cachedStats = next;
  writePersistedRaw(STATS_KEY, JSON.stringify(next));
  notify();
}

function persistDaily(next: DailyStats) {
  cachedDaily = next;
  writePersistedRaw(DAILY_KEY, JSON.stringify(next));
  notify();
}

function persistPrefs(next: InkwellPrefs) {
  cachedPrefs = next;
  syncDocumentMotionAttr(next.reducedMotion);
  syncDocumentFeltAttrs(next.feltTheme);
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
    } else if (e.key === DAILY_KEY) {
      cachedDaily = safeReadDaily();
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

export function getStatsSnapshot(): GameStatsMap {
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

export function getDailyStatsSnapshot(): DailyStats {
  ensureInit();
  return cachedDaily;
}

function getServerDailyStatsSnapshot(): DailyStats {
  return EMPTY_DAILY;
}

export function useDailyStats(): DailyStats {
  return useSyncExternalStore(subscribe, getDailyStatsSnapshot, getServerDailyStatsSnapshot);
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

function parseUtcDateMs(dateKey: string): number | null {
  const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

const DAY_MS = 86_400_000;
const SHIELD_COOLDOWN_DAYS = 7;

export interface DailyStreakState {
  displayStreak: number;
  shieldReady: boolean;
  shieldCooldownDays: number;
  savedActiveGap: boolean;
}

export function getDailyStreakState(daily: DailyStats, todayKey: string): DailyStreakState {
  const todayMs = parseUtcDateMs(todayKey);
  const lastMs = daily.lastCompletedDate ? parseUtcDateMs(daily.lastCompletedDate) : null;
  const shieldMs = daily.lastShieldDate ? parseUtcDateMs(daily.lastShieldDate) : null;

  let shieldReady = true;
  let shieldCooldownDays = 0;
  if (todayMs !== null && shieldMs !== null) {
    const daysSinceShield = Math.floor((todayMs - shieldMs) / DAY_MS);
    if (daysSinceShield < SHIELD_COOLDOWN_DAYS) {
      shieldReady = false;
      shieldCooldownDays = Math.max(1, SHIELD_COOLDOWN_DAYS - daysSinceShield);
    }
  }

  if (todayMs === null || lastMs === null || daily.currentStreak <= 0) {
    return { displayStreak: 0, shieldReady, shieldCooldownDays, savedActiveGap: false };
  }

  const gapDays = Math.round((todayMs - lastMs) / DAY_MS);
  if (gapDays <= 1) {
    return { displayStreak: daily.currentStreak, shieldReady, shieldCooldownDays, savedActiveGap: false };
  }
  if (gapDays === 2 && shieldReady) {
    return { displayStreak: daily.currentStreak, shieldReady, shieldCooldownDays, savedActiveGap: true };
  }
  return { displayStreak: 0, shieldReady, shieldCooldownDays, savedActiveGap: false };
}

export function recordDailyAttempt(
  dateKey: string,
  id: GameId,
  seed: string,
  outcome: MatchOutcome,
  score?: number | null,
): DailyStats {
  ensureInit();
  const key = `${dateKey}:${id}`;
  const prev = cachedDaily.history[key];
  const validScore = typeof score === "number" && Number.isFinite(score) ? score : null;
  const bestScore =
    validScore !== null
      ? prev?.bestScore !== null && prev?.bestScore !== undefined
        ? Math.max(prev.bestScore, validScore)
        : validScore
      : prev?.bestScore ?? null;
  const won = Boolean(prev?.won) || outcome === "win";
  const completedNow = won || (validScore !== null && validScore > 0);

  const history: Record<string, DailyAttempt> = {
    ...cachedDaily.history,
    [key]: {
      dateKey,
      gameId: id,
      seed,
      attempts: (prev?.attempts ?? 0) + 1,
      bestScore,
      won,
      completedAt: Date.now(),
    },
  };

  // Prune oldest daily entries beyond 90 records to keep storage compact
  const keys = Object.keys(history);
  if (keys.length > 90) {
    keys
      .sort((a, b) => history[a].completedAt - history[b].completedAt)
      .slice(0, keys.length - 90)
      .forEach((oldKey) => {
        delete history[oldKey];
      });
  }

  let currentStreak = cachedDaily.currentStreak;
  let bestStreak = cachedDaily.bestStreak;
  let lastCompletedDate = cachedDaily.lastCompletedDate;
  let lastShieldDate = cachedDaily.lastShieldDate ?? null;
  let lastShieldedMissedDate = cachedDaily.lastShieldedMissedDate ?? null;

  if (completedNow && lastCompletedDate !== dateKey) {
    const prevMs = lastCompletedDate ? parseUtcDateMs(lastCompletedDate) : null;
    const curMs = parseUtcDateMs(dateKey);
    if (prevMs !== null && curMs !== null && curMs - prevMs === DAY_MS) {
      currentStreak += 1;
    } else if (prevMs !== null && curMs !== null && curMs - prevMs === 2 * DAY_MS && currentStreak > 0) {
      const shieldPrevMs = lastShieldDate ? parseUtcDateMs(lastShieldDate) : null;
      if (shieldPrevMs === null || curMs - shieldPrevMs >= SHIELD_COOLDOWN_DAYS * DAY_MS) {
        currentStreak += 1;
        lastShieldDate = dateKey;
        lastShieldedMissedDate = new Date(prevMs + DAY_MS).toISOString().slice(0, 10);
      } else {
        currentStreak = 1;
      }
    } else if (prevMs === null || curMs === null || curMs > prevMs) {
      currentStreak = 1;
    }
    bestStreak = Math.max(bestStreak, currentStreak);
    lastCompletedDate = dateKey;
  }

  const next: DailyStats = {
    currentStreak,
    bestStreak,
    lastCompletedDate,
    lastShieldDate,
    lastShieldedMissedDate,
    history,
  };
  persistDaily(next);
  return next;
}

export function resetAllStats(): void {
  ensureInit();
  persistStats({});
  persistDaily(EMPTY_DAILY);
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

export function setFeltThemePref(feltTheme: FeltTheme): void {
  ensureInit();
  if (cachedPrefs.feltTheme === feltTheme) return;
  persistPrefs({ ...cachedPrefs, feltTheme });
}

export function setFxSkinPref(fxSkin: FxSkinId): void {
  ensureInit();
  if (cachedPrefs.fxSkin === fxSkin) return;
  persistPrefs({ ...cachedPrefs, fxSkin });
}

export function setProfileFramePref(profileFrame: ProfileFrameId): void {
  ensureInit();
  if (cachedPrefs.profileFrame === profileFrame) return;
  persistPrefs({ ...cachedPrefs, profileFrame });
}

export function setProfileTitlePref(profileTitle: string | null): void {
  ensureInit();
  if (cachedPrefs.profileTitle === profileTitle) return;
  persistPrefs({ ...cachedPrefs, profileTitle });
}

export function setSoundPackPref(soundPack: SoundPackId): void {
  ensureInit();
  if (cachedPrefs.soundPack === soundPack) return;
  persistPrefs({ ...cachedPrefs, soundPack });
}

export function setSignetPref(signet: string): void {
  ensureInit();
  const clean = signet.trim().slice(0, 2) || "◈";
  if (cachedPrefs.signet === clean) return;
  persistPrefs({ ...cachedPrefs, signet: clean });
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
      daily: cachedDaily,
    },
    null,
    2,
  );
}
