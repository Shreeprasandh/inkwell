"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type ComponentType } from "react";
import {
  isRemoteDuelSupported,
  type GameComponentProps,
  type GameId,
  type MatchConfig,
  type MatchEndOutcome,
  type RemotePacket,
  type SeatNumber,
} from "@/lib/ai/types";
import {
  getDailyGameId,
  getDailySeed,
  getUtcDateKey,
  isSoloChallengeGame,
  parseScoreDuelParams,
  type ActiveRunMode,
} from "@/lib/games/daily";
import { getGameMeta } from "@/lib/games/registry";
import { generateMatchSeed, setActiveMatchSeed } from "@/lib/games/rng";
import { recordRecentGame } from "@/lib/games/stats";
import { usePeerRoom } from "@/lib/net/peerSession";
import {
  clearHostMatchCheckpoint,
  patchPersistedRoomSession,
  readPersistedRoomSession,
} from "@/lib/net/roomPersistence";
import { useWakeLock } from "@/lib/platform/device";
import { Launcher } from "@/components/Launcher";
import { GameShell } from "@/components/GameShell";
import { GameErrorBoundary } from "@/components/GameErrorBoundary";

function StageLoading() {
  return (
    <div className="min-h-[260px] flex items-center justify-center py-16 text-center text-xs text-[#858585] tracking-[0.2em]">
      [ LOADING CARTRIDGE... ]
    </div>
  );
}

const GAME_COMPONENTS: Record<GameId, ComponentType<GameComponentProps>> = {
  chess: dynamic(() => import("@/games/ChessGame").then((m) => m.ChessGame), { ssr: false, loading: StageLoading }),
  ludo: dynamic(() => import("@/games/LudoGame").then((m) => m.LudoGame), { ssr: false, loading: StageLoading }),
  "snakes-ladders": dynamic(() => import("@/games/SnakesLaddersGame").then((m) => m.SnakesLaddersGame), { ssr: false, loading: StageLoading }),
  checkers: dynamic(() => import("@/games/CheckersGame").then((m) => m.CheckersGame), { ssr: false, loading: StageLoading }),
  reversi: dynamic(() => import("@/games/ReversiGame").then((m) => m.ReversiGame), { ssr: false, loading: StageLoading }),
  gomoku: dynamic(() => import("@/games/GomokuGame").then((m) => m.GomokuGame), { ssr: false, loading: StageLoading }),
  mancala: dynamic(() => import("@/games/MancalaGame").then((m) => m.MancalaGame), { ssr: false, loading: StageLoading }),
  uno: dynamic(() => import("@/games/UnoGame").then((m) => m.UnoGame), { ssr: false, loading: StageLoading }),
  rummy: dynamic(() => import("@/games/RummyGame").then((m) => m.RummyGame), { ssr: false, loading: StageLoading }),
  ace: dynamic(() => import("@/games/AceGame").then((m) => m.AceGame), { ssr: false, loading: StageLoading }),
  bluff: dynamic(() => import("@/games/BluffGame").then((m) => m.BluffGame), { ssr: false, loading: StageLoading }),
  blackjack: dynamic(() => import("@/games/BlackjackGame").then((m) => m.BlackjackGame), { ssr: false, loading: StageLoading }),
  "liars-dice": dynamic(() => import("@/games/LiarsDiceGame").then((m) => m.LiarsDiceGame), { ssr: false, loading: StageLoading }),
  bingo: dynamic(() => import("@/games/BingoGame").then((m) => m.BingoGame), { ssr: false, loading: StageLoading }),
  "dots-boxes": dynamic(() => import("@/games/DotsBoxesGame").then((m) => m.DotsBoxesGame), { ssr: false, loading: StageLoading }),
  sos: dynamic(() => import("@/games/SosGame").then((m) => m.SosGame), { ssr: false, loading: StageLoading }),
  hangman: dynamic(() => import("@/games/HangmanGame").then((m) => m.HangmanGame), { ssr: false, loading: StageLoading }),
  wordcrack: dynamic(() => import("@/games/WordCrackGame").then((m) => m.WordCrackGame), { ssr: false, loading: StageLoading }),
  tictactoe: dynamic(() => import("@/games/TicTacToeGame").then((m) => m.TicTacToeGame), { ssr: false, loading: StageLoading }),
  connect4: dynamic(() => import("@/games/Connect4Game").then((m) => m.Connect4Game), { ssr: false, loading: StageLoading }),
  "ultimate-ttt": dynamic(() => import("@/games/UltimateTTTGame").then((m) => m.UltimateTTTGame), { ssr: false, loading: StageLoading }),
  battleship: dynamic(() => import("@/games/BattleshipGame").then((m) => m.BattleshipGame), { ssr: false, loading: StageLoading }),
  minesweeper: dynamic(() => import("@/games/MinesweeperGame").then((m) => m.MinesweeperGame), { ssr: false, loading: StageLoading }),
  arena: dynamic(() => import("@/games/ArenaDuelGame").then((m) => m.ArenaDuelGame), { ssr: false, loading: StageLoading }),
  starfighter: dynamic(() => import("@/games/StarfighterGame").then((m) => m.StarfighterGame), { ssr: false, loading: StageLoading }),
  jumpman: dynamic(() => import("@/games/JumpmanGame").then((m) => m.JumpmanGame), { ssr: false, loading: StageLoading }),
  snake: dynamic(() => import("@/games/SnakeGame").then((m) => m.SnakeGame), { ssr: false, loading: StageLoading }),
  tetris: dynamic(() => import("@/games/TetrisGame").then((m) => m.TetrisGame), { ssr: false, loading: StageLoading }),
  breakout: dynamic(() => import("@/games/BreakoutGame").then((m) => m.BreakoutGame), { ssr: false, loading: StageLoading }),
  game2048: dynamic(() => import("@/games/Game2048").then((m) => m.Game2048), { ssr: false, loading: StageLoading }),
  sudoku: dynamic(() => import("@/games/SudokuGame").then((m) => m.SudokuGame), { ssr: false, loading: StageLoading }),
  "twenty-q": dynamic(() => import("@/games/TwentyQuestionsGame").then((m) => m.TwentyQuestionsGame), { ssr: false, loading: StageLoading }),
  "metro-business": dynamic(() => import("@/games/MetroBusinessGame").then((m) => m.MetroBusinessGame), { ssr: false, loading: StageLoading }),
  snooker: dynamic(() => import("@/games/SnookerGame").then((m) => m.SnookerGame), { ssr: false, loading: StageLoading }),
  "eight-ball": dynamic(() => import("@/games/EightBallGame").then((m) => m.EightBallGame), { ssr: false, loading: StageLoading }),
  carrom: dynamic(() => import("@/games/CarromGame").then((m) => m.CarromGame), { ssr: false, loading: StageLoading }),
  "five-dice": dynamic(() => import("@/games/FiveDiceGame").then((m) => m.FiveDiceGame), { ssr: false, loading: StageLoading }),
  darts501: dynamic(() => import("@/games/Darts501Game").then((m) => m.Darts501Game), { ssr: false, loading: StageLoading }),
  callbreak: dynamic(() => import("@/games/CallbreakGame").then((m) => m.CallbreakGame), { ssr: false, loading: StageLoading }),
  "texas-holdem": dynamic(() => import("@/games/HoldemGame").then((m) => m.HoldemGame), { ssr: false, loading: StageLoading }),
  "striker-hockey": dynamic(() => import("@/games/StrikerHockeyGame").then((m) => m.StrikerHockeyGame), { ssr: false, loading: StageLoading }),
  "word-clusters": dynamic(() => import("@/games/WordClustersGame").then((m) => m.WordClustersGame), { ssr: false, loading: StageLoading }),
  solitaire: dynamic(() => import("@/games/SolitaireGame").then((m) => m.SolitaireGame), { ssr: false, loading: StageLoading }),
  "slice-arc": dynamic(() => import("@/games/SliceArcGame").then((m) => m.SliceArcGame), { ssr: false, loading: StageLoading }),
  "prism-cascade": dynamic(() => import("@/games/PrismCascadeGame").then((m) => m.PrismCascadeGame), { ssr: false, loading: StageLoading }),
  switchline: dynamic(() => import("@/games/SwitchlineGame").then((m) => m.SwitchlineGame), { ssr: false, loading: StageLoading }),
  "curb-control": dynamic(() => import("@/games/CurbControlGame").then((m) => m.CurbControlGame), { ssr: false, loading: StageLoading }),
  wingbeat: dynamic(() => import("@/games/WingbeatGame").then((m) => m.WingbeatGame), { ssr: false, loading: StageLoading }),
  "sentinel-maze": dynamic(() => import("@/games/SentinelMazeGame").then((m) => m.SentinelMazeGame), { ssr: false, loading: StageLoading }),
  "orb-cannon": dynamic(() => import("@/games/OrbCannonGame").then((m) => m.OrbCannonGame), { ssr: false, loading: StageLoading }),
  "ridge-torque": dynamic(() => import("@/games/RidgeTorqueGame").then((m) => m.RidgeTorqueGame), { ssr: false, loading: StageLoading }),
  "spring-vault": dynamic(() => import("@/games/SpringVaultGame").then((m) => m.SpringVaultGame), { ssr: false, loading: StageLoading }),
  "signal-cross": dynamic(() => import("@/games/SignalCrossGame").then((m) => m.SignalCrossGame), { ssr: false, loading: StageLoading }),
  "rotor-spike": dynamic(() => import("@/games/RotorSpikeGame").then((m) => m.RotorSpikeGame), { ssr: false, loading: StageLoading }),
  "spire-stack": dynamic(() => import("@/games/SpireStackGame").then((m) => m.SpireStackGame), { ssr: false, loading: StageLoading }),
  "ivory-pulse": dynamic(() => import("@/games/IvoryPulseGame").then((m) => m.IvoryPulseGame), { ssr: false, loading: StageLoading }),
  "ion-drift": dynamic(() => import("@/games/IonDriftGame").then((m) => m.IonDriftGame), { ssr: false, loading: StageLoading }),
  "siege-sling": dynamic(() => import("@/games/SiegeSlingGame").then((m) => m.SiegeSlingGame), { ssr: false, loading: StageLoading }),
  "tether-cut": dynamic(() => import("@/games/TetherCutGame").then((m) => m.TetherCutGame), { ssr: false, loading: StageLoading }),
};

export default function Home() {
  const [activeGame, setActiveGame] = useState<GameId | null>(null);
  const [matchKey, setMatchKey] = useState(0);
  const [roundIndex, setRoundIndex] = useState(0);
  const [activeRunMode, setActiveRunMode] = useState<ActiveRunMode | null>(null);
  const [statusLine, setStatusLine] = useState("READY");
  const [commentary, setCommentary] = useState("");
  const [explicitOutcome, setExplicitOutcome] = useState<{ kind: MatchEndOutcome; score?: number } | null>(null);
  const [explicitScore, setExplicitScore] = useState<number | null>(null);
  const [config, setConfig] = useState<MatchConfig>({
    opponent: "luna",
    difficulty: "tactical",
    ollamaModel: "llama3.2:3b",
  });

  const activeGameRef = useRef<GameId | null>(null);
  const roundIndexRef = useRef(0);
  const sendToSeatRef = useRef<(seat: 1 | 2 | 3 | 4, pkt: RemotePacket) => void>(() => {});
  const roleRef = useRef<"host" | "guest" | null>(null);

  useEffect(() => {
    activeGameRef.current = activeGame;
    roundIndexRef.current = roundIndex;
  }, [activeGame, roundIndex]);

  // Keep Android/iOS browser Back button inside Inkwell (return to Launcher instead of exiting app)
  const backFromGameRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      if (activeGameRef.current) {
        backFromGameRef.current();
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeGame && window.history.state?.inkwellGame !== activeGame) {
      window.history.pushState({ inkwellGame: activeGame }, "");
    }
  }, [activeGame]);

  const handleGlobalRemotePacket = useCallback((pkt: RemotePacket) => {
    if (pkt.kind === "HELLO" && roleRef.current === "host" && pkt.fromSeat && activeGameRef.current) {
      sendToSeatRef.current(pkt.fromSeat, {
        kind: "LAUNCH",
        gameId: activeGameRef.current,
        roundIndex: roundIndexRef.current,
        midMatch: true,
        fromSeat: 1,
      });
      return;
    }

    const senderSeat = "fromSeat" in pkt ? pkt.fromSeat : undefined;
    if (senderSeat !== 1) return;

    if (pkt.kind === "LAUNCH" && isRemoteDuelSupported(pkt.gameId)) {
      recordRecentGame(pkt.gameId);
      patchPersistedRoomSession({
        activeGame: pkt.gameId,
        roundIndex: pkt.roundIndex ?? 0,
      });
      const alreadyInSameRound =
        Boolean(pkt.midMatch) &&
        activeGameRef.current === pkt.gameId &&
        roundIndexRef.current === (pkt.roundIndex ?? 0);
      setConfig((prev) => ({ ...prev, opponent: "remote" }));
      if (alreadyInSameRound) {
        setStatusLine("RECONNECTED TO LIVE MATCH");
        return;
      }
      setActiveGame(pkt.gameId);
      setMatchKey((k) => k + 1);
      setRoundIndex(pkt.roundIndex ?? 0);
      setStatusLine(pkt.midMatch ? "REJOINED LIVE MATCH" : "CONNECTED TO HOST — MATCH LIVE");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    } else if (pkt.kind === "RESET" && activeGameRef.current) {
      const nextRound = pkt.roundIndex ?? roundIndexRef.current + 1;
      patchPersistedRoomSession({ roundIndex: nextRound });
      setMatchKey((k) => k + 1);
      setRoundIndex(nextRound);
      setStatusLine("REMATCH STARTED");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    } else if (pkt.kind === "LOBBY_RETURN" && activeGameRef.current) {
      patchPersistedRoomSession({ activeGame: null, roundIndex: 0 });
      setActiveGame(null);
      setStatusLine("READY");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    }
  }, []);

  const peerRoom = usePeerRoom(handleGlobalRemotePacket);
  const { hostRoom: peerHostRoom, joinRoom: peerJoinRoom, role: peerRole, recordPartyResult } = peerRoom;
  const partyOutcomeSeqRef = useRef(0);
  useWakeLock(Boolean(activeGame) || peerRoom.status === "connected");

  const handleGameMatchEnd = useCallback(
    (res: { kind: MatchEndOutcome; score?: number; winnerSeat?: SeatNumber | "DRAW" }) => {
      setExplicitOutcome({ kind: res.kind, score: res.score });
      const curGame = activeGameRef.current;
      if (config.opponent === "remote" && peerRole === "host" && curGame) {
        partyOutcomeSeqRef.current += 1;
        const winSeat: SeatNumber | "DRAW" =
          res.winnerSeat ??
          (res.kind === "draw" ? "DRAW" : res.kind === "win" ? 1 : 2);
        recordPartyResult(
          `${curGame}:${matchKey}:${roundIndex}:${partyOutcomeSeqRef.current}`,
          winSeat,
          curGame,
        );
      }
    },
    [config.opponent, matchKey, peerRole, recordPartyResult, roundIndex],
  );

  useEffect(() => {
    roleRef.current = peerRoom.role;
    sendToSeatRef.current = peerRoom.session?.sendPacketToSeat ?? (() => {});
  }, [peerRoom.role, peerRoom.session]);

  // Boot-time recovery: ?room=CODE invite URL OR per-tab sessionStorage reload persistence
  const bootedRef = useRef(false);
  useEffect(() => {
    if (bootedRef.current || typeof window === "undefined") return;
    bootedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get("room") || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14);
    const saved = readPersistedRoomSession();

    const t = setTimeout(() => {
      if (roomParam.length >= 4) {
        params.delete("room");
        const nextQuery = params.toString();
        window.history.replaceState({}, "", `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`);
        setConfig((prev) => ({ ...prev, opponent: "remote" }));
        if (saved && saved.roomCode === roomParam && saved.role === "host" && saved.hostToken) {
          if (saved.activeGame && isRemoteDuelSupported(saved.activeGame)) {
            activeGameRef.current = saved.activeGame;
            roundIndexRef.current = saved.roundIndex;
            setActiveGame(saved.activeGame);
            setRoundIndex(saved.roundIndex);
            setMatchKey((k) => k + 1);
          }
          void peerHostRoom({
            fixedCode: saved.roomCode,
            maxSeats: saved.maxSeats,
            hostToken: saved.hostToken,
            localLoopback: saved.transportMode === "loopback",
          });
        } else {
          const duel = parseScoreDuelParams(params);
          if (duel) {
            for (const key of ["game", "seed", "target", "by", "diff", "daily"]) {
              params.delete(key);
            }
            const nextQuery = params.toString();
            window.history.replaceState({}, "", `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`);
            setConfig((prev) => ({
              ...prev,
              opponent: prev.opponent === "remote" || prev.opponent === "friend" ? "luna" : prev.opponent,
              difficulty: duel.difficulty ?? prev.difficulty,
            }));
            setActiveMatchSeed(duel.seed);
            setActiveRunMode({ kind: "duel", duel, seed: duel.seed });
            recordRecentGame(duel.gameId);
            setActiveGame(duel.gameId);
            setMatchKey((k) => k + 1);
            setRoundIndex(0);
            setStatusLine(`DUEL VS @${duel.challengerName} · TARGET ${duel.targetScore} PTS`);
            setCommentary("");
            setExplicitOutcome(null);
            setExplicitScore(null);
            return;
          }
          void peerJoinRoom(roomParam);
        }
        return;
      }

      const duel = parseScoreDuelParams(params);
      if (duel) {
        for (const key of ["game", "seed", "target", "by", "diff", "daily"]) {
          params.delete(key);
        }
        const nextQuery = params.toString();
        window.history.replaceState({}, "", `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ""}`);
        setConfig((prev) => ({
          ...prev,
          opponent: prev.opponent === "remote" || prev.opponent === "friend" ? "luna" : prev.opponent,
          difficulty: duel.difficulty ?? prev.difficulty,
        }));
        setActiveMatchSeed(duel.seed);
        setActiveRunMode({ kind: "duel", duel, seed: duel.seed });
        recordRecentGame(duel.gameId);
        setActiveGame(duel.gameId);
        setMatchKey((k) => k + 1);
        setRoundIndex(0);
        setStatusLine(`DUEL VS @${duel.challengerName} · TARGET ${duel.targetScore} PTS`);
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
        return;
      }

      if (saved) {
        setConfig((prev) => ({ ...prev, opponent: "remote" }));
        if (saved.role === "host" && saved.hostToken) {
          if (saved.activeGame && isRemoteDuelSupported(saved.activeGame)) {
            activeGameRef.current = saved.activeGame;
            roundIndexRef.current = saved.roundIndex;
            setActiveGame(saved.activeGame);
            setRoundIndex(saved.roundIndex);
            setMatchKey((k) => k + 1);
            setStatusLine("RESTORING HOST SESSION...");
          }
          void peerHostRoom({
            fixedCode: saved.roomCode,
            maxSeats: saved.maxSeats,
            hostToken: saved.hostToken,
            localLoopback: saved.transportMode === "loopback",
          });
        } else {
          void peerJoinRoom(saved.roomCode);
        }
      }
    }, 0);

    return () => clearTimeout(t);
  }, [peerHostRoom, peerJoinRoom]);

  // Auto-launch Quick-Match target game as soon as both players connect in the matched room
  const { pendingQuickLaunch, clearPendingQuickLaunch } = peerRoom;
  useEffect(() => {
    if (!pendingQuickLaunch) return;
    if (
      peerRoom.status === "connected" &&
      peerRoom.role === "host" &&
      peerRoom.roomCode === pendingQuickLaunch.roomCode &&
      peerRoom.session
    ) {
      const target = pendingQuickLaunch.gameId;
      const t = setTimeout(() => {
        clearPendingQuickLaunch();
        if (!isRemoteDuelSupported(target)) return;
        setConfig((prev) => ({ ...prev, opponent: "remote" }));
        patchPersistedRoomSession({ activeGame: target, roundIndex: 0 });
        peerRoom.session?.sendPacket({
          kind: "LAUNCH",
          gameId: target,
          roundIndex: 0,
          fromSeat: 1,
        });
        recordRecentGame(target);
        setActiveGame(target);
        setMatchKey((k) => k + 1);
        setRoundIndex(0);
        setStatusLine("QUICK MATCH LINKED — GAME LIVE");
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [
    pendingQuickLaunch,
    clearPendingQuickLaunch,
    peerRoom.status,
    peerRoom.role,
    peerRoom.roomCode,
    peerRoom.session,
  ]);

  // If remote room ends or guest is kicked mid-match, return cleanly to Launcher so error/status surfaces
  useEffect(() => {
    if (!activeGame || config.opponent !== "remote") return;
    if (peerRoom.status === "error" || peerRoom.status === "disconnected" || peerRoom.status === "idle") {
      const t = setTimeout(() => {
        setActiveMatchSeed(null);
        setActiveRunMode(null);
        setActiveGame(null);
        setStatusLine("READY");
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [activeGame, config.opponent, peerRoom.status]);

  const launchDaily = useCallback((id?: GameId) => {
    const dateKey = getUtcDateKey();
    const targetGame = id && isSoloChallengeGame(id) ? id : getDailyGameId(dateKey);
    const seed = getDailySeed(dateKey);
    clearHostMatchCheckpoint();
    setConfig((prev) => ({
      ...prev,
      opponent: prev.opponent === "remote" || prev.opponent === "friend" ? "luna" : prev.opponent,
    }));
    setActiveMatchSeed(seed);
    setActiveRunMode({ kind: "daily", dateKey, seed });
    recordRecentGame(targetGame);
    setActiveGame(targetGame);
    setMatchKey((k) => k + 1);
    setRoundIndex(0);
    setStatusLine(`DAILY CHALLENGE · ${dateKey}`);
    setCommentary("");
    setExplicitOutcome(null);
    setExplicitScore(null);
  }, []);

  const launchGame = useCallback(
    (id: GameId) => {
      if (config.opponent === "remote" && !isRemoteDuelSupported(id)) {
        return;
      }
      clearHostMatchCheckpoint();
      if (
        config.opponent === "remote" &&
        peerRoom.session &&
        peerRoom.session.status === "connected" &&
        peerRoom.session.role === "host"
      ) {
        setActiveMatchSeed(null);
        setActiveRunMode(null);
        patchPersistedRoomSession({ activeGame: id, roundIndex: 0 });
        peerRoom.session.sendPacket({
          kind: "LAUNCH",
          gameId: id,
          roundIndex: 0,
          fromSeat: 1,
        });
      } else if (config.opponent !== "remote" && isSoloChallengeGame(id)) {
        const seed = generateMatchSeed();
        setActiveMatchSeed(seed);
        setActiveRunMode({ kind: "standard", seed });
      } else {
        setActiveMatchSeed(null);
        setActiveRunMode(null);
      }
      recordRecentGame(id);
      setActiveGame(id);
      setMatchKey((k) => k + 1);
      setRoundIndex(0);
      setStatusLine("READY");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    },
    [config.opponent, peerRoom.session],
  );

  const handleBackToLauncher = useCallback(() => {
    clearHostMatchCheckpoint();
    setActiveMatchSeed(null);
    setActiveRunMode(null);
    const active = activeGameRef.current;
    const remoteSess =
      config.opponent === "remote" && active && isRemoteDuelSupported(active)
        ? peerRoom.session ?? undefined
        : undefined;
    if (remoteSess) {
      if (remoteSess.role === "host") {
        patchPersistedRoomSession({ activeGame: null, roundIndex: 0 });
        if (remoteSess.status === "connected") {
          remoteSess.sendPacket({ kind: "LOBBY_RETURN", fromSeat: 1 });
        }
      } else {
        peerRoom.disconnect();
      }
    }
    setActiveGame(null);
    setStatusLine("READY");
    setCommentary("");
    setExplicitOutcome(null);
    setExplicitScore(null);
  }, [config.opponent, peerRoom]);

  useEffect(() => {
    backFromGameRef.current = handleBackToLauncher;
  }, [handleBackToLauncher]);

  if (!activeGame) {
    return (
      <Launcher
        config={config}
        peerRoom={peerRoom}
        onChangeConfig={setConfig}
        onLaunch={launchGame}
        onLaunchDaily={launchDaily}
      />
    );
  }

  const meta = getGameMeta(activeGame);
  const GameComponent = GAME_COMPONENTS[activeGame];
  const remoteForGame =
    config.opponent === "remote" && isRemoteDuelSupported(activeGame)
      ? peerRoom.session ?? undefined
      : undefined;

  return (
    <GameShell
      game={meta}
      config={config}
      remote={remoteForGame}
      statusLine={statusLine}
      commentary={commentary}
      matchKey={matchKey}
      explicitOutcome={explicitOutcome}
      explicitScore={explicitScore}
      runMode={remoteForGame ? null : activeRunMode}
      onRetrySeed={
        !remoteForGame && activeRunMode
          ? () => {
              setActiveMatchSeed(activeRunMode.seed);
              setMatchKey((k) => k + 1);
              setRoundIndex((r) => r + 1);
              setStatusLine(
                activeRunMode.kind === "duel"
                  ? `DUEL VS @${activeRunMode.duel.challengerName} · TARGET ${activeRunMode.duel.targetScore} PTS`
                  : activeRunMode.kind === "daily"
                    ? `DAILY CHALLENGE · ${activeRunMode.dateKey}`
                    : "READY",
              );
              setCommentary("");
              setExplicitOutcome(null);
              setExplicitScore(null);
            }
          : undefined
      }
      onBack={() => {
        if (typeof window !== "undefined" && window.history.state?.inkwellGame) {
          window.history.back();
          return;
        }
        handleBackToLauncher();
      }}
      onReset={() => {
        if (remoteForGame && remoteForGame.role !== "host") return;
        clearHostMatchCheckpoint();
        const nextRound = roundIndex + 1;
        if (remoteForGame && remoteForGame.status === "connected") {
          setActiveMatchSeed(null);
          setActiveRunMode(null);
          patchPersistedRoomSession({ roundIndex: nextRound });
          remoteForGame.sendPacket({ kind: "RESET", roundIndex: nextRound, fromSeat: 1 });
        } else if (activeRunMode?.kind === "daily") {
          setActiveMatchSeed(activeRunMode.seed);
        } else if (isSoloChallengeGame(activeGame)) {
          const nextSeed = generateMatchSeed();
          setActiveMatchSeed(nextSeed);
          setActiveRunMode({ kind: "standard", seed: nextSeed });
        } else {
          setActiveMatchSeed(null);
          setActiveRunMode(null);
        }
        setMatchKey((k) => k + 1);
        setRoundIndex(nextRound);
        setStatusLine(
          !remoteForGame && activeRunMode?.kind === "daily"
            ? `DAILY CHALLENGE · ${activeRunMode.dateKey}`
            : "READY",
        );
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
      }}
    >
      <GameErrorBoundary
        gameId={meta.id}
        gameTitle={meta.title}
        resetKey={matchKey}
        onReboot={() => {
          setMatchKey((k) => k + 1);
          setStatusLine("READY");
          setExplicitOutcome(null);
          setExplicitScore(null);
        }}
        onBack={() => {
          if (typeof window !== "undefined" && window.history.state?.inkwellGame) {
            window.history.back();
            return;
          }
          handleBackToLauncher();
        }}
      >
        <GameComponent
          key={matchKey}
          config={config}
          remote={remoteForGame}
          roundIndex={roundIndex}
          onStatusChange={setStatusLine}
          onCommentary={(msg) => {
            if (msg) setCommentary(msg);
          }}
          onMatchEnd={handleGameMatchEnd}
          onScoreChange={setExplicitScore}
        />
      </GameErrorBoundary>
    </GameShell>
  );
}
