"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import {
  createStandardDeck,
  refillStockFromDiscard,
  SUITS,
  type PlayingCard,
  type Rank,
} from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

interface RummyRedactedSnapshot {
  myHand: PlayingCard[];
  oppCount: number;
  deckCount: number;
  wildRank: Rank;
  topDiscard: PlayingCard | null;
  recentDiscards: PlayingCard[];
  discardCount: number;
  turn: 1 | 2;
  phase: "draw" | "discard";
  winner: 1 | 2 | null;
  winningHand: PlayingCard[] | null;
  discardSeq: number;
  discardBy: 1 | 2;
  lastDrawnId: number | null;
  oppAction: string;
  actionLog: string[];
  callout: { id: number; text: string; color: string } | null;
}

type RummyIntent =
  | { type: "DRAW"; source: "deck" | "discard" }
  | { type: "DISCARD"; cardId: number }
  | { type: "DECLARE_SHOW"; finalDiscardId: number };

export function buildRummySnapshotForSeat(
  targetSeat: SeatNumber | "spectator",
  src: {
    p1Hand: PlayingCard[];
    p2Hand: PlayingCard[];
    deckCount: number;
    wildRank: Rank;
    discard: PlayingCard[];
    turn: 1 | 2;
    phase: "draw" | "discard";
    winner: 1 | 2 | null;
    discardSeq: number;
    discardBy: 1 | 2;
    lastDrawnId: number | null;
    oppAction: string;
    actionLog: string[];
    callout: { id: number; text: string; color: string } | null;
  },
): RummyRedactedSnapshot {
  const isP2 = targetSeat === 2;
  const myHand = targetSeat === "spectator" ? [] : isP2 ? src.p2Hand : src.p1Hand;
  const oppCount =
    targetSeat === "spectator" ? src.p1Hand.length : isP2 ? src.p1Hand.length : src.p2Hand.length;
  const topDiscard = src.discard[src.discard.length - 1] ?? null;
  const recentDiscards = src.discard.slice(
    Math.max(0, src.discard.length - 4),
    Math.max(0, src.discard.length - 1),
  );
  const winningHand = src.winner ? (src.winner === 1 ? src.p1Hand : src.p2Hand) : null;
  return {
    myHand,
    oppCount,
    deckCount: src.deckCount,
    wildRank: src.wildRank,
    topDiscard,
    recentDiscards,
    discardCount: src.discard.length,
    turn: src.turn,
    phase: src.phase,
    winner: src.winner,
    winningHand,
    discardSeq: src.discardSeq,
    discardBy: src.discardBy,
    lastDrawnId: targetSeat === src.turn ? src.lastDrawnId : null,
    oppAction: src.oppAction,
    actionLog: src.actionLog,
    callout: src.callout,
  };
}

function reconcileHandOrder(prev: PlayingCard[], next: PlayingCard[]): PlayingCard[] {
  const byId = new Map(next.map((c) => [c.id, c]));
  const kept: PlayingCard[] = [];
  const seen = new Set<number>();
  for (const c of prev) {
    const match = byId.get(c.id);
    if (match) {
      kept.push(match);
      seen.add(c.id);
    }
  }
  for (const c of next) {
    if (!seen.has(c.id)) kept.push(c);
  }
  return kept;
}

const RANKS_LOW = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

function rankLow(r: Rank): number {
  return RANKS_LOW.indexOf(r);
}

/**
 * Generates all valid pure sequences of length >= 3 (including Ace-high Q-K-A) without duplicate cards.
 */
function findPureSequences(cards: PlayingCard[]): PlayingCard[][] {
  const results: PlayingCard[][] = [];
  for (const suit of SUITS) {
    const suited = cards.filter((c) => c.suit === suit);
    for (const highAce of [false, true]) {
      const val = (r: Rank) => (highAce && r === "A" ? 13 : rankLow(r));
      const sorted = [...suited].sort((a, b) => val(a.rank) - val(b.rank));
      // Group strictly distinct ranks in suit (in 2-deck game avoid using duplicate rank inside same sequence)
      const byVal = new Map<number, PlayingCard>();
      for (const c of sorted) {
        const v = val(c.rank);
        if (!byVal.has(v)) byVal.set(v, c);
      }
      const vals = Array.from(byVal.keys()).sort((a, b) => a - b);
      for (let i = 0; i < vals.length; i++) {
        const run: PlayingCard[] = [byVal.get(vals[i])!];
        for (let j = i + 1; j < vals.length; j++) {
          if (vals[j] === vals[j - 1] + 1) {
            run.push(byVal.get(vals[j])!);
            if (run.length >= 3) results.push([...run]);
          } else {
            break;
          }
        }
      }
    }
  }
  return results;
}

/**
 * Exact recursive backtracking solver on remaining cards + wilds:
 * returns true iff all remaining cards partition into valid sets (3-4 distinct suits)
 * and sequences (3+ same suit with optional wilds), including at least 1 additional sequence.
 */
function canPartitionRest(
  nonWilds: PlayingCard[],
  wildCount: number,
  seqCount: number,
): { valid: boolean; hasSecondSeq: boolean } {
  if (nonWilds.length === 0) {
    // Pure wilds left >= 3 or 0 (can extend existing meld cleanly if < 3 only with 0, so require 0 or >= 3 or if seqCount>=1 any extra wilds can attach to an existing set/sequence!)
    return { valid: seqCount >= 1, hasSecondSeq: seqCount >= 1 };
  }

  const first = nonWilds[0];
  const restPool = nonWilds.slice(1);

  // 1) Try forming a Sequence anchored at `first` (length 3 or 4, allowing 0..2 wild gaps)
  const sameSuitOthers = restPool.filter((c) => c.suit === first.suit);
  for (const highAce of [false, true]) {
    const val = (r: Rank) => (highAce && r === "A" ? 13 : rankLow(r));
    const v0 = val(first.rank);
    // Try sequences of span 3 or 4 starting around v0
    for (let len = 3; len <= 4; len++) {
      for (let offset = 0; offset < len; offset++) {
        const startVal = v0 - offset;
        if (startVal < 0 || startVal + len - 1 > 13) continue;
        const chosenIds = new Set<number>([first.id]);
        let wildsUsed = 0;
        let possible = true;
        for (let step = 0; step < len; step++) {
          const needVal = startVal + step;
          if (needVal === v0) continue;
          const match = sameSuitOthers.find((c) => val(c.rank) === needVal && !chosenIds.has(c.id));
          if (match) {
            chosenIds.add(match.id);
          } else {
            wildsUsed++;
          }
        }
        if (wildsUsed > wildCount) possible = false;
        if (!possible) continue;
        const nextPool = nonWilds.filter((c) => !chosenIds.has(c.id));
        const sub = canPartitionRest(nextPool, wildCount - wildsUsed, seqCount + 1);
        if (sub.valid) return { valid: true, hasSecondSeq: true };
      }
    }
  }

  // 2) Try forming a Set anchored at `first` (3 or 4 cards of same rank & strictly distinct suits!)
  const sameRankOthers = restPool.filter((c) => c.rank === first.rank && c.suit !== first.suit);
  const distinctSuitPool: PlayingCard[] = [];
  const seenSuits = new Set<string>([first.suit]);
  for (const c of sameRankOthers) {
    if (!seenSuits.has(c.suit)) {
      seenSuits.add(c.suit);
      distinctSuitPool.push(c);
    }
  }
  for (const targetSize of [3, 4]) {
    for (let takeReal = 0; takeReal <= Math.min(targetSize - 1, distinctSuitPool.length); takeReal++) {
      const wildsUsed = targetSize - 1 - takeReal;
      if (wildsUsed > wildCount) continue;
      // Only take combinations when takeReal === distinctSuitPool.length or subset
      const picked = [first, ...distinctSuitPool.slice(0, takeReal)];
      const pickedIds = new Set(picked.map((c) => c.id));
      const nextPool = nonWilds.filter((c) => !pickedIds.has(c.id));
      const sub = canPartitionRest(nextPool, wildCount - wildsUsed, seqCount);
      if (sub.valid) return { valid: true, hasSecondSeq: sub.hasSecondSeq };
    }
  }

  return { valid: false, hasSecondSeq: false };
}

function isValidRummyHand(cards: PlayingCard[], wildRank: Rank): {
  hasPure: boolean;
  hasSecondLife: boolean;
  validShow: boolean;
} {
  const pures = findPureSequences(cards);
  if (pures.length === 0) return { hasPure: false, hasSecondLife: false, validShow: false };

  let hasSecondLife = false;
  for (const pure of pures) {
    const pureIds = new Set(pure.map((c) => c.id));
    const rest = cards.filter((c) => !pureIds.has(c.id));
    const wilds = rest.filter((c) => c.rank === wildRank);
    const nonWilds = rest.filter((c) => c.rank !== wildRank);

    if (findPureSequences(rest).length > 0) hasSecondLife = true;
    const res = canPartitionRest(nonWilds, wilds.length, 0);
    if (res.hasSecondSeq) hasSecondLife = true;
    if (res.valid) {
      return { hasPure: true, hasSecondLife: true, validShow: true };
    }
  }

  return { hasPure: true, hasSecondLife, validShow: false };
}

export function RummyGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const [init] = useState(() => {
    const shoe = createStandardDeck({ decks: 2, aceHigh: false, rng: getMatchRng("rummy") });
    const wildCard = shoe.pop()!;
    const p1 = shoe.splice(0, 13);
    const p2 = shoe.splice(0, 13);
    const discard = [shoe.pop()!];
    return { deck: shoe, p1, p2, discard, wildRank: wildCard.rank };
  });

  const [deck, setDeck] = useState<PlayingCard[]>(init.deck);
  const [discard, setDiscard] = useState<PlayingCard[]>(init.discard);
  const [p1Hand, setP1Hand] = useState<PlayingCard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<PlayingCard[]>(init.p2);
  const [guestOppCount, setGuestOppCount] = useState(13);
  const [guestDeckCount, setGuestDeckCount] = useState(init.deck.length);
  const [guestDiscardCount, setGuestDiscardCount] = useState(init.discard.length);
  const [guestRecentDiscards, setGuestRecentDiscards] = useState<PlayingCard[]>([]);
  const [guestTopDiscard, setGuestTopDiscard] = useState<PlayingCard | null>(init.discard[0] ?? null);
  const [guestWildRank, setGuestWildRank] = useState<Rank>(init.wildRank);
  const [wildRank, setWildRank] = useState<Rank>(init.wildRank);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [phase, setPhase] = useState<"draw" | "discard">("draw");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [curtainOpen, setCurtainOpen] = useState(Boolean(remote) || config.opponent !== "friend");
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [discardSeq, setDiscardSeq] = useState(0);
  const [discardBy, setDiscardBy] = useState<1 | 2>(1);
  const [lastDrawnId, setLastDrawnId] = useState<number | null>(null);
  const [aiPausedBeat, setAiPausedBeat] = useState(false);
  const [oppAction, setOppAction] = useState("");
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const aiBeatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: RummyIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    return () => {
      if (aiBeatTimerRef.current) clearTimeout(aiBeatTimerRef.current);
    };
  }, []);

  const isGuestView = remote?.role === "guest";
  const localSeat = remote?.localSeat ?? 1;
  const isAiTurn = !remote && config.opponent !== "friend" && turn === 2 && !winner;
  const canLocalAct =
    !isAiTurn &&
    !winner &&
    (!remote || (remote.status === "connected" && localSeat <= 2 && turn === localSeat));
  const viewedSeat: 1 | 2 = remote ? (localSeat === 2 ? 2 : 1) : config.opponent === "friend" ? turn : 1;
  const activeHand = isGuestView ? p2Hand : viewedSeat === 1 ? p1Hand : p2Hand;
  const activeWildRank = isGuestView ? guestWildRank : wildRank;
  const handEval = useMemo(() => isValidRummyHand(activeHand, activeWildRank), [activeHand, activeWildRank]);

  const { sendIntent, pushState } = useRemoteGameSync<RummyRedactedSnapshot, RummyIntent>({
    gameId: "rummy",
    remote,
    getSnapshot: () =>
      buildRummySnapshotForSeat(2, {
        p1Hand,
        p2Hand,
        deckCount: deck.length,
        wildRank,
        discard,
        turn,
        phase,
        winner,
        discardSeq,
        discardBy,
        lastDrawnId,
        oppAction,
        actionLog,
        callout,
      }),
    getSnapshotForSeat: (targetSeat) =>
      buildRummySnapshotForSeat(targetSeat, {
        p1Hand,
        p2Hand,
        deckCount: deck.length,
        wildRank,
        discard,
        turn,
        phase,
        winner,
        discardSeq,
        discardBy,
        lastDrawnId,
        oppAction,
        actionLog,
        callout,
      }),
    getHostCheckpoint: () => ({
      deck,
      discard,
      p1Hand,
      p2Hand,
      wildRank,
      turn,
      phase,
      winner,
      discardSeq,
      discardBy,
      lastDrawnId,
      oppAction,
      actionLog,
      callout,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        deck: PlayingCard[];
        discard: PlayingCard[];
        p1Hand: PlayingCard[];
        p2Hand: PlayingCard[];
        wildRank: Rank;
        turn: 1 | 2;
        phase: "draw" | "discard";
        winner: 1 | 2 | null;
        discardSeq: number;
        discardBy: 1 | 2;
        lastDrawnId: number | null;
        oppAction: string;
        actionLog: string[];
        callout: { id: number; text: string; color: string } | null;
      };
      setDeck(cp.deck);
      setDiscard(cp.discard);
      setP1Hand(cp.p1Hand);
      setP2Hand(cp.p2Hand);
      setWildRank(cp.wildRank);
      setTurn(cp.turn);
      setPhase(cp.phase);
      setWinner(cp.winner);
      setDiscardSeq(cp.discardSeq);
      setDiscardBy(cp.discardBy);
      setLastDrawnId(cp.lastDrawnId);
      setOppAction(cp.oppAction);
      setActionLog(cp.actionLog);
      setCallout(cp.callout);
    },
    applySnapshot: (snap) => {
      setP2Hand((prev) => reconcileHandOrder(prev, snap.myHand));
      setGuestOppCount(snap.oppCount);
      setGuestDeckCount(snap.deckCount);
      setGuestWildRank(snap.wildRank);
      setGuestTopDiscard(snap.topDiscard);
      setGuestRecentDiscards(snap.recentDiscards);
      setGuestDiscardCount(snap.discardCount);
      setTurn(snap.turn);
      setPhase(snap.phase);
      setWinner(snap.winner);
      setDiscardSeq(snap.discardSeq);
      setDiscardBy(snap.discardBy);
      setLastDrawnId(snap.lastDrawnId);
      setOppAction(snap.oppAction);
      setActionLog(snap.actionLog);
      setCallout(snap.callout);
      if (snap.turn !== localSeat) setSelectedId(null);
      sfx.cardFlip();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winner === localSeat;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose" });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    const p1Label = remote ? (localSeat === 1 ? "YOU (P1)" : remote.peerName) : "PLAYER 1";
    const p2Label = remote
      ? localSeat === 2
        ? "YOU (P2)"
        : remote.peerName
      : config.opponent === "friend"
        ? "PLAYER 2"
        : "LUNA";
    if (winner === 1) onStatusChange(`RUMMY SHOW! ${p1Label} WINS!`);
    else if (winner === 2) onStatusChange(`RUMMY SHOW! ${p2Label} WINS!`);
    else
      onStatusChange(
        turn === 1
          ? `${p1Label} TURN (${phase.toUpperCase()}) · WILD: ${activeWildRank}`
          : config.opponent === "friend" || remote
            ? `${p2Label} TURN (${phase.toUpperCase()}) · WILD: ${activeWildRank}`
            : "LUNA SORTING MELDS...",
      );
  }, [winner, turn, phase, activeWildRank, config.opponent, remote, localSeat, onStatusChange]);

  const drawHostCard = useCallback(
    (source: "deck" | "discard", bySeat: 1 | 2 = turn) => {
      if (winner || phase !== "draw" || bySeat !== turn) return;
      if (source === "discard" && discard.length === 0) return;

      let drawn: PlayingCard | undefined;
      let nextDeck = deck;
      let nextDiscard = discard;
      if (source === "discard") {
        const copyD = [...discard];
        drawn = copyD.pop();
        nextDiscard = copyD;
        setDiscard(copyD);
      } else {
        let pool = [...deck];
        if (pool.length === 0 && discard.length > 1) {
          const recycled = refillStockFromDiscard(discard, getMatchRng("rummy"));
          pool = recycled.stock;
          nextDiscard = recycled.keptTop;
          setDiscard(recycled.keptTop);
        } else if (pool.length === 0) {
          pool = createStandardDeck({ decks: 1, aceHigh: false, rng: getMatchRng("rummy") });
        }
        drawn = pool.pop();
        nextDeck = pool;
        setDeck(pool);
      }
      if (!drawn) return;
      sfx.cardFlip();
      const drawnId = drawn.id;
      const actor =
        remote
          ? bySeat === 1
            ? "P1"
            : remote.seats.find((s) => s.seat === 2)?.name ?? "P2"
          : bySeat === 1
            ? "P1"
            : config.opponent === "friend"
              ? "P2"
              : "LUNA";
      const nextCallout =
        source === "discard"
          ? {
              id: nextCalloutId(),
              text: `${actor} PICKED ${drawn.rank}${drawn.suit} FROM DISCARD`,
              color: "#facc15",
            }
          : null;
      const logEntry =
        source === "discard"
          ? `${actor} PICKED ${drawn.rank}${drawn.suit} FROM DISCARD`
          : `${actor} DREW FROM STOCK`;
      const nextLog = [logEntry, ...actionLog].slice(0, 4);
      const nextOppAction =
        bySeat === 2 || remote
          ? source === "discard"
            ? `${actor} TOOK ${drawn.rank}${drawn.suit}`
            : `${actor} DREW STOCK`
          : oppAction;

      setCallout(nextCallout);
      setLastDrawnId(drawnId);
      setActionLog(nextLog);
      if (bySeat === 2 || remote) setOppAction(nextOppAction);
      if (bySeat === 2 && source === "discard" && !remote && config.opponent !== "friend") {
        setAiPausedBeat(true);
        if (aiBeatTimerRef.current) clearTimeout(aiBeatTimerRef.current);
        aiBeatTimerRef.current = setTimeout(() => setAiPausedBeat(false), 750);
      }

      const nextP1 = bySeat === 1 ? [...p1Hand, drawn] : p1Hand;
      const nextP2 = bySeat === 2 ? [...p2Hand, drawn] : p2Hand;
      setP1Hand(nextP1);
      setP2Hand(nextP2);
      setPhase("discard");

      pushState((targetSeat) =>
        buildRummySnapshotForSeat(targetSeat, {
          p1Hand: nextP1,
          p2Hand: nextP2,
          deckCount: nextDeck.length,
          wildRank: init.wildRank,
          discard: nextDiscard,
          turn: bySeat,
          phase: "discard",
          winner: null,
          discardSeq,
          discardBy,
          lastDrawnId: drawnId,
          oppAction: nextOppAction,
          actionLog: nextLog,
          callout: nextCallout,
        }),
      );
    },
    [
      winner,
      phase,
      turn,
      discard,
      deck,
      remote,
      config.opponent,
      actionLog,
      oppAction,
      p1Hand,
      p2Hand,
      pushState,
      init.wildRank,
      discardSeq,
      discardBy,
    ],
  );

  const discardHostCard = useCallback(
    (cardId: number, bySeat: 1 | 2 = turn) => {
      if (winner || phase !== "discard" || bySeat !== turn) return;
      const cur = bySeat === 1 ? p1Hand : p2Hand;
      const card = cur.find((c) => c.id === cardId);
      if (!card) return;
      const nextHand = cur.filter((c) => c.id !== cardId);
      const nextP1 = bySeat === 1 ? nextHand : p1Hand;
      const nextP2 = bySeat === 2 ? nextHand : p2Hand;
      const nextDiscard = [...discard, card];
      const nextSeq = discardSeq + 1;
      const nextTurn: 1 | 2 = bySeat === 1 ? 2 : 1;

      setP1Hand(nextP1);
      setP2Hand(nextP2);
      setDiscard(nextDiscard);
      setDiscardBy(bySeat);
      setDiscardSeq(nextSeq);
      setSelectedId(null);
      setLastDrawnId(null);
      setCallout(null);
      setPhase("draw");
      sfx.cardSlap();

      const actor =
        remote
          ? bySeat === 1
            ? "P1"
            : remote.seats.find((s) => s.seat === 2)?.name ?? "P2"
          : bySeat === 1
            ? "P1"
            : config.opponent === "friend"
              ? "P2"
              : "LUNA";
      const nextLog = [`${actor} DISCARDED ${card.rank}${card.suit}`, ...actionLog].slice(0, 4);
      const nextOppAction = bySeat === 2 || remote ? `${actor} DISCARDED ${card.rank}${card.suit}` : oppAction;
      setActionLog(nextLog);
      if (bySeat === 2 || remote) setOppAction(nextOppAction);
      setTurn(nextTurn);
      if (config.opponent === "friend" && !remote) setCurtainOpen(false);

      pushState((targetSeat) =>
        buildRummySnapshotForSeat(targetSeat, {
          p1Hand: nextP1,
          p2Hand: nextP2,
          deckCount: deck.length,
          wildRank: init.wildRank,
          discard: nextDiscard,
          turn: nextTurn,
          phase: "draw",
          winner: null,
          discardSeq: nextSeq,
          discardBy: bySeat,
          lastDrawnId: null,
          oppAction: nextOppAction,
          actionLog: nextLog,
          callout: null,
        }),
      );
    },
    [
      winner,
      phase,
      turn,
      p1Hand,
      p2Hand,
      discard,
      discardSeq,
      remote,
      config.opponent,
      actionLog,
      oppAction,
      pushState,
      deck.length,
      init.wildRank,
    ],
  );

  const declareHostShow = useCallback(
    (finalCardId: number, bySeat: 1 | 2 = turn) => {
      if (winner || phase !== "discard" || bySeat !== turn) return;
      const seatHand = bySeat === 1 ? p1Hand : p2Hand;
      const finalDiscard = seatHand.find((c) => c.id === finalCardId);
      const rem = seatHand.filter((c) => c.id !== finalCardId);
      if (!finalDiscard) return;
      const check = isValidRummyHand(rem, init.wildRank);
      if (!check.validShow) {
        if (bySeat === localSeat) {
          setCallout({ id: nextCalloutId(), text: "INVALID SHOW — NEED PURE SEQ + 2ND LIFE!", color: "#f43f5e" });
          onCommentary("Invalid Show! Need Pure Sequence + 2nd Sequence + valid sets.");
          sfx.error();
        }
        return;
      }

      const nextP1 = bySeat === 1 ? rem : p1Hand;
      const nextP2 = bySeat === 2 ? rem : p2Hand;
      const nextDiscard = [...discard, finalDiscard];
      const nextSeq = discardSeq + 1;
      const showCallout = { id: nextCalloutId(), text: "RUMMY SHOW DECLARED!", color: "#facc15" };
      const nextLog = [`P${bySeat} DECLARED RUMMY SHOW!`, ...actionLog].slice(0, 4);

      setP1Hand(nextP1);
      setP2Hand(nextP2);
      setDiscard(nextDiscard);
      setDiscardBy(bySeat);
      setDiscardSeq(nextSeq);
      setSelectedId(null);
      setActionLog(nextLog);
      setCallout(showCallout);
      setWinner(bySeat);

      pushState((targetSeat) =>
        buildRummySnapshotForSeat(targetSeat, {
          p1Hand: nextP1,
          p2Hand: nextP2,
          deckCount: deck.length,
          wildRank: init.wildRank,
          discard: nextDiscard,
          turn: bySeat,
          phase: "discard",
          winner: bySeat,
          discardSeq: nextSeq,
          discardBy: bySeat,
          lastDrawnId: null,
          oppAction: `P${bySeat} SHOWED!`,
          actionLog: nextLog,
          callout: showCallout,
        }),
      );

      const localWon = remote ? bySeat === localSeat : bySeat === 1 || config.opponent === "friend";
      if (localWon) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({ kind: localWon ? "win" : "lose" });
    },
    [
      winner,
      phase,
      turn,
      p1Hand,
      p2Hand,
      init.wildRank,
      discard,
      discardSeq,
      actionLog,
      pushState,
      deck.length,
      localSeat,
      remote,
      config.opponent,
      onCommentary,
      onMatchEnd,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (fromSeat !== 2 || turn !== 2 || winner) return;
      if (act.type === "DRAW") {
        drawHostCard(act.source, 2);
      } else if (act.type === "DISCARD") {
        discardHostCard(act.cardId, 2);
      } else if (act.type === "DECLARE_SHOW") {
        declareHostShow(act.finalDiscardId, 2);
      }
    };
  }, [turn, winner, drawHostCard, discardHostCard, declareHostShow]);

  const drawCard = useCallback(
    (source: "deck" | "discard") => {
      if (!canLocalAct || phase !== "draw") return;
      if (source === "discard" && !(isGuestView ? guestTopDiscard : discard[discard.length - 1])) return;
      if (remote?.role === "guest") {
        sendIntent({ type: "DRAW", source });
        return;
      }
      drawHostCard(source, turn);
    },
    [canLocalAct, phase, isGuestView, guestTopDiscard, discard, remote?.role, sendIntent, drawHostCard, turn],
  );

  const discardCard = useCallback(
    (cardId: number) => {
      if (!canLocalAct || phase !== "discard") return;
      if (remote?.role === "guest") {
        sendIntent({ type: "DISCARD", cardId });
        setSelectedId(null);
        return;
      }
      discardHostCard(cardId, turn);
    },
    [canLocalAct, phase, remote?.role, sendIntent, discardHostCard, turn],
  );

  const declareShow = useCallback(() => {
    if (!canLocalAct || phase !== "discard" || !selectedId) return;
    if (remote?.role === "guest") {
      if (!handEval.validShow) {
        setCallout({ id: nextCalloutId(), text: "INVALID SHOW — NEED PURE SEQ + 2ND LIFE!", color: "#f43f5e" });
        sfx.error();
        return;
      }
      sendIntent({ type: "DECLARE_SHOW", finalDiscardId: selectedId });
      setSelectedId(null);
      return;
    }
    declareHostShow(selectedId, turn);
  }, [canLocalAct, phase, selectedId, remote?.role, handEval.validShow, sendIntent, declareHostShow, turn]);

  useEffect(() => {
    if (!isAiTurn || aiPausedBeat) return;
    if (phase === "draw") {
      const t = setTimeout(() => {
        const top = discard[discard.length - 1];
        const takeOpen =
          top &&
          (top.rank === init.wildRank ||
            p2Hand.some((c) => c.suit === top.suit && Math.abs(rankLow(c.rank) - rankLow(top.rank)) === 1));
        drawHostCard(takeOpen ? "discard" : "deck", 2);
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    } else {
      const t = setTimeout(() => {
        for (const cand of p2Hand) {
          const rem = p2Hand.filter((c) => c.id !== cand.id);
          if (isValidRummyHand(rem, init.wildRank).validShow) {
            declareHostShow(cand.id, 2);
            getOpponentComment(config, "Rummy", "Valid Show!", "win").then(onCommentary);
            return;
          }
        }
        const nonWild = p2Hand.filter((c) => c.rank !== init.wildRank);
        const pool = nonWild.length > 0 ? nonWild : p2Hand;
        const drop = pool[Math.floor(getMatchRng("rummy")() * pool.length)];
        discardHostCard(drop.id, 2);
        getOpponentComment(config, "Rummy", `Discarded ${drop.rank}${drop.suit}.`, "move").then(onCommentary);
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    }
  }, [
    isAiTurn,
    aiPausedBeat,
    phase,
    discard,
    p2Hand,
    init.wildRank,
    config,
    drawHostCard,
    declareHostShow,
    discardHostCard,
    onCommentary,
  ]);

  if (config.opponent === "friend" && !remote && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#34d399"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const topDiscard = isGuestView ? guestTopDiscard : discard[discard.length - 1];
  const recentDiscards = isGuestView
    ? guestRecentDiscards
    : discard.slice(Math.max(0, discard.length - 4), Math.max(0, discard.length - 1));
  const visibleDeckCount = isGuestView ? guestDeckCount : deck.length;
  const visibleDiscardCount = isGuestView ? guestDiscardCount : discard.length;
  const oppCount = isGuestView ? guestOppCount : viewedSeat === 1 ? p2Hand.length : p1Hand.length;
  const oppSeatLabel = remote
    ? localSeat > 2
      ? "PLAYER 2"
      : remote.peerName
    : config.opponent === "friend"
      ? viewedSeat === 2
        ? "PLAYER 1"
        : "PLAYER 2"
      : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor="#34d399"
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn === (viewedSeat === 1 ? 2 : 1) && !winner}
      opponentAction={oppAction}
      actionLog={actionLog}
      playerLabel={
        remote
          ? localSeat > 2
            ? "SPECTATING RUMMY"
            : `YOUR HAND (P${localSeat})`
          : viewedSeat === 2
            ? "PLAYER 2 HAND"
            : "YOUR HAND (P1)"
      }
      playerCount={activeHand.length}
      playerTurn={turn === viewedSeat && !winner}
      tableTag={`WILD JOKER: ${activeWildRank} · PURE SEQ ${handEval.hasPure ? "✓" : "○"} · 2ND LIFE ${handEval.hasSecondLife ? "✓" : "○"}`}
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-3 py-1">
          <div className="flex flex-wrap items-center justify-center gap-5 sm:gap-8">
            <button
              type="button"
              disabled={!canLocalAct || phase !== "draw"}
              onClick={() => drawCard("deck")}
              className={`group flex flex-col items-center gap-1.5 transition-transform duration-150 ${
                canLocalAct && phase === "draw"
                  ? "cursor-pointer hover:-translate-y-1 active:scale-[0.97]"
                  : "cursor-not-allowed opacity-45"
              }`}
            >
              <PlayingCardView
                rank="?"
                suit="♠"
                faceDown
                size="lg"
                accentColor={canLocalAct && phase === "draw" ? "#34d399" : undefined}
              />
              <span className="text-[10px] font-bold text-[#a3a3a3] tabular-nums">
                STOCK ({visibleDeckCount})
              </span>
            </button>

            <div className="flex items-center gap-2">
              {recentDiscards.length > 0 && (
                <div className="hidden sm:flex items-center -space-x-7 opacity-45 scale-90">
                  {recentDiscards.map((dc) => (
                    <PlayingCardView
                      key={dc.id}
                      rank={dc.rank}
                      suit={dc.suit}
                      wild={dc.rank === activeWildRank}
                      size="md"
                    />
                  ))}
                </div>
              )}

              <button
                type="button"
                disabled={!canLocalAct || phase !== "draw" || !topDiscard}
                onClick={() => drawCard("discard")}
                className={`flex flex-col items-center gap-1.5 transition-transform duration-150 ${
                  canLocalAct && phase === "draw" && topDiscard
                    ? "cursor-pointer hover:-translate-y-1 active:scale-[0.97]"
                    : "cursor-not-allowed opacity-65"
                }`}
              >
                {topDiscard ? (
                  <PlayingCardView
                    key={`${discardSeq}-${topDiscard.id}`}
                    rank={topDiscard.rank}
                    suit={topDiscard.suit}
                    wild={topDiscard.rank === activeWildRank}
                    highlighted={canLocalAct && phase === "draw"}
                    accentColor="#facc15"
                    size="lg"
                    animClass={
                      discardSeq > 0
                        ? discardBy === viewedSeat
                          ? "animate-card-play-up"
                          : "animate-card-play-down"
                        : ""
                    }
                  />
                ) : (
                  <div className="w-[66px] h-[94px] border border-dashed border-[#2e2e2e] flex items-center justify-center text-[10px] text-[#707070]">
                    EMPTY
                  </div>
                )}
                <span className="text-[10px] font-bold text-[#facc15] tabular-nums">
                  DISCARD ({visibleDiscardCount})
                </span>
              </button>
            </div>
          </div>
          <div className="text-[11px] text-[#a3a3a3] text-center">
            {isAiTurn
              ? "LUNA ARRANGING HER HAND..."
              : !canLocalAct
                ? remote && localSeat > 2
                  ? "SPECTATING LIVE RUMMY TABLE..."
                  : "WAITING FOR OPPONENT..."
                : phase === "draw"
                  ? "STEP 1: CLICK STOCK DECK OR OPEN DISCARD TO DRAW"
                  : "STEP 2: SELECT ANY CARD BELOW & DISCARD (OR DECLARE SHOW)"}
          </div>
        </div>
      }
      controls={
        <>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              const sortFn = (a: PlayingCard, b: PlayingCard) =>
                SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || rankLow(a.rank) - rankLow(b.rank);
              if (viewedSeat === 1) setP1Hand((h) => [...h].sort(sortFn));
              else setP2Hand((h) => [...h].sort(sortFn));
            }}
            className="px-3 py-1.5 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ SORT SUIT ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              const sortFn = (a: PlayingCard, b: PlayingCard) => rankLow(a.rank) - rankLow(b.rank);
              if (viewedSeat === 1) setP1Hand((h) => [...h].sort(sortFn));
              else setP2Hand((h) => [...h].sort(sortFn));
            }}
            className="px-3 py-1.5 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ SORT RANK ]
          </button>
          {canLocalAct && phase === "discard" && selectedId && (
            <>
              <button
                type="button"
                onClick={() => discardCard(selectedId)}
                className="px-4 py-1.5 text-xs font-bold border border-[#34d399] bg-[#34d399]/10 text-[#34d399] cursor-pointer"
              >
                [ DISCARD SELECTED ]
              </button>
              <button
                type="button"
                onClick={declareShow}
                className="px-4 py-1.5 text-xs font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
              >
                [ ★ DECLARE SHOW ]
              </button>
            </>
          )}
        </>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((c, idx) => {
            const sel = selectedId === c.id;
            const isWild = c.rank === activeWildRank;
            const blocked = !canLocalAct;
            return (
              <button
                key={c.id}
                type="button"
                disabled={blocked}
                onClick={() => {
                  sfx.click();
                  setSelectedId(sel ? null : c.id);
                }}
                className={`transition-transform duration-150 ${
                  blocked
                    ? "cursor-not-allowed opacity-45"
                    : sel
                      ? "-translate-y-2.5 cursor-pointer"
                      : "hover:-translate-y-1.5 cursor-pointer active:scale-[0.97]"
                }`}
              >
                <PlayingCardView
                  rank={c.rank}
                  suit={c.suit}
                  wild={isWild}
                  selected={sel}
                  accentColor="#34d399"
                  size="md"
                  animClass={c.id === lastDrawnId ? "animate-card-draw-arc" : discardSeq === 0 ? "animate-card-deal" : ""}
                  animDelayMs={discardSeq === 0 ? idx * 35 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
