export type OpponentType = "friend" | "luna" | "ollama";

export type Difficulty = "casual" | "tactical" | "ruthless";

export type GameId =
  | "chess"
  | "ludo"
  | "snakes-ladders"
  | "checkers"
  | "reversi"
  | "gomoku"
  | "mancala"
  | "uno"
  | "rummy"
  | "ace"
  | "bluff"
  | "blackjack"
  | "liars-dice"
  | "bingo"
  | "dots-boxes"
  | "sos"
  | "hangman"
  | "wordcrack"
  | "tictactoe"
  | "connect4"
  | "ultimate-ttt"
  | "battleship"
  | "minesweeper"
  | "arena"
  | "starfighter"
  | "jumpman"
  | "snake"
  | "tetris"
  | "breakout"
  | "game2048"
  | "sudoku"
  | "twenty-q";

export interface MatchConfig {
  opponent: OpponentType;
  difficulty: Difficulty;
  ollamaModel: string;
}

export interface GamePalette {
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  rgbPrimary: [number, number, number];
  rgbSecondary: [number, number, number];
}

export interface GameCapabilities {
  mode: "duel" | "solo-arcade" | "solo-or-p2";
  usesDifficulty: boolean;
  usesOllama: boolean;
  realtime?: boolean;
}

export interface GameMeta {
  id: GameId;
  code: string;
  title: string;
  subtitle: string;
  category: "BOARD" | "CARD" | "PAPER" | "STRATEGY" | "ARCADE" | "MIND";
  players: string;
  hasPrivacyCurtain?: boolean;
  capabilities: GameCapabilities;
  controlsHint?: string;
  palette: GamePalette;
  glyph: string;
}

export type MatchEndOutcome = "win" | "lose" | "draw";

export interface GameComponentProps {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (res: { kind: MatchEndOutcome; score?: number }) => void;
  onScoreChange?: (score: number | null) => void;
}
