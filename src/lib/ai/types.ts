export type OpponentType = "friend" | "luna" | "ollama" | "remote";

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

export const REMOTE_DUEL_GAMES: readonly GameId[] = [
  "chess",
  "checkers",
  "reversi",
  "gomoku",
  "mancala",
  "ludo",
  "snakes-ladders",
  "tictactoe",
  "connect4",
  "arena",
  "uno",
  "battleship",
] as const;

const REMOTE_DUEL_SET = new Set<GameId>(REMOTE_DUEL_GAMES);

export function isRemoteDuelSupported(id: GameId): boolean {
  return REMOTE_DUEL_SET.has(id);
}

export type RemoteStatus =
  | "idle"
  | "hosting"
  | "joining"
  | "connected"
  | "error"
  | "disconnected";

export type RemotePacket =
  | { kind: "HELLO"; name: string; playerId: string }
  | { kind: "PING"; ts: number }
  | { kind: "PONG"; ts: number }
  | { kind: "LAUNCH"; gameId: GameId }
  | { kind: "RESET" }
  | { kind: "LOBBY_RETURN" }
  | { kind: "LEAVE" }
  | { kind: "SYNC_REQ"; gameId: GameId }
  | { kind: "GAME_STATE"; gameId: GameId; seq: number; state: unknown }
  | { kind: "GUEST_INTENT"; gameId: GameId; action: unknown };

export interface RemoteSession {
  role: "host" | "guest";
  localSeat: 1 | 2;
  roomCode: string;
  peerName: string;
  peerId: string;
  status: RemoteStatus;
  errorMsg: string | null;
  sendPacket: (packet: RemotePacket) => void;
  subscribePackets: (cb: (packet: RemotePacket) => void) => () => void;
}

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
  remote?: RemoteSession;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (res: { kind: MatchEndOutcome; score?: number }) => void;
  onScoreChange?: (score: number | null) => void;
}
