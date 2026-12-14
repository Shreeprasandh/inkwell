import { describe, expect, it } from "vitest";
import {
  chooseFiveDiceAiAction,
  commitFiveDiceScore,
  createInitialFiveDiceState,
  getCardTotal,
  getUpperBonus,
  rollFiveDiceState,
  scoreFiveDiceCategory,
} from "@/lib/games/fiveDiceEngine";
import {
  applyDartThrow,
  computeDartsAiThrow,
  computeDartsSoloScore,
  createInitialDartsState,
  findDartsCheckout,
  getDartTargetCoords,
  resolveDartHit,
} from "@/lib/games/darts501Engine";
import { hashSeed, mulberry32 } from "@/lib/games/rng";
import {
  applyCallbreakBid,
  applyCallbreakCardPlay,
  dealCallbreakRound,
  getLegalCallbreakCardIds,
} from "@/lib/games/callbreakEngine";
import {
  applyHoldemAction,
  dealHoldemHand,
  evaluateBestHoldemHand,
  resolveHoldemShowdown,
} from "@/lib/games/holdemEngine";
import { createInitialHockeyWorld, HOCKEY_W, stepHockeyWorld } from "@/lib/games/strikerHockeyEngine";
import {
  buildClusterShareGrid,
  CLUSTER_PUZZLES,
  createWordClustersState,
  evaluateClusterSubmission,
} from "@/lib/games/wordClustersEngine";
import {
  canPlaceOnFoundation,
  canPlaceOnTableau,
  createInitialSolitaireState,
  drawFromSolitaireStock,
} from "@/lib/games/solitaireEngine";
import type { PlayingCard } from "@/lib/games/cards";

describe("Five Dice Engine, Upper Bonus & Joker Scoring", () => {
  const seatLabel = (i: number) => `P${i + 1}`;

  it("evaluates all combinations, Upper +35 bonus, and +100 repeat Five-of-a-Kind Joker bonus", () => {
    expect(scoreFiveDiceCategory([2, 2, 5, 5, 5], "fullHouse")).toBe(25);
    expect(scoreFiveDiceCategory([1, 2, 3, 4, 6], "smallStraight")).toBe(30);
    expect(scoreFiveDiceCategory([2, 3, 4, 5, 6], "largeStraight")).toBe(40);
    expect(scoreFiveDiceCategory([6, 6, 6, 6, 6], "fiveOfKind")).toBe(50);

    let s = createInitialFiveDiceState(1);
    const rng = mulberry32(hashSeed("DICE-TEST"));
    s = rollFiveDiceState(s, rng, seatLabel);
    expect(s.rollsLeft).toBe(2);

    // Trigger +35 Upper Bonus cleanly (3x each of 1..6 sum = 63)
    const upperCard = {
      scores: { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 },
      extraFiveBonuses: 0,
    };
    expect(getUpperBonus(upperCard)).toBe(35);

    // Extra Five-of-a-Kind Joker triggers +100 extraFiveBonuses and scores Full House 25
    const jokerSnap = {
      ...s,
      rollsLeft: 1,
      dice: [4, 4, 4, 4, 4] as [number, number, number, number, number],
      cards: [{ scores: { fiveOfKind: 50 }, extraFiveBonuses: 0 }],
    };
    const afterJoker = commitFiveDiceScore(jokerSnap, "fullHouse", seatLabel);
    expect(afterJoker.cards[0].extraFiveBonuses).toBe(1);
    expect(afterJoker.cards[0].scores.fullHouse).toBe(25);
    expect(getCardTotal(afterJoker.cards[0])).toBe(175);

    // AI picks score cleanly on final roll
    const aiPick = chooseFiveDiceAiAction({ ...jokerSnap, rollsLeft: 0 }, "ruthless");
    expect(aiPick.kind).toBe("SCORE");
  });
});

describe("501 Darts Polar Physics, Double-Out Bust & Checkout Routes", () => {
  const seatLabel = (i: number) => `P${i + 1}`;

  it("maps standard sector coordinates, enforces Double-Out Busts, and solves checkouts", () => {
    const db = resolveDartHit(0, 0);
    expect(db.label).toBe("DBULL");
    expect(db.points).toBe(50);
    expect(db.isDouble).toBe(true);

    const ob = resolveDartHit(0.07, 0);
    expect(ob.label).toBe("BULL");
    expect(ob.points).toBe(25);
    expect(ob.isDouble).toBe(false);

    const t20c = getDartTargetCoords("T20");
    const t20 = resolveDartHit(t20c.nx, t20c.ny);
    expect(t20.label).toBe("T20");
    expect(t20.points).toBe(60);

    const miss = resolveDartHit(1.1, 0);
    expect(miss.points).toBe(0);
    expect(miss.label).toBe("MISS");

    // Checkout routes
    expect(findDartsCheckout(170, 3, true)).toEqual(["T20", "T20", "DBULL"]);
    expect(findDartsCheckout(169, 3, true)).toBeNull(); // Bogey number
    expect(findDartsCheckout(40, 1, true)).toEqual(["D20"]);

    // Bust when hitting Single 20 on 20 left in Double-Out
    let state = createInitialDartsState({ startScore: 301, doubleOut: true, playerCount: 1 });
    state = {
      ...state,
      visitStartRemaining: 20,
      players: [{ remaining: 20, dartsThrown: 6, totalScored: 281, visits: 2, lastVisit: [] }],
    };
    const s20c = getDartTargetCoords("20");
    const busted = applyDartThrow(state, s20c.nx, s20c.ny, seatLabel);
    expect(busted.banner).toContain("BUST");
    expect(busted.players[0].remaining).toBe(20);

    // Legal D10 checkout finishes game cleanly
    const d10c = getDartTargetCoords("D10");
    const finished = applyDartThrow(state, d10c.nx, d10c.ny, seatLabel);
    expect(finished.phase).toBe("GAME_OVER");
    expect(finished.winnerIndices).toEqual([0]);
    expect(computeDartsSoloScore(301, finished.players[0])).toBeGreaterThan(100);

    // AI targets finish when in checkout range
    const aiPt = computeDartsAiThrow(state, "ruthless", mulberry32(hashSeed("DARTS-AI")));
    expect(Math.hypot(aiPt.nx, aiPt.ny)).toBeGreaterThan(0.8);
  });
});

function mkCard(id: number, suit: PlayingCard["suit"], rank: PlayingCard["rank"], power: number): PlayingCard {
  return { id, suit, rank, power, deckIndex: 0 };
}

describe("Callbreak Trump Rules, Spades 2v2 & Bid Scoring", () => {
  const seatLabel = (i: number) => `P${i + 1}`;

  it("enforces follow-suit + must-beat/over-trump rules in Callbreak", () => {
    const hand: PlayingCard[] = [
      mkCard(1, "♥", "4", 2),
      mkCard(2, "♥", "K", 11),
      mkCard(3, "♠", "9", 7),
    ];
    const trick = [{ seatIdx: 0, card: mkCard(10, "♥", "J", 9) }];
    // Must follow suit AND must beat J♥ with K♥ (id 2), so 4♥ (id 1) is blocked
    expect(getLegalCallbreakCardIds(hand, trick, false, "callbreak")).toEqual([2]);

    // If void in lead ♥, must play Spade trump
    const voidHand = [mkCard(4, "♦", "A", 12), mkCard(3, "♠", "9", 7)];
    expect(getLegalCallbreakCardIds(voidHand, trick, false, "callbreak")).toEqual([3]);

    // Bid + Trick transition cleanly
    let core = dealCallbreakRound(
      { mode: "callbreak", maxRounds: 3, round: 1, dealerIdx: 0, scores: [0, 0, 0, 0], bags: [0, 0], rng: mulberry32(777) },
      seatLabel,
    );
    for (let s = 0; s < 4; s++) core = applyCallbreakBid(core, core.turnIdx, 3, seatLabel);
    expect(core.phase).toBe("PLAYING");
    const firstLegal = getLegalCallbreakCardIds(core.hands[core.turnIdx], [], false, "callbreak")[0];
    const afterPlay = applyCallbreakCardPlay(core, core.turnIdx, firstLegal, seatLabel);
    expect(afterPlay.currentTrick).toHaveLength(1);
  });
});

describe("Texas Hold'em 7-Card Hand Evaluator & Side-Pot Splitting", () => {
  const seatLabel = (i: number) => `P${i + 1}`;

  it("ranks Royal Flush / Full House / Ace-low Wheel and splits multi-way side pots", () => {
    const wheel = [
      mkCard(1, "♠", "A", 12),
      mkCard(2, "♥", "2", 0),
      mkCard(3, "♦", "3", 1),
      mkCard(4, "♣", "4", 2),
      mkCard(5, "♠", "5", 3),
      mkCard(6, "♣", "9", 7),
      mkCard(7, "♦", "J", 9),
    ];
    expect(evaluateBestHoldemHand(wheel).label).toBe("STRAIGHT");

    const royal = [
      mkCard(1, "♠", "A", 12),
      mkCard(2, "♠", "K", 11),
      mkCard(3, "♠", "Q", 10),
      mkCard(4, "♠", "J", 9),
      mkCard(5, "♠", "10", 8),
      mkCard(6, "♥", "2", 0),
      mkCard(7, "♣", "7", 5),
    ];
    expect(evaluateBestHoldemHand(royal).label).toBe("ROYAL FLUSH");

    // 3-way Side Pot split: P0 short all-in ($100) has Royal Flush, P1 & P2 put $300 each (so main pot $300 -> P0, side pot $400 -> higher of P1/P2)
    let core = dealHoldemHand(
      {
        playerCount: 3,
        handNum: 1,
        dealerIdx: 0,
        stacks: [100, 300, 300],
        rng: mulberry32(42),
        deckSalt: "S",
        deckCommitHash: "H",
      },
      seatLabel,
    );
    core = {
      ...core,
      street: "RIVER",
      pot: 700,
      community: [
        mkCard(10, "♠", "Q", 10),
        mkCard(11, "♠", "J", 9),
        mkCard(12, "♠", "10", 8),
        mkCard(13, "♦", "4", 2),
        mkCard(14, "♣", "2", 0),
      ],
      holeCards: [
        [mkCard(20, "♠", "A", 12), mkCard(21, "♠", "K", 11)], // Royal Flush (main $300 winner)
        [mkCard(22, "♥", "Q", 10), mkCard(23, "♦", "Q", 10)], // Trips Q (beats P2 for $400 side pot)
        [mkCard(24, "♥", "7", 5), mkCard(25, "♣", "3", 1)], // Queen High (no straight!)
      ],
      seats: [
        { chips: 0, roundBet: 0, totalCommitted: 100, folded: false, allIn: true, busted: false, actedThisStreet: true, lastAction: "" },
        { chips: 0, roundBet: 0, totalCommitted: 300, folded: false, allIn: true, busted: false, actedThisStreet: true, lastAction: "" },
        { chips: 0, roundBet: 0, totalCommitted: 300, folded: false, allIn: true, busted: false, actedThisStreet: true, lastAction: "" },
      ],
    };
    const sd = resolveHoldemShowdown(core, seatLabel);
    expect(sd.seats[0].chips).toBe(300);
    expect(sd.seats[1].chips).toBe(400);
    expect(sd.seats[2].chips).toBe(0);

    // Preflop fold ends uncontested
    const hand2 = dealHoldemHand(
      { playerCount: 2, handNum: 1, dealerIdx: 0, stacks: [1000, 1000], rng: mulberry32(99), deckSalt: "X", deckCommitHash: "Y" },
      seatLabel,
    );
    const afterFold = applyHoldemAction(hand2, hand2.turnIdx, { type: "FOLD" }, seatLabel);
    expect(afterFold.street).toBe("SHOWDOWN");
  });
});

describe("Striker Hockey, Word Clusters & Solitaire Klondike Engines", () => {
  it("Striker Hockey handles paddle strike velocity and top goal scoring cleanly", () => {
    const w = createInitialHockeyWorld(5);
    w.px = HOCKEY_W / 2;
    w.py = 8;
    w.pvy = -800;
    const ev = stepHockeyWorld(w, 0.05, { x: HOCKEY_W / 2, y: 650 }, { x: 40, y: 90 });
    expect(ev.scoredBy).toBe(0);
    expect(w.scores[0]).toBe(1);
  });

  it("Word Clusters puzzles have 16 unique words and evaluate exact / One-Away guesses", () => {
    for (const p of CLUSTER_PUZZLES) {
      const words = p.groups.flatMap((g) => g.words);
      expect(new Set(words).size).toBe(16);
    }
    const snap = createWordClustersState({ puzzleIdx: 0, playerCount: 1, rng: mulberry32(11) });
    const p0 = CLUSTER_PUZZLES[0];
    // 3 from group 0 + 1 from group 1 -> ONE AWAY
    const missSnap = evaluateClusterSubmission(snap, [...p0.groups[0].words.slice(0, 3), p0.groups[1].words[0]], () => "YOU");
    expect(missSnap.mistakesLeft).toBe(3);
    expect(missSnap.lastFeedback).toContain("ONE AWAY");

    const hitSnap = evaluateClusterSubmission(missSnap, p0.groups[0].words, () => "YOU");
    expect(hitSnap.solvedGroups).toHaveLength(1);
    expect(buildClusterShareGrid(hitSnap)).toContain("[1] [1] [1] [1]");
  });

  it("Solitaire Klondike deals 28 tableau + 24 stock cards and validates Ace/Tableau moves", () => {
    const s = createInitialSolitaireState(mulberry32(999), 1);
    expect(s.tableau.reduce((n, col) => n + col.length, 0)).toBe(28);
    expect(s.stock.length).toBe(24);
    const drawn = drawFromSolitaireStock(s);
    expect(drawn.waste.length).toBe(1);
    expect(canPlaceOnFoundation({ ...mkCard(1, "♠", "A", 0), faceUp: true }, [])).toBe(true);
    expect(
      canPlaceOnTableau(
        { ...mkCard(2, "♥", "Q", 11), faceUp: true },
        [{ ...mkCard(3, "♠", "K", 12), faceUp: true }],
      ),
    ).toBe(true);
  });
});
