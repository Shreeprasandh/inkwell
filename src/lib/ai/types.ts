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
  | "liars-dice"
  | "bingo"
  | "dots-boxes"
  | "sos"
  | "hangman"
  | "connect4"
  | "ultimate-ttt"
  | "battleship"
  | "arena"
  | "starfighter"
  | "jumpman"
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

export interface GameMeta {
  id: GameId;
  code: string;
  title: string;
  subtitle: string;
  category: "BOARD" | "CARD" | "PAPER" | "STRATEGY" | "ARCADE" | "MIND";
  players: string;
  hasPrivacyCurtain?: boolean;
  palette: GamePalette;
  glyph: string;
}
