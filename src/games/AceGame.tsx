"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { createStandardDeck, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk, type TableOpponentSeat } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const SEAT_ACCENTS = ["#fb923c", "#38bdf8", "#4ade80", "#facc15"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function dealAceHands(seatCount: number) {
  const deck = createStandardDeck({ decks: 1, aceHigh: true, rng: getMatchRng("ace") });
  const hands: PlayingCard[][] = Array.from({ length: seatCount }, () => []);
  deck.forEach((card, i) => {
    hands[i % seatCount].push(card);
  });
  let starter = 0;
  hands.forEach((h, s) => {
    if (h.some((c) => c.rank === "A" && c.suit === "♠")) starter = s;
  });
  return { hands, starter };
}

interface AceRedactedSnapshot {
  seatCount: 2 | 3 | 4;
  myHand: PlayingCard[];
  seatCounts: number[];
  seatActions: Record<number, string>;
  turnSeat: number;
  trick: Array<{ by: number; card: PlayingCard }>;
  tricksPlayed: number;
  resolving: boolean;
  winnerSeat: number | null;
  banner: string;
  oppAction: string;
  actionLog: string[];
  callout: { id: number; text: string; color: string } | null;
}

type AceIntent = { type: "PLAY_CARD"; cardId: number };

export function buildAceSnapshotForSeat(
  targetSeat: SeatNumber | "spectator",
  src: {
    seatCount: 2 | 3 | 4;
    hands: PlayingCard[][];
    seatActions: Record<number, string>;
    turnSeat: number;
    trick: Array<{ by: number; card: PlayingCard }>;
    tricksPlayed: number;
    resolving: boolean;
    winnerSeat: number | null;
    banner: string;
    oppAction: string;
    actionLog: string[];
    callout: { id: number; text: string; color: string } | null;
  },
): AceRedactedSnapshot {
  return {
    seatCount: src.seatCount,
    myHand: targetSeat === "spectator" ? [] : (src.hands[targetSeat - 1] ?? []),
    seatCounts: src.hands.slice(0, src.seatCount).map((h) => h.length),
    seatActions: src.seatActions,
    turnSeat: src.turnSeat,
    trick: src.trick,
    tricksPlayed: src.tricksPlayed,
    resolving: src.resolving,
    winnerSeat: src.winnerSeat,
    banner: src.banner,
    oppAction: src.oppAction,
    actionLog: src.actionLog,
    callout: src.callout,
  };
}

export function AceGame({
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
  const [init] = useState(() => dealAceHands(defaultSeats));

  const [hands, setHands] = useState<PlayingCard[][]>(init.hands);
  const [guestSeatCounts, setGuestSeatCounts] = useState<number[]>(() =>
    init.hands.map((h) => h.length),
  );
  const [turnSeat, setTurnSeat] = useState<number>(init.starter);
  const [trick, setTrick] = useState<Array<{ by: number; card: PlayingCard }>>([]);
  const [tricksPlayed, setTricksPlayed] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(Boolean(remote) || config.opponent !== "friend");
  const [banner, setBanner] = useState(`HOLDER OF A♠ MUST LEAD (SEAT ${init.starter + 1})`);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);
  const [resolving, setResolving] = useState(false);
  const [oppAction, setOppAction] = useState("");
  const [seatActions, setSeatActions] = useState<Record<number, string>>({});
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: AceIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    return () => {
      if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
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
    !resolving;

  const canLocalAct =
    !isAiTurn &&
    winnerSeat === null &&
    !resolving &&
    (!remote || (remote.status === "connected" && localSeatIdx < seatCount && turnSeat === localSeatIdx));

  const { sendIntent, pushState } = useRemoteGameSync<AceRedactedSnapshot, AceIntent>({
    gameId: "ace",
    remote,
    getSnapshot: () =>
      buildAceSnapshotForSeat(2, {
        seatCount,
        hands,
        seatActions,
        turnSeat,
        trick,
        tricksPlayed,
        resolving,
        winnerSeat,
        banner,
        oppAction,
        actionLog,
        callout,
      }),
    getSnapshotForSeat: (targetSeat) =>
      buildAceSnapshotForSeat(targetSeat, {
        seatCount,
        hands,
        seatActions,
        turnSeat,
        trick,
        tricksPlayed,
        resolving,
        winnerSeat,
        banner,
        oppAction,
        actionLog,
        callout,
      }),
    getHostCheckpoint: () => ({
      seatCount,
      hands,
      turnSeat,
      trick,
      tricksPlayed,
      banner,
      winnerSeat,
      oppAction,
      seatActions,
      actionLog,
      callout,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        seatCount: 2 | 3 | 4;
        hands: PlayingCard[][];
        turnSeat: number;
        trick: Array<{ by: number; card: PlayingCard }>;
        tricksPlayed: number;
        banner: string;
        winnerSeat: number | null;
        oppAction: string;
        seatActions: Record<number, string>;
        actionLog: string[];
        callout: { id: number; text: string; color: string } | null;
      };
      setSeatCount(cp.seatCount);
      setHands(cp.hands);
      setTurnSeat(cp.turnSeat);
      setTrick(cp.trick);
      setTricksPlayed(cp.tricksPlayed);
      setResolving(false);
      setBanner(cp.banner);
      setWinnerSeat(cp.winnerSeat);
      setOppAction(cp.oppAction);
      setSeatActions(cp.seatActions);
      setActionLog(cp.actionLog);
      setCallout(cp.callout);
    },
    applySnapshot: (snap) => {
      setSeatCount(snap.seatCount);
      setGuestSeatCounts(snap.seatCounts);
      setHands(
        Array.from({ length: snap.seatCount }, (_, i) => (i === localSeatIdx ? snap.myHand : [])),
      );
      setSeatActions(snap.seatActions);
      setTurnSeat(snap.turnSeat);
      setTrick(snap.trick);
      setTricksPlayed(snap.tricksPlayed);
      setResolving(snap.resolving);
      setWinnerSeat(snap.winnerSeat);
      setBanner(snap.banner);
      setOppAction(snap.oppAction);
      setActionLog(snap.actionLog);
      setCallout(snap.callout);
      sfx.cardFlip();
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

  useEffect(() => {
    if (winnerSeat !== null) {
      onStatusChange(`${getSeatName(winnerSeat)} SHED ALL CARDS — VICTORY!`);
    } else {
      onStatusChange(banner);
    }
  }, [winnerSeat, banner, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback(
    (n: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || tricksPlayed > 0 || trick.length > 0) return;
      if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
      const fresh = dealAceHands(n);
      const nextBanner = `HOLDER OF A♠ MUST LEAD (SEAT ${fresh.starter + 1})`;
      setSeatCount(n);
      setHands(fresh.hands);
      setTurnSeat(fresh.starter);
      setTrick([]);
      setWinnerSeat(null);
      setResolving(false);
      setSeatActions({});
      setActionLog([]);
      setCallout(null);
      setBanner(nextBanner);
      sfx.click();
      if (remote?.role === "host") {
        pushState((targetSeat) =>
          buildAceSnapshotForSeat(targetSeat, {
            seatCount: n,
            hands: fresh.hands,
            seatActions: {},
            turnSeat: fresh.starter,
            trick: [],
            tricksPlayed: 0,
            resolving: false,
            winnerSeat: null,
            banner: nextBanner,
            oppAction: "",
            actionLog: [],
            callout: null,
          }),
        );
      }
    },
    [remote, tricksPlayed, trick.length, pushState],
  );

  const ledSuit = trick.length > 0 ? trick[0].card.suit : null;
  const mustPlayAceOfSpades = tricksPlayed === 0 && trick.length === 0;

  const finishWithWinner = useCallback(
    (winSeat: number) => {
      setWinnerSeat(winSeat);
      const localWon = remote ? winSeat === localSeatIdx : winSeat === 0 || config.opponent === "friend";
      if (localWon) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({ kind: localWon ? "win" : "lose", winnerSeat: (winSeat + 1) as SeatNumber });
    },
    [remote, localSeatIdx, config.opponent, onMatchEnd],
  );

  const playHostCard = useCallback(
    (card: PlayingCard, by: number) => {
      if (winnerSeat !== null || resolving || by !== turnSeat) return;
      const curHand = hands[by] ?? [];
      if (!curHand.some((c) => c.id === card.id)) return;
      if (mustPlayAceOfSpades && !(card.rank === "A" && card.suit === "♠")) {
        sfx.error();
        setCallout({ id: nextCalloutId(), text: "OPENING LEAD MUST BE A♠!", color: "#facc15" });
        return;
      }
      const hasLed = ledSuit ? curHand.some((c) => c.suit === ledSuit) : true;
      if (ledSuit && hasLed && card.suit !== ledSuit) return;

      const nextHands = hands.map((h, i) => (i === by ? h.filter((c) => c.id !== card.id) : [...h]));
      setHands(nextHands);

      const actor = getSeatName(by);
      const tag = `PLAYED ${card.rank}${card.suit}`;
      const nextSeatActions = { ...seatActions, [by]: tag };
      const nextOppAction = by > 0 || remote ? `${actor} ${tag}` : oppAction;
      const nextLog = [`${actor} PLAYED ${card.rank}${card.suit}`, ...actionLog].slice(0, 4);
      setSeatActions(nextSeatActions);
      if (by > 0 || remote) setOppAction(nextOppAction);
      setActionLog(nextLog);

      const nextTrick = [...trick, { by, card }];
      setTrick(nextTrick);

      const activeSeatsStillIn = nextHands.filter(
        (h, s) => h.length > 0 || nextTrick.some((t) => t.by === s),
      ).length;
      const isCut = ledSuit !== null && card.suit !== ledSuit;

      // Immediate THULLA CUT when a player cannot follow the led suit!
      if (isCut) {
        sfx.explosion();
        emitAsciiFx("capture", { label: "THULLA CUT!" });
        const matchingEntries = nextTrick.filter((t) => t.card.suit === ledSuit);
        const highestSoFar = matchingEntries.reduce((best, cur) =>
          cur.card.power > best.card.power ? cur : best,
        );
        const taker = highestSoFar.by;
        const takerName = getSeatName(taker);
        const cutCallout = {
          id: nextCalloutId(),
          text: `✂ ${actor} CUT! ${takerName} PICKS UP ${nextTrick.length} CARDS`,
          color: "#f43f5e",
        };
        const cutBanner = `CUT! ${card.rank}${card.suit} FORCES ${takerName} TO PICK UP ${nextTrick.length} CARDS!`;
        const cutLog = [`✂ ${actor} CUT! ${takerName} TOOK ${nextTrick.length}`, ...nextLog].slice(0, 4);
        setResolving(true);
        setCallout(cutCallout);
        setBanner(cutBanner);
        setActionLog(cutLog);

        pushState((targetSeat) =>
          buildAceSnapshotForSeat(targetSeat, {
            seatCount,
            hands: nextHands,
            seatActions: nextSeatActions,
            turnSeat: by,
            trick: nextTrick,
            tricksPlayed,
            resolving: true,
            winnerSeat: null,
            banner: cutBanner,
            oppAction: nextOppAction,
            actionLog: cutLog,
            callout: cutCallout,
          }),
        );

        resolveTimerRef.current = setTimeout(() => {
          const picked = nextTrick.map((t) => t.card);
          const afterPickup = nextHands.map((h, s) => (s === taker ? [...h, ...picked] : h));
          const nextTricks = tricksPlayed + 1;
          setHands(afterPickup);
          setTrick([]);
          setTricksPlayed(nextTricks);
          setResolving(false);

          const emptied = afterPickup.findIndex((h) => h.length === 0);
          if (emptied !== -1) {
            pushState((targetSeat) =>
              buildAceSnapshotForSeat(targetSeat, {
                seatCount,
                hands: afterPickup,
                seatActions: nextSeatActions,
                turnSeat: emptied,
                trick: [],
                tricksPlayed: nextTricks,
                resolving: false,
                winnerSeat: emptied,
                banner: `${getSeatName(emptied)} SHED ALL CARDS — VICTORY!`,
                oppAction: nextOppAction,
                actionLog: cutLog,
                callout: cutCallout,
              }),
            );
            finishWithWinner(emptied);
            return;
          }
          const nextBanner = `${takerName} TOOK ${picked.length} CARDS — LEADS NEXT`;
          setBanner(nextBanner);
          setTurnSeat(taker);
          if (config.opponent === "friend" && !remote && taker !== by) setCurtainOpen(false);
          pushState((targetSeat) =>
            buildAceSnapshotForSeat(targetSeat, {
              seatCount,
              hands: afterPickup,
              seatActions: nextSeatActions,
              turnSeat: taker,
              trick: [],
              tricksPlayed: nextTricks,
              resolving: false,
              winnerSeat: null,
              banner: nextBanner,
              oppAction: nextOppAction,
              actionLog: cutLog,
              callout: cutCallout,
            }),
          );
        }, 1150);
        return;
      }

      if (nextTrick.length >= Math.max(2, activeSeatsStillIn)) {
        const winnerEntry = nextTrick.reduce((best, cur) =>
          cur.card.power > best.card.power ? cur : best,
        );
        const trickWinner = winnerEntry.by;
        const winName = getSeatName(trickWinner);
        sfx.cardSlap();
        const clearCallout = {
          id: nextCalloutId(),
          text: `TRICK CLEARED · ${winName} LEADS NEXT`,
          color: "#fb923c",
        };
        const clearBanner = `TRICK CLEARED — ${winName} PLAYED HIGHEST (${winnerEntry.card.rank}${winnerEntry.card.suit})`;
        const clearLog = [`✓ ${winName} CLEARED TRICK`, ...nextLog].slice(0, 4);
        setResolving(true);
        setCallout(clearCallout);
        setBanner(clearBanner);
        setActionLog(clearLog);

        pushState((targetSeat) =>
          buildAceSnapshotForSeat(targetSeat, {
            seatCount,
            hands: nextHands,
            seatActions: nextSeatActions,
            turnSeat: by,
            trick: nextTrick,
            tricksPlayed,
            resolving: true,
            winnerSeat: null,
            banner: clearBanner,
            oppAction: nextOppAction,
            actionLog: clearLog,
            callout: clearCallout,
          }),
        );

        resolveTimerRef.current = setTimeout(() => {
          const nextTricks = tricksPlayed + 1;
          setTrick([]);
          setTricksPlayed(nextTricks);
          setResolving(false);

          const emptied = nextHands.findIndex((h) => h.length === 0);
          if (emptied !== -1) {
            pushState((targetSeat) =>
              buildAceSnapshotForSeat(targetSeat, {
                seatCount,
                hands: nextHands,
                seatActions: nextSeatActions,
                turnSeat: emptied,
                trick: [],
                tricksPlayed: nextTricks,
                resolving: false,
                winnerSeat: emptied,
                banner: `${getSeatName(emptied)} SHED ALL CARDS — VICTORY!`,
                oppAction: nextOppAction,
                actionLog: clearLog,
                callout: clearCallout,
              }),
            );
            finishWithWinner(emptied);
            return;
          }
          setTurnSeat(trickWinner);
          if (config.opponent === "friend" && !remote && trickWinner !== by) setCurtainOpen(false);
          pushState((targetSeat) =>
            buildAceSnapshotForSeat(targetSeat, {
              seatCount,
              hands: nextHands,
              seatActions: nextSeatActions,
              turnSeat: trickWinner,
              trick: [],
              tricksPlayed: nextTricks,
              resolving: false,
              winnerSeat: null,
              banner: clearBanner,
              oppAction: nextOppAction,
              actionLog: clearLog,
              callout: clearCallout,
            }),
          );
        }, 950);
        return;
      }

      sfx.cardSlap();
      setCallout(null);
      let nextSeat = (by + 1) % seatCount;
      for (let step = 0; step < seatCount; step++) {
        if ((nextHands[nextSeat] ?? []).length > 0) break;
        nextSeat = (nextSeat + 1) % seatCount;
      }
      const nextBanner = `${actor} LED ${card.rank}${card.suit} · ${getSeatName(nextSeat)} TO FOLLOW ${nextTrick[0].card.suit}`;
      setBanner(nextBanner);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && !remote && nextSeat !== by) setCurtainOpen(false);
      pushState((targetSeat) =>
        buildAceSnapshotForSeat(targetSeat, {
          seatCount,
          hands: nextHands,
          seatActions: nextSeatActions,
          turnSeat: nextSeat,
          trick: nextTrick,
          tricksPlayed,
          resolving: false,
          winnerSeat: null,
          banner: nextBanner,
          oppAction: nextOppAction,
          actionLog: nextLog,
          callout: null,
        }),
      );
    },
    [
      winnerSeat,
      resolving,
      turnSeat,
      hands,
      mustPlayAceOfSpades,
      ledSuit,
      getSeatName,
      seatActions,
      remote,
      oppAction,
      actionLog,
      trick,
      seatCount,
      tricksPlayed,
      config.opponent,
      finishWithWinner,
      pushState,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      const seatIdx = fromSeat - 1;
      if (act.type !== "PLAY_CARD" || turnSeat !== seatIdx || winnerSeat !== null || resolving) return;
      const card = (hands[seatIdx] ?? []).find((c) => c.id === act.cardId);
      if (card) playHostCard(card, seatIdx);
    };
  }, [turnSeat, winnerSeat, resolving, hands, playHostCard]);

  const handleCardPick = useCallback(
    (card: PlayingCard) => {
      if (!canLocalAct) return;
      if (remote?.role === "guest") {
        sendIntent({ type: "PLAY_CARD", cardId: card.id });
        return;
      }
      playHostCard(card, turnSeat);
    },
    [canLocalAct, remote?.role, sendIntent, playHostCard, turnSeat],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const aiHand = hands[turnSeat] ?? [];
    if (aiHand.length === 0) return;
    const delay = isSeatOfflineFallback
      ? 1800
      : humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal");
    const t = setTimeout(() => {
      let chosen: PlayingCard;
      if (mustPlayAceOfSpades) {
        chosen = aiHand.find((c) => c.rank === "A" && c.suit === "♠") ?? aiHand[0];
      } else {
        const matching = ledSuit ? aiHand.filter((c) => c.suit === ledSuit) : aiHand;
        if (matching.length > 0) {
          const sorted = [...matching].sort((a, b) => a.power - b.power);
          chosen =
            config.difficulty === "casual"
              ? matching[Math.floor(getMatchRng("ace")() * matching.length)]
              : sorted[0];
        } else {
          const sorted = [...aiHand].sort((a, b) => b.power - a.power);
          chosen = sorted[0];
        }
      }
      playHostCard(chosen, turnSeat);
      if (!remote) {
        getOpponentComment(
          config,
          "Ace",
          ledSuit && chosen.suit !== ledSuit
            ? `Cut with ${chosen.rank}${chosen.suit}!`
            : `Played ${chosen.rank}${chosen.suit}.`,
          ledSuit && chosen.suit !== ledSuit ? "big_play" : "move",
        ).then(onCommentary);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [
    isAiTurn,
    isSeatOfflineFallback,
    hands,
    turnSeat,
    ledSuit,
    mustPlayAceOfSpades,
    config,
    seatCount,
    remote,
    playHostCard,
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
        id: `ace-${idx}`,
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
        accentColor="#fb923c"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = hands[viewedSeat] ?? [];
  const hasLed = ledSuit ? activeHand.some((c) => c.suit === ledSuit) : true;
  const opp2P = viewedSeat === 0 ? 1 : 0;
  const oppCount2P = isGuestView ? (guestSeatCounts[opp2P] ?? 0) : (hands[opp2P] ?? []).length;

  return (
    <CardTableDesk
      accentColor="#fb923c"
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
      playerTurn={turnSeat === viewedSeat && winnerSeat === null && !resolving}
      tableTag={
        mustPlayAceOfSpades
          ? `${seatCount}P ACE · LEAD A♠`
          : ledSuit
            ? `${seatCount}P ACE · LED SUIT: ${ledSuit}`
            : `${seatCount}P ACE · OPEN LEAD`
      }
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2.5 py-1 w-full">
          {(!remote || remote.role === "host") && tricksPlayed === 0 && trick.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
              <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => changeSeatCount(n)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    seatCount === n
                      ? "border-[#fb923c] text-[#fb923c] font-bold bg-[#fb923c]/10"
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

          <div className="flex flex-wrap justify-center gap-3 sm:gap-5 min-h-[96px] items-center">
            {trick.length === 0 ? (
              <span className="text-xs text-[#858585] border border-dashed border-[#2e2e2e] px-6 py-4">
                [ FLOOR CLEAR · {mustPlayAceOfSpades ? "LEAD A♠" : "LEAD A CARD"} ]
              </span>
            ) : (
              trick.map((t, i) => (
                <div key={`${t.card.id}-${i}`} className="flex flex-col items-center gap-1">
                  <PlayingCardView
                    rank={t.card.rank}
                    suit={t.card.suit}
                    highlighted
                    accentColor={SEAT_ACCENTS[t.by % 4]}
                    size="md"
                    animClass={t.by === viewedSeat ? "animate-card-play-up" : "animate-card-play-down"}
                  />
                  <span
                    className="text-[10px] font-bold"
                    style={{ color: SEAT_ACCENTS[t.by % 4] }}
                  >
                    {getSeatName(t.by)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((card, idx) => {
            const matchesAceRule = !mustPlayAceOfSpades || (card.rank === "A" && card.suit === "♠");
            const legal =
              canLocalAct &&
              matchesAceRule &&
              (!ledSuit || !hasLed || card.suit === ledSuit);
            return (
              <button
                key={card.id}
                type="button"
                disabled={!legal}
                onClick={() => legal && handleCardPick(card)}
                className={`transition-transform duration-150 ${
                  legal
                    ? "cursor-pointer hover:-translate-y-2 active:scale-[0.97]"
                    : "cursor-not-allowed"
                }`}
              >
                <PlayingCardView
                  rank={card.rank}
                  suit={card.suit}
                  dimmed={!legal}
                  accentColor="#fb923c"
                  size="sm"
                  animClass={tricksPlayed === 0 && trick.length === 0 ? "animate-card-deal" : ""}
                  animDelayMs={tricksPlayed === 0 && trick.length === 0 ? Math.min(idx, 13) * 25 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
