import { createStandardDeck, isRedSuit, type PlayingCard } from "@/lib/games/cards";
import type { RngFn } from "@/lib/games/rng";

export interface SolitaireCard extends PlayingCard {
  faceUp: boolean;
}

export interface SolitaireState {
  v: 1;
  drawCount: 1 | 3;
  stock: SolitaireCard[];
  waste: SolitaireCard[];
  foundations: [SolitaireCard[], SolitaireCard[], SolitaireCard[], SolitaireCard[]];
  tableau: [
    SolitaireCard[],
    SolitaireCard[],
    SolitaireCard[],
    SolitaireCard[],
    SolitaireCard[],
    SolitaireCard[],
    SolitaireCard[],
  ];
  moves: number;
  score: number;
  won: boolean;
}

export function createInitialSolitaireState(rng: RngFn, drawCount: 1 | 3 = 1): SolitaireState {
  // Use ace-low power (A=0 .. K=12) cleanly for 1-step tableau descending & ascending foundation checks
  const deck = createStandardDeck({ decks: 1, aceHigh: false, shuffle: true, rng }).map((c) => ({
    ...c,
    faceUp: false,
  }));

  let ptr = 0;
  const tableau: SolitaireCard[][] = [];
  for (let col = 0; col < 7; col++) {
    const pile: SolitaireCard[] = [];
    for (let row = 0; row <= col; row++) {
      const card = { ...deck[ptr++], faceUp: row === col };
      pile.push(card);
    }
    tableau.push(pile);
  }

  return {
    v: 1,
    drawCount,
    stock: deck.slice(ptr),
    waste: [],
    foundations: [[], [], [], []],
    tableau: tableau as SolitaireState["tableau"],
    moves: 0,
    score: 0,
    won: false,
  };
}

export function canPlaceOnFoundation(card: SolitaireCard, pile: readonly SolitaireCard[]): boolean {
  if (pile.length === 0) return card.power === 0; // Ace (0) on empty foundation
  const top = pile[pile.length - 1];
  return card.suit === top.suit && card.power === top.power + 1;
}

export function canPlaceOnTableau(card: SolitaireCard, pile: readonly SolitaireCard[]): boolean {
  if (pile.length === 0) return card.power === 12; // King (12) on empty column
  const top = pile[pile.length - 1];
  if (!top.faceUp) return false;
  return isRedSuit(card.suit) !== isRedSuit(top.suit) && card.power === top.power - 1;
}

function cloneState(s: SolitaireState): SolitaireState {
  return {
    v: 1,
    drawCount: s.drawCount,
    stock: s.stock.map((c) => ({ ...c })),
    waste: s.waste.map((c) => ({ ...c })),
    foundations: s.foundations.map((f) => f.map((c) => ({ ...c }))) as SolitaireState["foundations"],
    tableau: s.tableau.map((t) => t.map((c) => ({ ...c }))) as SolitaireState["tableau"],
    moves: s.moves,
    score: s.score,
    won: s.won,
  };
}

function checkWon(s: SolitaireState): boolean {
  return s.foundations.every((f) => f.length === 13);
}

function flipExposedTop(col: SolitaireCard[], bonusRef: { pts: number }): void {
  if (col.length > 0 && !col[col.length - 1].faceUp) {
    col[col.length - 1].faceUp = true;
    bonusRef.pts += 5;
  }
}

export function drawFromSolitaireStock(prev: SolitaireState): SolitaireState {
  if (prev.won) return prev;
  const next = cloneState(prev);
  if (next.stock.length === 0) {
    if (next.waste.length === 0) return prev;
    // Recycle waste cleanly back to face-down stock
    next.stock = next.waste.reverse().map((c) => ({ ...c, faceUp: false }));
    next.waste = [];
    next.moves += 1;
    next.score = Math.max(0, next.score - (next.drawCount === 1 ? 20 : 10));
    return next;
  }

  const take = Math.min(next.drawCount, next.stock.length);
  for (let i = 0; i < take; i++) {
    const c = next.stock.pop()!;
    c.faceUp = true;
    next.waste.push(c);
  }
  next.moves += 1;
  return next;
}

export type SolitairePileLoc =
  | { kind: "waste" }
  | { kind: "foundation"; index: number }
  | { kind: "tableau"; col: number; cardIndex: number };

export function moveSolitaireSelection(
  prev: SolitaireState,
  from: SolitairePileLoc,
  to: { kind: "foundation"; index: number } | { kind: "tableau"; col: number },
): SolitaireState | null {
  if (prev.won) return null;
  const next = cloneState(prev);
  let moving: SolitaireCard[] = [];

  if (from.kind === "waste") {
    if (next.waste.length === 0) return null;
    moving = [next.waste.pop()!];
  } else if (from.kind === "foundation") {
    const f = next.foundations[from.index];
    if (!f || f.length === 0) return null;
    moving = [f.pop()!];
  } else {
    const col = next.tableau[from.col];
    if (!col || from.cardIndex < 0 || from.cardIndex >= col.length || !col[from.cardIndex].faceUp) return null;
    moving = col.splice(from.cardIndex);
  }

  const bonusRef = { pts: 0 };
  if (to.kind === "foundation") {
    if (moving.length !== 1) return null;
    const targetF = next.foundations[to.index];
    if (!canPlaceOnFoundation(moving[0], targetF)) return null;
    targetF.push(moving[0]);
    if (from.kind !== "foundation") bonusRef.pts += 15;
  } else {
    const targetCol = next.tableau[to.col];
    if (from.kind === "tableau" && from.col === to.col) return null;
    if (!canPlaceOnTableau(moving[0], targetCol)) return null;
    targetCol.push(...moving);
    if (from.kind === "waste") bonusRef.pts += 5;
  }

  if (from.kind === "tableau") {
    flipExposedTop(next.tableau[from.col], bonusRef);
  }

  next.moves += 1;
  next.score += bonusRef.pts;
  next.won = checkWon(next);
  return next;
}

/** Smart tap/double-click auto-move: Foundation first for single top cards, else first legal Tableau column. */
export function smartAutoMoveSolitaireCard(
  prev: SolitaireState,
  from: SolitairePileLoc,
): SolitaireState | null {
  const isTopCard =
    from.kind === "waste" ||
    (from.kind === "tableau" && from.cardIndex === prev.tableau[from.col].length - 1);

  if (isTopCard) {
    for (let f = 0; f < 4; f++) {
      const res = moveSolitaireSelection(prev, from, { kind: "foundation", index: f });
      if (res) return res;
    }
  }
  for (let c = 0; c < 7; c++) {
    const res = moveSolitaireSelection(prev, from, { kind: "tableau", col: c });
    if (res) return res;
  }
  return null;
}

export function isSolitaireAutoCompletable(s: SolitaireState): boolean {
  if (s.won || s.stock.length > 0 || s.waste.length > 1) return false;
  return s.tableau.every((col) => col.every((c) => c.faceUp));
}

export function stepAutoCompleteSolitaire(prev: SolitaireState): SolitaireState | null {
  if (prev.waste.length > 0) {
    for (let f = 0; f < 4; f++) {
      const m = moveSolitaireSelection(prev, { kind: "waste" }, { kind: "foundation", index: f });
      if (m) return m;
    }
  }
  for (let c = 0; c < 7; c++) {
    const col = prev.tableau[c];
    if (col.length === 0) continue;
    for (let f = 0; f < 4; f++) {
      const m = moveSolitaireSelection(prev, { kind: "tableau", col: c, cardIndex: col.length - 1 }, { kind: "foundation", index: f });
      if (m) return m;
    }
  }
  return null;
}

export function countFoundationCards(s: SolitaireState): number {
  return s.foundations.reduce((sum, f) => sum + f.length, 0);
}
