"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  getMaxRemoteSeats,
  isRemoteDuelSupported,
  type Difficulty,
  type GameId,
  type MatchConfig,
  type OpponentType,
} from "@/lib/ai/types";
import { fetchOllamaStatus, type OllamaStatus } from "@/lib/ai/ollamaClient";
import { getDailyGameId, getUtcDateKey, isSoloChallengeGame, SOLO_CHALLENGE_GAMES } from "@/lib/games/daily";
import { GAMES, getGameMeta } from "@/lib/games/registry";
import type { PeerRoomController } from "@/lib/net/peerSession";
import {
  getDailyStreakState,
  setMusicPref,
  setSfxPref,
  toggleFavoriteGame,
  useDailyStats,
  useGameStats,
  useInkwellPrefs,
} from "@/lib/games/stats";
import { useCanUseLocalOllama } from "@/lib/platform/device";
import { AsciiControllerLogo } from "@/components/AsciiControllerLogo";
import { GameGlyph, UiIcon } from "@/components/InkwellIcons";
import { CartridgePreview } from "@/components/CartridgePreview";
import { LauncherBackground } from "@/components/LauncherBackground";
import { OnlineLobbyBar } from "@/components/OnlineLobbyModal";
import { DownloadsModal } from "@/components/DownloadsModal";
import { PassportModal, type PassportTab } from "@/components/PassportModal";
import { RulesModal } from "@/components/RulesModal";
import { SettingsModal } from "@/components/SettingsModal";
import { LegalModal, type LegalTab } from "@/components/LegalModal";
import {
  formatFramedHandle,
  formatGemDisplay,
  SEASON_MILESTONES,
  WEEKLY_BOUNTIES,
} from "@/lib/economy/catalog";
import {
  respondFriendChallenge,
  useCloudPassport,
} from "@/lib/economy/passportStore";
import { audioBus } from "@/lib/sound/audioBus";
import { music } from "@/lib/sound/music";
import { sfx } from "@/lib/sound/sfx";

interface LauncherProps {
  config: MatchConfig;
  peerRoom: PeerRoomController;
  onChangeConfig: (next: MatchConfig) => void;
  onLaunch: (id: GameId) => void;
  onLaunchDaily?: (id?: GameId) => void;
}

const subscribeNoop = () => () => {};
const CATEGORIES = ["ALL", "FAVORITES", "BOARD", "CARD", "PAPER", "STRATEGY", "ARCADE", "MIND"] as const;
type CategoryFilter = (typeof CATEGORIES)[number];

export function Launcher({ config, peerRoom, onChangeConfig, onLaunch, onLaunchDaily }: LauncherProps) {
  const stats = useGameStats();
  const dailyStats = useDailyStats();
  const prefs = useInkwellPrefs();
  const passport = useCloudPassport();
  const canUseOllama = useCanUseLocalOllama();
  const dailyDateKey = useSyncExternalStore(subscribeNoop, () => getUtcDateKey(), () => "");
  const [dailyModeActive, setDailyModeActive] = useState(false);

  const [ollama, setOllama] = useState<OllamaStatus>({ online: false, models: [] });
  const [refreshingOllama, setRefreshingOllama] = useState(false);
  const [category, setCategory] = useState<CategoryFilter>("ALL");
  const [scopeFilter, setScopeFilter] = useState<"ALL" | "DAILY" | "ONLINE">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeId, setActiveId] = useState<GameId | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [passportTab, setPassportTab] = useState<PassportTab | null>(null);
  const [showDownloads, setShowDownloads] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [pendingDuelLaunch, setPendingDuelLaunch] = useState<{ friendHandle: string; gameId: GameId } | null>(null);
  const [busyChallengeId, setBusyChallengeId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    sfx.syncMutedFromStorage();
    music.setProfile("LAUNCHER", 0.25);
  }, []);

  useEffect(() => {
    if (activeId) {
      const m = getGameMeta(activeId);
      music.setIntensity(m.category === "ARCADE" ? 0.55 : 0.35);
    } else {
      music.setIntensity(0.25);
    }
  }, [activeId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (showRules || showSettings || showDownloads || legalTab || passportTab) return;
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (e.key === "/" && tag !== "input" && tag !== "textarea" && tag !== "select") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "Escape" && document.activeElement === searchInputRef.current) {
        setSearchQuery("");
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showRules, showSettings, showDownloads, legalTab, passportTab]);

  const checkOllama = useCallback(() => {
    setRefreshingOllama(true);
    fetchOllamaStatus().then((res) => {
      setOllama(res);
      setRefreshingOllama(false);
      if (res.online && res.models.length > 0 && !res.models.includes(config.ollamaModel)) {
        onChangeConfig({ ...config, ollamaModel: res.models[0] });
      }
    });
  }, [config, onChangeConfig]);

  useEffect(() => {
    if (!canUseOllama && config.opponent === "ollama") {
      onChangeConfig({ ...config, opponent: "luna" });
    }
  }, [canUseOllama, config, onChangeConfig]);

  useEffect(() => {
    if (!canUseOllama) return;
    let active = true;
    fetchOllamaStatus().then((res) => {
      if (!active) return;
      setOllama(res);
      if (res.online && res.models.length > 0 && !res.models.includes(config.ollamaModel)) {
        onChangeConfig({ ...config, ollamaModel: res.models[0] });
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUseOllama]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      ALL: GAMES.length,
      FAVORITES: prefs.favorites.length,
      BOARD: 0,
      CARD: 0,
      PAPER: 0,
      STRATEGY: 0,
      ARCADE: 0,
      MIND: 0,
    };
    for (const g of GAMES) counts[g.category]++;
    return counts;
  }, [prefs.favorites.length]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GAMES.filter((g) => {
      if (category === "FAVORITES" && !prefs.favorites.includes(g.id)) return false;
      if (category !== "ALL" && category !== "FAVORITES" && g.category !== category) return false;
      if (scopeFilter === "DAILY" && !isSoloChallengeGame(g.id)) return false;
      if (scopeFilter === "ONLINE" && !isRemoteDuelSupported(g.id)) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.subtitle.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        Boolean(g.keywords?.some((kw) => kw.toLowerCase().includes(q)))
      );
    });
  }, [category, scopeFilter, searchQuery, prefs.favorites]);

  const aggregateStats = useMemo(() => {
    let wins = 0;
    let played = 0;
    for (const entry of Object.values(stats)) {
      if (!entry) continue;
      wins += entry.wins;
      played += entry.played;
    }
    return { wins, played };
  }, [stats]);

  const { readyBounties, readySeason, claimableQuests } = useMemo(() => {
    if (!passport.signedIn) return { readyBounties: 0, readySeason: 0, claimableQuests: 0 };
    const claimedBounties = new Set(passport.claimedBounties);
    const bounties = WEEKLY_BOUNTIES.filter(
      (b) => !claimedBounties.has(b.id) && (passport.bountyProgress[b.id] ?? 0) >= b.target,
    ).length;
    const claimedSeason = new Set(passport.claimedSeasonTiers);
    const season = SEASON_MILESTONES.filter(
      (m) => !claimedSeason.has(m.id) && passport.seasonXp >= m.xpRequired,
    ).length;
    return { readyBounties: bounties, readySeason: season, claimableQuests: bounties + season };
  }, [passport.signedIn, passport.claimedBounties, passport.bountyProgress, passport.claimedSeasonTiers, passport.seasonXp]);

  const incomingFriendCount = passport.signedIn ? passport.incomingFriendRequests.length : 0;
  const incomingChallengeCount = passport.signedIn ? passport.incomingChallenges.length : 0;
  const incomingAlerts = incomingFriendCount + incomingChallengeCount;

  const hoveredGame = useMemo(() => (activeId ? getGameMeta(activeId) : null), [activeId]);
  const dailyGameId = dailyDateKey ? getDailyGameId(dailyDateKey) : "tetris";
  const dailyMeta = useMemo(() => getGameMeta(dailyGameId), [dailyGameId]);
  const featuredDailyAttempt = dailyDateKey ? dailyStats.history[`${dailyDateKey}:${dailyGameId}`] : undefined;
  const dailyStreakState = dailyDateKey ? getDailyStreakState(dailyStats, dailyDateKey) : null;
  const resumeId = prefs.recent[0] ?? "wingbeat";
  const resumeMeta = useMemo(() => getGameMeta(resumeId), [resumeId]);
  const hasRecent = prefs.recent.length > 0;

  const triggerLaunch = useCallback(
    (id: GameId) => {
      if (dailyModeActive && isSoloChallengeGame(id) && onLaunchDaily) {
        onLaunchDaily(id);
        return;
      }
      onLaunch(id);
    },
    [dailyModeActive, onLaunch, onLaunchDaily],
  );

  const setOpponent = (opponent: OpponentType) => {
    sfx.click();
    onChangeConfig({ ...config, opponent });
  };

  const setDifficulty = (difficulty: Difficulty) => {
    sfx.click();
    onChangeConfig({ ...config, difficulty });
  };

  return (
    <div className="relative flex-1 bg-[#070707] text-[#ededed] flex flex-col">
      <LauncherBackground
        hoverColors={
          hoveredGame ? [hoveredGame.palette.rgbPrimary, hoveredGame.palette.rgbSecondary] : null
        }
        hoverGlyph={hoveredGame?.glyph ?? null}
      />
      {prefs.crtScanlines && <div className="fixed inset-0 z-30 crt-scanlines" />}

      <header className="relative z-10 border-b border-[#242424] bg-[#0a0a0a]">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-4">
          {/* Brand & Status Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden xl:block shrink-0">
              <AsciiControllerLogo />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                <h1 className="text-lg sm:text-2xl font-bold tracking-[0.16em] text-[#f5c451] shrink-0">
                  INKWELL
                </h1>
                <span className="text-[10px] px-1.5 py-0.5 border border-[#262626] text-[#858585] tabular-nums shrink-0">
                  {GAMES.length} GAMES
                </span>
                {aggregateStats.played > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 border border-[#1e3a2e] text-[#4ade80] tabular-nums shrink-0">
                    {aggregateStats.wins}W · {aggregateStats.played} PLAYED
                  </span>
                )}
              </div>
              <p className="text-[11px] sm:text-xs text-[#858585] leading-snug">
                Classic board, card &amp; arcade games — Solo, Pass &amp; Play, Online.
              </p>
            </div>
          </div>

          {/* Primary Identity, Quests, Gems & Compact Utility Dock */}
          <div className="flex flex-col items-stretch md:items-end gap-1.5 min-w-0 shrink-0">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between md:justify-end gap-1 sm:gap-1.5 min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setPassportTab("PASSPORT");
                }}
                title="Player Profile, Google Login & Themes"
                aria-label="Player Profile and Passport"
                className="min-w-0 flex-1 sm:flex-initial max-w-[175px] sm:max-w-[220px] px-2.5 py-1.5 text-[11px] sm:text-xs border border-[#2e2e2e] bg-[#101010] text-[#ededed] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer tabular-nums inline-flex items-center gap-1.5 active:scale-[0.98]"
              >
                <span
                  className={`inline-block w-1.5 h-1.5 shrink-0 ${
                    passport.signedIn ? "bg-[#4ade80]" : "bg-[#f5c451]"
                  }`}
                />
                <span className="text-[#ededed] font-bold truncate">
                  {prefs.signet} {formatFramedHandle(prefs.playerName, prefs.profileFrame)}
                </span>
                {incomingAlerts > 0 && (
                  <span
                    title={`${incomingAlerts} pending friend/duel notification${incomingAlerts > 1 ? "s" : ""}`}
                    className="px-1 text-[9px] bg-[#4ade80] text-[#070707] font-bold tabular-nums shrink-0"
                  >
                    +{incomingAlerts}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setPassportTab("SHOP");
                }}
                title={passport.isFounder ? "Founder Account · Unlimited Gems" : "Gems Balance & Shop"}
                aria-label="Gems balance and Shop"
                className={`whitespace-nowrap shrink-0 px-2 py-1.5 text-[11px] sm:text-xs border cursor-pointer font-bold tabular-nums inline-flex items-center gap-1 active:scale-[0.98] ${
                  passport.isFounder
                    ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451]"
                    : "border-[#854d0e]/70 bg-[#141008] text-[#f5c451] hover:border-[#f5c451] hover:bg-[#f5c451]/15"
                }`}
              >
                <UiIcon kind="gem" className="w-3.5 h-3.5 text-[#f5c451]" />
                <span>{passport.signedIn ? formatGemDisplay(passport.profile?.gems_balance, passport.isFounder) : 0}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setPassportTab(readyBounties === 0 && readySeason > 0 ? "SEASON" : "BOUNTIES");
                }}
                title="Weekly Quests & Season Pass"
                aria-label="Quests"
                className={`whitespace-nowrap shrink-0 px-2.5 py-1.5 text-[11px] sm:text-xs border cursor-pointer font-bold inline-flex items-center gap-1.5 active:scale-[0.98] ${
                  claimableQuests > 0
                    ? "border-[#4ade80] bg-[#052e16]/45 text-[#4ade80] hover:bg-[#052e16]/75"
                    : "border-[#262626] bg-[#0d0d0d] text-[#d4d4d4] hover:border-[#f5c451] hover:text-[#f5c451]"
                }`}
              >
                <UiIcon kind="quest" className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Quests</span>
                {claimableQuests > 0 && (
                  <span className="px-1 text-[9px] bg-[#4ade80] text-[#070707] font-bold tabular-nums">
                    {claimableQuests}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setPassportTab("LEADERBOARD");
                }}
                title="Global Leaderboards"
                aria-label="Ranks"
                className="whitespace-nowrap shrink-0 px-2.5 py-1.5 text-[11px] sm:text-xs border border-[#262626] bg-[#0d0d0d] text-[#a3a3a3] hover:border-[#38bdf8] hover:text-[#38bdf8] cursor-pointer font-bold inline-flex items-center gap-1.5 active:scale-[0.98]"
              >
                <UiIcon kind="trophy" className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Ranks</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setPassportTab("SHOP");
                }}
                title="Cosmetics & Audio Shop"
                className="whitespace-nowrap shrink-0 px-2.5 py-1.5 text-[11px] sm:text-xs border border-[#f5c451]/60 bg-[#f5c451]/10 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer font-bold active:scale-[0.98] transition-colors"
              >
                ◈ Shop
              </button>
            </div>

            <div className="inline-flex items-center justify-between md:justify-end border border-[#222222] bg-[#070707] divide-x divide-[#222222] max-w-full overflow-x-auto">
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  const next = !prefs.sfxMuted;
                  setSfxPref(next);
                  if (!next) sfx.click();
                }}
                aria-pressed={!prefs.sfxMuted}
                title="Toggle sound effects (SFX)"
                className={`whitespace-nowrap px-2 sm:px-2.5 py-1.5 text-[11px] cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  prefs.sfxMuted
                    ? "text-[#666666]"
                    : "text-[#d4d4d4] hover:bg-[#141414] hover:text-[#f5c451]"
                }`}
              >
                <UiIcon kind={prefs.sfxMuted ? "sound-off" : "sound-on"} className="w-3 h-3" />
                <span>SFX</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  const next = !prefs.musicMuted;
                  setMusicPref(next);
                  sfx.click();
                }}
                aria-pressed={!prefs.musicMuted}
                title="Toggle background synth music"
                className={`whitespace-nowrap px-2 sm:px-2.5 py-1.5 text-[11px] cursor-pointer inline-flex items-center gap-1 transition-colors ${
                  prefs.musicMuted
                    ? "text-[#666666]"
                    : "text-[#d4d4d4] hover:bg-[#141414] hover:text-[#f5c451]"
                }`}
              >
                <span>{prefs.musicMuted ? "♪ Off" : "♪ On"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setShowSettings(true);
                }}
                aria-label="Settings"
                className="whitespace-nowrap px-2 sm:px-2.5 py-1.5 text-[11px] text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed] cursor-pointer inline-flex items-center gap-1 transition-colors"
              >
                <UiIcon kind="settings" className="w-3 h-3" />
                <span className="hidden sm:inline">Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setShowDownloads(true);
                }}
                aria-label="Downloads"
                className="whitespace-nowrap px-2 sm:px-2.5 py-1.5 text-[11px] font-bold text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] transition-colors cursor-pointer"
              >
                <span className="sm:hidden">↓ Apps</span>
                <span className="hidden sm:inline">↓ Downloads</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setShowRules(true);
                }}
                aria-label="Rules"
                className="whitespace-nowrap px-2 sm:px-2.5 py-1.5 text-[11px] text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed] cursor-pointer transition-colors"
              >
                <span className="sm:hidden">? Rules</span>
                <span className="hidden sm:inline">Rules</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <section className="relative z-10 border-b border-[#1e1e1e] bg-[#090909]">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2 sm:py-2.5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="text-[11px] text-[#737373] mr-1">Mode</span>
            {(
              [
                { id: "luna", label: "Solo vs Luna" },
                ...(canUseOllama ? [{ id: "ollama" as const, label: "Local Ollama" }] : []),
                { id: "friend", label: "Pass & Play" },
                { id: "remote", label: "Online P2P" },
              ] as const
            ).map((opt) => {
              const active = config.opponent === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOpponent(opt.id)}
                  className={`px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs border transition-colors cursor-pointer ${
                    active
                      ? opt.id === "remote"
                        ? "border-[#ededed] bg-[#ededed]/10 text-[#ededed] font-bold"
                        : "border-[#f5c451] bg-[#f5c451]/10 text-[#f5c451] font-bold"
                      : "border-[#222222] text-[#a3a3a3] hover:border-[#3c3c3c] hover:text-[#ededed]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}

            {config.opponent === "ollama" && (
              <div className="flex flex-wrap items-center gap-2 ml-1">
                <span
                  className={`text-[10px] px-2 py-1 border ${
                    ollama.online
                      ? "border-emerald-500/40 text-emerald-400"
                      : "border-rose-500/40 text-rose-400"
                  }`}
                >
                  {ollama.online ? "● ONLINE" : "○ OFFLINE"}
                </span>
                <select
                  aria-label="Ollama model"
                  value={config.ollamaModel}
                  onChange={(e) => onChangeConfig({ ...config, ollamaModel: e.target.value })}
                  className="bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs px-2.5 py-1 text-[#ededed] focus-visible:outline-1 focus-visible:outline-[#f5c451] outline-none max-w-[200px]"
                >
                  {(ollama.models.length > 0
                    ? ollama.models
                    : ["llama3.2:3b", "qwen2.5-coder:7b", "deepseek-r1:8b"]
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    checkOllama();
                  }}
                  title="Refresh local Ollama models"
                  className="px-2 py-1 text-[10px] border border-[#242424] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
                >
                  {refreshingOllama ? "..." : "↻"}
                </button>
              </div>
            )}
          </div>

          {(config.opponent === "luna" || config.opponent === "ollama") && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#737373] mr-1">AI</span>
              {(["casual", "tactical", "ruthless"] as const).map((d) => {
                const active = config.difficulty === d;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    className={`px-2.5 py-1 text-[11px] capitalize border transition-colors cursor-pointer ${
                      active
                        ? "border-[#ededed] bg-[#ededed]/10 text-[#ededed] font-bold"
                        : "border-[#222222] text-[#a3a3a3] hover:text-[#ededed]"
                    }`}
                  >
                    {d === "ruthless" ? "Hard" : d}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {config.opponent === "remote" && (
        <div className="relative z-20">
          <OnlineLobbyBar peerRoom={peerRoom} onLaunchGame={triggerLaunch} />
          {pendingDuelLaunch && (peerRoom.status === "hosting" || peerRoom.status === "connected") && (
            <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-1">
              <div className="border border-[#f5c451]/60 bg-[#141008] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#f5c451] font-bold inline-flex items-center gap-1.5">
                  <UiIcon kind="duel" className="w-3.5 h-3.5" />
                  <span>
                    Duel Invite sent to @{pendingDuelLaunch.friendHandle} · {getGameMeta(pendingDuelLaunch.gameId).title} · Room {peerRoom.roomCode}
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  {peerRoom.status === "connected" && peerRoom.role === "host" ? (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        const gid = pendingDuelLaunch.gameId;
                        setPendingDuelLaunch(null);
                        triggerLaunch(gid);
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] bg-[#4ade80] text-[#070707] cursor-pointer"
                    >
                      Launch {getGameMeta(pendingDuelLaunch.gameId).title}
                    </button>
                  ) : (
                    <span className="text-[10px] text-[#a3a3a3]">Waiting for @{pendingDuelLaunch.friendHandle} to accept...</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setPendingDuelLaunch(null)}
                    className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#ededed] cursor-pointer"
                  >
                    Hide
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {passport.signedIn && passport.incomingChallenges.length > 0 && (
        <div className="relative z-20 max-w-6xl w-full mx-auto px-3 sm:px-4 pt-2">
          <div className="border border-[#f5c451] bg-[#141008] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs animate-banner-wipe">
            {(() => {
              const ch = passport.incomingChallenges[0];
              const gTitle = getGameMeta(ch.gameId)?.title ?? ch.gameId.toUpperCase();
              return (
                <>
                  <div className="inline-flex items-center gap-2 min-w-0">
                    <UiIcon kind="duel" className="w-3.5 h-3.5 text-[#f5c451] shrink-0" />
                    <span className="font-bold text-[#f2f2f2] truncate">
                      @{ch.handle} challenged you to <span className="text-[#f5c451]">{gTitle}</span>
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 border border-[#854d0e] text-[#fde047] tabular-nums shrink-0">
                      {ch.roomCode}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyChallengeId === ch.challengeId}
                      onClick={async () => {
                        audioBus.unlock();
                        sfx.click();
                        setBusyChallengeId(ch.challengeId);
                        const res = await respondFriendChallenge(ch.challengeId, true);
                        setBusyChallengeId(null);
                        if (res.ok && res.roomCode) {
                          onChangeConfig({ ...config, opponent: "remote" });
                          void peerRoom.joinRoom(res.roomCode);
                        }
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                    >
                      {busyChallengeId === ch.challengeId ? "Joining..." : "Accept & Join"}
                    </button>
                    <button
                      type="button"
                      disabled={busyChallengeId === ch.challengeId}
                      onClick={async () => {
                        sfx.click();
                        setBusyChallengeId(ch.challengeId);
                        await respondFriendChallenge(ch.challengeId, false);
                        setBusyChallengeId(null);
                      }}
                      className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-3 sm:px-4 py-3 sm:py-4">
        {/* Clean Gamer Quick-Start Row */}
        <section
          aria-label="Quick start actions"
          className="grid grid-cols-1 md:grid-cols-3 gap-2.5 mb-4"
        >
          {/* 1. Continue / Quick Pick */}
          <button
            type="button"
            disabled={
              config.opponent === "remote" &&
              (!isRemoteDuelSupported(resumeMeta.id) ||
                peerRoom.status !== "connected" ||
                peerRoom.role === "guest")
            }
            onClick={() => {
              audioBus.unlock();
              sfx.click();
              triggerLaunch(resumeMeta.id);
            }}
            className="text-left border border-[#242424] bg-[#0c0c0c] hover:border-[#ededed]/70 p-3 flex flex-col justify-between gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-1 focus-visible:outline-[#f5c451]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold tracking-wider text-[#858585] uppercase">
                {hasRecent ? "Jump Back In" : "Quick Pick"}
              </span>
              <span className="text-[10px] text-[#737373]">{resumeMeta.players}</span>
            </div>
            <div className="flex items-center gap-2 font-bold text-sm" style={{ color: resumeMeta.palette.primary }}>
              <GameGlyph id={resumeMeta.id} className="w-4 h-4 shrink-0" />
              <span className="truncate">{resumeMeta.title}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#858585] tabular-nums">
              <span className="truncate">
                {stats[resumeMeta.id]?.bestScore !== null && stats[resumeMeta.id]?.bestScore !== undefined
                  ? `Best ${stats[resumeMeta.id]!.bestScore} pts`
                  : resumeMeta.subtitle}
              </span>
              <span className="text-[#ededed] shrink-0 font-bold">Play →</span>
            </div>
          </button>

          {/* 2. Daily Challenge */}
          {onLaunchDaily && (
            <div className="border border-[#854d0e]/70 bg-[#0c0c0c] hover:border-[#f5c451]/70 p-3 flex flex-col justify-between gap-1.5 transition-colors">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[10px] font-bold tracking-wider text-[#f5c451] uppercase inline-flex items-center gap-1">
                  <UiIcon kind="star-filled" className="w-2.5 h-2.5" />
                  <span>Daily Challenge</span>
                </span>
                <span className="text-[10px] text-[#737373] tabular-nums">{dailyDateKey || "Today"}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  sfx.click();
                  onLaunchDaily(dailyGameId);
                }}
                className="text-left flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-1 focus-visible:outline-[#f5c451]"
              >
                <span className="font-bold text-sm inline-flex items-center gap-2 min-w-0" style={{ color: dailyMeta.palette.primary }}>
                  <GameGlyph id={dailyMeta.id} className="w-4 h-4 shrink-0" />
                  <span className="truncate">{dailyMeta.title}</span>
                </span>
                <span className="text-[11px] font-bold text-[#f5c451] shrink-0">
                  {featuredDailyAttempt?.bestScore !== null && featuredDailyAttempt?.bestScore !== undefined
                    ? `${featuredDailyAttempt.bestScore} pts`
                    : "Play →"}
                </span>
              </button>
              <div className="flex items-center justify-between gap-1.5 flex-wrap text-[10px] tabular-nums">
                <span className="text-[#858585] truncate">
                  {dailyStreakState && dailyStreakState.displayStreak > 0
                    ? `${dailyStreakState.displayStreak}d streak`
                    : dailyMeta.subtitle}
                  {dailyStreakState?.savedActiveGap
                    ? " · Shield active"
                    : dailyStreakState?.shieldReady && dailyStreakState.displayStreak > 0
                      ? " · Shield ready"
                      : ""}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setDailyModeActive((v) => !v);
                  }}
                  aria-pressed={dailyModeActive}
                  title={`Apply today's Daily Seed across all ${SOLO_CHALLENGE_GAMES.length} solo games`}
                  className={`px-1.5 py-0.5 border cursor-pointer ${
                    dailyModeActive
                      ? "border-[#4ade80] text-[#4ade80]"
                      : "border-[#242424] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {dailyModeActive ? "Daily Seed: On" : "Seed All: Off"}
                </button>
              </div>
            </div>
          )}

          {/* 3. Multiplayer */}
          <div className="text-left border border-[#14532d]/80 bg-[#0c0c0c] hover:border-[#4ade80]/70 p-3 flex flex-col justify-between gap-1.5 transition-colors">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold tracking-wider text-[#4ade80] uppercase">
                Online Arena
              </span>
              <span className="text-[10px] text-[#737373] tabular-nums">2–4 Players</span>
            </div>
            <button
              type="button"
              onClick={() => {
                audioBus.unlock();
                sfx.click();
                if (peerRoom.status === "connected") {
                  onChangeConfig({ ...config, opponent: "remote" });
                  setScopeFilter("ONLINE");
                  return;
                }
                if (peerRoom.quickMatchStatus === "searching") {
                  peerRoom.cancelQuickMatch();
                  return;
                }
                onChangeConfig({ ...config, opponent: "remote" });
                peerRoom.findQuickMatch("ANY");
              }}
              className="text-left font-bold text-sm text-[#ededed] hover:text-[#f5c451] truncate cursor-pointer"
            >
              {peerRoom.status === "connected"
                ? `Room ${peerRoom.roomCode} · ${peerRoom.seats.filter((s) => s.connected).length}/${peerRoom.maxSeats} in lobby`
                : peerRoom.quickMatchStatus === "searching"
                  ? "Searching for a match..."
                  : "Play Online with Friends"}
            </button>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#858585]">
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  sfx.click();
                  onChangeConfig({ ...config, opponent: "remote" });
                  if (peerRoom.quickMatchStatus === "searching") {
                    peerRoom.cancelQuickMatch();
                  } else {
                    peerRoom.findQuickMatch("ANY");
                  }
                }}
                className="text-[#f5c451] font-bold hover:underline cursor-pointer"
              >
                {peerRoom.quickMatchStatus === "searching" ? "Cancel Search" : "Quick Match"}
              </button>
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  sfx.click();
                  if (peerRoom.status === "connected") {
                    onChangeConfig({ ...config, opponent: "remote" });
                    setScopeFilter("ONLINE");
                    return;
                  }
                  onChangeConfig({ ...config, opponent: "remote" });
                  void peerRoom.hostRoom({ maxSeats: 4 });
                }}
                className="text-[#4ade80] shrink-0 font-bold hover:underline cursor-pointer"
              >
                {peerRoom.status === "connected" ? "Show Online Games" : "Host Room →"}
              </button>
            </div>
          </div>
        </section>

        {/* Remaining recent quick links */}
        {prefs.recent.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-3 pb-2.5 border-b border-[#1a1a1a]">
            <span className="text-[10px] tracking-widest text-[#858585]">RECENT:</span>
            {prefs.recent.slice(1).map((id) => {
              const g = getGameMeta(id);
              const blockedRemote =
                config.opponent === "remote" &&
                (!isRemoteDuelSupported(g.id) || peerRoom.status !== "connected" || peerRoom.role === "guest");
              return (
                <button
                  key={id}
                  type="button"
                  disabled={blockedRemote}
                  onClick={() => {
                    if (blockedRemote) return;
                    sfx.click();
                    triggerLaunch(id);
                  }}
                  className={`px-2 py-1 text-[11px] border border-[#242424] bg-[#0d0d0d] transition-colors inline-flex items-center gap-1.5 ${
                    blockedRemote ? "opacity-45 cursor-not-allowed" : "hover:border-[#ededed] cursor-pointer"
                  }`}
                  style={{ color: g.palette.primary }}
                >
                  <GameGlyph id={g.id} className="w-3 h-3" />
                  <span>{g.title}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Filter pills + Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => {
              const count = categoryCounts[cat];
              if (cat === "FAVORITES" && count === 0 && category !== "FAVORITES") return null;
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setCategory(cat);
                  }}
                  className={`px-2.5 py-1 text-[11px] border transition-colors cursor-pointer tabular-nums ${
                    active
                      ? "border-[#ededed] text-[#ededed] bg-white/5 font-bold"
                      : "border-[#242424] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {cat === "FAVORITES" ? (
                    <span className="inline-flex items-center gap-1">
                      <UiIcon kind="star-filled" className="w-2.5 h-2.5" />
                      <span>SAVED ({count})</span>
                    </span>
                  ) : `${cat} (${count})`}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex border border-[#242424] bg-[#0a0a0a] text-[10px]">
              {(
                [
                  ["ALL", "ALL"],
                  ["DAILY", "DAILY"],
                  ["ONLINE", "2P+"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setScopeFilter(key);
                  }}
                  className={`px-2 py-1 transition-colors cursor-pointer ${
                    scopeFilter === key
                      ? "bg-[#f5c451]/15 text-[#f5c451] font-bold"
                      : "text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative flex-1 sm:flex-none sm:w-52">
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Search games"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search games... ( / )"
                className="w-full bg-[#0a0a0a] border border-[#242424] focus:border-[#f5c451] px-2.5 py-1 text-base sm:text-xs text-[#ededed] placeholder:text-[#707070] outline-none"
              />
            </div>
            <span className="text-[11px] text-[#858585] tabular-nums shrink-0">
              {filtered.length}/{GAMES.length}
            </span>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="border border-[#242424] bg-[#0d0d0d] p-8 text-center space-y-2">
            <p className="text-sm text-[#ededed] font-bold">NO MATCHING CARTRIDGES</p>
            <p className="text-xs text-[#858585]">
              Clear your search filter or switch categories to inspect all {GAMES.length} cabinets.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setCategory("ALL");
              }}
              className="mt-2 px-4 py-1.5 text-xs border border-[#f5c451] text-[#f5c451] cursor-pointer"
            >
              [ RESET FILTERS ]
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-4">
            {filtered.map((game) => {
              const isActive = activeId === game.id;
              const isFav = prefs.favorites.includes(game.id);
              const stat = stats[game.id];

              return (
                <div
                  key={game.id}
                  onMouseEnter={() => setActiveId(game.id)}
                  onMouseLeave={() => setActiveId(null)}
                  className="group relative border border-[#222222] bg-[#0b0b0b] hover:bg-[#121212] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] flex flex-col"
                  style={{
                    borderColor: isActive ? game.palette.primary : undefined,
                  }}
                >
                  <button
                    type="button"
                    aria-label={isFav ? `Remove ${game.title} from saved` : `Save ${game.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      sfx.click();
                      toggleFavoriteGame(game.id);
                    }}
                    className={`absolute top-1.5 right-1.5 z-10 min-w-[34px] min-h-[34px] flex items-center justify-center text-xs border bg-[#070707]/85 cursor-pointer transition-opacity focus-visible:outline-1 focus-visible:outline-[#f5c451] focus-visible:outline-offset-2 ${
                      isFav ? "opacity-100" : "opacity-60 sm:opacity-0 sm:group-hover:opacity-100"
                    }`}
                    style={{
                      borderColor: isFav ? "#facc15" : "#2e2e2e",
                      color: isFav ? "#facc15" : "#858585",
                    }}
                  >
                    <UiIcon kind={isFav ? "star-filled" : "star"} className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    disabled={config.opponent === "remote" && (!isRemoteDuelSupported(game.id) || peerRoom.status !== "connected" || peerRoom.role === "guest")}
                    onFocus={() => setActiveId(game.id)}
                    onBlur={() => setActiveId(null)}
                    onClick={() => {
                      sfx.click();
                      triggerLaunch(game.id);
                    }}
                    className={`text-left focus-visible:outline-1 focus-visible:outline-[#f5c451] focus-visible:outline-offset-2 flex-1 flex flex-col w-full ${
                      config.opponent === "remote" && !isRemoteDuelSupported(game.id)
                        ? "opacity-45 cursor-not-allowed"
                        : config.opponent === "remote" && (peerRoom.status !== "connected" || peerRoom.role === "guest")
                          ? "cursor-not-allowed"
                          : "cursor-pointer"
                    }`}
                  >
                    <CartridgePreview game={game} hovered={isActive} />
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2 w-full">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="inline-flex items-center gap-1.5 text-sm font-bold tracking-wide"
                            style={{ color: game.palette.primary }}
                          >
                            <GameGlyph id={game.id} className="w-3.5 h-3.5" />
                            <span>{game.title}</span>
                          </span>
                        </div>
                        <p className="text-xs text-[#a3a3a3] mt-0.5">{game.subtitle}</p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#181818] text-[10px] text-[#737373] tabular-nums">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{game.category}</span>
                          <span>·</span>
                          <span>
                            {isRemoteDuelSupported(game.id) && config.opponent === "remote"
                              ? getMaxRemoteSeats(game.id) === 4
                                ? "2–4P"
                                : "2P"
                              : game.players}
                          </span>
                          {stat && stat.played > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-[#d4d4d4]">
                                {stat.bestScore !== null ? `Best ${stat.bestScore}` : `${stat.wins}W·${stat.losses}L`}
                              </span>
                            </>
                          )}
                        </div>
                        <span
                          className="font-bold opacity-75 group-hover:opacity-100 transition-opacity shrink-0"
                          style={{
                            color:
                              config.opponent === "remote" && !isRemoteDuelSupported(game.id)
                                ? "#707070"
                                : game.palette.primary,
                          }}
                        >
                          {config.opponent === "remote" && !isRemoteDuelSupported(game.id)
                            ? "Local only"
                            : config.opponent === "remote" && peerRoom.status !== "connected"
                              ? "Link room"
                              : config.opponent === "remote" && peerRoom.role === "guest"
                                ? "Host picks"
                                : config.opponent === "remote" &&
                                    peerRoom.seats.filter((s) => s.connected).length > getMaxRemoteSeats(game.id)
                                  ? "2P · Watch"
                                  : "Play →"}
                        </span>
                      </div>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <footer className="relative z-10 border-t border-[#242424] bg-[#0a0a0a]/94 py-4 mt-6">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#858585]">
          <span>MIT LICENSE · &copy; 2026 SHREEPRASANDH K · INKWELL ASCII ARCADE.</span>
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <a
              href="https://vanguardz.in"
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => sfx.click()}
              className="group inline-flex items-center gap-1 border border-[#f5c451]/60 bg-[#f5c451]/10 hover:bg-[#f5c451] hover:border-[#f5c451] px-2.5 py-1 text-[11px] font-bold tracking-wider text-[#f5c451] hover:text-[#070707] transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.98]"
            >
              <span>[ VANGUARDZ.IN · PLAY NOW</span>
              <span className="inline-flex items-center transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0.5">
                <UiIcon kind="arrow-ur" className="w-3 h-3" />
              </span>
              <span>]</span>
            </a>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowDownloads(true);
              }}
              className="hover:text-[#ededed] cursor-pointer"
            >
              [ ↓ DOWNLOADS ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowRules(true);
              }}
              className="hover:text-[#ededed] cursor-pointer"
            >
              [ RULES MANUAL ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setLegalTab("privacy");
              }}
              className="hover:text-[#ededed] cursor-pointer"
            >
              [ PRIVACY POLICY ]
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setLegalTab("terms");
              }}
              className="hover:text-[#ededed] cursor-pointer"
            >
              [ TERMS &amp; CONDITIONS ]
            </button>
          </div>
        </div>
      </footer>

      {showDownloads && <DownloadsModal onClose={() => setShowDownloads(false)} />}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {passportTab && (
        <PassportModal
          initialTab={passportTab}
          currentRoomCode={
            peerRoom.role === "host" && (peerRoom.status === "hosting" || peerRoom.status === "connected")
              ? peerRoom.roomCode
              : null
          }
          onChallengeFriend={async (friend, gameId) => {
            onChangeConfig({ ...config, opponent: "remote" });
            const roomCode =
              peerRoom.role === "host" && (peerRoom.status === "hosting" || peerRoom.status === "connected")
                ? peerRoom.roomCode
                : await peerRoom.hostRoom({ maxSeats: 2 });
            setPendingDuelLaunch({ friendHandle: friend.handle, gameId });
            return roomCode;
          }}
          onJoinChallengeRoom={(roomCode) => {
            onChangeConfig({ ...config, opponent: "remote" });
            setPassportTab(null);
            void peerRoom.joinRoom(roomCode);
          }}
          onClose={() => setPassportTab(null)}
          onLaunchDaily={() => {
            setPassportTab(null);
            if (onLaunchDaily) {
              onLaunchDaily(dailyGameId);
            } else {
              onLaunch(dailyGameId);
            }
          }}
        />
      )}
      {legalTab && (
        <LegalModal
          tab={legalTab}
          onChangeTab={setLegalTab}
          onClose={() => setLegalTab(null)}
        />
      )}
    </div>
  );
}
