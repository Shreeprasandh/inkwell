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
  | "twenty-q"
  | "metro-business"
  | "snooker"
  | "eight-ball"
  | "carrom"
  | "five-dice"
  | "darts501"
  | "callbreak"
  | "texas-holdem"
  | "striker-hockey"
  | "word-clusters"
  | "solitaire"
  | "slice-arc"
  | "prism-cascade"
  | "switchline"
  | "curb-control"
  | "wingbeat"
  | "sentinel-maze"
  | "orb-cannon"
  | "ridge-torque"
  | "spring-vault"
  | "signal-cross"
  | "rotor-spike"
  | "spire-stack"
  | "ivory-pulse"
  | "ion-drift"
  | "siege-sling"
  | "tether-cut";

export const REMOTE_DUEL_GAMES: readonly GameId[] = [
  "chess",
  "checkers",
  "reversi",
  "gomoku",
  "mancala",
  "ludo",
  "snakes-ladders",
  "liars-dice",
  "uno",
  "rummy",
  "ace",
  "bluff",
  "tictactoe",
  "connect4",
  "ultimate-ttt",
  "battleship",
  "arena",
  "bingo",
  "dots-boxes",
  "sos",
  "hangman",
  "wordcrack",
  "twenty-q",
  "metro-business",
  "snooker",
  "eight-ball",
  "carrom",
  "five-dice",
  "darts501",
  "callbreak",
  "texas-holdem",
  "striker-hockey",
  "word-clusters",
  "solitaire",
  "prism-cascade",
  "orb-cannon",
] as const;

export const PARTY_4P_GAMES: readonly GameId[] = [
  "ludo",
  "snakes-ladders",
  "liars-dice",
  "uno",
  "ace",
  "bluff",
  "bingo",
  "metro-business",
  "carrom",
  "five-dice",
  "darts501",
  "callbreak",
  "texas-holdem",
] as const;

const REMOTE_DUEL_SET = new Set<GameId>(REMOTE_DUEL_GAMES);
const PARTY_4P_SET = new Set<GameId>(PARTY_4P_GAMES);

export function isRemoteDuelSupported(id: GameId): boolean {
  return REMOTE_DUEL_SET.has(id);
}

export function getMaxRemoteSeats(id: GameId): 2 | 4 {
  return PARTY_4P_SET.has(id) ? 4 : 2;
}

export type SeatNumber = 1 | 2 | 3 | 4;

export interface RemoteSeat {
  seat: SeatNumber;
  role: "host" | "guest";
  playerId: string;
  name: string;
  connected: boolean;
}

export type RemoteStatus =
  | "idle"
  | "hosting"
  | "joining"
  | "connected"
  | "error"
  | "disconnected";

export const QUICK_REACTION_TAGS = ["[ GG ]", "[ NICE ]", "[ REMATCH? ]", "[ READY! ]"] as const;
export type QuickReactionTag = (typeof QUICK_REACTION_TAGS)[number];

export interface QuickReactionEvent {
  id: string;
  tag: QuickReactionTag;
  fromSeat: SeatNumber;
  fromName: string;
  ts: number;
}

export type RemotePacket =
  | { kind: "HELLO"; name: string; playerId: string; fromSeat?: SeatNumber; seat?: SeatNumber }
  | { kind: "SEATS_UPDATE"; seats: RemoteSeat[]; maxSeats: 2 | 3 | 4 }
  | { kind: "SEAT_OFFLINE"; seat: SeatNumber; playerId?: string; graceMs?: number; fromSeat?: SeatNumber }
  | {
      kind: "KICK_SEAT";
      seat: SeatNumber;
      reason?: string;
      targetPlayerId?: string;
      fromSeat?: SeatNumber;
      toSeat?: SeatNumber;
    }
  | { kind: "END_ROOM"; reason?: string; fromSeat?: SeatNumber }
  | { kind: "CHAT"; text: string; preset?: boolean; fromSeat?: SeatNumber; fromName?: string; ts: number }
  | { kind: "REACTION"; tag: QuickReactionTag; fromSeat?: SeatNumber; fromName?: string; ts: number }
  | {
      kind: "PARTY_SCORES";
      scores: PartyScoreEntry[];
      lastGameId?: GameId;
      lastWinnerSeat?: SeatNumber | "DRAW";
      fromSeat?: SeatNumber;
    }
  | {
      kind: "SERIES_STATE";
      series: PartySeriesState | null;
      fromSeat?: SeatNumber;
    }
  | { kind: "PING"; ts: number; fromSeat?: SeatNumber; toSeat?: SeatNumber }
  | { kind: "PONG"; ts: number; fromSeat?: SeatNumber; toSeat?: SeatNumber }
  | {
      kind: "LAUNCH";
      gameId: GameId;
      seed?: string;
      matchEpoch?: string;
      roundIndex?: number;
      seatCount?: 2 | 3 | 4;
      midMatch?: boolean;
      fromSeat?: SeatNumber;
      toSeat?: SeatNumber;
    }
  | { kind: "RESET"; matchEpoch?: string; roundIndex?: number; fromSeat?: SeatNumber }
  | { kind: "LOBBY_RETURN"; fromSeat?: SeatNumber }
  | { kind: "LEAVE"; seat?: SeatNumber; playerId?: string; reason?: "voluntary" | "disconnect" | "kicked" }
  | { kind: "SYNC_REQ"; gameId: GameId; fromSeat?: SeatNumber; matchEpoch?: string }
  | {
      kind: "GAME_STATE";
      gameId: GameId;
      seq: number;
      matchEpoch?: string;
      state: unknown;
      toSeat?: SeatNumber;
    }
  | { kind: "GUEST_INTENT"; gameId: GameId; fromSeat?: SeatNumber; action: unknown }
  | {
      kind: "CUE_AIM";
      gameId: GameId;
      fromSeat?: SeatNumber;
      angleQ: number;
      powerQ: number;
      spinX: number;
      spinY: number;
      cueX?: number;
      cueY?: number;
    }
  | {
      kind: "CUE_SHOT";
      gameId: GameId;
      fromSeat?: SeatNumber;
      shotId: number;
      shot: unknown;
      cueX: number;
      cueY: number;
      nominatedColor?: string | null;
    };

export interface PartyScoreEntry {
  playerId: string;
  name: string;
  seat: SeatNumber;
  wins: number;
  draws: number;
  losses: number;
  points: number;
}

export interface PartySeriesState {
  active: boolean;
  bestOf: 3 | 5;
  games: GameId[];
  currentIdx: number;
  championSeat: SeatNumber | null;
  completedRounds: number;
}

export interface ChatMessage {
  id: string;
  text: string;
  preset?: boolean;
  fromSeat: SeatNumber;
  fromName: string;
  ts: number;
}

export interface RemoteSession {
  role: "host" | "guest";
  localSeat: SeatNumber;
  seats: RemoteSeat[];
  maxSeats: 2 | 3 | 4;
  roomCode: string;
  peerName: string;
  peerId: string;
  status: RemoteStatus;
  errorMsg: string | null;
  sendPacket: (packet: RemotePacket) => void;
  sendPacketToSeat: (seat: SeatNumber, packet: RemotePacket) => void;
  subscribePackets: (cb: (packet: RemotePacket) => void) => () => void;
  kickSeat?: (seat: SeatNumber) => void;
  endRoom?: () => void;
  partyScores?: PartyScoreEntry[];
  partySeries?: PartySeriesState | null;
  chatMessages?: ChatMessage[];
  sendChat?: (text: string, preset?: boolean) => void;
  lastReaction?: QuickReactionEvent | null;
  sendReaction?: (tag: QuickReactionTag) => void;
  reconnect?: () => void;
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
  maxRemoteSeats?: 2 | 4;
  hasPrivacyCurtain?: boolean;
  capabilities: GameCapabilities;
  controlsHint?: string;
  keywords?: readonly string[];
  palette: GamePalette;
  glyph: string;
}

export type MatchEndOutcome = "win" | "lose" | "draw";

export interface GameComponentProps {
  config: MatchConfig;
  remote?: RemoteSession;
  roundIndex?: number;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (res: { kind: MatchEndOutcome; score?: number; winnerSeat?: SeatNumber | "DRAW" }) => void;
  onScoreChange?: (score: number | null) => void;
}
