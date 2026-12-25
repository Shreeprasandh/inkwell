"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  getDailyStreakState,
  recordDailyAttempt,
  recordMatchResult,
  resolveReducedMotion,
  setMusicPref,
  setSfxPref,
  useDailyStats,
  useGameStats,
  useInkwellPrefs,
  type GameStatEntry,
} from "@/lib/games/stats";
import type { ActiveRunMode } from "@/lib/games/daily";
import {
  getMaxRemoteSeats,
  QUICK_REACTION_TAGS,
  type GameId,
  type GameMeta,
  type MatchConfig,
  type MatchEndOutcome,
  type RemoteSession,
} from "@/lib/ai/types";
import { clearHudState, emitAsciiFx, useGameFx, type AsciiFxKind, type AsciiFxPayload } from "@/lib/ascii/fx";
import { resolveFeltStageStyle } from "@/lib/economy/catalog";
import {
  completeVerifiedMatchTicket,
  startVerifiedMatchTicket,
  useCloudPassport,
} from "@/lib/economy/passportStore";
import { AmbientAsciiField } from "@/components/AmbientAsciiField";
import { GameGlyph, UiIcon } from "@/components/InkwellIcons";
import { MatchOutcomeBanner, type MatchOutcomeKind } from "@/components/MatchOutcomeBanner";
import { RulesModal } from "@/components/RulesModal";
import { SettingsModal } from "@/components/SettingsModal";
import { audioBus } from "@/lib/sound/audioBus";
import { music } from "@/lib/sound/music";
import { sfx } from "@/lib/sound/sfx";

interface GameShellProps {
  game: GameMeta;
  config: MatchConfig;
  remote?: RemoteSession;
  statusLine: string;
  commentary?: string;
  matchKey: number;
  explicitOutcome?: { kind: MatchEndOutcome; score?: number } | null;
  explicitScore?: number | null;
  runMode?: ActiveRunMode | null;
  onRetrySeed?: () => void;
  onBack: () => void;
  onReset: () => void;
  children: ReactNode;
}

const FRAME_CONFIG: Record<
  GameMeta["category"],
  {
    corners: [string, string, string, string];
    badge: string;
    surfaceBg: string;
    innerBorderStyle: "solid" | "dashed" | "double";
    ruleGlyph: string;
  }
> = {
  ARCADE: {
    corners: ["╔", "╗", "╚", "╝"],
    badge: "CRT CABINET",
    surfaceBg: "#070707",
    innerBorderStyle: "double",
    ruleGlyph: "══",
  },
  BOARD: {
    corners: ["┏", "┓", "┗", "┛"],
    badge: "PARLOR INLAY",
    surfaceBg: "#080808",
    innerBorderStyle: "double",
    ruleGlyph: "━━",
  },
  CARD: {
    corners: ["╭", "╮", "╰", "╯"],
    badge: "VELVET SALOON",
    surfaceBg: "#080908",
    innerBorderStyle: "solid",
    ruleGlyph: "──",
  },
  PAPER: {
    corners: ["+", "+", "+", "+"],
    badge: "INK LEDGER",
    surfaceBg: "#090909",
    innerBorderStyle: "dashed",
    ruleGlyph: "╌╌",
  },
  STRATEGY: {
    corners: ["┌", "┐", "└", "┘"],
    badge: "TACTICAL HUD",
    surfaceBg: "#070808",
    innerBorderStyle: "solid",
    ruleGlyph: "┼─",
  },
  MIND: {
    corners: ["◈", "◈", "◈", "◈"],
    badge: "LOGIC VAULT",
    surfaceBg: "#070708",
    innerBorderStyle: "solid",
    ruleGlyph: "◈─",
  },
};

const GAME_CABINET_LABEL: Record<GameId, string> = {
  chess: "64-SQUARE GRANDMASTER BOARD",
  ludo: "FOUR-KINGDOM RACE TRACK",
  "snakes-ladders": "100-TILE SERPENT ASCENT",
  checkers: "DIAGONAL CROWN ARENA",
  reversi: "OTHELLO DISC FLIP GRID",
  gomoku: "FIVE-IN-A-ROW LATTICE",
  mancala: "ANCESTRAL STONE PITS",
  uno: "COLOR-MATCH ACTION DECK",
  rummy: "13-CARD MELD TABLE",
  ace: "HIGH-STAKES ACE DUEL",
  bluff: "DECEPTION CARD PILE",
  blackjack: "CASINO TWENTY-ONE FELT",
  "liars-dice": "TAVERN CUP BLUFFS",
  bingo: "5×5 NUMBER CAGE",
  "dots-boxes": "CHALK TERRITORY LATTICE",
  sos: "TRIAD STRIKE LEDGER",
  hangman: "GALLOWS CIPHER SCRIBE",
  wordcrack: "FIVE-LETTER CIPHER GRID",
  tictactoe: "3×3 CHALKBOARD DUEL",
  connect4: "7×6 GRAVITY DROP RACK",
  "ultimate-ttt": "NINE-SECTOR META ARENA",
  battleship: "SONAR FLEET COMMAND",
  minesweeper: "HAZARD DETONATION SWEEP",
  arena: "DUELIST PLASMA FLOOR",
  starfighter: "VECTOR DEEP-SPACE CABINET",
  jumpman: "GIRDER PLATFORM RUNNER",
  snake: "SERPENT ORCHARD WELL",
  tetris: "TETROMINO DROP MATRIX",
  breakout: "PRISM PADDLE DEFLECTOR",
  game2048: "POWERS-OF-TWO SLIDE GRID",
  sudoku: "9×9 CONSTRAINT VAULT",
  "twenty-q": "BINARY DEDUCTION ORACLE",
  "metro-business": "24-TILE SYNDICATE EXCHANGE",
  snooker: "CHAMPIONSHIP CUE FELT",
  "eight-ball": "CALL-POCKET SLATE BILLIARDS",
  carrom: "CHAMFERED BIRCHWOOD BOARD",
  "five-dice": "VELVET 5-DIE TRAY",
  darts501: "BRISTLE OCHE ARENA",
  callbreak: "TRUMP TRICK SALOON",
  "texas-holdem": "NO-LIMIT FELT TABLE",
  "striker-hockey": "AIR-CUSHION STRIKER RINK",
  "word-clusters": "LEXICAL MATRIX 4×4",
  solitaire: "KLONDIKE SOLITAIRE FELT",
  "slice-arc": "KINETIC BLADE DOJO",
  "prism-cascade": "CHROMATIC 8×8 PRISM VAULT",
  switchline: "ANCIENT TEMPLE CAUSEWAY",
  "curb-control": "NOIR URBAN DRIVING COCKPIT",
  wingbeat: "OBSIDIAN MONOLITH CORRIDOR",
  "sentinel-maze": "FOUR-SECTOR SENTINEL GRID",
  "orb-cannon": "HEXAGONAL GLASS ORB VAULT",
  "ridge-torque": "SPRING-DAMPER RIDGE CLIMBER",
  "spring-vault": "VERTICAL RECOIL ASCENT",
  "signal-cross": "URBAN EXPRESS & CANAL CROSSING",
  "rotor-spike": "ORBITAL PIN-LOCK PRECISION",
  "spire-stack": "ISOMETRIC SLAB STACKING",
  "ivory-pulse": "POLYPHONIC PIANO RHYTHM",
  "ion-drift": "ION THRUST REACTOR DRIFT",
  "siege-sling": "PARABOLIC CATAPULT SIEGE",
  "tether-cut": "PENDULUM TETHER VAULT",
};

function extractScoreFromStatus(statusLine: string): number | null {
  const m1 = statusLine.match(/FINAL SCORE:?\s*(\d+)/i);
  if (m1) return Number(m1[1]);
  const m2 = statusLine.match(/(\d+)\s*PTS/i);
  if (m2) return Number(m2[1]);
  const m3 = statusLine.match(/\((\d+)\s*-\s*\d+\)/);
  if (m3) return Number(m3[1]);
  return null;
}

function detectOutcome(statusLine: string, config: MatchConfig): MatchOutcomeKind | null {
  const s = statusLine.toUpperCase();
  if (
    s.includes("STALEMATE") ||
    s.includes("TIE!") ||
    s.startsWith("DRAW —") ||
    s.startsWith("DRAW (") ||
    s.startsWith("DRAW!") ||
    s.endsWith("— DRAW") ||
    s.endsWith(" DRAW!") ||
    s === "DRAW"
  ) {
    return "draw";
  }

  const isLoss =
    (config.opponent !== "friend" &&
      (/\bLUNA\b.*\bWINS\b/.test(s) ||
        s.includes("LUNA SUNK YOUR FLEET") ||
        s.includes("LUNA K.O.") ||
        s.includes("LUNA CONNECTS") ||
        s.includes("LUNA REACHED 100") ||
        s.includes("LUNA DECLARED RUMMY SHOW") ||
        s.includes("LUNA SHED ALL CARDS"))) ||
    s.includes("DEALER WINS") ||
    s.includes("HOUSE WINS") ||
    s.includes("ROUND LOST") ||
    s.includes("DEFEATED") ||
    s.includes("BOOM!") ||
    s.includes("NO MOVES LEFT") ||
    s.includes("TOP OUT") ||
    s.includes("OUT OF GUESSES") ||
    s.includes("OUT OF LIVES") ||
    s.includes("SHIP DESTROYED") ||
    s.includes("SNAKE CRASHED") ||
    s.includes("OUT OF QUESTIONS") ||
    s.includes("MIND READ IN");
  if (isLoss) return "lose";

  const isWin =
    /(?:^|[\s·—-])WINS(?:[!.\s]|$)/.test(s) ||
    s.includes("VICTORY") ||
    s.includes("FIELD CLEARED IN") ||
    s.includes("SOLVED!") ||
    s.includes("CONNECTS FIVE") ||
    s.includes("CRACKED IT") ||
    s.includes("YOU WIN") ||
    s.includes("YOU STUMPED") ||
    s.includes("REACHED 100");
  if (isWin) return "win";

  return null;
}

export function GameShell({
  game,
  config,
  remote,
  statusLine,
  commentary,
  matchKey,
  explicitOutcome,
  explicitScore,
  runMode,
  onRetrySeed,
  onBack,
  onReset,
  children,
}: GameShellProps) {
  const prefs = useInkwellPrefs();
  const passport = useCloudPassport();
  const statsMap = useGameStats();
  const dailyStats = useDailyStats();
  const hudFx = useGameFx();
  const currentStat: GameStatEntry | undefined = statsMap[game.id];
  const currentDailyAttempt =
    runMode?.kind === "daily" ? dailyStats.history[`${runMode.dateKey}:${game.id}`] : undefined;

  const [showRules, setShowRules] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [showRemoteChat, setShowRemoteChat] = useState(false);
  const [showStandings, setShowStandings] = useState(false);
  const [expandedBoard, setExpandedBoard] = useState(false);
  const [remoteChatInput, setRemoteChatInput] = useState("");
  const [dismissedForKey, setDismissedForKey] = useState<string | null>(null);
  const [fxPulse, setFxPulse] = useState<{ kind: AsciiFxKind; label?: string; shake: boolean; seq: number } | null>(null);
  const [typedState, setTypedState] = useState<{ source: string; count: number }>({
    source: "",
    count: 0,
  });
  const [dotsTick, setDotsTick] = useState(0);
  const [earnedGems, setEarnedGems] = useState<number | null>(null);
  const [earnedEloDelta, setEarnedEloDelta] = useState<number | null>(null);
  const recordedMatchRef = useRef<string | null>(null);
  const matchTicketRef = useRef<{ token: string; matchKey: number; gameId: string } | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef<{
    trustedActions: number;
    untrustedActions: number;
    pointerMoves: number;
    actionTimes: number[];
    lastPointerPos: string;
  }>({
    trustedActions: 0,
    untrustedActions: 0,
    pointerMoves: 0,
    actionTimes: [],
    lastPointerPos: "",
  });

  // Track non-PII interaction trust & human cadence entropy for anti-bot verification
  useEffect(() => {
    telemetryRef.current = {
      trustedActions: 0,
      untrustedActions: 0,
      pointerMoves: 0,
      actionTimes: [],
      lastPointerPos: "",
    };
    const onAction = (e: Event) => {
      const t = telemetryRef.current;
      if (e.isTrusted) {
        t.trustedActions += 1;
        if (t.actionTimes.length < 40) t.actionTimes.push(performance.now());
      } else {
        t.untrustedActions += 1;
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!e.isTrusted) return;
      const key = `${Math.round(e.clientX / 8)},${Math.round(e.clientY / 8)}`;
      const t = telemetryRef.current;
      if (key !== t.lastPointerPos) {
        t.lastPointerPos = key;
        t.pointerMoves += 1;
      }
    };
    window.addEventListener("pointerdown", onAction, { capture: true, passive: true });
    window.addEventListener("keydown", onAction, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", onAction, true);
      window.removeEventListener("keydown", onAction, true);
      window.removeEventListener("pointermove", onMove, true);
    };
  }, [game.id, matchKey]);

  const maxRemoteSeats = getMaxRemoteSeats(game.id);
  const isRemoteSpectator = Boolean(remote && remote.localSeat > maxRemoteSeats);

  // Mint single-use server HMAC match ticket when starting a non-Pass&Play match while signed in
  useEffect(() => {
    if (!passport.signedIn || !passport.schemaReady || config.opponent === "friend" || isRemoteSpectator) {
      matchTicketRef.current = null;
      return;
    }
    let active = true;
    const mode = remote
      ? maxRemoteSeats > 2
        ? "party_online"
        : "duel_online"
      : runMode?.kind === "daily"
        ? "daily"
        : game.capabilities.mode === "solo-arcade"
          ? "solo"
          : "duel_ai";

    startVerifiedMatchTicket({
      gameId: game.id,
      mode,
      seed: runMode?.seed ?? "",
    }).then((ticket) => {
      if (!active || !ticket) return;
      matchTicketRef.current = { token: ticket, matchKey, gameId: game.id };
    });

    return () => {
      active = false;
    };
  }, [
    passport.signedIn,
    passport.schemaReady,
    game.id,
    game.capabilities.mode,
    matchKey,
    config.opponent,
    isRemoteSpectator,
    remote,
    maxRemoteSeats,
    runMode?.kind,
    runMode?.seed,
  ]);

  useEffect(() => {
    sfx.syncMutedFromStorage();
    music.setProfile(game.category, game.category === "ARCADE" ? 0.55 : 0.3);
    return () => {
      clearHudState();
    };
  }, [game.id, game.category]);

  useEffect(() => {
    music.setIntensity(hudFx.intensity);
  }, [hudFx.intensity]);

  const outcome: MatchOutcomeKind | null =
    explicitOutcome?.kind ?? (remote ? null : detectOutcome(statusLine, config));
  const resolvedScore =
    explicitOutcome?.score ?? explicitScore ?? extractScoreFromStatus(statusLine);

  const isThinking = useMemo(() => {
    if (!game.capabilities.usesOllama && game.capabilities.mode === "solo-arcade") return false;
    const s = statusLine.toUpperCase();
    return (
      config.opponent !== "friend" &&
      (s.includes("THINKING") ||
        s.includes("CALCULATING") ||
        s.includes("SCANNING") ||
        s.includes("READING") ||
        s.includes("LOCKING") ||
        s.includes("SOWING") ||
        s.includes("PREPARING") ||
        s.includes("CALLING"))
    );
  }, [statusLine, config.opponent, game.capabilities]);

  useEffect(() => {
    if (!isThinking) return;
    const id = setInterval(() => setDotsTick((d) => (d + 1) % 3), 300);
    return () => clearInterval(id);
  }, [isThinking]);

  // Reactive bezel flash, stage shake & non-shifting stage callout on inkwell-fx
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    let seq = 0;
    const onFx = (ev: Event) => {
      const detail = (ev as CustomEvent<AsciiFxPayload>).detail;
      const kind = detail?.kind ?? "capture";
      const shouldShake =
        Boolean(detail?.shake) ||
        kind === "explosion" ||
        kind === "damage" ||
        kind === "bust" ||
        kind === "lose";
      seq++;
      setFxPulse({ kind, label: detail?.label, shake: shouldShake, seq });
      if (shouldShake && prefs.screenShake && !resolveReducedMotion(prefs.reducedMotion)) {
        const el = stageRef.current;
        if (el && typeof el.animate === "function") {
          el.animate(
            [
              { transform: "translate3d(0, 0, 0)" },
              { transform: "translate3d(-5px, 2px, 0)" },
              { transform: "translate3d(5px, -3px, 0)" },
              { transform: "translate3d(-4px, -2px, 0)" },
              { transform: "translate3d(3px, 2px, 0)" },
              { transform: "translate3d(-2px, 0, 0)" },
              { transform: "translate3d(0, 0, 0)" },
            ],
            { duration: 340, easing: "cubic-bezier(0.36, 0.07, 0.19, 0.97)" },
          );
        }
      }
      if (t) clearTimeout(t);
      t = setTimeout(() => setFxPulse(null), detail?.durationMs ?? (detail?.label ? 950 : 320));
    };
    window.addEventListener("inkwell-fx", onFx);
    return () => {
      window.removeEventListener("inkwell-fx", onFx);
      if (t) clearTimeout(t);
    };
  }, [prefs.screenShake, prefs.reducedMotion]);

  // Record match outcome & stats once per match instance
  useEffect(() => {
    if (!outcome) return;
    const token = `${game.id}:${matchKey}`;
    if (recordedMatchRef.current === token) return;
    recordedMatchRef.current = token;

    if (outcome === "lose") {
      emitAsciiFx("lose");
    }
    if (config.opponent !== "friend" && !isRemoteSpectator) {
      recordMatchResult(
        game.id,
        outcome === "lose" ? "loss" : outcome,
        resolvedScore,
      );
      if (runMode?.kind === "daily") {
        recordDailyAttempt(
          runMode.dateKey,
          game.id,
          runMode.seed,
          outcome === "lose" ? "loss" : outcome,
          resolvedScore,
        );
      }

      const ticketInfo = matchTicketRef.current;
      if (ticketInfo && ticketInfo.matchKey === matchKey && ticketInfo.gameId === game.id) {
        matchTicketRef.current = null;
        const t = telemetryRef.current;
        let cadenceStdDevMs: number | null = null;
        if (t.actionTimes.length >= 4) {
          const deltas: number[] = [];
          for (let i = 1; i < t.actionTimes.length; i++) {
            deltas.push(t.actionTimes[i] - t.actionTimes[i - 1]);
          }
          const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
          const variance = deltas.reduce((a, b) => a + (b - mean) ** 2, 0) / deltas.length;
          cadenceStdDevMs = Math.sqrt(variance);
        }
        void completeVerifiedMatchTicket({
          ticket: ticketInfo.token,
          outcome,
          score: resolvedScore,
          telemetry: {
            trustedActions: t.trustedActions,
            untrustedActions: t.untrustedActions,
            pointerMoves: t.pointerMoves,
            webdriver: typeof navigator !== "undefined" && navigator.webdriver === true,
            cadenceStdDevMs,
          },
        }).then((res) => {
          if (res && res.gemsAwarded > 0) {
            setEarnedGems(res.gemsAwarded);
          }
          if (res && res.eloDelta !== 0) {
            setEarnedEloDelta(res.eloDelta);
          }
        });
      }
    }
  }, [outcome, game.id, matchKey, config.opponent, resolvedScore, isRemoteSpectator, runMode]);

  // Typewriter reveal for dialogue
  useEffect(() => {
    if (!commentary) return;
    // Humanized typing rhythm for dialogue
    let idx = 0;
    const timer = setInterval(() => {
      idx++;
      setTypedState({ source: commentary, count: idx });
      if (idx >= commentary.length) clearInterval(timer);
    }, 26);
    return () => clearInterval(timer);
  }, [commentary]);

  const typedText = commentary
    ? typedState.source === commentary
      ? commentary.slice(0, typedState.count)
      : ""
    : "";

  const dismissToken = `${matchKey}:${statusLine}`;
  const showOutcome = Boolean(outcome && dismissedForKey !== dismissToken);

  const frame = FRAME_CONFIG[game.category];
  const feltStyle = resolveFeltStageStyle(prefs.feltTheme, frame.surfaceBg);
  const stageAccent = feltStyle.borderTint ?? game.palette.primary;
  const trimAccent = feltStyle.borderTint ?? game.palette.accent;
  const isSoloArcade = game.capabilities.mode === "solo-arcade";
  const showDialogueBox = game.capabilities.mode !== "solo-arcade" || Boolean(commentary);

  const speakerLabel =
    remote
      ? "NETWORK"
      : config.opponent === "friend"
        ? "REFEREE"
        : config.opponent === "ollama" && game.capabilities.usesOllama
          ? (config.ollamaModel || "OLLAMA").split(":")[0].toUpperCase()
          : isSoloArcade
            ? "ARCADE"
            : "LUNA";

  const connectedRemoteCount = remote ? remote.seats.filter((s) => s.connected).length : 0;
  const signedName = `${prefs.signet} ${prefs.playerName}`;
  const opponentLabel = isSoloArcade
    ? `${signedName} · SOLO CHALLENGE`
    : remote
      ? isRemoteSpectator
        ? `${signedName} (SPECTATOR · P${remote.localSeat}) · ROOM ${remote.roomCode}`
        : connectedRemoteCount > 2
          ? `${signedName} (P${remote.localSeat}) · ${connectedRemoteCount}P ONLINE · ROOM ${remote.roomCode}`
          : `${signedName} (P${remote.localSeat}) vs ${remote.peerName} · ROOM ${remote.roomCode} (${remote.status.toUpperCase()})`
      : config.opponent === "friend"
        ? game.players.includes("4P")
          ? `${signedName} · PASS & PLAY (2P–4P)`
          : `${signedName} (P1) vs GUEST (P2)`
        : config.opponent === "ollama" && game.capabilities.usesOllama
          ? `${signedName} vs ${(config.ollamaModel || "OLLAMA").toUpperCase()} · ${config.difficulty.toUpperCase()}`
          : game.capabilities.usesDifficulty
            ? `${signedName} vs LUNA · ${config.difficulty.toUpperCase()}`
            : `${signedName} · ${frame.badge}`;

  const thinkingDots = isThinking ? ".".repeat(dotsTick + 1) : "";

  return (
    <div className="relative flex-1 flex flex-col">
      <AmbientAsciiField
        gameId={game.id}
        category={game.category}
        palette={game.palette}
        paused={Boolean(game.capabilities.realtime)}
      />
      {prefs.crtScanlines && <div className="fixed inset-0 z-30 crt-scanlines" />}

      <header className="relative z-10 border-b border-[#242424] bg-[#070707]">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-4 py-2 sm:py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                onBack();
              }}
              className="px-2 sm:px-2.5 py-1.5 min-h-[32px] text-[11px] sm:text-xs border border-[#2e2e2e] hover:border-[#ededed] text-[#a3a3a3] hover:text-[#ededed] transition-colors cursor-pointer active:scale-[0.98] shrink-0 whitespace-nowrap"
            >
              [ ← INKWELL ]
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <span style={{ color: game.palette.primary }} className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold truncate min-w-0">
                  <GameGlyph id={game.id} className="w-4 h-4 shrink-0" />
                  <span className="truncate">{game.title}</span>
                </span>
                <span className="text-[10px] sm:text-[11px] px-1.5 py-0.5 border border-[#242424] text-[#858585] tabular-nums shrink-0">
                  #{game.code}
                </span>
                {currentStat && currentStat.played > 0 && (
                  <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 border border-[#1f1f1f] text-[#a3a3a3] tabular-nums shrink-0">
                    {currentStat.bestScore !== null
                      ? `BEST ${currentStat.bestScore}`
                      : `${currentStat.wins}W · ${currentStat.losses}L`}
                  </span>
                )}
              </div>
              <p className="text-[10px] sm:text-[11px] text-[#858585] truncate">{opponentLabel}</p>
            </div>
          </div>

          <div className="flex flex-wrap sm:flex-col lg:flex-row items-center sm:items-end lg:items-center justify-between sm:justify-end gap-1.5 shrink-0">
            <div className="inline-flex flex-wrap items-center border border-[#242424] bg-[#0a0a0a] divide-x divide-[#242424] max-w-full">
              {game.controlsHint && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setShowKeys((v) => !v);
                  }}
                  className="px-2 py-1.5 text-[11px] text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <UiIcon kind={showKeys ? "close" : "keys"} className="w-3 h-3" />
                  <span>KEYS</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setShowRules(true);
                }}
                className="px-2 py-1.5 text-[11px] text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed] cursor-pointer whitespace-nowrap"
              >
                [ ? RULES ]
              </button>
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
                className={`px-2 py-1.5 text-[11px] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                  prefs.sfxMuted
                    ? "text-[#707070]"
                    : "text-[#ededed] hover:bg-[#141414] hover:text-[#f5c451]"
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
                className={`px-2 py-1.5 text-[11px] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap ${
                  prefs.musicMuted
                    ? "text-[#707070]"
                    : "text-[#ededed] hover:bg-[#141414] hover:text-[#f5c451]"
                }`}
              >
                <span>{prefs.musicMuted ? "♪ OFF" : "♪ ON"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setExpandedBoard((v) => !v);
                }}
                aria-pressed={expandedBoard}
                title="Toggle enlarged game board view"
                className={`px-2 py-1.5 text-[11px] cursor-pointer transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                  expandedBoard
                    ? "bg-[#f5c451]/15 text-[#f5c451] font-bold"
                    : "text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed]"
                }`}
              >
                <UiIcon kind={expandedBoard ? "compact" : "expand"} className="w-3 h-3" />
                <span>{expandedBoard ? "COMPACT" : "ENLARGE"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setShowSettings(true);
                }}
                className="px-2 py-1.5 text-[11px] text-[#a3a3a3] hover:bg-[#141414] hover:text-[#ededed] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
              >
                <UiIcon kind="settings" className="w-3 h-3" />
                <span>SETTINGS</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!remote && onRetrySeed && (runMode?.kind === "daily" || runMode?.kind === "duel") && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setDismissedForKey(null);
                    onRetrySeed();
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-bold border border-[#f5c451]/70 text-[#f5c451] hover:bg-[#f5c451]/10 cursor-pointer active:scale-[0.98] whitespace-nowrap"
                >
                  [ ↻ RETRY SEED ]
                </button>
              )}
              {(!remote || remote.role === "host") && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setDismissedForKey(null);
                    onReset();
                  }}
                  className="px-2.5 sm:px-3 py-1.5 text-[11px] font-bold border transition-colors cursor-pointer hover:bg-white/5 active:scale-[0.98] whitespace-nowrap"
                  style={{ borderColor: game.palette.primary, color: game.palette.primary }}
                >
                  {runMode?.kind === "duel" ? "[ ↻ NEW SEED ]" : "[ ↻ NEW MATCH ]"}
                </button>
              )}
              {remote && remote.role === "host" && remote.endRoom && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    remote.endRoom?.();
                  }}
                  className="px-2 sm:px-2.5 py-1.5 text-[11px] border border-[#7f1d1d] text-[#f87171] hover:bg-[#7f1d1d]/20 cursor-pointer whitespace-nowrap"
                >
                  [ × END ROOM ]
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main
        className={`relative z-10 flex-1 w-full mx-auto flex flex-col gap-2 sm:gap-3 transition-[max-width,padding] duration-200 ${
          expandedBoard ? "max-w-[98vw] px-1 sm:px-2 py-1.5 sm:py-2" : "max-w-7xl px-1.5 sm:px-4 py-2 sm:py-3"
        }`}
      >
        {!remote && runMode && (runMode.kind === "daily" || runMode.kind === "duel") && (
          <div className="border border-[#854d0e] bg-[#0a0a0a] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] tracking-wider tabular-nums">
            {runMode.kind === "daily" ? (() => {
              const st = getDailyStreakState(dailyStats, runMode.dateKey);
              return (
                <>
                  <span className="text-[#f5c451] font-bold inline-flex items-center gap-1.5">
                    <UiIcon kind="star-filled" className="w-3 h-3" />
                    <span>DAILY CHALLENGE · {runMode.dateKey} · SEED: {runMode.seed}</span>
                  </span>
                  <span className="inline-flex flex-wrap items-center gap-2 text-[#d4d4d4]">
                    {st.displayStreak > 0 && <span>STREAK {st.displayStreak}D</span>}
                    {st.savedActiveGap ? (
                      <span className="px-1.5 py-0.5 border border-[#854d0e] bg-[#422006]/40 text-[#f5c451]">
                        [ ◈ SHIELD SAVING STREAK ]
                      </span>
                    ) : st.shieldReady && st.displayStreak > 0 ? (
                      <span className="px-1.5 py-0.5 border border-[#14532d] bg-[#052e16]/40 text-[#4ade80]">
                        [ ◈ 1/WK SHIELD ]
                      </span>
                    ) : !st.shieldReady ? (
                      <span className="px-1.5 py-0.5 border border-[#242424] text-[#858585]">
                        [ ◈ SHIELD {st.shieldCooldownDays}D ]
                      </span>
                    ) : null}
                    <span>
                      {currentDailyAttempt?.bestScore !== null && currentDailyAttempt?.bestScore !== undefined
                        ? `TODAY BEST: ${currentDailyAttempt.bestScore} PTS`
                        : "FIRST RUN TODAY"}
                    </span>
                  </span>
                </>
              );
            })() : (
              <>
                <span className="text-[#f5c451] font-bold inline-flex items-center gap-1.5">
                  <UiIcon kind="duel" className="w-3 h-3" />
                  <span>SCORE DUEL VS @{runMode.duel.challengerName} · SEED: {runMode.seed}</span>
                </span>
                <span
                  className={
                    resolvedScore !== null && resolvedScore > runMode.duel.targetScore
                      ? "text-[#4ade80] font-bold"
                      : "text-[#ededed]"
                  }
                >
                  TARGET: {runMode.duel.targetScore} PTS
                  {resolvedScore !== null
                    ? resolvedScore > runMode.duel.targetScore
                      ? ` · AHEAD +${resolvedScore - runMode.duel.targetScore}`
                      : ` · CURRENT ${resolvedScore}`
                    : ""}
                </span>
              </>
            )}
          </div>
        )}
        {remote && (
          <div className="border border-[#242424] bg-[#0a0a0a] px-3 py-1.5 flex flex-col gap-1.5 text-[10px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#fde047] font-bold tracking-widest border border-[#854d0e] bg-[#422006]/40 px-1.5 py-0.5 tabular-nums">
                  ROOM: {remote.roomCode}
                </span>
                {Array.from({ length: remote.maxSeats }, (_, i) => {
                  const sNum = (i + 1) as 1 | 2 | 3 | 4;
                  const entry = remote.seats.find((s) => s.seat === sNum);
                  const isMe = remote.localSeat === sNum;
                  const canKick = remote.role === "host" && sNum >= 2 && Boolean(entry) && Boolean(remote.kickSeat);
                  return (
                    <span
                      key={sNum}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 border tabular-nums ${
                        entry?.connected
                          ? isMe
                            ? "border-[#f5c451]/70 bg-[#f5c451]/10 text-[#f5c451] font-bold"
                            : "border-[#14532d] bg-[#052e16]/40 text-[#4ade80]"
                          : entry && !entry.connected
                            ? "border-[#7f1d1d] text-[#f87171]"
                            : "border-[#242424] text-[#707070]"
                      }`}
                    >
                      <span>
                        P{sNum} {entry ? `@${entry.name}${entry.connected ? "" : " OFF"}` : "OPEN"}
                      </span>
                      {canKick && (
                        <button
                          type="button"
                          title={`Kick ${entry!.name}`}
                          aria-label={`Kick seat ${sNum}`}
                          onClick={() => {
                            sfx.click();
                            remote.kickSeat?.(sNum);
                          }}
                          className="text-[#f87171] hover:text-white border-l border-[#2e2e2e] pl-1 font-bold cursor-pointer"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {remote.lastReaction && (
                  <span className="text-[#f5c451] font-bold border border-[#f5c451]/60 bg-[#422006]/35 px-2 py-0.5 animate-tile-pop">
                    P{remote.lastReaction.fromSeat} @{remote.lastReaction.fromName}: {remote.lastReaction.tag}
                  </span>
                )}
                {!remote.lastReaction && !remote.errorMsg && (remote.chatMessages?.length ?? 0) > 0 && (
                  <span className="text-[#d4d4d4] border border-[#1f1f1f] bg-[#070707] px-2 py-0.5 max-w-[220px] truncate">
                    <strong className="text-[#f5c451]">
                      @{remote.chatMessages![remote.chatMessages!.length - 1].fromName}:
                    </strong>{" "}
                    {remote.chatMessages![remote.chatMessages!.length - 1].text}
                  </span>
                )}
                {remote.errorMsg && (
                  <span className="text-[#fbbf24] font-bold">{remote.errorMsg}</span>
                )}
                {remote.reconnect && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      remote.reconnect?.();
                    }}
                    className="px-2 py-0.5 border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/15 font-bold cursor-pointer"
                  >
                    [ ↻ RECONNECT ]
                  </button>
                )}
                {remote.sendReaction && (
                  <div className="hidden sm:inline-flex items-center gap-1">
                    {QUICK_REACTION_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          sfx.click();
                          remote.sendReaction?.(tag);
                        }}
                        className="px-1.5 py-0.5 text-[10px] border border-[#242424] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}
                {(remote.partyScores?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setShowStandings((v) => !v);
                    }}
                    className={`px-2 py-0.5 border cursor-pointer ${
                      showStandings
                        ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/10"
                        : "border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed]"
                    }`}
                  >
                    [ ★ STANDINGS ]
                  </button>
                )}
                {remote.sendChat && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setShowRemoteChat((v) => !v);
                    }}
                    className={`px-2 py-0.5 border cursor-pointer ${
                      showRemoteChat
                        ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/10"
                        : "border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed]"
                    }`}
                  >
                    [ CHAT ]
                  </button>
                )}
              </div>
            </div>

            {showStandings && (remote.partyScores?.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#181818]">
                {remote.partyScores!.map((entry, idx) => (
                  <span
                    key={entry.playerId}
                    className={`px-2 py-0.5 border tabular-nums ${
                      idx === 0
                        ? "border-[#f5c451]/60 bg-[#f5c451]/10 text-[#f5c451] font-bold"
                        : "border-[#242424] text-[#d4d4d4]"
                    }`}
                  >
                    #{idx + 1} P{entry.seat} @{entry.name} · {entry.wins}W · {entry.points}P
                  </span>
                ))}
              </div>
            )}

            {showRemoteChat && remote.sendChat && (
              <div className="pt-1.5 border-t border-[#181818] flex flex-col gap-1.5">
                {(remote.chatMessages?.length ?? 0) > 0 && (
                  <div className="max-h-20 overflow-y-auto bg-[#070707] border border-[#1f1f1f] px-2 py-1 space-y-0.5">
                    {remote.chatMessages!.slice(-5).map((m) => (
                      <div key={m.id} className="text-[10px]">
                        <strong className="text-[#f5c451]">
                          P{m.fromSeat} @{m.fromName}:
                        </strong>{" "}
                        <span className="text-[#e5e5e5]">{m.text}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-1">
                  {(["GG", "GLHF", "NICE!", "OOF", "(>_<)", "REMATCH?"] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        remote.sendChat?.(q, true);
                      }}
                      className="px-1.5 py-0.5 text-[10px] border border-[#242424] bg-[#070707] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!remoteChatInput.trim()) return;
                      sfx.click();
                      remote.sendChat?.(remoteChatInput, false);
                      setRemoteChatInput("");
                    }}
                    className="flex items-center gap-1 ml-auto flex-1 min-w-[160px] max-w-xs"
                  >
                    <input
                      type="text"
                      maxLength={64}
                      value={remoteChatInput}
                      onChange={(e) => setRemoteChatInput(e.target.value)}
                      placeholder="Say something..."
                      className="flex-1 min-w-0 px-2 py-0.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-[10px] text-[#ededed] focus:outline-none focus:border-[#f5c451]"
                    />
                    <button
                      type="submit"
                      className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] cursor-pointer"
                    >
                      [ SEND ]
                    </button>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}
        {/* Status & Live Dialogue / Control Strip */}
        {isRemoteSpectator && remote && (
          <div className="border border-[#f5c451]/60 bg-[#1a1407] px-3 py-1 text-[10px] font-bold tracking-wider text-[#f5c451] flex items-center justify-between gap-2">
            <span>◈ SPECTATOR MODE · SEATS 1–{maxRemoteSeats} FULL — WATCHING LIVE</span>
            <span className="text-[#a3a3a3]">SEAT P{remote.localSeat}</span>
          </div>
        )}
        <div
          className={`border bg-[#0d0d0d] px-3 sm:px-4 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors ${
            hudFx.urgent ? "border-[#f43f5e] animate-urgency-pulse" : "border-[#242424]"
          }`}
        >
          <div className="flex items-center gap-2 text-xs min-w-0 flex-wrap">
            <span
              className="inline-block w-2 h-2 shrink-0"
              style={{ backgroundColor: hudFx.urgent ? "#f43f5e" : game.palette.primary }}
            />
            <span className="font-bold tracking-wide text-[#f2f2f2] break-words tabular-nums">
              {statusLine}
            </span>
            {hudFx.combo > 1 && (
              <span
                className="text-[10px] font-bold px-1.5 py-0.5 border tabular-nums"
                style={{ borderColor: game.palette.accent, color: game.palette.accent }}
              >
                ×{hudFx.combo} COMBO
              </span>
            )}
          </div>

          {showDialogueBox && (
            <div className="flex items-center gap-2 text-xs border border-[#1f1f1f] bg-[#070707] px-3 py-1.5 w-full sm:w-auto sm:max-w-xl min-w-0">
              <span className="font-bold shrink-0" style={{ color: game.palette.secondary }}>
                {speakerLabel}:
              </span>
              <span className="text-[#d4d4d4] break-words">
                {isThinking
                  ? `typing${thinkingDots}`
                  : typedText ||
                    (remote
                      ? remote.status === "connected"
                        ? isRemoteSpectator
                          ? `Spectating live · Seats 1–${maxRemoteSeats} active`
                          : `Linked · You are P${remote.localSeat}`
                        : `Peer ${remote.status}...`
                      : config.opponent === "friend"
                        ? "Your move."
                        : "Ready when you are.")}
              </span>
            </div>
          )}
        </div>

        {showKeys && game.controlsHint && (
          <div className="border border-[#2e2e2e] bg-[#0d0d0d] px-3.5 py-2 text-xs text-[#d4d4d4] flex items-center justify-between gap-2">
            <span>
              <strong style={{ color: game.palette.primary }}>CONTROLS:</strong> {game.controlsHint}
            </span>
            <button
              type="button"
              onClick={() => setShowKeys(false)}
              className="text-[11px] text-[#858585] hover:text-[#ededed] cursor-pointer"
            >
              [×]
            </button>
          </div>
        )}

        {/* Unique Category & Per-Game Stage Bezel (stable tree — never key-remount children on shake) */}
        <div
          ref={stageRef}
          data-board-expanded={expandedBoard ? "true" : "false"}
          className={`inkwell-stage relative border flex-1 flex items-center justify-center transition-all duration-200 ${
            expandedBoard
              ? "pt-7 pb-2 px-1 sm:pt-9 sm:pb-4 sm:px-3 overflow-x-auto overflow-y-visible"
              : "pt-8 pb-2.5 px-1 sm:pt-10 sm:pb-5 sm:px-5 overflow-x-auto sm:overflow-hidden"
          }`}
          style={{
            backgroundColor: feltStyle.backgroundColor,
            backgroundImage: feltStyle.backgroundImage,
            backgroundSize: "100% 100%, 24px 24px, 24px 24px",
            borderColor:
              fxPulse?.kind === "damage" || fxPulse?.kind === "explosion" || fxPulse?.kind === "bust"
                ? "#f43f5e"
                : fxPulse
                  ? stageAccent
                  : `${stageAccent}88`,
            boxShadow: fxPulse
              ? `0 0 28px -6px ${
                  fxPulse.kind === "damage" || fxPulse.kind === "explosion" || fxPulse.kind === "bust"
                    ? "#f43f5e"
                    : stageAccent
                }77`
              : `inset 0 0 42px ${feltStyle.glowColor}, 0 0 36px -18px ${stageAccent}48`,
          }}
        >
          {fxPulse?.label && (
            <div
              key={fxPulse.seq}
              aria-hidden="true"
              className="pointer-events-none absolute top-8 right-3 z-30 px-2.5 py-0.5 text-[10px] font-bold tracking-[0.16em] border bg-[#070707]/95 animate-callout-rise"
              style={{
                borderColor:
                  fxPulse.kind === "damage" || fxPulse.kind === "explosion" || fxPulse.kind === "bust"
                    ? "#f43f5e"
                    : game.palette.accent,
                color:
                  fxPulse.kind === "damage" || fxPulse.kind === "explosion" || fxPulse.kind === "bust"
                    ? "#fda4af"
                    : game.palette.accent,
              }}
            >
              {fxPulse.label}
            </div>
          )}
          {/* Inner Bezel Mat Hairline */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[5px]"
            style={{
              borderWidth: frame.innerBorderStyle === "double" ? 3 : 1,
              borderStyle: frame.innerBorderStyle,
              borderColor: `${stageAccent}38`,
            }}
          />

          {/* Top Cabinet Telemetry Header Strip */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-2 inset-x-5 flex items-center justify-between text-[10px] tracking-[0.14em] select-none"
          >
            <span className="truncate pr-2" style={{ color: `${trimAccent}dd` }}>
              {frame.ruleGlyph} {frame.badge} · {GAME_CABINET_LABEL[game.id]}
            </span>
            <span className="flex items-center gap-1.5 shrink-0">
              {prefs.feltTheme !== "obsidian" && (
                <span
                  className="hidden sm:inline text-[9px] px-1 border"
                  style={{ borderColor: `${trimAccent}55`, color: trimAccent }}
                >
                  {feltStyle.label}
                </span>
              )}
              <span style={{ color: stageAccent }}>●</span>
              <span style={{ color: trimAccent }}>●</span>
              <span className="text-[#858585]">#{game.code}</span>
            </span>
          </div>

          {/* Corner Frame Ornaments */}
          <span
            aria-hidden="true"
            className="absolute top-1 left-1.5 text-xs font-bold leading-none select-none pointer-events-none"
            style={{ color: trimAccent }}
          >
            {frame.corners[0]}
          </span>
          <span
            aria-hidden="true"
            className="absolute top-1 right-1.5 text-xs font-bold leading-none select-none pointer-events-none"
            style={{ color: trimAccent }}
          >
            {frame.corners[1]}
          </span>
          <span
            aria-hidden="true"
            className="absolute bottom-1 left-1.5 text-xs font-bold leading-none select-none pointer-events-none"
            style={{ color: trimAccent }}
          >
            {frame.corners[2]}
          </span>
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1.5 text-xs font-bold leading-none select-none pointer-events-none"
            style={{ color: trimAccent }}
          >
            {frame.corners[3]}
          </span>

          <div className="inkwell-stage-body relative z-10 w-full">{children}</div>
        </div>
      </main>

      {showOutcome && outcome && (
        <MatchOutcomeBanner
          kind={outcome}
          headline={statusLine}
          commentary={commentary}
          accentColor={game.palette.primary}
          stat={currentStat ?? null}
          score={resolvedScore}
          playerName={prefs.playerName}
          playerSignet={prefs.signet}
          playerId={prefs.playerId}
          profileFrame={prefs.profileFrame}
          earnedGems={earnedGems}
          eloDelta={earnedEloDelta}
          eloRating={passport.profile?.elo_rating}
          shieldReady={getDailyStreakState(dailyStats, runMode?.kind === "daily" ? runMode.dateKey : "").shieldReady}
          screenShake={prefs.screenShake && !resolveReducedMotion(prefs.reducedMotion)}
          gameId={game.id}
          gameCode={game.code}
          gameTitle={game.title}
          difficulty={config.difficulty}
          runMode={remote ? null : runMode}
          dailyStreak={dailyStats.currentStreak}
          onRetrySeed={!remote ? onRetrySeed : undefined}
          onRematch={() => {
            setEarnedGems(null);
            setEarnedEloDelta(null);
            setDismissedForKey(null);
            onReset();
          }}
          onDismiss={() => setDismissedForKey(dismissToken)}
          onBack={onBack}
        />
      )}

      {showRules && <RulesModal initialGameId={game.id} onClose={() => setShowRules(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
    </div>
  );
}
