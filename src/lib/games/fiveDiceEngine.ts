export type FiveDiceCategory =
  | "ones"
  | "twos"
  | "threes"
  | "fours"
  | "fives"
  | "sixes"
  | "threeKind"
  | "fourKind"
  | "fullHouse"
  | "smallStraight"
  | "largeStraight"
  | "fiveOfKind"
  | "chance";

export const FIVE_DICE_UPPER: readonly FiveDiceCategory[] = [
  "ones",
  "twos",
  "threes",
  "fours",
  "fives",
  "sixes",
] as const;

export const FIVE_DICE_LOWER: readonly FiveDiceCategory[] = [
  "threeKind",
  "fourKind",
  "fullHouse",
  "smallStraight",
  "largeStraight",
  "fiveOfKind",
  "chance",
] as const;

export const ALL_FIVE_DICE_CATEGORIES: readonly FiveDiceCategory[] = [
  ...FIVE_DICE_UPPER,
  ...FIVE_DICE_LOWER,
] as const;

export const CATEGORY_LABELS: Record<FiveDiceCategory, { label: string; short: string; hint: string }> = {
  ones: { label: "ONES", short: "1s", hint: "Sum of 1s" },
  twos: { label: "TWOS", short: "2s", hint: "Sum of 2s" },
  threes: { label: "THREES", short: "3s", hint: "Sum of 3s" },
  fours: { label: "FOURS", short: "4s", hint: "Sum of 4s" },
  fives: { label: "FIVES", short: "5s", hint: "Sum of 5s" },
  sixes: { label: "SIXES", short: "6s", hint: "Sum of 6s" },
  threeKind: { label: "3 OF A KIND", short: "3K", hint: "Sum all if 3+ equal" },
  fourKind: { label: "4 OF A KIND", short: "4K", hint: "Sum all if 4+ equal" },
  fullHouse: { label: "FULL HOUSE", short: "FH", hint: "25 pts (3 + 2 equal)" },
  smallStraight: { label: "SM STRAIGHT", short: "SM", hint: "30 pts (4 sequential)" },
  largeStraight: { label: "LG STRAIGHT", short: "LG", hint: "40 pts (5 sequential)" },
  fiveOfKind: { label: "FIVE OF KIND", short: "5K", hint: "50 pts (+100 bonus repeat)" },
  chance: { label: "CHANCE", short: "CH", hint: "Sum of all 5 dice" },
};

export interface FiveDiceScorecard {
  scores: Partial<Record<FiveDiceCategory, number>>;
  extraFiveBonuses: number;
}

export interface FiveDiceSnapshot {
  v: 1;
  playerCount: number; // 1..4
  turnIdx: number;
  round: number; // 1..13
  rollsLeft: number; // 3 down to 0
  dice: [number, number, number, number, number];
  held: [boolean, boolean, boolean, boolean, boolean];
  cards: FiveDiceScorecard[];
  rollStepSeq: number;
  hasStarted: boolean;
  phase: "PLAYING" | "GAME_OVER";
  winnerIndices: number[] | null;
  banner: string;
}

export function getUpperSubtotal(card: FiveDiceScorecard): number {
  return FIVE_DICE_UPPER.reduce((sum, cat) => sum + (card.scores[cat] ?? 0), 0);
}

export function getUpperBonus(card: FiveDiceScorecard): number {
  return getUpperSubtotal(card) >= 63 ? 35 : 0;
}

export function getCardTotal(card: FiveDiceScorecard): number {
  const base = ALL_FIVE_DICE_CATEGORIES.reduce((sum, cat) => sum + (card.scores[cat] ?? 0), 0);
  return base + getUpperBonus(card) + card.extraFiveBonuses * 100;
}

export function isBonusFiveDiceEligible(
  dice: readonly number[],
  card: FiveDiceScorecard,
): boolean {
  const first = dice[0];
  const isFive = first >= 1 && dice.every((d) => d === first);
  return isFive && card.scores.fiveOfKind === 50;
}

export function scoreFiveDiceCategory(
  dice: readonly number[],
  category: FiveDiceCategory,
  card?: FiveDiceScorecard,
): number {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (const d of dice) {
    if (d < 1 || d > 6) return 0;
    counts[d] += 1;
    sum += d;
  }

  const maxCount = Math.max(...counts);
  const nonZeroCounts = counts.filter((c) => c > 0);
  const isFiveKind = maxCount === 5;
  const jokerMode = Boolean(
    card && isFiveKind && card.scores.fiveOfKind === 50 && category !== "fiveOfKind",
  );
  // Classic Joker Rule: when rolling an extra Five-of-a-Kind and corresponding upper is filled (or forced anywhere), Lower fixed scores grant full points
  const upperCategories: Record<FiveDiceCategory, number> = {
    ones: 1,
    twos: 2,
    threes: 3,
    fours: 4,
    fives: 5,
    sixes: 6,
    threeKind: 0,
    fourKind: 0,
    fullHouse: 0,
    smallStraight: 0,
    largeStraight: 0,
    fiveOfKind: 0,
    chance: 0,
  };

  const targetFace = upperCategories[category];
  if (targetFace > 0) {
    return counts[targetFace] * targetFace;
  }

  switch (category) {
    case "threeKind":
      return maxCount >= 3 ? sum : 0;
    case "fourKind":
      return maxCount >= 4 ? sum : 0;
    case "fullHouse": {
      if (jokerMode) return 25;
      const isFH = nonZeroCounts.length === 2 && nonZeroCounts.includes(3) && nonZeroCounts.includes(2);
      return isFH ? 25 : 0;
    }
    case "smallStraight": {
      if (jokerMode) return 30;
      const hasRun4 =
        (counts[1] > 0 && counts[2] > 0 && counts[3] > 0 && counts[4] > 0) ||
        (counts[2] > 0 && counts[3] > 0 && counts[4] > 0 && counts[5] > 0) ||
        (counts[3] > 0 && counts[4] > 0 && counts[5] > 0 && counts[6] > 0);
      return hasRun4 ? 30 : 0;
    }
    case "largeStraight": {
      if (jokerMode) return 40;
      const hasRun5 =
        (counts[1] === 1 && counts[2] === 1 && counts[3] === 1 && counts[4] === 1 && counts[5] === 1) ||
        (counts[2] === 1 && counts[3] === 1 && counts[4] === 1 && counts[5] === 1 && counts[6] === 1);
      return hasRun5 ? 40 : 0;
    }
    case "fiveOfKind":
      return isFiveKind ? 50 : 0;
    case "chance":
      return sum;
    default:
      return 0;
  }
}

export function createInitialFiveDiceState(playerCount = 2): FiveDiceSnapshot {
  const n = Math.max(1, Math.min(4, playerCount));
  return {
    v: 1,
    playerCount: n,
    turnIdx: 0,
    round: 1,
    rollsLeft: 3,
    dice: [1, 2, 3, 4, 5],
    held: [false, false, false, false, false],
    cards: Array.from({ length: n }, () => ({ scores: {}, extraFiveBonuses: 0 })),
    rollStepSeq: 0,
    hasStarted: false,
    phase: "PLAYING",
    winnerIndices: null,
    banner: n === 1 ? "1P SOLO · ROLL DICE TO BEGIN" : "ROLL DICE TO START ROUND 1/13",
  };
}

export function rollFiveDiceState(
  prev: FiveDiceSnapshot,
  rng: () => number,
  seatLabelFn: (idx: number) => string,
): FiveDiceSnapshot {
  if (prev.phase !== "PLAYING" || prev.rollsLeft <= 0) return prev;
  const nextDice: [number, number, number, number, number] = [
    prev.held[0] && prev.rollsLeft < 3 ? prev.dice[0] : Math.floor(rng() * 6) + 1,
    prev.held[1] && prev.rollsLeft < 3 ? prev.dice[1] : Math.floor(rng() * 6) + 1,
    prev.held[2] && prev.rollsLeft < 3 ? prev.dice[2] : Math.floor(rng() * 6) + 1,
    prev.held[3] && prev.rollsLeft < 3 ? prev.dice[3] : Math.floor(rng() * 6) + 1,
    prev.held[4] && prev.rollsLeft < 3 ? prev.dice[4] : Math.floor(rng() * 6) + 1,
  ];
  const nextRolls = prev.rollsLeft - 1;
  const label = seatLabelFn(prev.turnIdx);
  return {
    ...prev,
    dice: nextDice,
    rollsLeft: nextRolls,
    rollStepSeq: prev.rollStepSeq + 1,
    hasStarted: true,
    banner:
      nextRolls === 0
        ? `${label} · PICK A CATEGORY ON SCORECARD`
        : `${label} ROLLED · ${nextRolls} ROLL${nextRolls === 1 ? "" : "S"} LEFT`,
  };
}

export function commitFiveDiceScore(
  prev: FiveDiceSnapshot,
  category: FiveDiceCategory,
  seatLabelFn: (idx: number) => string,
): FiveDiceSnapshot {
  if (prev.phase !== "PLAYING" || prev.rollsLeft === 3) return prev;
  const curCard = prev.cards[prev.turnIdx];
  if (curCard.scores[category] !== undefined) return prev;

  const bonusTrigger = isBonusFiveDiceEligible(prev.dice, curCard);
  const pts = scoreFiveDiceCategory(prev.dice, category, curCard);

  const nextCards = prev.cards.map((c, idx) =>
    idx === prev.turnIdx
      ? {
          scores: { ...c.scores, [category]: pts },
          extraFiveBonuses: c.extraFiveBonuses + (bonusTrigger ? 1 : 0),
        }
      : c,
  );

  const nextTurn = (prev.turnIdx + 1) % prev.playerCount;
  const completedAll = nextTurn === 0 && prev.round >= 13;

  if (completedAll) {
    const totals = nextCards.map(getCardTotal);
    const maxScore = Math.max(...totals);
    const winners = totals.map((t, i) => (t === maxScore ? i : -1)).filter((x) => x >= 0);
    const winLabel = winners.map((w) => seatLabelFn(w)).join(" & ");
    return {
      ...prev,
      cards: nextCards,
      rollsLeft: 0,
      held: [false, false, false, false, false],
      phase: "GAME_OVER",
      winnerIndices: winners,
      banner: prev.playerCount === 1 ? `FINAL SCORE: ${maxScore} PTS!` : `${winLabel} WINS WITH ${maxScore} PTS!`,
    };
  }

  const nextRound = nextTurn === 0 ? prev.round + 1 : prev.round;
  const scorer = seatLabelFn(prev.turnIdx);
  const nextPlayer = seatLabelFn(nextTurn);
  const catName = CATEGORY_LABELS[category].label;
  return {
    ...prev,
    cards: nextCards,
    turnIdx: nextTurn,
    round: nextRound,
    rollsLeft: 3,
    held: [false, false, false, false, false],
    banner:
      bonusTrigger
        ? `${scorer} +100 FIVE-KIND BONUS & ${pts} IN ${catName}! · ${nextPlayer} ROLLS`
        : prev.playerCount === 1
          ? `SCORED ${pts} IN ${catName} · ROUND ${nextRound}/13`
          : `${scorer} +${pts} (${catName}) · ${nextPlayer} TURN`,
  };
}

export function chooseFiveDiceAiAction(
  snap: FiveDiceSnapshot,
  difficulty: "casual" | "tactical" | "ruthless",
): { kind: "HOLD_AND_ROLL"; held: [boolean, boolean, boolean, boolean, boolean] } | { kind: "SCORE"; category: FiveDiceCategory } {
  const card = snap.cards[snap.turnIdx];
  const open = ALL_FIVE_DICE_CATEGORIES.filter((c) => card.scores[c] === undefined);
  if (open.length === 0) return { kind: "SCORE", category: "chance" };

  // Find best immediate score category
  let bestCat = open[0];
  let bestVal = -1;
  for (const cat of open) {
    const sc = scoreFiveDiceCategory(snap.dice, cat, card);
    // Prefer locking high fixed hands early & saving upper/zeros as last resort
    const tieWeight = cat === "fiveOfKind" && sc === 50 ? 25 : cat === "largeStraight" && sc === 40 ? 15 : 0;
    if (sc + tieWeight > bestVal) {
      bestVal = sc + tieWeight;
      bestCat = cat;
    }
  }

  if (snap.rollsLeft <= 0) {
    // When forced to dump a zero, pick low-value open upper cell (ones/twos) or fiveOfKind before chance
    const zeroSafePriority: FiveDiceCategory[] = [
      "ones",
      "twos",
      "fiveOfKind",
      "largeStraight",
      "fourKind",
      "fullHouse",
      "smallStraight",
      "threes",
      "threeKind",
      "fours",
      "fives",
      "sixes",
      "chance",
    ];
    if (scoreFiveDiceCategory(snap.dice, bestCat, card) === 0) {
      const dump = zeroSafePriority.find((c) => open.includes(c));
      if (dump) bestCat = dump;
    }
    return { kind: "SCORE", category: bestCat };
  }

  // Stop rolling early on huge hands
  if (scoreFiveDiceCategory(snap.dice, "fiveOfKind", card) === 50 && open.includes("fiveOfKind")) {
    return { kind: "SCORE", category: "fiveOfKind" };
  }
  if (scoreFiveDiceCategory(snap.dice, "largeStraight", card) === 40 && open.includes("largeStraight")) {
    return { kind: "SCORE", category: "largeStraight" };
  }

  if (difficulty === "casual" && bestVal >= 25 && snap.rollsLeft === 1) {
    return { kind: "SCORE", category: bestCat };
  }

  // Smart hold: keep duplicates (or high 4/5/6 face group, or 4-run straight)
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of snap.dice) counts[d] += 1;

  // Check if chasing straight
  const uniq = Array.from(new Set(snap.dice)).sort((a, b) => a - b);
  let longestSeq: number[] = [];
  let curSeq: number[] = [];
  for (const v of uniq) {
    if (curSeq.length === 0 || curSeq[curSeq.length - 1] === v - 1) {
      curSeq.push(v);
    } else {
      if (curSeq.length > longestSeq.length) longestSeq = curSeq;
      curSeq = [v];
    }
  }
  if (curSeq.length > longestSeq.length) longestSeq = curSeq;

  const held: [boolean, boolean, boolean, boolean, boolean] = [false, false, false, false, false];
  if (
    longestSeq.length >= 4 &&
    (open.includes("largeStraight") || open.includes("smallStraight")) &&
    difficulty !== "casual"
  ) {
    const used = new Set<number>();
    snap.dice.forEach((d, idx) => {
      if (longestSeq.includes(d) && !used.has(d)) {
        held[idx] = true;
        used.add(d);
      }
    });
    return { kind: "HOLD_AND_ROLL", held };
  }

  // Keep highest-count face (tie-breaking toward higher faces 6..1 whose upper or 3K/4K is open)
  let targetFace = 6;
  let bestFaceScore = -1;
  for (let face = 1; face <= 6; face++) {
    const score = counts[face] * 10 + face * 0.5;
    if (counts[face] >= 2 && score > bestFaceScore) {
      bestFaceScore = score;
      targetFace = face;
    }
  }
  if (bestFaceScore > 0) {
    // Also keep second pair if chasing Full House
    const pairs = [1, 2, 3, 4, 5, 6].filter((f) => counts[f] >= 2);
    const keepFH = open.includes("fullHouse") && pairs.length === 2;
    snap.dice.forEach((d, idx) => {
      if (d === targetFace || (keepFH && pairs.includes(d))) held[idx] = true;
    });
  } else {
    // Keep any 5 or 6
    snap.dice.forEach((d, idx) => {
      if (d >= 5) held[idx] = true;
    });
  }

  return { kind: "HOLD_AND_ROLL", held };
}
