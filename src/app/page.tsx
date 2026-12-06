"use client";

import { useState } from "react";
import type { GameId, MatchConfig } from "@/lib/ai/types";
import { getGameMeta } from "@/lib/games/registry";
import { Launcher } from "@/components/Launcher";
import { GameShell } from "@/components/GameShell";
import { ChessGame } from "@/games/ChessGame";
import { BattleshipGame } from "@/games/BattleshipGame";
import { Connect4Game } from "@/games/Connect4Game";
import { UltimateTTTGame } from "@/games/UltimateTTTGame";
import { LiarsDiceGame } from "@/games/LiarsDiceGame";
import { ReversiGame } from "@/games/ReversiGame";
import { CheckersGame } from "@/games/CheckersGame";
import { MancalaGame } from "@/games/MancalaGame";
import { ArenaDuelGame } from "@/games/ArenaDuelGame";
import { TwentyQuestionsGame } from "@/games/TwentyQuestionsGame";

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
    }
  };

  return (
    <GameShell
      game={meta}
      config={config}
      statusLine={statusLine}
      commentary={commentary}
      onBack={() => setActiveGame(null)}
      onReset={() => {
        setMatchKey((k) => k + 1);
        setCommentary("");
      }}
    >
      {renderGame()}
    </GameShell>
  );
}
