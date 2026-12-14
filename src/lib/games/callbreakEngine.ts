import { createStandardDeck, formatAsciiCard, type PlayingCard, type Suit } from "@/lib/games/cards";
import type { RngFn } from "@/lib/games/rng";

export type CallbreakMode = "callbreak" | "spades";
export type CallbreakPhase = "BIDDING" | "PLAYING" | "ROUND_END" | "GAME_OVER";

export interface TrickPlay {
  seatIdx: number;
  card: PlayingCard;
}

export interface CallbreakCoreState {
  v: 1;
  mode: CallbreakMode;
  maxRounds: number;
  round: number;
  dealerIdx: number;
  turnIdx: number;
  phase: CallbreakPhase;
  hands: [PlayingCard[], PlayingCard[], PlayingCard[], PlayingCard[]];
  bids: [number | null, number | null, number | null, number | null];
  tricksWon: [number, number, number, number];
  scores: [number, number, number, number]; // In Callbreak: player scores (tenths). In Spades: [teamA, teamB, teamA, teamB]
  bags: [number, number]; // Spades Team A (0&2) and Team B (1&3)
  currentTrick: TrickPlay[];
  lastTrickWinnerIdx: number | null;
  lastCompletedTrick: TrickPlay[];
  spadesBroken: boolean;
  hasStarted: boolean;
  winnerSeatIndices: number[] | null;
  banner: string;
}

export interface CallbreakRedactedSnapshot {
  v: 1;
  mode: CallbreakMode;
  maxRounds: number;
  round: number;
  dealerIdx: number;
  turnIdx: number;
  phase: CallbreakPhase;
  myHand: PlayingCard[];
  handCounts: [number, number, number, number];
  bids: [number | null, number | null, number | null, number | null];
  tricksWon: [number, number, number, number];
  scores: [number, number, number, number];
  bags: [number, number];
  currentTrick: TrickPlay[];
  lastTrickWinnerIdx: number | null;
  lastCompletedTrick: TrickPlay[];
  spadesBroken: boolean;
  hasStarted: boolean;
  winnerSeatIndices: number[] | null;
  banner: string;
}

const SUIT_SORT_ORDER: Record<Suit, number> = { "♠": 0, "♥": 1, "♣": 2, "♦": 3 };

function sortHand(hand: PlayingCard[]): PlayingCard[] {
  return [...hand].sort((a, b) => {
    const sDiff = SUIT_SORT_ORDER[a.suit] - SUIT_SORT_ORDER[b.suit];
    if (sDiff !== 0) return sDiff;
    return b.power - a.power;
  });
}

export function dealCallbreakRound(
  opts: {
    mode: CallbreakMode;
    maxRounds: number;
    round: number;
    dealerIdx: number;
    scores: [number, number, number, number];
    bags: [number, number];
    rng: RngFn;
    hasStarted?: boolean;
  },
  seatLabelFn: (idx: number) => string,
): CallbreakCoreState {
  const deck = createStandardDeck({ decks: 1, aceHigh: true, shuffle: true, rng: opts.rng });
  const hands: [PlayingCard[], PlayingCard[], PlayingCard[], PlayingCard[]] = [
    sortHand(deck.slice(0, 13)),
    sortHand(deck.slice(13, 26)),
    sortHand(deck.slice(26, 39)),
    sortHand(deck.slice(39, 52)),
  ];
  const firstBidder = (opts.dealerIdx + 1) % 4;
  return {
    v: 1,
    mode: opts.mode,
    maxRounds: opts.maxRounds,
    round: opts.round,
    dealerIdx: opts.dealerIdx,
    turnIdx: firstBidder,
    phase: "BIDDING",
    hands,
    bids: [null, null, null, null],
    tricksWon: [0, 0, 0, 0],
    scores: [...opts.scores] as [number, number, number, number],
    bags: [...opts.bags] as [number, number],
    currentTrick: [],
    lastTrickWinnerIdx: null,
    lastCompletedTrick: [],
    spadesBroken: false,
    hasStarted: Boolean(opts.hasStarted),
    winnerSeatIndices: null,
    banner: `ROUND ${opts.round}/${opts.maxRounds} · ${seatLabelFn(firstBidder)} TO BID`,
  };
}

export function buildCallbreakSnapshotForSeat(
  viewerSeat: 1 | 2 | 3 | 4 | "spectator",
  core: CallbreakCoreState,
): CallbreakRedactedSnapshot {
  const myHand = viewerSeat === "spectator" ? [] : core.hands[viewerSeat - 1] ?? [];
  return {
    v: 1,
    mode: core.mode,
    maxRounds: core.maxRounds,
    round: core.round,
    dealerIdx: core.dealerIdx,
    turnIdx: core.turnIdx,
    phase: core.phase,
    myHand: myHand.map((c) => ({ ...c })),
    handCounts: [core.hands[0].length, core.hands[1].length, core.hands[2].length, core.hands[3].length],
    bids: [...core.bids] as [number | null, number | null, number | null, number | null],
    tricksWon: [...core.tricksWon] as [number, number, number, number],
    scores: [...core.scores] as [number, number, number, number],
    bags: [...core.bags] as [number, number],
    currentTrick: core.currentTrick.map((p) => ({ seatIdx: p.seatIdx, card: { ...p.card } })),
    lastTrickWinnerIdx: core.lastTrickWinnerIdx,
    lastCompletedTrick: core.lastCompletedTrick.map((p) => ({ seatIdx: p.seatIdx, card: { ...p.card } })),
    spadesBroken: core.spadesBroken,
    hasStarted: core.hasStarted,
    winnerSeatIndices: core.winnerSeatIndices ? [...core.winnerSeatIndices] : null,
    banner: core.banner,
  };
}

export function getTrickWinningPlay(trick: readonly TrickPlay[]): TrickPlay | null {
  if (trick.length === 0) return null;
  const leadSuit = trick[0].card.suit;
  let winner = trick[0];
  for (let i = 1; i < trick.length; i++) {
    const cur = trick[i];
    if (cur.card.suit === "♠" && winner.card.suit !== "♠") {
      winner = cur;
    } else if (cur.card.suit === winner.card.suit && cur.card.power > winner.card.power) {
      winner = cur;
    } else if (winner.card.suit === leadSuit && cur.card.suit === leadSuit && cur.card.power > winner.card.power) {
      winner = cur;
    }
  }
  return winner;
}

/**
 * Returns legal playable card IDs enforcing:
 * - Callbreak: follow lead suit + beat current trick winner if possible; else ruff with ♠ (+ beat higher ♠ if possible); else any discard.
 * - Spades 2v2: cannot lead ♠ until broken unless hand holds only ♠; must follow lead suit if held; otherwise any card.
 */
export function getLegalCallbreakCardIds(
  hand: readonly PlayingCard[],
  trick: readonly TrickPlay[],
  spadesBroken: boolean,
  mode: CallbreakMode,
): number[] {
  if (hand.length === 0) return [];
  if (trick.length === 0) {
    if (mode === "spades" && !spadesBroken) {
      const nonSpades = hand.filter((c) => c.suit !== "♠");
      if (nonSpades.length > 0) return nonSpades.map((c) => c.id);
    }
    return hand.map((c) => c.id);
  }

  const leadSuit = trick[0].card.suit;
  const currentWin = getTrickWinningPlay(trick)!;
  const followCards = hand.filter((c) => c.suit === leadSuit);

  if (mode === "spades") {
    if (followCards.length > 0) return followCards.map((c) => c.id);
    return hand.map((c) => c.id);
  }

  // Authentic Callbreak must-beat rule
  if (followCards.length > 0) {
    if (currentWin.card.suit === leadSuit) {
      const beating = followCards.filter((c) => c.power > currentWin.card.power);
      if (beating.length > 0) return beating.map((c) => c.id);
    }
    return followCards.map((c) => c.id);
  }

  const spades = hand.filter((c) => c.suit === "♠");
  if (spades.length > 0) {
    if (currentWin.card.suit === "♠") {
      const overTrumps = spades.filter((c) => c.power > currentWin.card.power);
      if (overTrumps.length > 0) return overTrumps.map((c) => c.id);
    }
    return spades.map((c) => c.id);
  }

  return hand.map((c) => c.id);
}

export function applyCallbreakBid(
  core: CallbreakCoreState,
  seatIdx: number,
  bid: number,
  seatLabelFn: (idx: number) => string,
): CallbreakCoreState {
  if (core.phase !== "BIDDING" || seatIdx !== core.turnIdx) return core;
  const minBid = core.mode === "spades" ? 0 : 1;
  if (!Number.isInteger(bid) || bid < minBid || bid > 8) return core;

  const bids: [number | null, number | null, number | null, number | null] = [...core.bids] as [
    number | null,
    number | null,
    number | null,
    number | null,
  ];
  bids[seatIdx] = bid;
  const allBid = bids.every((b) => b !== null);
  const nextTurn = (seatIdx + 1) % 4;
  const bidder = seatLabelFn(seatIdx);
  const bidText = bid === 0 ? "NIL" : String(bid);

  if (allBid) {
    const firstLeader = (core.dealerIdx + 1) % 4;
    return {
      ...core,
      bids,
      phase: "PLAYING",
      turnIdx: firstLeader,
      hasStarted: true,
      banner: `${bidder} BID ${bidText} · ${seatLabelFn(firstLeader)} LEADS TRICK 1`,
    };
  }

  return {
    ...core,
    bids,
    turnIdx: nextTurn,
    hasStarted: true,
    banner: `${bidder} BID ${bidText} · ${seatLabelFn(nextTurn)} TO BID`,
  };
}

export function roundTenths(n: number): number {
  return Math.round(n * 10) / 10;
}

export function applyCallbreakCardPlay(
  core: CallbreakCoreState,
  seatIdx: number,
  cardId: number,
  seatLabelFn: (idx: number) => string,
): CallbreakCoreState {
  if (core.phase !== "PLAYING" || seatIdx !== core.turnIdx) return core;
  const hand = core.hands[seatIdx];
  const card = hand.find((c) => c.id === cardId);
  if (!card) return core;

  const legal = getLegalCallbreakCardIds(hand, core.currentTrick, core.spadesBroken, core.mode);
  if (!legal.includes(cardId)) return core;

  const hands = core.hands.map((h, i) => (i === seatIdx ? h.filter((c) => c.id !== cardId) : h)) as [
    PlayingCard[],
    PlayingCard[],
    PlayingCard[],
    PlayingCard[],
  ];
  const nextTrick: TrickPlay[] = [...core.currentTrick, { seatIdx, card }];
  const spadesBroken = core.spadesBroken || card.suit === "♠";

  if (nextTrick.length < 4) {
    const nextTurn = (seatIdx + 1) % 4;
    return {
      ...core,
      hands,
      turnIdx: nextTurn,
      currentTrick: nextTrick,
      spadesBroken,
      hasStarted: true,
      banner: `${seatLabelFn(seatIdx)} PLAYED ${card.rank}${card.suit} · ${seatLabelFn(nextTurn)} TURN`,
    };
  }

  // Resolve completed 4-card trick
  const winPlay = getTrickWinningPlay(nextTrick)!;
  const tricksWon: [number, number, number, number] = [...core.tricksWon] as [number, number, number, number];
  tricksWon[winPlay.seatIdx] += 1;
  const tricksLeft = hands[0].length;

  if (tricksLeft > 0) {
    return {
      ...core,
      hands,
      tricksWon,
      turnIdx: winPlay.seatIdx,
      currentTrick: [],
      lastTrickWinnerIdx: winPlay.seatIdx,
      lastCompletedTrick: nextTrick,
      spadesBroken,
      hasStarted: true,
      banner: `${seatLabelFn(winPlay.seatIdx)} TOOK TRICK (${winPlay.card.rank}${winPlay.card.suit})`,
    };
  }

  // Round Finished -> compute round scores cleanly!
  const scores: [number, number, number, number] = [...core.scores] as [number, number, number, number];
  const bags: [number, number] = [...core.bags] as [number, number];

  if (core.mode === "callbreak") {
    for (let i = 0; i < 4; i++) {
      const b = core.bids[i] ?? 1;
      const t = tricksWon[i];
      const delta = t >= b ? b + (t - b) * 0.1 : -b;
      scores[i] = roundTenths(scores[i] + delta);
    }
  } else {
    // Spades 2v2 Teams (0&2 vs 1&3)
    for (let team = 0; team < 2; team++) {
      const sA = team;
      const sB = team + 2;
      let teamDelta = 0;
      let teamBid = 0;
      let teamTricks = 0;
      for (const s of [sA, sB]) {
        const b = core.bids[s] ?? 1;
        if (b === 0) {
          teamDelta += tricksWon[s] === 0 ? 100 : -100;
        } else {
          teamBid += b;
          teamTricks += tricksWon[s];
        }
      }
      if (teamBid > 0) {
        if (teamTricks >= teamBid) {
          const over = teamTricks - teamBid;
          teamDelta += teamBid * 10 + over;
          bags[team] += over;
          if (bags[team] >= 10) {
            bags[team] -= 10;
            teamDelta -= 100;
          }
        } else {
          teamDelta -= teamBid * 10;
        }
      }
      scores[sA] += teamDelta;
      scores[sB] += teamDelta;
    }
  }

  const finishedMatch = core.round >= core.maxRounds;
  if (finishedMatch) {
    const maxScore = Math.max(...scores);
    const winners = scores.map((sc, i) => (sc === maxScore ? i : -1)).filter((x) => x >= 0);
    const winLabel = winners.map((w) => seatLabelFn(w)).join(" & ");
    return {
      ...core,
      hands,
      tricksWon,
      scores,
      bags,
      currentTrick: [],
      lastTrickWinnerIdx: winPlay.seatIdx,
      lastCompletedTrick: nextTrick,
      spadesBroken,
      phase: "GAME_OVER",
      winnerSeatIndices: winners,
      banner: `${winLabel} WINS WITH ${maxScore} PTS!`,
    };
  }

  return {
    ...core,
    hands,
    tricksWon,
    scores,
    bags,
    currentTrick: [],
    lastTrickWinnerIdx: winPlay.seatIdx,
    lastCompletedTrick: nextTrick,
    spadesBroken,
    phase: "ROUND_END",
    banner: `ROUND ${core.round}/${core.maxRounds} COMPLETE · ${seatLabelFn(winPlay.seatIdx)} CLOSED LAST TRICK`,
  };
}

export function chooseCallbreakAiBid(
  hand: readonly PlayingCard[],
  mode: CallbreakMode,
  difficulty: "casual" | "tactical" | "ruthless",
): number {
  let est = 0;
  const spades = hand.filter((c) => c.suit === "♠");
  for (const c of hand) {
    if (c.rank === "A") est += 1.0;
    else if (c.rank === "K") est += 0.65;
    else if (c.suit === "♠" && c.power >= 9) est += 0.7;
  }
  if (spades.length >= 4) est += (spades.length - 3) * 0.65;
  if (difficulty === "casual") est = Math.max(1, est - 0.4);
  if (mode === "spades" && est < 0.7 && spades.length <= 2) return 0; // Rare bold Nil bid
  return Math.max(1, Math.min(8, Math.round(est)));
}

export function chooseCallbreakAiCard(
  core: CallbreakCoreState,
  seatIdx: number,
  difficulty: "casual" | "tactical" | "ruthless",
): PlayingCard {
  const hand = core.hands[seatIdx];
  const legalIds = getLegalCallbreakCardIds(hand, core.currentTrick, core.spadesBroken, core.mode);
  const legal = hand.filter((c) => legalIds.includes(c.id));
  if (legal.length === 1) return legal[0];

  if (core.currentTrick.length === 0) {
    // Lead Aces/high cards first in ruthless, or middle card
    const sortedDesc = [...legal].sort((a, b) => b.power - a.power);
    return difficulty === "casual" ? sortedDesc[Math.floor(sortedDesc.length / 2)] : sortedDesc[0];
  }

  const curWin = getTrickWinningPlay(core.currentTrick)!;
  const partnerIsWinning = core.mode === "spades" && curWin.seatIdx === (seatIdx + 2) % 4;
  const sortedAsc = [...legal].sort((a, b) => a.power - b.power);

  if (partnerIsWinning && difficulty !== "casual") {
    return sortedAsc[0];
  }

  const beats = sortedAsc.filter(
    (c) =>
      (c.suit === "♠" && curWin.card.suit !== "♠") ||
      (c.suit === curWin.card.suit && c.power > curWin.card.power),
  );
  if (beats.length > 0) {
    // Win cheaply with lowest beating card
    return beats[0];
  }

  // Dump lowest non-spade card when losing trick
  const nonSpade = sortedAsc.find((c) => c.suit !== "♠");
  return nonSpade ?? sortedAsc[0];
}

export { formatAsciiCard };
