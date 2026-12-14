import { createStandardDeck, formatAsciiCard, type PlayingCard } from "@/lib/games/cards";
import type { RngFn } from "@/lib/games/rng";

export type HoldemStreet = "PREFLOP" | "FLOP" | "TURN" | "RIVER" | "SHOWDOWN" | "GAME_OVER";

export interface EvaluatedHand {
  category: number; // 0 High Card .. 8 Straight Flush
  label: string;
  tiebreakers: number[];
}

export interface HoldemSeatState {
  chips: number;
  roundBet: number;
  totalCommitted: number;
  folded: boolean;
  allIn: boolean;
  busted: boolean; // Out of tournament (< 1 chip before deal)
  actedThisStreet: boolean;
  lastAction: string;
}

export interface HoldemCoreState {
  v: 1;
  playerCount: number; // 2..4
  handNum: number;
  dealerIdx: number;
  smallBlind: number;
  bigBlind: number;
  turnIdx: number;
  street: HoldemStreet;
  pot: number;
  currentBet: number;
  minRaiseDelta: number;
  deck: PlayingCard[];
  deckSalt: string;
  deckCommitHash: string;
  community: PlayingCard[];
  holeCards: PlayingCard[][];
  seats: HoldemSeatState[];
  hasStarted: boolean;
  winnerSeatIndices: number[] | null;
  showdownSummary: string;
  banner: string;
}

export interface HoldemRedactedSnapshot {
  v: 1;
  playerCount: number;
  handNum: number;
  dealerIdx: number;
  smallBlind: number;
  bigBlind: number;
  turnIdx: number;
  street: HoldemStreet;
  pot: number;
  currentBet: number;
  minRaiseDelta: number;
  deckCommitHash: string;
  revealedSeedProof: string | null;
  community: PlayingCard[];
  seatHoleCards: Array<PlayingCard[] | null>;
  seats: HoldemSeatState[];
  hasStarted: boolean;
  winnerSeatIndices: number[] | null;
  showdownSummary: string;
  banner: string;
}

const HAND_NAMES = [
  "HIGH CARD",
  "ONE PAIR",
  "TWO PAIR",
  "THREE OF A KIND",
  "STRAIGHT",
  "FLUSH",
  "FULL HOUSE",
  "FOUR OF A KIND",
  "STRAIGHT FLUSH",
] as const;

function compareTuples(a: readonly number[], b: readonly number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Evaluates any exact 5-card combination (card powers use `RANKS_ACE_HIGH`: `2=0 .. A=12`). */
function evaluate5(cards: readonly PlayingCard[]): EvaluatedHand {
  const powers = cards.map((c) => c.power).sort((a, b) => b - a);
  const suits = cards.map((c) => c.suit);
  const isFlush = suits.every((s) => s === suits[0]);

  const counts = new Map<number, number>();
  for (const p of powers) counts.set(p, (counts.get(p) ?? 0) + 1);
  const groups = Array.from(counts.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  // Straight check (normal + Ace-low wheel A-2-3-4-5 = [12, 3, 2, 1, 0])
  let straightHigh = -1;
  if (groups.length === 5) {
    if (powers[0] - powers[4] === 4) {
      straightHigh = powers[0];
    } else if (powers[0] === 12 && powers[1] === 3 && powers[2] === 2 && powers[3] === 1 && powers[4] === 0) {
      straightHigh = 3; // 5-high wheel
    }
  }

  if (isFlush && straightHigh >= 0) {
    return {
      category: 8,
      label: straightHigh === 12 ? "ROYAL FLUSH" : "STRAIGHT FLUSH",
      tiebreakers: [8, straightHigh],
    };
  }
  if (groups[0][1] === 4) {
    return { category: 7, label: HAND_NAMES[7], tiebreakers: [7, groups[0][0], groups[1][0]] };
  }
  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return { category: 6, label: HAND_NAMES[6], tiebreakers: [6, groups[0][0], groups[1][0]] };
  }
  if (isFlush) {
    return { category: 5, label: HAND_NAMES[5], tiebreakers: [5, ...powers] };
  }
  if (straightHigh >= 0) {
    return { category: 4, label: HAND_NAMES[4], tiebreakers: [4, straightHigh] };
  }
  if (groups[0][1] === 3) {
    return {
      category: 3,
      label: HAND_NAMES[3],
      tiebreakers: [3, groups[0][0], groups[1][0], groups[2][0]],
    };
  }
  if (groups[0][1] === 2 && groups[1][1] === 2) {
    const hiPair = Math.max(groups[0][0], groups[1][0]);
    const loPair = Math.min(groups[0][0], groups[1][0]);
    return { category: 2, label: HAND_NAMES[2], tiebreakers: [2, hiPair, loPair, groups[2][0]] };
  }
  if (groups[0][1] === 2) {
    return {
      category: 1,
      label: HAND_NAMES[1],
      tiebreakers: [1, groups[0][0], groups[1][0], groups[2][0], groups[3][0]],
    };
  }
  return { category: 0, label: HAND_NAMES[0], tiebreakers: [0, ...powers] };
}

/** Finds best 5-card Texas Hold'em hand from 5..7 cards cleanly. */
export function evaluateBestHoldemHand(cards: readonly PlayingCard[]): EvaluatedHand {
  if (cards.length < 5) {
    const hi = cards.map((c) => c.power).sort((a, b) => b - a);
    const same = cards.length === 2 && hi[0] === hi[1];
    return {
      category: same ? 1 : 0,
      label: same ? "POCKET PAIR" : "HIGH CARD",
      tiebreakers: [same ? 1 : 0, ...hi],
    };
  }
  if (cards.length === 5) return evaluate5(cards);

  let best: EvaluatedHand | null = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const candidate = evaluate5([cards[a], cards[b], cards[c], cards[d], cards[e]]);
            if (!best || compareTuples(candidate.tiebreakers, best.tiebreakers) > 0) {
              best = candidate;
            }
          }
        }
      }
    }
  }
  return best!;
}

export function serializeDeckOrder(deck: readonly PlayingCard[]): string {
  return deck.map((c) => `${c.rank}${c.suit}`).join(",");
}

function nextActiveSeat(seats: readonly HoldemSeatState[], fromIdx: number, includeAllIn = false): number {
  const n = seats.length;
  for (let off = 1; off <= n; off++) {
    const idx = (fromIdx + off) % n;
    const s = seats[idx];
    if (!s.busted && !s.folded && (includeAllIn || !s.allIn)) return idx;
  }
  return fromIdx;
}

export function dealHoldemHand(
  opts: {
    playerCount: number;
    handNum: number;
    dealerIdx: number;
    stacks: number[];
    rng: RngFn;
    deckSalt: string;
    deckCommitHash: string;
    hasStarted?: boolean;
  },
  seatLabelFn: (idx: number) => string,
): HoldemCoreState {
  const n = Math.max(2, Math.min(4, opts.playerCount));
  const blindLevel = Math.floor((opts.handNum - 1) / 4);
  const smallBlind = 10 * Math.pow(2, Math.min(3, blindLevel));
  const bigBlind = smallBlind * 2;

  const deck = createStandardDeck({ decks: 1, aceHigh: true, shuffle: true, rng: opts.rng });
  let ptr = 0;
  const holeCards: PlayingCard[][] = [];
  const seats: HoldemSeatState[] = opts.stacks.slice(0, n).map((chips) => {
    const busted = chips <= 0;
    holeCards.push(busted ? [] : [deck[ptr++], deck[ptr++]]);
    return {
      chips,
      roundBet: 0,
      totalCommitted: 0,
      folded: busted,
      allIn: false,
      busted,
      actedThisStreet: false,
      lastAction: busted ? "OUT" : "",
    };
  });

  const activeIndices = seats.map((s, i) => (!s.busted ? i : -1)).filter((x) => x >= 0);
  if (activeIndices.length <= 1) {
    return {
      v: 1,
      playerCount: n,
      handNum: opts.handNum,
      dealerIdx: opts.dealerIdx,
      smallBlind,
      bigBlind,
      turnIdx: activeIndices[0] ?? 0,
      street: "GAME_OVER",
      pot: 0,
      currentBet: 0,
      minRaiseDelta: bigBlind,
      deck,
      deckSalt: opts.deckSalt,
      deckCommitHash: opts.deckCommitHash,
      community: [],
      holeCards,
      seats,
      hasStarted: Boolean(opts.hasStarted),
      winnerSeatIndices: activeIndices,
      showdownSummary: `${seatLabelFn(activeIndices[0] ?? 0)} COLLECTS ALL CHIPS!`,
      banner: `${seatLabelFn(activeIndices[0] ?? 0)} WINS THE TABLE!`,
    };
  }

  // Heads-up rule: Dealer is Small Blind; opponent is Big Blind; Dealer acts first Preflop
  const isHeadsUp = activeIndices.length === 2;
  const dealerSeat = activeIndices.includes(opts.dealerIdx) ? opts.dealerIdx : activeIndices[0];
  const sbSeat = isHeadsUp ? dealerSeat : nextActiveSeat(seats, dealerSeat, true);
  const bbSeat = nextActiveSeat(seats, sbSeat, true);

  let pot = 0;
  const postBlind = (seatIdx: number, amount: number, tag: string) => {
    const s = seats[seatIdx];
    const paid = Math.min(s.chips, amount);
    s.chips -= paid;
    s.roundBet = paid;
    s.totalCommitted = paid;
    s.allIn = s.chips === 0;
    s.lastAction = s.allIn ? `${tag} ALL-IN $${paid}` : `${tag} $${paid}`;
    pot += paid;
  };
  postBlind(sbSeat, smallBlind, "SB");
  postBlind(bbSeat, bigBlind, "BB");

  const firstToAct = isHeadsUp ? sbSeat : nextActiveSeat(seats, bbSeat, false);
  const currentBet = Math.max(seats[sbSeat].roundBet, seats[bbSeat].roundBet);

  return {
    v: 1,
    playerCount: n,
    handNum: opts.handNum,
    dealerIdx: dealerSeat,
    smallBlind,
    bigBlind,
    turnIdx: firstToAct,
    street: "PREFLOP",
    pot,
    currentBet,
    minRaiseDelta: bigBlind,
    deck: deck.slice(ptr),
    deckSalt: opts.deckSalt,
    deckCommitHash: opts.deckCommitHash,
    community: [],
    holeCards,
    seats,
    hasStarted: Boolean(opts.hasStarted),
    winnerSeatIndices: null,
    showdownSummary: "",
    banner: `HAND #${opts.handNum} (${smallBlind}/${bigBlind}) · ${seatLabelFn(firstToAct)} TO ACT`,
  };
}

export function buildHoldemSnapshotForSeat(
  viewerSeat: 1 | 2 | 3 | 4 | "spectator",
  core: HoldemCoreState,
): HoldemRedactedSnapshot {
  const revealAll = core.street === "SHOWDOWN" || core.street === "GAME_OVER";
  const seatHoleCards = core.holeCards.map((cards, idx) => {
    if (core.seats[idx]?.busted) return [];
    if (revealAll && !core.seats[idx]?.folded) return cards.map((c) => ({ ...c }));
    if (viewerSeat !== "spectator" && viewerSeat - 1 === idx) return cards.map((c) => ({ ...c }));
    return null;
  });

  return {
    v: 1,
    playerCount: core.playerCount,
    handNum: core.handNum,
    dealerIdx: core.dealerIdx,
    smallBlind: core.smallBlind,
    bigBlind: core.bigBlind,
    turnIdx: core.turnIdx,
    street: core.street,
    pot: core.pot,
    currentBet: core.currentBet,
    minRaiseDelta: core.minRaiseDelta,
    deckCommitHash: core.deckCommitHash,
    revealedSeedProof: revealAll ? core.deckSalt : null,
    community: core.community.map((c) => ({ ...c })),
    seatHoleCards,
    seats: core.seats.map((s) => ({ ...s })),
    hasStarted: core.hasStarted,
    winnerSeatIndices: core.winnerSeatIndices ? [...core.winnerSeatIndices] : null,
    showdownSummary: core.showdownSummary,
    banner: core.banner,
  };
}

export function resolveHoldemShowdown(
  core: HoldemCoreState,
  seatLabelFn: (idx: number) => string,
): HoldemCoreState {
  const nextDeck = [...core.deck];
  const community = [...core.community];
  while (community.length < 5 && nextDeck.length > 0) {
    community.push(nextDeck.shift()!);
  }

  const seats = core.seats.map((s) => ({ ...s }));
  const contenders = seats
    .map((s, idx) => (!s.busted && !s.folded ? idx : -1))
    .filter((x) => x >= 0);

  if (contenders.length === 1) {
    const soloWin = contenders[0];
    seats[soloWin].chips += core.pot;
    const summary = `${seatLabelFn(soloWin)} COLLECTS $${core.pot} (UNCONTESTED)`;
    return finishOrShowdownState(core, seats, community, [soloWin], summary, seatLabelFn);
  }

  // Exact Side-Pot Splitting based on unique committed thresholds
  const commitLevels = Array.from(
    new Set(seats.filter((s) => s.totalCommitted > 0).map((s) => s.totalCommitted)),
  ).sort((a, b) => a - b);

  const evals = new Map<number, EvaluatedHand>();
  for (const idx of contenders) {
    evals.set(idx, evaluateBestHoldemHand([...core.holeCards[idx], ...community]));
  }

  let prevLevel = 0;
  const payouts = Array.from({ length: seats.length }, () => 0);
  for (const level of commitLevels) {
    const slice = level - prevLevel;
    if (slice <= 0) continue;
    let slicePot = 0;
    for (let i = 0; i < seats.length; i++) {
      if (seats[i].totalCommitted >= level) slicePot += slice;
      else if (seats[i].totalCommitted > prevLevel) slicePot += seats[i].totalCommitted - prevLevel;
    }
    const eligible = contenders.filter((idx) => seats[idx].totalCommitted >= level);
    if (eligible.length > 0 && slicePot > 0) {
      let bestEval = evals.get(eligible[0])!;
      let winners = [eligible[0]];
      for (let k = 1; k < eligible.length; k++) {
        const idx = eligible[k];
        const e = evals.get(idx)!;
        const cmp = compareTuples(e.tiebreakers, bestEval.tiebreakers);
        if (cmp > 0) {
          bestEval = e;
          winners = [idx];
        } else if (cmp === 0) {
          winners.push(idx);
        }
      }
      const share = Math.floor(slicePot / winners.length);
      let rem = slicePot - share * winners.length;
      for (const w of winners) payouts[w] += share;
      // Odd chip goes sequentially left of Dealer button
      for (let off = 1; off <= seats.length && rem > 0; off++) {
        const sIdx = (core.dealerIdx + off) % seats.length;
        if (winners.includes(sIdx)) {
          payouts[sIdx] += 1;
          rem -= 1;
        }
      }
    }
    prevLevel = level;
  }

  const allWinners = payouts.map((p, i) => (p > 0 ? i : -1)).filter((x) => x >= 0);
  for (let i = 0; i < seats.length; i++) {
    seats[i].chips += payouts[i];
  }

  const parts = allWinners.map(
    (w) => `${seatLabelFn(w)} +$${payouts[w]} (${evals.get(w)?.label ?? "WIN"})`,
  );
  const summary = parts.join(" · ");

  return finishOrShowdownState(core, seats, community, allWinners, summary, seatLabelFn);
}

function finishOrShowdownState(
  core: HoldemCoreState,
  seats: HoldemSeatState[],
  community: PlayingCard[],
  winners: number[],
  summary: string,
  seatLabelFn: (idx: number) => string,
): HoldemCoreState {
  const survivors = seats.filter((s) => s.chips > 0);
  if (survivors.length <= 1) {
    const champIdx = seats.findIndex((s) => s.chips > 0);
    return {
      ...core,
      seats,
      community,
      street: "GAME_OVER",
      winnerSeatIndices: champIdx >= 0 ? [champIdx] : winners,
      showdownSummary: summary,
      banner: `${seatLabelFn(champIdx >= 0 ? champIdx : winners[0])} WINS ALL CHIPS!`,
    };
  }
  return {
    ...core,
    seats,
    community,
    street: "SHOWDOWN",
    winnerSeatIndices: winners,
    showdownSummary: summary,
    banner: summary,
  };
}

export type HoldemActionKind =
  | { type: "FOLD" }
  | { type: "CHECK_CALL" }
  | { type: "RAISE"; toAmount: number };

export function applyHoldemAction(
  core: HoldemCoreState,
  seatIdx: number,
  act: HoldemActionKind,
  seatLabelFn: (idx: number) => string,
): HoldemCoreState {
  if (core.street === "SHOWDOWN" || core.street === "GAME_OVER" || seatIdx !== core.turnIdx) return core;
  const seats = core.seats.map((s) => ({ ...s }));
  const actor = seats[seatIdx];
  if (actor.folded || actor.allIn || actor.busted) return core;

  let pot = core.pot;
  let currentBet = core.currentBet;
  let minRaiseDelta = core.minRaiseDelta;
  const actorName = seatLabelFn(seatIdx);

  if (act.type === "FOLD") {
    actor.folded = true;
    actor.actedThisStreet = true;
    actor.lastAction = "FOLD";
  } else if (act.type === "CHECK_CALL") {
    const need = Math.max(0, currentBet - actor.roundBet);
    const paid = Math.min(actor.chips, need);
    actor.chips -= paid;
    actor.roundBet += paid;
    actor.totalCommitted += paid;
    pot += paid;
    actor.actedThisStreet = true;
    if (actor.chips === 0 && paid > 0) actor.allIn = true;
    actor.lastAction = need === 0 ? "CHECK" : actor.allIn ? `ALL-IN $${actor.roundBet}` : `CALL $${paid}`;
  } else if (act.type === "RAISE") {
    const maxReach = actor.roundBet + actor.chips;
    const minTarget = Math.min(maxReach, currentBet + minRaiseDelta);
    const target = Math.max(minTarget, Math.min(maxReach, Math.round(act.toAmount)));
    const add = Math.max(0, target - actor.roundBet);
    actor.chips -= add;
    actor.roundBet += add;
    actor.totalCommitted += add;
    pot += add;
    if (actor.chips === 0) actor.allIn = true;

    if (actor.roundBet > currentBet) {
      const raiseBy = actor.roundBet - currentBet;
      if (raiseBy >= minRaiseDelta) minRaiseDelta = raiseBy;
      currentBet = actor.roundBet;
      for (let i = 0; i < seats.length; i++) {
        if (i !== seatIdx && !seats[i].folded && !seats[i].allIn && !seats[i].busted) {
          seats[i].actedThisStreet = false;
        }
      }
    }
    actor.actedThisStreet = true;
    actor.lastAction = actor.allIn ? `ALL-IN $${actor.roundBet}` : `${currentBet === add ? "BET" : "RAISE"} $${actor.roundBet}`;
  }

  const remaining = seats.filter((s) => !s.busted && !s.folded);
  if (remaining.length <= 1) {
    return resolveHoldemShowdown({ ...core, seats, pot, currentBet, minRaiseDelta, hasStarted: true }, seatLabelFn);
  }

  const whoCanBet = remaining.filter((s) => !s.allIn);
  const allMatchedAndActed = whoCanBet.every((s) => s.actedThisStreet && s.roundBet === currentBet);

  if (!allMatchedAndActed && whoCanBet.length > 0) {
    const nextIdx = nextActiveSeat(seats, seatIdx, false);
    // Avoid infinite loop if only 1 non-all-in already matched
    if (nextIdx !== seatIdx || !seats[nextIdx].actedThisStreet) {
      return {
        ...core,
        seats,
        pot,
        currentBet,
        minRaiseDelta,
        turnIdx: nextIdx,
        hasStarted: true,
        banner: `${actorName}: ${actor.lastAction} · ${seatLabelFn(nextIdx)} TURN`,
      };
    }
  }

  // Advance Street or run out to Showdown if <=1 can bet
  const nextDeck = [...core.deck];
  const nextCommunity = [...core.community];
  for (const s of seats) {
    s.roundBet = 0;
    s.actedThisStreet = false;
    if (!s.folded && !s.allIn && !s.busted) s.lastAction = "";
  }

  if (core.street === "RIVER" || whoCanBet.length <= 1) {
    return resolveHoldemShowdown(
      { ...core, seats, pot, currentBet: 0, minRaiseDelta: core.bigBlind, deck: nextDeck, community: nextCommunity, hasStarted: true },
      seatLabelFn,
    );
  }

  let nextStreet: HoldemStreet = "FLOP";
  if (core.street === "PREFLOP") {
    nextCommunity.push(nextDeck.shift()!, nextDeck.shift()!, nextDeck.shift()!);
    nextStreet = "FLOP";
  } else if (core.street === "FLOP") {
    nextCommunity.push(nextDeck.shift()!);
    nextStreet = "TURN";
  } else if (core.street === "TURN") {
    nextCommunity.push(nextDeck.shift()!);
    nextStreet = "RIVER";
  }

  const nextActor = nextActiveSeat(seats, core.dealerIdx, false);
  return {
    ...core,
    seats,
    pot,
    currentBet: 0,
    minRaiseDelta: core.bigBlind,
    deck: nextDeck,
    community: nextCommunity,
    street: nextStreet,
    turnIdx: nextActor,
    hasStarted: true,
    banner: `${nextStreet} DEALT (POT $${pot}) · ${seatLabelFn(nextActor)} TURN`,
  };
}

export function chooseHoldemAiAction(
  core: HoldemCoreState,
  seatIdx: number,
  difficulty: "casual" | "tactical" | "ruthless",
  rng: RngFn,
): HoldemActionKind {
  const actor = core.seats[seatIdx];
  const hole = core.holeCards[seatIdx] ?? [];
  const toCall = Math.max(0, core.currentBet - actor.roundBet);

  // Score hand strength cleanly 0..1
  let strength = 0.25;
  if (core.community.length === 0 && hole.length === 2) {
    const hi = Math.max(hole[0].power, hole[1].power);
    const lo = Math.min(hole[0].power, hole[1].power);
    const pair = hole[0].power === hole[1].power;
    const suited = hole[0].suit === hole[1].suit;
    if (pair) strength = 0.62 + (hi / 12) * 0.36;
    else strength = 0.22 + (hi + lo) / 36 + (suited ? 0.08 : 0) + (hi - lo <= 3 ? 0.05 : 0);
  } else {
    const evalRes = evaluateBestHoldemHand([...hole, ...core.community]);
    strength = Math.min(0.99, 0.22 + evalRes.category * 0.14 + ((evalRes.tiebreakers[1] ?? 0) / 12) * 0.08);
  }

  const bluffBoost = difficulty === "ruthless" && rng() < 0.18 ? 0.25 : 0;
  const eff = Math.min(1, strength + bluffBoost);

  if (toCall === 0) {
    if (eff > 0.62 && actor.chips >= core.bigBlind) {
      const raiseTo = Math.min(actor.chips, core.bigBlind * (eff > 0.8 ? 3 : 2));
      return { type: "RAISE", toAmount: raiseTo };
    }
    return { type: "CHECK_CALL" };
  }

  const potOdds = toCall / Math.max(1, core.pot + toCall);
  if (eff < potOdds * 0.85 && toCall > core.bigBlind * 2 && (difficulty === "tactical" || difficulty === "ruthless")) {
    return { type: "FOLD" };
  }
  if (eff < 0.32 && toCall > core.bigBlind) {
    return { type: "FOLD" };
  }
  if (eff > 0.82 && actor.chips > toCall + core.minRaiseDelta && rng() < 0.55) {
    const boost = Math.round(core.pot * 0.6);
    return { type: "RAISE", toAmount: core.currentBet + Math.max(core.minRaiseDelta, boost) };
  }
  return { type: "CHECK_CALL" };
}

export { formatAsciiCard };
