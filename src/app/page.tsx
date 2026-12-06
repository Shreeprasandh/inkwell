"use client";

import { useState } from "react";
import type { GameId, MatchConfig } from "@/lib/ai/types";
import { getGameMeta } from "@/lib/games/registry";
import { Launcher } from "@/components/Launcher";
import { GameShell } from "@/components/GameShell";
import { ChessGame } from "@/games/ChessGame";
import { BingoGame } from "@/games/BingoGame";
import { DotsBoxesGame } from "@/games/DotsBoxesGame";
import { SosGame } from "@/games/SosGame";
import { HangmanGame } from "@/games/HangmanGame";
import { SnakesLaddersGame } from "@/games/SnakesLaddersGame";
import { GomokuGame } from "@/games/GomokuGame";
import { BattleshipGame } from "@/games/BattleshipGame";
import { Connect4Game } from "@/games/Connect4Game";
import { UltimateTTTGame } from "@/games/UltimateTTTGame";
import { LiarsDiceGame } from "@/games/LiarsDiceGame";
import { ReversiGame } from "@/games/ReversiGame";
import { CheckersGame } from "@/games/CheckersGame";
import { MancalaGame } from "@/games/MancalaGame";
import { ArenaDuelGame } from "@/games/ArenaDuelGame";
import { TwentyQuestionsGame } from "@/games/TwentyQuestionsGame";
import { LudoGame } from "@/games/LudoGame";
import { UnoGame } from "@/games/UnoGame";
import { RummyGame } from "@/games/RummyGame";
import { AceGame } from "@/games/AceGame";
import { BluffGame } from "@/games/BluffGame";
import { StarfighterGame } from "@/games/StarfighterGame";
import { JumpmanGame } from "@/games/JumpmanGame";

export default function Home() {
  const [activeGame, setActiveGame] = useState<GameId | null>(null);
  const [matchKey, setMatchKey] = useState(0);
  const [statusLine, setStatusLine] = useState("READY");
  const [commentary, setCommentary] = useState("");
  const [config, setConfig] = useState<MatchConfig>({
    opponent: "luna",
    difficulty: "tactical",
    ollamaModel: "llama3.2:3b",
  });

  if (!activeGame) {
    return (
      <Launcher
        config={config}
        onChangeConfig={setConfig}
        onLaunch={(id) => {
          setActiveGame(id);
          setMatchKey((k) => k + 1);
          setStatusLine("READY");
          setCommentary("");
        }}
      />
    );
  }

  const meta = getGameMeta(activeGame);

  const renderGame = () => {
    const props = {
      config,
      onStatusChange: setStatusLine,
      onCommentary: setCommentary,
    };
    switch (activeGame) {
      case "chess":
        return <ChessGame key={matchKey} {...props} />;
      case "bingo":
        return <BingoGame key={matchKey} {...props} />;
      case "dots-boxes":
        return <DotsBoxesGame key={matchKey} {...props} />;
      case "sos":
        return <SosGame key={matchKey} {...props} />;
      case "hangman":
        return <HangmanGame key={matchKey} {...props} />;
      case "snakes-ladders":
        return <SnakesLaddersGame key={matchKey} {...props} />;
      case "gomoku":
        return <GomokuGame key={matchKey} {...props} />;
      case "battleship":
        return <BattleshipGame key={matchKey} {...props} />;
      case "connect4":
        return <Connect4Game key={matchKey} {...props} />;
      case "ultimate-ttt":
        return <UltimateTTTGame key={matchKey} {...props} />;
      case "liars-dice":
        return <LiarsDiceGame key={matchKey} {...props} />;
      case "reversi":
        return <ReversiGame key={matchKey} {...props} />;
      case "checkers":
        return <CheckersGame key={matchKey} {...props} />;
      case "mancala":
        return <MancalaGame key={matchKey} {...props} />;
      case "arena":
        return <ArenaDuelGame key={matchKey} {...props} />;
      case "twenty-q":
        return <TwentyQuestionsGame key={matchKey} {...props} />;
      case "ludo":
        return <LudoGame key={matchKey} {...props} />;
      case "uno":
        return <UnoGame key={matchKey} {...props} />;
      case "rummy":
        return <RummyGame key={matchKey} {...props} />;
      case "ace":
        return <AceGame key={matchKey} {...props} />;
      case "bluff":
        return <BluffGame key={matchKey} {...props} />;
      case "starfighter":
        return <StarfighterGame key={matchKey} {...props} />;
      case "jumpman":
        return <JumpmanGame key={matchKey} {...props} />;
    }
  };

  return (
    <GameShell
      game={meta}
      config={config}
      statusLine={statusLine}
      commentary={commentary}
      onBack={() => {
        setActiveGame(null);
        setStatusLine("READY");
      }}
      onReset={() => {
        setMatchKey((k) => k + 1);
        setStatusLine("READY");
        setCommentary("");
      }}
    >
      {renderGame()}
    </GameShell>
  );
}
