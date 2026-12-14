import { describe, expect, it } from "vitest";
import { buildAceSnapshotForSeat } from "@/games/AceGame";
import { buildBattleshipSnapshotForSeat, redactBoardForAttacker } from "@/games/BattleshipGame";
import { buildBingoSnapshotForSeat, dealDistinctBingoCards } from "@/games/BingoGame";
import { buildBluffSnapshotForSeat } from "@/games/BluffGame";
import { buildLiarsSnapshotForSeat } from "@/games/LiarsDiceGame";
import { buildRummySnapshotForSeat } from "@/games/RummyGame";
import { buildUnoSnapshotForSeat } from "@/games/UnoGame";
import { buildCallbreakSnapshotForSeat, dealCallbreakRound } from "@/lib/games/callbreakEngine";
import { buildHoldemSnapshotForSeat, dealHoldemHand } from "@/lib/games/holdemEngine";
import { mulberry32 } from "@/lib/games/rng";

const card = (
  id: number,
  suit: "♠" | "♥" | "♦" | "♣",
  rank: "A" | "K" | "Q" | "J" | "10" | "2",
  power = 14,
) => ({
  id,
  suit,
  rank,
  power,
  deckIndex: 0,
});

describe("Server/Host Snapshot Redaction (Zero Opponent Secret Leaks)", () => {
  it("buildUnoSnapshotForSeat isolates hands per seat and blanks spectator hands", () => {
    const core = {
      seatCount: 4 as const,
      hands: [
        [{ id: 1, color: "R" as const, kind: "3" as const }],
        [{ id: 2, color: "B" as const, kind: "SKIP" as const }],
        [{ id: 3, color: "G" as const, kind: "+2" as const }],
        [{ id: 4, color: "W" as const, kind: "W+4" as const }],
      ],
      seatActions: {},
      skippedSeat: null,
      deckCount: 80,
      topCard: { id: 99, color: "Y" as const, kind: "5" as const },
      discardPile: [{ id: 99, color: "Y" as const, kind: "5" as const }],
      activeColor: "Y" as const,
      turnSeat: 1,
      winnerSeat: null,
      direction: 1 as const,
      playSeq: 1,
      lastPlayBy: 0,
      oppAction: "",
      actionLog: [],
      callout: null,
    };

    const p2 = buildUnoSnapshotForSeat(2, core);
    expect(p2.myHand).toEqual(core.hands[1]);
    expect(JSON.stringify(p2)).not.toContain('"W+4"');
    expect(p2.seatCounts).toEqual([1, 1, 1, 1]);

    const spec = buildUnoSnapshotForSeat("spectator", core);
    expect(spec.myHand).toEqual([]);
    expect(spec.seatCounts).toEqual([1, 1, 1, 1]);
  });

  it("buildBluffSnapshotForSeat strips lastPlay actual cards and enemy hands", () => {
    const p1Cards = [card(11, "♠", "A")];
    const p2Cards = [card(22, "♥", "K")];
    const p3Cards = [card(33, "♦", "2")];

    const src = {
      seatCount: 3 as const,
      hands: [p1Cards, p2Cards, p3Cards],
      seatActions: {},
      pileCount: 2,
      lastPlay: { by: 0, rank: "A" as const, cards: [card(99, "♣", "2")] },
      consecutivePasses: 0,
      activeRank: "A" as const,
      turnSeat: 1,
      pileSeq: 1,
      lastPlayBy: 0,
      revealedCards: [],
      revealMsg: null,
      winnerSeat: null,
      oppAction: "",
      actionLog: [],
      callout: null,
    };

    const p2 = buildBluffSnapshotForSeat(2, src);
    expect(p2.myHand).toEqual(p2Cards);
    expect(p2.lastClaim).toEqual({ by: 0, rank: "A", count: 1, claimedWin: undefined });
    const serialized = JSON.stringify(p2);
    expect(serialized).not.toContain('"id":11');
    expect(serialized).not.toContain('"id":33');
    expect(serialized).not.toContain('"id":99');

    const spec = buildBluffSnapshotForSeat("spectator", src);
    expect(spec.myHand).toEqual([]);
  });

  it("buildAceSnapshotForSeat hides opponent hands", () => {
    const p1 = [card(1, "♠", "A")];
    const p2 = [card(2, "♥", "Q")];
    const p3 = [card(3, "♦", "10")];
    const src = {
      seatCount: 3 as const,
      hands: [p1, p2, p3],
      seatActions: {},
      turnSeat: 2,
      trick: [],
      tricksPlayed: 0,
      resolving: false,
      winnerSeat: null,
      banner: "",
      oppAction: "",
      actionLog: [],
      callout: null,
    };

    const seat3 = buildAceSnapshotForSeat(3, src);
    expect(seat3.myHand).toEqual(p3);
    expect(JSON.stringify(seat3)).not.toContain('"id":1');
    expect(JSON.stringify(seat3)).not.toContain('"id":2');

    expect(buildAceSnapshotForSeat("spectator", src).myHand).toEqual([]);
  });

  it("buildLiarsSnapshotForSeat conceals other cups and rolling dice until showdown", () => {
    const src = {
      seatCount: 3 as const,
      cups: [[1, 6], [2, 5], [3, 4]],
      turnSeat: 1,
      currentBid: { qty: 2, face: 5, by: 0 },
      revealState: null as { message: string; counts: number[]; starter: number } | null,
      winnerSeat: null,
      rolling: false,
      landTick: 1,
      roundStarted: true,
    };

    const p2 = buildLiarsSnapshotForSeat(2, src);
    expect(p2.myDice).toEqual([2, 5]);
    expect(p2.revealedCups).toBeNull();
    expect(buildLiarsSnapshotForSeat("spectator", src).myDice).toEqual([]);
    expect(buildLiarsSnapshotForSeat(2, { ...src, rolling: true }).myDice).toEqual([]);

    const showdown = buildLiarsSnapshotForSeat(2, {
      ...src,
      revealState: { message: "REVEAL", counts: [0, 1, 1, 1, 1, 1, 1], starter: 1 },
    });
    expect(showdown.revealedCups).toEqual(src.cups);
  });

  it("buildRummySnapshotForSeat masks opp hand, turn-only lastDrawnId, and post-win reveal", () => {
    const src = {
      p1Hand: [card(101, "♠", "A")],
      p2Hand: [card(202, "♥", "K")],
      deckCount: 30,
      wildRank: "J" as const,
      discard: [card(303, "♦", "10")],
      turn: 1 as const,
      phase: "discard" as const,
      winner: null as 1 | 2 | null,
      discardSeq: 1,
      discardBy: 1 as const,
      lastDrawnId: 101,
      oppAction: "",
      actionLog: [],
      callout: null,
    };

    const p2 = buildRummySnapshotForSeat(2, src);
    expect(p2.myHand).toEqual(src.p2Hand);
    expect(p2.lastDrawnId).toBeNull();
    expect(p2.winningHand).toBeNull();
    expect(JSON.stringify(p2)).not.toContain('"id":101');

    const p1 = buildRummySnapshotForSeat(1, src);
    expect(p1.lastDrawnId).toBe(101);

    const ended = buildRummySnapshotForSeat(2, { ...src, winner: 1 });
    expect(ended.winningHand).toEqual(src.p1Hand);
  });

  it("buildBattleshipSnapshotForSeat zeroes unhit shipIds while active and reveals on winner", () => {
    const empty = () => ({ shipId: 0, hit: false, miss: false });
    const p1Board = [[{ shipId: 4, hit: false, miss: false }, { shipId: 2, hit: true, miss: false }]];
    const p2Board = [[{ shipId: 5, hit: false, miss: false }, empty()]];

    const redacted = redactBoardForAttacker(p1Board);
    expect(redacted[0][0].shipId).toBe(0);
    expect(redacted[0][1].shipId).toBe(2);

    const guestView = buildBattleshipSnapshotForSeat(2, {
      p1Board,
      p2Board,
      turn: 2,
      p1Shots: 1,
      p2Shots: 0,
      winner: null,
      shotSummary: null,
      blastCell: null,
    });
    expect(guestView.myOwnBoard[0][0].shipId).toBe(5);
    expect(guestView.enemyRadarBoard[0][0].shipId).toBe(0);
    expect(guestView.enemyRadarBoard[0][1].shipId).toBe(2);

    const specView = buildBattleshipSnapshotForSeat("spectator", {
      p1Board,
      p2Board,
      turn: 2,
      p1Shots: 1,
      p2Shots: 0,
      winner: null,
      shotSummary: null,
      blastCell: null,
    });
    expect(specView.myOwnBoard[0][0].shipId).toBe(0);
    expect(specView.enemyRadarBoard[0][0].shipId).toBe(0);

    const endedView = buildBattleshipSnapshotForSeat(2, {
      p1Board,
      p2Board,
      turn: 2,
      p1Shots: 1,
      p2Shots: 1,
      winner: 2,
      shotSummary: null,
      blastCell: null,
    });
    expect(endedView.enemyRadarBoard[0][0].shipId).toBe(4);
  });

  it("buildBingoSnapshotForSeat hides opponent and spectator cards until game over", () => {
    const p1Card = Array.from({ length: 25 }, (_, i) => i + 1);
    const p2Card = Array.from({ length: 25 }, (_, i) => 25 - i);
    const src = {
      p1Card,
      p2Card,
      calledList: [1, 7],
      turn: 1 as const,
      winner: null as 1 | 2 | "DRAW" | null,
    };

    const gView = buildBingoSnapshotForSeat(2, src);
    expect(gView.myCard).toEqual(p2Card);
    expect(gView.oppCard).toBeNull();
    expect(gView.isSpectatorView).toBe(false);

    const sView = buildBingoSnapshotForSeat("spectator", src);
    expect(sView.isSpectatorView).toBe(true);
    expect(sView.oppCard).toBeNull();
    expect(sView.myCard).not.toEqual(p2Card);

    const endView = buildBingoSnapshotForSeat(2, { ...src, winner: 1 });
    expect(endView.oppCard).toEqual(p1Card);
  });

  it("Callbreak & Texas Hold'em isolate per-seat hidden hands and zero deck leakage", () => {
    const cbCore = dealCallbreakRound(
      {
        mode: "callbreak",
        maxRounds: 3,
        round: 1,
        dealerIdx: 0,
        scores: [0, 0, 0, 0],
        bags: [0, 0],
        rng: mulberry32(12345),
      },
      (i) => `P${i + 1}`,
    );
    const cbP2 = buildCallbreakSnapshotForSeat(2, cbCore);
    expect(cbP2.myHand).toEqual(cbCore.hands[1]);
    expect(cbP2.handCounts).toEqual([13, 13, 13, 13]);
    expect(JSON.stringify(cbP2)).not.toContain(`"id":${cbCore.hands[0][0].id}`);
    expect(buildCallbreakSnapshotForSeat("spectator", cbCore).myHand).toEqual([]);

    const thCore = dealHoldemHand(
      {
        playerCount: 3,
        handNum: 1,
        dealerIdx: 0,
        stacks: [1000, 1000, 1000],
        rng: mulberry32(67890),
        deckSalt: "SALTSAFE123",
        deckCommitHash: "ABC123",
      },
      (i) => `P${i + 1}`,
    );
    const thP2 = buildHoldemSnapshotForSeat(2, thCore);
    expect(thP2.seatHoleCards[0]).toBeNull();
    expect(thP2.seatHoleCards[1]).toEqual(thCore.holeCards[1]);
    expect(thP2.seatHoleCards[2]).toBeNull();
    expect(thP2.revealedSeedProof).toBeNull();
    expect(JSON.stringify(thP2)).not.toContain("SALTSAFE123");
    expect(buildHoldemSnapshotForSeat("spectator", thCore).seatHoleCards).toEqual([null, null, null]);
  });

  it("4P Bingo deals distinct cards per seat and isolates hidden cards until game over", () => {
    const cards = dealDistinctBingoCards(4, 0);
    expect(cards).toHaveLength(4);
    const serialized = cards.map((c) => c.join(","));
    expect(new Set(serialized).size).toBe(4);
    for (const c of cards) {
      expect(new Set(c).size).toBe(25);
      expect(Math.min(...c)).toBe(1);
      expect(Math.max(...c)).toBe(25);
    }

    const src = {
      cards,
      playerCount: 4,
      calledList: [1, 7, 13],
      turn: 3,
      winner: null,
      winners: [],
    };
    const p3View = buildBingoSnapshotForSeat(3, src);
    expect(p3View.playerCount).toBe(4);
    expect(p3View.myCard).toEqual(cards[2]);
    expect(p3View.oppCard).toBeNull();
    expect(p3View.revealedCards).toBeNull();
    expect(JSON.stringify(p3View)).not.toContain(JSON.stringify(cards[0]));
    expect(JSON.stringify(p3View)).not.toContain(JSON.stringify(cards[1]));
    expect(JSON.stringify(p3View)).not.toContain(JSON.stringify(cards[3]));

    const endView = buildBingoSnapshotForSeat(3, { ...src, winner: 1, winners: [1] });
    expect(endView.revealedCards?.[1]).toEqual(cards[0]);
    expect(endView.revealedCards?.[4]).toEqual(cards[3]);
  });
});
