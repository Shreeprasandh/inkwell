export type OpponentType = "friend" | "luna" | "ollama";

export type Difficulty = "casual" | "tactical" | "ruthless";

export type GameId =
  | "chess"
  | "checkers"
  | "reversi"
  | "connect4"
  | "ultimate-ttt"
  | "battleship"
  | "liars-dice"
  | "mancala"
  | "arena"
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
  category: "BOARD" | "STRATEGY" | "HIDDEN" | "ACTION" | "MIND";
  players: string;
  hasPrivacyCurtain?: boolean;
  palette: GamePalette;
  glyph: string;
}
