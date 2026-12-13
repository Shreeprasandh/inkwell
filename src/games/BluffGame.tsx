"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { createStandardDeck, RANKS_ACE_LOW, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk, type TableOpponentSeat } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const RANKS = RANKS_ACE_LOW;
type BluffRank = (typeof RANKS)[number];
const SEAT_ACCENTS = ["#a78bfa", "#38bdf8", "#4ade80", "#facc15"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function dealBluffHands(seatCount: number) {
  const deck = createStandardDeck({ decks: 1, aceHigh: false, rng: getMatchRng("bluff") });
  const hands: PlayingCard[][] = Array.from({ length: seatCount }, () => []);
  deck.forEach((c, i) => {
    hands[i % seatCount].push(c);
  });
  return hands;
}

interface BluffClaimSummary {
  by: number;
  rank: BluffRank;
  count: number;
  claimedWin?: boolean;
}

interface BluffRedactedSnapshot {
  seatCount: 2 | 3 | 4;
  myHand: PlayingCard[];
  seatCounts: number[];
  seatActions: Record<number, string>;
  pileCount: number;
  lastClaim: BluffClaimSummary | null;
  consecutivePasses: number;
  activeRank: BluffRank;
  turnSeat: number;
  pileSeq: number;
  lastPlayBy: number;
  revealedCards: PlayingCard[];
  revealMsg: string | null;
  winnerSeat: number | null;
  oppAction: string;
  actionLog: string[];
  callout: { id: number; text: string; color: string } | null;
}

type BluffIntent =
  | { type: "PLAY"; cardIds: number[]; claimedRank: BluffRank }
  | { type: "CALL_BLUFF" }
  | { type: "PASS" };

export function buildBluffSnapshotForSeat(
  targetSeat: SeatNumber | "spectator",
  src: {
    seatCount: 2 | 3 | 4;
    hands: PlayingCard[][];
    seatActions: Record<number, string>;
    pileCount: number;
    lastPlay: { by: number; rank: BluffRank; cards: PlayingCard[]; claimedWin?: boolean } | null;
    consecutivePasses: number;
    activeRank: BluffRank;
    turnSeat: number;
    pileSeq: number;
    lastPlayBy: number;
    revealedCards: PlayingCard[];
    revealMsg: string | null;
    winnerSeat: number | null;
    oppAction: string;
    actionLog: string[];
    callout: { id: number; text: string; color: string } | null;
  },
): BluffRedactedSnapshot {
  return {
    seatCount: src.seatCount,
    myHand: targetSeat === "spectator" ? [] : (src.hands[targetSeat - 1] ?? []),
    seatCounts: src.hands.slice(0, src.seatCount).map((h) => h.length),
    seatActions: src.seatActions,
    pileCount: src.pileCount,
    lastClaim: src.lastPlay
      ? {
          by: src.lastPlay.by,
          rank: src.lastPlay.rank,
          count: src.lastPlay.cards.length,
          claimedWin: src.lastPlay.claimedWin,
        }
      : null,
    consecutivePasses: src.consecutivePasses,
    activeRank: src.activeRank,
    turnSeat: src.turnSeat,
    pileSeq: src.pileSeq,
    lastPlayBy: src.lastPlayBy,
    revealedCards: src.revealedCards,
    revealMsg: src.revealMsg,
    winnerSeat: src.winnerSeat,
    oppAction: src.oppAction,
    actionLog: src.actionLog,
    callout: src.callout,
  };
}

export function BluffGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const remoteConnectedCount = remote
    ? Math.min(4, Math.max(2, remote.seats.filter((s) => s.connected).length || 2))
    : 2;
  const defaultSeats: 2 | 3 | 4 = remote
    ? (remoteConnectedCount as 2 | 3 | 4)
    : config.opponent === "friend"
      ? 2
      : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultSeats);
  const [hands, setHands] = useState<PlayingCard[][]>(() => dealBluffHands(defaultSeats));
  const [guestSeatCounts, setGuestSeatCounts] = useState<number[]>(() =>
    Array.from({ length: defaultSeats }, (_, i) => Math.floor(52 / defaultSeats) + (i < 52 % defaultSeats ? 1 : 0)),
  );
  const [guestPileCount, setGuestPileCount] = useState(0);
  const [guestLastClaim, setGuestLastClaim] = useState<BluffClaimSummary | null>(null);
  const [pile, setPile] = useState<PlayingCard[]>([]);
  const [lastPlay, setLastPlay] = useState<{
    by: number;
    rank: BluffRank;
    cards: PlayingCard[];
    claimedWin?: boolean;
  } | null>(null);
  const [consecutivePasses, setConsecutivePasses] = useState(0);
  const [activeRank, setActiveRank] = useState<BluffRank>("A");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [turnSeat, setTurnSeat] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(Boolean(remote) || config.opponent !== "friend");
  const [revealMsg, setRevealMsg] = useState<string | null>(null);
  const [revealedCards, setRevealedCards] = useState<PlayingCard[]>([]);
  const [revealPauseBusy, setRevealPauseBusy] = useState(false);
  const [pileSeq, setPileSeq] = useState(0);
  const [lastPlayBy, setLastPlayBy] = useState(0);
  const [oppAction, setOppAction] = useState("");
  const [seatActions, setSeatActions] = useState<Record<number, string>>({});
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);

  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: BluffIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    return () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    };
  }, []);

  const isGuestView = remote?.role === "guest";
  const localSeatIdx = remote ? (remote.localSeat ?? 1) - 1 : 0;

  const getSeatName = useCallback(
    (s: number) => {
      if (remote) {
        if (s === localSeatIdx) return `YOU (P${s + 1})`;
        const entry = remote.seats.find((seat) => seat.seat === s + 1);
        if (entry) return `${entry.name}${entry.connected ? "" : " OFF"}`;
        return `BOT P${s + 1}`;
      }
      if (config.opponent === "friend") return `P${s + 1}`;
      if (s === 0) return "YOU (P1)";
      return BOT_NAMES[(s - 1) % BOT_NAMES.length];
    },
    [remote, localSeatIdx, config.opponent],
  );

  const isSeatOfflineFallback = useMemo(() => {
    if (!remote || remote.role !== "host" || turnSeat <= 0) return false;
    const entry = remote.seats.find((s) => s.seat === turnSeat + 1);
    return !entry || !entry.connected;
  }, [remote, turnSeat]);

  const isAiTurn =
    ((!remote && config.opponent !== "friend" && turnSeat > 0) || isSeatOfflineFallback) &&
    winnerSeat === null &&
    !revealPauseBusy;

  const canLocalAct =
    !isAiTurn &&
    winnerSeat === null &&
    (!remote || (remote.status === "connected" && localSeatIdx < seatCount && turnSeat === localSeatIdx));

  const { sendIntent, pushState } = useRemoteGameSync<BluffRedactedSnapshot, BluffIntent>({
    gameId: "bluff",
    remote,
    getSnapshot: () =>
      buildBluffSnapshotForSeat(2, {
        seatCount,
        hands,
        seatActions,
        pileCount: pile.length,
        lastPlay,
        consecutivePasses,
        activeRank,
        turnSeat,
        pileSeq,
        lastPlayBy,
        revealedCards,
        revealMsg,
        winnerSeat,
        oppAction,
        actionLog,
        callout,
      }),
    getSnapshotForSeat: (targetSeat) =>
      buildBluffSnapshotForSeat(targetSeat, {
        seatCount,
        hands,
        seatActions,
        pileCount: pile.length,
        lastPlay,
        consecutivePasses,
        activeRank,
        turnSeat,
        pileSeq,
        lastPlayBy,
        revealedCards,
        revealMsg,
        winnerSeat,
        oppAction,
        actionLog,
        callout,
      }),
    getHostCheckpoint: () => ({
      seatCount,
      hands,
      pile,
      lastPlay,
      consecutivePasses,
      activeRank,
      turnSeat,
      revealMsg,
      revealedCards,
      pileSeq,
      lastPlayBy,
      oppAction,
      seatActions,
      actionLog,
      callout,
      winnerSeat,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        seatCount: 2 | 3 | 4;
        hands: PlayingCard[][];
        pile: PlayingCard[];
        lastPlay: { by: number; rank: BluffRank; cards: PlayingCard[]; claimedWin?: boolean } | null;
        consecutivePasses: number;
        activeRank: BluffRank;
        turnSeat: number;
        revealMsg: string | null;
        revealedCards: PlayingCard[];
        pileSeq: number;
        lastPlayBy: number;
        oppAction: string;
        seatActions: Record<number, string>;
        actionLog: string[];
        callout: { id: number; text: string; color: string } | null;
        winnerSeat: number | null;
      };
      setSeatCount(cp.seatCount);
      setHands(cp.hands);
      setPile(cp.pile);
      setLastPlay(cp.lastPlay);
      setConsecutivePasses(cp.consecutivePasses);
      setActiveRank(cp.activeRank);
      setTurnSeat(cp.turnSeat);
      setRevealMsg(cp.revealMsg);
      setRevealedCards(cp.revealedCards);
      setPileSeq(cp.pileSeq);
      setLastPlayBy(cp.lastPlayBy);
      setOppAction(cp.oppAction);
      setSeatActions(cp.seatActions);
      setActionLog(cp.actionLog);
      setCallout(cp.callout);
      setWinnerSeat(cp.winnerSeat);
    },
    applySnapshot: (snap) => {
      setSeatCount(snap.seatCount);
      setGuestSeatCounts(snap.seatCounts);
      setHands(
        Array.from({ length: snap.seatCount }, (_, i) => (i === localSeatIdx ? snap.myHand : [])),
      );
      setSeatActions(snap.seatActions);
      setGuestPileCount(snap.pileCount);
      setGuestLastClaim(snap.lastClaim);
      setConsecutivePasses(snap.consecutivePasses);
      setActiveRank(snap.activeRank);
      setTurnSeat(snap.turnSeat);
      setPileSeq(snap.pileSeq);
      setLastPlayBy(snap.lastPlayBy);
      setRevealedCards(snap.revealedCards);
      setRevealMsg(snap.revealMsg);
      setWinnerSeat(snap.winnerSeat);
      setOppAction(snap.oppAction);
      setActionLog(snap.actionLog);
      setCallout(snap.callout);
      setSelectedIds([]);
      if (snap.revealedCards.length > 0) sfx.explosion();
      else sfx.cardFlip();
      if (snap.winnerSeat !== null && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winnerSeat === localSeatIdx;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose", winnerSeat: (snap.winnerSeat + 1) as SeatNumber });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  const activeClaim: BluffClaimSummary | null = useMemo(
    () =>
      isGuestView
        ? guestLastClaim
        : lastPlay
          ? {
              by: lastPlay.by,
              rank: lastPlay.rank,
              count: lastPlay.cards.length,
              claimedWin: lastPlay.claimedWin,
            }
          : null,
    [isGuestView, guestLastClaim, lastPlay],
  );

  useEffect(() => {
    if (winnerSeat !== null) {
      onStatusChange(`${getSeatName(winnerSeat)} WINS BLUFF!`);
    } else if (activeClaim?.claimedWin) {
      onStatusChange(
        `${getSeatName(activeClaim.by)} PLAYED FINAL ${activeClaim.count}× [${activeClaim.rank}] — CALL BLUFF OR PASS`,
      );
    } else if (revealMsg) {
      onStatusChange(revealMsg);
    } else if (activeClaim) {
      onStatusChange(
        `${getSeatName(activeClaim.by)} CLAIMED ${activeClaim.count}× [${activeClaim.rank}] · ${getSeatName(turnSeat)} ACT!`,
      );
    } else {
      onStatusChange(`FRESH PILE · ${getSeatName(turnSeat)} PICK RANK & PLAY FACE-DOWN`);
    }
  }, [winnerSeat, revealMsg, activeClaim, turnSeat, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback(
    (n: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || pileSeq > 0) return;
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      const nextHands = dealBluffHands(n);
      setSeatCount(n);
      setHands(nextHands);
      setPile([]);
      setLastPlay(null);
      setConsecutivePasses(0);
      setSelectedIds([]);
      setTurnSeat(0);
      setRevealMsg(null);
      setRevealedCards([]);
      setRevealPauseBusy(false);
      setSeatActions({});
      setActionLog([]);
      setCallout(null);
      setWinnerSeat(null);
      sfx.click();
      if (remote?.role === "host") {
        pushState((targetSeat) =>
          buildBluffSnapshotForSeat(targetSeat, {
            seatCount: n,
            hands: nextHands,
            seatActions: {},
            pileCount: 0,
            lastPlay: null,
            consecutivePasses: 0,
            activeRank: "A",
            turnSeat: 0,
            pileSeq: 0,
            lastPlayBy: 0,
            revealedCards: [],
            revealMsg: null,
            winnerSeat: null,
            oppAction: "",
            actionLog: [],
            callout: null,
          }),
        );
      }
    },
    [remote, pileSeq, pushState],
  );

  const declareWinner = useCallback(
    (w: number) => {
      setWinnerSeat(w);
      const localWon = remote ? w === localSeatIdx : w === 0 || config.opponent === "friend";
      if (localWon) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({ kind: localWon ? "win" : "lose", winnerSeat: (w + 1) as SeatNumber });
    },
    [remote, localSeatIdx, config.opponent, onMatchEnd],
  );

  const nextSeatClockwise = useCallback(
    (from: number) => (from + 1) % seatCount,
    [seatCount],
  );

  const playHostCards = useCallback(
    (cards: PlayingCard[], claimedRank: BluffRank, by: number) => {
      if (winnerSeat !== null || lastPlay?.claimedWin || cards.length === 0 || cards.length > 4) return;
      if (lastPlay && claimedRank !== lastPlay.rank) return;
      const curHand = hands[by] ?? [];
      const nextHand = curHand.filter((c) => !cards.some((x) => x.id === c.id));
      const nextHands = hands.map((h, i) => (i === by ? nextHand : h));
      const nextPile = [...pile, ...cards];
      const nextPileSeq = pileSeq + 1;
      const nextLastPlay = { by, rank: claimedRank, cards, claimedWin: nextHand.length === 0 };

      setHands(nextHands);
      setPile(nextPile);
      setPileSeq(nextPileSeq);
      setLastPlayBy(by);
      setLastPlay(nextLastPlay);
      setConsecutivePasses(0);
      setActiveRank(claimedRank);
      setSelectedIds([]);
      setRevealMsg(null);
      setRevealedCards([]);
      setCallout(null);
      sfx.cardSlap();

      const actor = getSeatName(by);
      const tag = `CLAIMED ${cards.length}× [${claimedRank}]`;
      const nextSeatActions = { ...seatActions, [by]: tag };
      const nextOppAction = by > 0 || remote ? `${actor} ${tag}` : oppAction;
      const nextLog = [`${actor} LAID ${cards.length}× AS [${claimedRank}]`, ...actionLog].slice(0, 4);
      setSeatActions(nextSeatActions);
      if (by > 0 || remote) setOppAction(nextOppAction);
      setActionLog(nextLog);

      const nextSeat = nextSeatClockwise(by);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && !remote && nextSeat !== by) setCurtainOpen(false);
      pushState((targetSeat) =>
        buildBluffSnapshotForSeat(targetSeat, {
          seatCount,
          hands: nextHands,
          seatActions: nextSeatActions,
          pileCount: nextPile.length,
          lastPlay: nextLastPlay,
          consecutivePasses: 0,
          activeRank: claimedRank,
          turnSeat: nextSeat,
          pileSeq: nextPileSeq,
          lastPlayBy: by,
          revealedCards: [],
          revealMsg: null,
          winnerSeat: null,
          oppAction: nextOppAction,
          actionLog: nextLog,
          callout: null,
        }),
      );
    },
    [
      winnerSeat,
      lastPlay,
      hands,
      pile,
      pileSeq,
      getSeatName,
      seatActions,
      remote,
      oppAction,
      actionLog,
      nextSeatClockwise,
      config.opponent,
      pushState,
      seatCount,
    ],
  );

  const passHostTurn = useCallback(
    (by: number) => {
      if (winnerSeat !== null || !lastPlay || lastPlay.by === by) return;
      sfx.click();
      const actor = getSeatName(by);
      const nextPasses = consecutivePasses + 1;
      const nextSeatActions = { ...seatActions, [by]: "PASSED" };
      const nextOppAction = by > 0 || remote ? `${actor} PASSED` : oppAction;
      setSeatActions(nextSeatActions);
      if (by > 0 || remote) setOppAction(nextOppAction);

      if (nextPasses >= seatCount - 1) {
        if (lastPlay.claimedWin) {
          pushState((targetSeat) =>
            buildBluffSnapshotForSeat(targetSeat, {
              seatCount,
              hands,
              seatActions: nextSeatActions,
              pileCount: pile.length,
              lastPlay,
              consecutivePasses: nextPasses,
              activeRank,
              turnSeat: lastPlay.by,
              pileSeq,
              lastPlayBy,
              revealedCards: [],
              revealMsg: `${getSeatName(lastPlay.by)} WINS BLUFF!`,
              winnerSeat: lastPlay.by,
              oppAction: nextOppAction,
              actionLog,
              callout: null,
            }),
          );
          declareWinner(lastPlay.by);
          return;
        }
        const burnMsg = `ALL PASSED — ${pile.length} CARDS BURNED · ${getSeatName(lastPlay.by)} LEADS FRESH`;
        const burnCallout = { id: nextCalloutId(), text: "PILE CLEARED · FRESH LEAD", color: "#a78bfa" };
        const burnLog = [`ALL PASSED · PILE BURNED (${pile.length})`, ...actionLog].slice(0, 4);
        setPile([]);
        setLastPlay(null);
        setConsecutivePasses(0);
        setRevealMsg(burnMsg);
        setCallout(burnCallout);
        setActionLog(burnLog);
        setTurnSeat(lastPlay.by);
        if (config.opponent === "friend" && !remote && lastPlay.by !== by) setCurtainOpen(false);
        pushState((targetSeat) =>
          buildBluffSnapshotForSeat(targetSeat, {
            seatCount,
            hands,
            seatActions: nextSeatActions,
            pileCount: 0,
            lastPlay: null,
            consecutivePasses: 0,
            activeRank,
            turnSeat: lastPlay.by,
            pileSeq,
            lastPlayBy,
            revealedCards: [],
            revealMsg: burnMsg,
            winnerSeat: null,
            oppAction: nextOppAction,
            actionLog: burnLog,
            callout: burnCallout,
          }),
        );
        return;
      }

      const passMsg = `${actor} PASSED ON [${lastPlay.rank}]`;
      const passLog = [`${actor} PASSED`, ...actionLog].slice(0, 4);
      const nextSeat = nextSeatClockwise(by);
      setConsecutivePasses(nextPasses);
      setRevealMsg(passMsg);
      setActionLog(passLog);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && !remote && nextSeat !== by) setCurtainOpen(false);
      pushState((targetSeat) =>
        buildBluffSnapshotForSeat(targetSeat, {
          seatCount,
          hands,
          seatActions: nextSeatActions,
          pileCount: pile.length,
          lastPlay,
          consecutivePasses: nextPasses,
          activeRank,
          turnSeat: nextSeat,
          pileSeq,
          lastPlayBy,
          revealedCards: [],
          revealMsg: passMsg,
          winnerSeat: null,
          oppAction: nextOppAction,
          actionLog: passLog,
          callout: null,
        }),
      );
    },
    [
      winnerSeat,
      lastPlay,
      getSeatName,
      consecutivePasses,
      seatActions,
      remote,
      oppAction,
      seatCount,
      pile.length,
      actionLog,
      nextSeatClockwise,
      config.opponent,
      pushState,
      hands,
      activeRank,
      pileSeq,
      lastPlayBy,
      declareWinner,
    ],
  );

  const callHostBluff = useCallback(
    (caller: number) => {
      if (!lastPlay || winnerSeat !== null || lastPlay.by === caller) return;
      const wasTruth = lastPlay.cards.every((c) => c.rank === lastPlay.rank);
      const penaltyTarget = wasTruth ? caller : lastPlay.by;
      const winnerOfChallenge = wasTruth ? lastPlay.by : caller;
      const revealedText = lastPlay.cards.map((c) => `${c.rank}${c.suit}`).join(" ");
      const callerName = getSeatName(caller);
      const victimName = getSeatName(penaltyTarget);

      sfx.explosion();
      emitAsciiFx("explosion", { label: wasTruth ? "TRUTH!" : "CAUGHT BLUFFING!" });
      const chalCallout = {
        id: nextCalloutId(),
        text: wasTruth
          ? `TRUTH CONFIRMED (${revealedText}) · ${victimName} TAKES ${pile.length}!`
          : `CAUGHT BLUFFING (${revealedText}) · ${victimName} TAKES ${pile.length}!`,
        color: wasTruth ? "#4ade80" : "#f43f5e",
      };
      const chalSeatActions = { ...seatActions, [caller]: "CALLED BLUFF!" };
      const chalOppAction = caller > 0 || remote ? `${callerName} CALLED BLUFF!` : oppAction;
      const chalLog = [
        `${callerName} CHALLENGED → ${wasTruth ? "TRUTH!" : "BLUFF!"} (${revealedText})`,
        ...actionLog,
      ].slice(0, 4);
      const updatedHands = hands.map((h, i) => (i === penaltyTarget ? [...h, ...pile] : h));
      const chalMsg = `${wasTruth ? "TRUTH!" : "CAUGHT BLUFFING!"} (${revealedText}) — ${victimName} PICKS UP ${pile.length} CARDS`;

      setRevealedCards(lastPlay.cards);
      setConsecutivePasses(0);
      setCallout(chalCallout);
      setSeatActions(chalSeatActions);
      if (caller > 0 || remote) setOppAction(chalOppAction);
      setActionLog(chalLog);
      setHands(updatedHands);
      setRevealMsg(chalMsg);
      setPile([]);
      setLastPlay(null);

      if (lastPlay.claimedWin && wasTruth) {
        pushState((targetSeat) =>
          buildBluffSnapshotForSeat(targetSeat, {
            seatCount,
            hands: updatedHands,
            seatActions: chalSeatActions,
            pileCount: 0,
            lastPlay: null,
            consecutivePasses: 0,
            activeRank,
            turnSeat: lastPlay.by,
            pileSeq,
            lastPlayBy,
            revealedCards: lastPlay.cards,
            revealMsg: chalMsg,
            winnerSeat: lastPlay.by,
            oppAction: chalOppAction,
            actionLog: chalLog,
            callout: chalCallout,
          }),
        );
        declareWinner(lastPlay.by);
        return;
      }

      if (!remote && config.opponent !== "friend" && winnerOfChallenge > 0) {
        setRevealPauseBusy(true);
        if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
        revealTimerRef.current = setTimeout(() => setRevealPauseBusy(false), 1400);
      }

      setTurnSeat(winnerOfChallenge);
      if (config.opponent === "friend" && !remote && winnerOfChallenge !== caller) setCurtainOpen(false);
      pushState((targetSeat) =>
        buildBluffSnapshotForSeat(targetSeat, {
          seatCount,
          hands: updatedHands,
          seatActions: chalSeatActions,
          pileCount: 0,
          lastPlay: null,
          consecutivePasses: 0,
          activeRank,
          turnSeat: winnerOfChallenge,
          pileSeq,
          lastPlayBy,
          revealedCards: lastPlay.cards,
          revealMsg: chalMsg,
          winnerSeat: null,
          oppAction: chalOppAction,
          actionLog: chalLog,
          callout: chalCallout,
        }),
      );
    },
    [
      lastPlay,
      winnerSeat,
      getSeatName,
      pile,
      seatActions,
      remote,
      oppAction,
      actionLog,
      hands,
      config.opponent,
      pushState,
      seatCount,
      activeRank,
      pileSeq,
      lastPlayBy,
      declareWinner,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      const seatIdx = fromSeat - 1;
      if (turnSeat !== seatIdx || winnerSeat !== null || revealPauseBusy) return;
      if (act.type === "CALL_BLUFF") {
        callHostBluff(seatIdx);
        return;
      }
      if (act.type === "PASS") {
        passHostTurn(seatIdx);
        return;
      }
      if (act.type === "PLAY") {
        if (!RANKS.includes(act.claimedRank)) return;
        const uniqueIds = Array.from(new Set(act.cardIds));
        if (uniqueIds.length === 0 || uniqueIds.length > 4) return;
        const seatHand = hands[seatIdx] ?? [];
        const chosen = uniqueIds
          .map((id) => seatHand.find((c) => c.id === id))
          .filter((c): c is PlayingCard => Boolean(c));
        if (chosen.length !== uniqueIds.length) return;
        playHostCards(chosen, act.claimedRank, seatIdx);
      }
    };
  }, [turnSeat, winnerSeat, revealPauseBusy, hands, callHostBluff, passHostTurn, playHostCards]);

  const handlePlay = useCallback(
    (cards: PlayingCard[], rank: BluffRank) => {
      if (!canLocalAct || cards.length === 0 || cards.length > 4) return;
      if (remote?.role === "guest") {
        sendIntent({
          type: "PLAY",
          cardIds: cards.map((c) => c.id),
          claimedRank: rank,
        });
        setSelectedIds([]);
        return;
      }
      playHostCards(cards, rank, turnSeat);
    },
    [canLocalAct, remote?.role, sendIntent, playHostCards, turnSeat],
  );

  const handleCallBluff = useCallback(() => {
    if (!canLocalAct || !activeClaim || activeClaim.by === turnSeat) return;
    if (remote?.role === "guest") {
      sendIntent({ type: "CALL_BLUFF" });
      return;
    }
    callHostBluff(turnSeat);
  }, [canLocalAct, activeClaim, turnSeat, remote?.role, sendIntent, callHostBluff]);

  const handlePass = useCallback(() => {
    if (!canLocalAct || !activeClaim || activeClaim.by === turnSeat) return;
    if (remote?.role === "guest") {
      sendIntent({ type: "PASS" });
      return;
    }
    passHostTurn(turnSeat);
  }, [canLocalAct, activeClaim, turnSeat, remote?.role, sendIntent, passHostTurn]);

  useEffect(() => {
    if (!isAiTurn) return;
    const aiHand = hands[turnSeat] ?? [];
    if (aiHand.length === 0) return;
    const delay = isSeatOfflineFallback
      ? 1800
      : humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal");
    const t = setTimeout(() => {
      const rng = getMatchRng("bluff");
      if (lastPlay && lastPlay.by !== turnSeat) {
        const myMatching = aiHand.filter((c) => c.rank === lastPlay.rank).length;
        const mustChallengeFinal = Boolean(lastPlay.claimedWin);
        const callChance = mustChallengeFinal
          ? 0.9
          : myMatching + lastPlay.cards.length > 4
            ? 0.95
            : config.difficulty === "ruthless"
              ? 0.34
              : 0.22;
        if (rng() < callChance) {
          callHostBluff(turnSeat);
          if (!remote) {
            getOpponentComment(config, "Bluff", "I don't buy it — show the cards!", "big_play").then(
              onCommentary,
            );
          }
          return;
        }
        if (mustChallengeFinal) {
          passHostTurn(turnSeat);
          return;
        }
      }

      const targetRank = lastPlay
        ? lastPlay.rank
        : RANKS[Math.floor(rng() * RANKS.length)];
      const matching = aiHand.filter((c) => c.rank === targetRank);
      let chosen: PlayingCard[];
      if (matching.length > 0) {
        chosen = matching.slice(0, Math.min(3, matching.length));
      } else if (lastPlay && rng() < 0.36) {
        passHostTurn(turnSeat);
        if (!remote) {
          getOpponentComment(config, "Bluff", "Passing on this claim.", "move").then(onCommentary);
        }
        return;
      } else {
        chosen = aiHand.slice(0, Math.min(config.difficulty === "casual" ? 1 : 2, aiHand.length));
      }
      playHostCards(chosen, targetRank, turnSeat);
      if (!remote) {
        getOpponentComment(
          config,
          "Bluff",
          `Placed ${chosen.length}× ${targetRank} face down.`,
          "move",
        ).then(onCommentary);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [
    isAiTurn,
    isSeatOfflineFallback,
    hands,
    turnSeat,
    lastPlay,
    config,
    seatCount,
    remote,
    callHostBluff,
    passHostTurn,
    playHostCards,
    onCommentary,
  ]);

  const viewedSeat = remote ? localSeatIdx : config.opponent === "friend" ? turnSeat : 0;

  const opponentsList: TableOpponentSeat[] | undefined = useMemo(() => {
    if (seatCount <= 2) return undefined;
    const list: TableOpponentSeat[] = [];
    for (let offset = 1; offset < seatCount; offset++) {
      const idx = (viewedSeat + offset) % seatCount;
      const count = isGuestView ? (guestSeatCounts[idx] ?? 0) : (hands[idx] ?? []).length;
      const seatEntry = remote?.seats.find((s) => s.seat === idx + 1);
      list.push({
        id: `bluff-${idx}`,
        label: getSeatName(idx),
        count,
        isTurn: turnSeat === idx && winnerSeat === null,
        action: seatActions[idx],
        out: count === 0,
        disconnected: Boolean(remote && seatEntry && !seatEntry.connected),
        accentColor: SEAT_ACCENTS[idx % 4],
      });
    }
    return list;
  }, [
    seatCount,
    viewedSeat,
    isGuestView,
    guestSeatCounts,
    hands,
    remote,
    turnSeat,
    winnerSeat,
    seatActions,
    getSeatName,
  ]);

  if (config.opponent === "friend" && !remote && !curtainOpen && winnerSeat === null) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#a78bfa"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = hands[viewedSeat] ?? [];
  const rankLocked = Boolean(activeClaim);
  const lockedRank = activeClaim ? activeClaim.rank : activeRank;
  const opp2P = viewedSeat === 0 ? 1 : 0;
  const oppCount2P = isGuestView ? (guestSeatCounts[opp2P] ?? 0) : (hands[opp2P] ?? []).length;
  const visiblePileCount = isGuestView ? guestPileCount : pile.length;
  const stackShown = Math.min(5, visiblePileCount);

  return (
    <CardTableDesk
      accentColor="#a78bfa"
      opponents={opponentsList}
      actionLog={actionLog}
      opponentLabel={getSeatName(opp2P)}
      opponentCount={oppCount2P}
      opponentTurn={turnSeat === opp2P && winnerSeat === null}
      opponentAction={oppAction}
      playerLabel={
        remote
          ? viewedSeat < seatCount
            ? `YOUR HAND (P${viewedSeat + 1})`
            : "SPECTATING MATCH"
          : config.opponent === "friend"
            ? `PLAYER ${viewedSeat + 1} HAND`
            : "YOUR HAND (P1)"
      }
      playerCount={activeHand.length}
      playerTurn={turnSeat === viewedSeat && winnerSeat === null}
      tableTag={
        activeClaim
          ? `${seatCount}P BLUFF · ACTIVE CLAIM: ${activeClaim.count}× [${activeClaim.rank}]`
          : `${seatCount}P BLUFF · CENTER PILE: ${visiblePileCount}`
      }
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2.5 py-1 w-full">
          {(!remote || remote.role === "host") && pileSeq === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
              <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => changeSeatCount(n)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    seatCount === n
                      ? "border-[#a78bfa] text-[#a78bfa] font-bold bg-[#a78bfa]/10"
                      : "border-[#2e2e2e] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {remote
                    ? `${n}P`
                    : config.opponent === "friend"
                      ? `${n}P`
                      : `${n}P (${n - 1} ${n - 1 === 1 ? "BOT" : "BOTS"})`}
                </button>
              ))}
            </div>
          )}

          {revealedCards.length > 0 ? (
            <div className="flex flex-col items-center gap-2">
              <div className="text-[10px] tracking-widest text-[#fbbf24] font-bold">
                REVEALED CARDS ON TABLE
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {revealedCards.map((c, idx) => (
                  <PlayingCardView
                    key={c.id}
                    rank={c.rank}
                    suit={c.suit}
                    highlighted
                    accentColor="#fbbf24"
                    size="md"
                    animClass="animate-card-flip-3d"
                    animDelayMs={idx * 75}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center justify-center min-h-[82px]">
                {visiblePileCount === 0 ? (
                  <span className="text-xs text-[#858585] border border-dashed border-[#2b2240] px-6 py-4">
                    [ EMPTY CENTER · PICK ANY RANK ]
                  </span>
                ) : (
                  <div className="flex items-center">
                    <div className="flex items-center -space-x-6">
                      {Array.from({ length: stackShown }).map((_, i) => {
                        const isTop = i === stackShown - 1;
                        return (
                          <div
                            key={isTop ? `top-${pileSeq}` : `base-${i}`}
                            style={{ transform: `rotate(${(i % 2 === 0 ? -1 : 1) * ((i + 1) * 2)}deg)` }}
                          >
                            <PlayingCardView
                              rank="?"
                              suit="♠"
                              faceDown
                              size="md"
                              accentColor="#a78bfa"
                              animClass={
                                isTop
                                  ? lastPlayBy === viewedSeat
                                    ? "animate-card-play-up"
                                    : "animate-card-play-down"
                                  : ""
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                    <span className="ml-4 text-xs sm:text-sm font-bold text-[#fbbf24] tabular-nums">
                      [ {visiblePileCount} FACE-DOWN ]
                    </span>
                  </div>
                )}
              </div>
              {activeClaim && (
                <div className="text-xs font-bold text-[#a78bfa]">
                  LAST CLAIM: {getSeatName(activeClaim.by)} → {activeClaim.count}× [{activeClaim.rank}]
                </div>
              )}
            </div>
          )}
        </div>
      }
      controls={
        canLocalAct && (
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {!rankLocked && (
              <div className="flex items-center gap-1 border border-[#2e2e2e] px-2 py-1 text-xs">
                <span className="text-[#858585]">CLAIM RANK:</span>
                <select
                  value={activeRank}
                  onChange={(e) => setActiveRank(e.target.value as BluffRank)}
                  className="bg-[#070707] text-[#fbbf24] font-bold outline-none px-1 text-base sm:text-xs"
                >
                  {RANKS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!activeClaim?.claimedWin && (
              <button
                type="button"
                disabled={selectedIds.length === 0 || selectedIds.length > 4}
                onClick={() => {
                  const chosen = activeHand.filter((c) => selectedIds.includes(c.id));
                  handlePlay(chosen, lockedRank);
                }}
                className="px-4 py-2 text-xs font-bold border border-[#a78bfa] text-[#a78bfa] disabled:opacity-30 cursor-pointer hover:bg-[#a78bfa]/10"
              >
                [ PLAY {selectedIds.length} AS {lockedRank} ]
              </button>
            )}

            {activeClaim && activeClaim.by !== turnSeat && (
              <>
                <button
                  type="button"
                  onClick={handleCallBluff}
                  className="px-4 py-2 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer hover:bg-[#fbbf24]/25"
                >
                  [ ! CALL BLUFF ]
                </button>
                <button
                  type="button"
                  onClick={handlePass}
                  className="px-3.5 py-2 text-xs font-bold border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
                >
                  {activeClaim.claimedWin ? "[ CONCEDE ]" : "[ PASS ]"}
                </button>
              </>
            )}
          </div>
        )
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((card, idx) => {
            const picked = selectedIds.includes(card.id);
            const blocked = !canLocalAct;
            return (
              <button
                key={card.id}
                type="button"
                disabled={blocked}
                onClick={() => {
                  sfx.click();
                  setSelectedIds((prev) =>
                    prev.includes(card.id)
                      ? prev.filter((x) => x !== card.id)
                      : prev.length < 4
                        ? [...prev, card.id]
                        : prev,
                  );
                }}
                className={`transition-transform duration-150 ${
                  blocked
                    ? "cursor-not-allowed opacity-45"
                    : picked
                      ? "-translate-y-2.5 cursor-pointer"
                      : "hover:-translate-y-1.5 cursor-pointer active:scale-[0.97]"
                }`}
              >
                <PlayingCardView
                  rank={card.rank}
                  suit={card.suit}
                  selected={picked}
                  accentColor="#a78bfa"
                  size="sm"
                  animClass={pileSeq === 0 ? "animate-card-deal" : ""}
                  animDelayMs={pileSeq === 0 ? Math.min(idx, 13) * 25 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
