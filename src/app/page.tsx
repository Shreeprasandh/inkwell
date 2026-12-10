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
} from "@/lib/ai/types";
import { getGameMeta } from "@/lib/games/registry";
import { recordRecentGame } from "@/lib/games/stats";
import { usePeerRoom } from "@/lib/net/peerSession";
import { useWakeLock } from "@/lib/platform/device";
import { Launcher } from "@/components/Launcher";
import { GameShell } from "@/components/GameShell";

function StageLoading() {
  return (
    <div className="py-16 text-center text-xs text-[#858585] tracking-[0.2em]">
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
};

export default function Home() {
  const [activeGame, setActiveGame] = useState<GameId | null>(null);
  const [matchKey, setMatchKey] = useState(0);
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
  useEffect(() => {
    activeGameRef.current = activeGame;
  }, [activeGame]);

  const handleGlobalRemotePacket = useCallback((pkt: RemotePacket) => {
    if (pkt.kind === "LAUNCH" && isRemoteDuelSupported(pkt.gameId)) {
      recordRecentGame(pkt.gameId);
      setConfig((prev) => ({ ...prev, opponent: "remote" }));
      setActiveGame(pkt.gameId);
      setMatchKey((k) => k + 1);
      setStatusLine("CONNECTED TO HOST — MATCH LIVE");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    } else if (pkt.kind === "RESET" && activeGameRef.current) {
      setMatchKey((k) => k + 1);
      setStatusLine("REMATCH STARTED");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    } else if (pkt.kind === "LOBBY_RETURN" && activeGameRef.current) {
      setActiveGame(null);
      setStatusLine("READY");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    }
  }, []);

  const peerRoom = usePeerRoom(handleGlobalRemotePacket);
  useWakeLock(Boolean(activeGame) || peerRoom.status === "connected");

  const launchGame = useCallback(
    (id: GameId) => {
      if (config.opponent === "remote" && !isRemoteDuelSupported(id)) {
        return;
      }
      if (
        config.opponent === "remote" &&
        peerRoom.session &&
        peerRoom.session.status === "connected" &&
        peerRoom.session.role === "host"
      ) {
        peerRoom.session.sendPacket({ kind: "LAUNCH", gameId: id });
      }
      recordRecentGame(id);
      setActiveGame(id);
      setMatchKey((k) => k + 1);
      setStatusLine("READY");
      setCommentary("");
      setExplicitOutcome(null);
      setExplicitScore(null);
    },
    [config.opponent, peerRoom.session],
  );

  if (!activeGame) {
    return (
      <Launcher
        config={config}
        peerRoom={peerRoom}
        onChangeConfig={setConfig}
        onLaunch={launchGame}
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
      onBack={() => {
        if (remoteForGame && remoteForGame.status === "connected") {
          remoteForGame.sendPacket({ kind: "LOBBY_RETURN" });
        }
        setActiveGame(null);
        setStatusLine("READY");
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
      }}
      onReset={() => {
        if (remoteForGame && remoteForGame.status === "connected") {
          remoteForGame.sendPacket({ kind: "RESET" });
        }
        setMatchKey((k) => k + 1);
        setStatusLine("READY");
        setCommentary("");
        setExplicitOutcome(null);
        setExplicitScore(null);
      }}
    >
      <GameComponent
        key={matchKey}
        config={config}
        remote={remoteForGame}
        onStatusChange={setStatusLine}
        onCommentary={setCommentary}
        onMatchEnd={setExplicitOutcome}
        onScoreChange={setExplicitScore}
      />
    </GameShell>
  );
}
