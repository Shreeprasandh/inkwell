import { getMatchRng, shuffleInPlace, type RngFn } from "@/lib/games/rng";

export const SUITS = ["♠", "♥", "♦", "♣"] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS_ACE_LOW = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
export const RANKS_ACE_HIGH = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"] as const;
export type Rank = (typeof RANKS_ACE_LOW)[number];

export interface PlayingCard {
  id: number;
  rank: Rank;
  suit: Suit;
  power: number;
  deckIndex: number;
}

let cardUidSeq = 1;

/** Global monotonic card ID so reshuffled/refilled decks never collide in React keys or filters. */
export function nextCardId(): number {
  return cardUidSeq++;
}

export function isRedSuit(suit: Suit | string): boolean {
  return suit === "♥" || suit === "♦";
}

export function getRankValue(rank: Rank, aceHigh = false): number {
  const order = aceHigh ? RANKS_ACE_HIGH : RANKS_ACE_LOW;
  return order.indexOf(rank);
}

export function createStandardDeck(opts?: {
  decks?: number;
  aceHigh?: boolean;
  shuffle?: boolean;
  rng?: RngFn;
}): PlayingCard[] {
  const decks = opts?.decks ?? 1;
  const aceHigh = opts?.aceHigh ?? false;
  const doShuffle = opts?.shuffle ?? true;
  const rng = opts?.rng ?? getMatchRng("deck");

  const order = aceHigh ? RANKS_ACE_HIGH : RANKS_ACE_LOW;
  const out: PlayingCard[] = [];
  for (let deckIndex = 0; deckIndex < decks; deckIndex++) {
    for (const suit of SUITS) {
      order.forEach((rank, power) => {
        out.push({
          id: nextCardId(),
          rank,
          suit,
          power,
          deckIndex,
        });
      });
    }
  }
  return doShuffle ? shuffleInPlace(out, rng) : out;
}

/**
 * Recycles spent discard cards into stock (keeping the top discard visible),
 * shuffling cleanly without creating duplicate card IDs.
 */
export function refillStockFromDiscard<T>(
  discard: readonly T[],
  rng: RngFn = getMatchRng("refill"),
): { stock: T[]; keptTop: T[] } {
  if (discard.length <= 1) {
    return { stock: [], keptTop: [...discard] };
  }
  const keptTop = [discard[discard.length - 1]];
  const recycled = shuffleInPlace([...discard.slice(0, -1)], rng);
  return { stock: recycled, keptTop };
}

export function formatAsciiCard(rank: string, suit: string, marker = " "): string {
  return `┌───┐\n│${rank.padEnd(2, " ")}${marker}│\n│ ${suit} │\n└───┘`;
}
