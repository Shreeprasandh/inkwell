"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { nextCardId, refillStockFromDiscard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId, shuffleInPlace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import {
  UNO_COLOR_STYLE,
  UnoCardView,
  type UnoColorKey,
  type UnoKindKey,
} from "@/components/AsciiCard";
import { CardTableDesk, type TableOpponentSeat } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

type UnoColor = Exclude<UnoColorKey, "W">;
type UnoKind = UnoKindKey;

interface UnoCard {
  id: number;
  color: UnoColor | "W";
  kind: UnoKind;
}

const SEAT_ACCENTS = ["#fb923c", "#38bdf8", "#4ade80", "#facc15"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function buildDeck(rng = getMatchRng("uno")): UnoCard[] {
  const deck: UnoCard[] = [];
  const colors: UnoColor[] = ["R", "G", "B", "Y"];
  for (const color of colors) {
    deck.push({ id: nextCardId(), color, kind: "0" });
    const doubled: UnoKind[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "SKIP", "REV", "+2"];
    for (const kind of doubled) {
      deck.push({ id: nextCardId(), color, kind });
      deck.push({ id: nextCardId(), color, kind });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: nextCardId(), color: "W", kind: "WILD" });
    deck.push({ id: nextCardId(), color: "W", kind: "W+4" });
  }
  return shuffleInPlace(deck, rng);
}

function canPlay(card: UnoCard, top: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === "W") return true;
  if (card.color === activeColor) return true;
  return card.kind === top.kind;
}

function formatUnoLabel(card: UnoCard, chosen?: UnoColor): string {
  const cName = UNO_COLOR_STYLE[card.color === "W" ? (chosen ?? "R") : card.color].name;
  const kName =
    card.kind === "SKIP"
      ? "⊘ SKIP"
      : card.kind === "REV"
        ? "⇄ REV"
        : card.kind === "WILD"
          ? "✦ WILD"
          : card.kind === "W+4"
            ? "◈+4"
            : card.kind;
  return `${cName} ${kName}`;
}

function createDeal(seatCount: number) {
  const rng = getMatchRng("uno");
  const d = buildDeck(rng);
  const hands: UnoCard[][] = Array.from({ length: seatCount }, () => d.splice(0, 7));
  const firstIdx = d.findIndex(
    (c) => c.color !== "W" && c.kind !== "SKIP" && c.kind !== "REV" && c.kind !== "+2",
  );
  const top = d.splice(firstIdx >= 0 ? firstIdx : 0, 1)[0];
  return {
    deck: d,
    hands,
    discard: [top],
    top,
    color: (top.color === "W" ? "R" : top.color) as UnoColor,
  };
}

interface UnoRedactedForSeat {
  seatCount: 2 | 3 | 4;
  mySeat: SeatNumber;
  myHand: UnoCard[];
  seatCounts: number[];
  seatActions: Record<number, string>;
  skippedSeat: number | null;
  deckCount: number;
  topCard: UnoCard;
  recentDiscards: UnoCard[];
  activeColor: UnoColor;
  turn: SeatNumber;
  winner: SeatNumber | null;
  reversed: boolean;
  playSeq: number;
  lastPlayBy: number;
  oppAction: string;
  actionLog: string[];
  callout: { id: number; text: string; color: string } | null;
}

interface UnoCoreState {
  seatCount: 2 | 3 | 4;
  hands: UnoCard[][];
  deckCount: number;
  topCard: UnoCard;
  discardPile: UnoCard[];
  activeColor: UnoColor;
  turnSeat: number;
  winnerSeat: number | null;
  direction: 1 | -1;
  playSeq: number;
  lastPlayBy: number;
  skippedSeat: number | null;
  seatActions: Record<number, string>;
  oppAction: string;
  actionLog: string[];
  callout: { id: number; text: string; color: string } | null;
}

export function buildUnoSnapshotForSeat(
  targetSeat: SeatNumber | "spectator",
  core: UnoCoreState,
): UnoRedactedForSeat {
  const seatNum: SeatNumber = targetSeat === "spectator" ? 1 : targetSeat;
  const myHand =
    targetSeat === "spectator" ? [] : (core.hands[targetSeat - 1] ?? []);
  return {
    seatCount: core.seatCount,
    mySeat: seatNum,
    myHand,
    seatCounts: core.hands.slice(0, core.seatCount).map((h) => h.length),
    seatActions: core.seatActions,
    skippedSeat: core.skippedSeat,
    deckCount: core.deckCount,
    topCard: core.topCard,
    recentDiscards: core.discardPile.slice(
      Math.max(0, core.discardPile.length - 4),
      Math.max(0, core.discardPile.length - 1),
    ),
    activeColor: core.activeColor,
    turn: (core.turnSeat + 1) as SeatNumber,
    winner: core.winnerSeat === null ? null : ((core.winnerSeat + 1) as SeatNumber),
    reversed: core.direction === -1,
    playSeq: core.playSeq,
    lastPlayBy: core.lastPlayBy,
    oppAction: core.oppAction,
    actionLog: core.actionLog,
    callout: core.callout,
  };
}

type UnoIntent =
  | { type: "PLAY"; cardId: number; wildColor?: UnoColor; unoCalled?: boolean }
  | { type: "DRAW" };

export function UnoGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const remoteConnectedCount = remote
    ? Math.min(4, Math.max(2, remote.seats.filter((s) => s.connected).length || 2))
    : 2;
  const defaultSeats = remote
    ? (remoteConnectedCount as 2 | 3 | 4)
    : config.opponent === "friend"
      ? 2
      : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultSeats);
  const [init] = useState(() => createDeal(defaultSeats));

  const [deck, setDeck] = useState<UnoCard[]>(init.deck);
  const [discardPile, setDiscardPile] = useState<UnoCard[]>(init.discard);
  const [hands, setHands] = useState<UnoCard[][]>(init.hands);
  const [topCard, setTopCard] = useState<UnoCard>(init.top);
  const [activeColor, setActiveColor] = useState<UnoColor>(init.color);
  const [turnSeat, setTurnSeat] = useState(0); // 0..seatCount-1
  const [direction, setDirection] = useState<1 | -1>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [pendingWild, setPendingWild] = useState<UnoCard | null>(null);
  const [unoCalled, setUnoCalled] = useState(false);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);
  const [playSeq, setPlaySeq] = useState(0);
  const [lastPlayBy, setLastPlayBy] = useState<number>(0);
  const [lastDrawnId, setLastDrawnId] = useState<number | null>(null);
  const [skippedSeat, setSkippedSeat] = useState<number | null>(null);
  const [seatActions, setSeatActions] = useState<Record<number, string>>({});
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [oppAction, setOppAction] = useState<string>("");
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const [beatBusy, setBeatBusy] = useState(false);

  // Remote Guest projection state (per-seat)
  const [guestSeatCounts, setGuestSeatCounts] = useState<number[]>(() =>
    Array.from({ length: defaultSeats }, () => 7),
  );
  const [guestDeckCount, setGuestDeckCount] = useState(init.deck.length);
  const [guestRecentDiscards, setGuestRecentDiscards] = useState<UnoCard[]>([]);

  const beatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: UnoIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    return () => {
      if (beatTimerRef.current) clearTimeout(beatTimerRef.current);
    };
  }, []);

  const effectiveSeats: 2 | 3 | 4 = seatCount;
  const localSeatIdx = remote ? (remote.localSeat ?? 1) - 1 : 0;

  const getSeatName = useCallback(
    (seatIdx: number): string => {
      if (remote) {
        if (seatIdx === localSeatIdx) return `YOU (P${seatIdx + 1})`;
        const entry = remote.seats.find((s) => s.seat === seatIdx + 1);
        if (entry) return `${entry.name}${entry.connected ? "" : " OFF"}`;
        return `BOT P${seatIdx + 1}`;
      }
      if (config.opponent === "friend") return `P${seatIdx + 1}`;
      if (seatIdx === 0) return "YOU (P1)";
      return BOT_NAMES[(seatIdx - 1) % BOT_NAMES.length];
    },
    [remote, localSeatIdx, config.opponent],
  );

  const isSeatOfflineFallback = useMemo(() => {
    if (!remote || remote.role !== "host" || turnSeat <= 0) return false;
    const entry = remote.seats.find((s) => s.seat === turnSeat + 1);
    return !entry || !entry.connected;
  }, [remote, turnSeat]);

  const isAiTurn =
    ((!remote && (config.opponent === "luna" || config.opponent === "ollama") && turnSeat > 0) ||
      isSeatOfflineFallback) &&
    winnerSeat === null;
  const canLocalAct =
    !isAiTurn &&
    winnerSeat === null &&
    (!remote ||
      (remote.status === "connected" && localSeatIdx < effectiveSeats && turnSeat === localSeatIdx));

  const { sendIntent, pushState } = useRemoteGameSync<UnoRedactedForSeat, UnoIntent>({
    gameId: "uno",
    remote,
    getSnapshot: () =>
      buildUnoSnapshotForSeat(2, {
        seatCount: effectiveSeats,
        hands,
        deckCount: deck.length,
        topCard,
        discardPile,
        activeColor,
        turnSeat,
        winnerSeat,
        direction,
        playSeq,
        lastPlayBy,
        skippedSeat,
        seatActions,
        oppAction,
        actionLog,
        callout,
      }),
    getSnapshotForSeat: (targetSeat) =>
      buildUnoSnapshotForSeat(targetSeat, {
        seatCount: effectiveSeats,
        hands,
        deckCount: deck.length,
        topCard,
        discardPile,
        activeColor,
        turnSeat,
        winnerSeat,
        direction,
        playSeq,
        lastPlayBy,
        skippedSeat,
        seatActions,
        oppAction,
        actionLog,
        callout,
      }),
    getHostCheckpoint: () => ({
      seatCount: effectiveSeats,
      deck,
      discardPile,
      hands,
      topCard,
      activeColor,
      turnSeat,
      direction,
      winnerSeat,
      playSeq,
      lastPlayBy,
      lastDrawnId,
      skippedSeat,
      seatActions,
      actionLog,
      oppAction,
      callout,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        seatCount: 2 | 3 | 4;
        deck: UnoCard[];
        discardPile: UnoCard[];
        hands: UnoCard[][];
        topCard: UnoCard;
        activeColor: UnoColor;
        turnSeat: number;
        direction: 1 | -1;
        winnerSeat: number | null;
        playSeq: number;
        lastPlayBy: number;
        lastDrawnId: number | null;
        skippedSeat: number | null;
        seatActions: Record<number, string>;
        actionLog: string[];
        oppAction: string;
        callout: { id: number; text: string; color: string } | null;
      };
      setSeatCount(cp.seatCount);
      setDeck(cp.deck);
      setDiscardPile(cp.discardPile);
      setHands(cp.hands);
      setTopCard(cp.topCard);
      setActiveColor(cp.activeColor);
      setTurnSeat(cp.turnSeat);
      setDirection(cp.direction);
      setWinnerSeat(cp.winnerSeat);
      setPlaySeq(cp.playSeq);
      setLastPlayBy(cp.lastPlayBy);
      setLastDrawnId(cp.lastDrawnId);
      setSkippedSeat(cp.skippedSeat);
      setSeatActions(cp.seatActions);
      setActionLog(cp.actionLog);
      setOppAction(cp.oppAction);
      setCallout(cp.callout);
    },
    applySnapshot: (snap) => {
      setSeatCount(snap.seatCount);
      setHands(
        Array.from({ length: snap.seatCount }, (_, i) => (i === localSeatIdx ? snap.myHand : [])),
      );
      setGuestSeatCounts(snap.seatCounts);
      setSeatActions(snap.seatActions);
      setSkippedSeat(snap.skippedSeat);
      setGuestDeckCount(snap.deckCount);
      setTopCard(snap.topCard);
      setGuestRecentDiscards(snap.recentDiscards);
      setActiveColor(snap.activeColor);
      setTurnSeat(snap.turn - 1);
      setWinnerSeat(snap.winner === null ? null : snap.winner - 1);
      setDirection(snap.reversed ? -1 : 1);
      setPlaySeq(snap.playSeq);
      setLastPlayBy(snap.lastPlayBy);
      setOppAction(snap.oppAction);
      setActionLog(snap.actionLog);
      setCallout(snap.callout);
      setPendingWild(null);
      if (snap.myHand.length !== 2 || snap.turn - 1 !== localSeatIdx) {
        setUnoCalled(false);
      }
      sfx.cardFlip();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winner - 1 === localSeatIdx;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose", winnerSeat: snap.winner });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  const appendLog = useCallback((entry: string, existing?: string[]) => {
    const base = existing ?? [];
    return [entry, ...base].slice(0, 4);
  }, []);

  const scheduleChoreographyPause = useCallback((ms: number) => {
    setBeatBusy(true);
    if (beatTimerRef.current) clearTimeout(beatTimerRef.current);
    beatTimerRef.current = setTimeout(() => {
      setBeatBusy(false);
    }, ms);
  }, []);

  useEffect(() => {
    if (winnerSeat !== null) {
      onStatusChange(`${getSeatName(winnerSeat)} WINS LAST CARD!`);
    } else {
      const colorName = UNO_COLOR_STYLE[activeColor].name;
      onStatusChange(
        `${getSeatName(turnSeat)} TURN · ACTIVE COLOR: ${colorName}${isAiTurn && beatBusy ? " · PAUSING..." : ""}`,
      );
    }
  }, [winnerSeat, turnSeat, activeColor, beatBusy, isAiTurn, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback(
    (nextCount: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || playSeq > 0) return;
      if (beatTimerRef.current) clearTimeout(beatTimerRef.current);
      const fresh = createDeal(nextCount);
      setSeatCount(nextCount);
      setDeck(fresh.deck);
      setDiscardPile(fresh.discard);
      setHands(fresh.hands);
      setTopCard(fresh.top);
      setActiveColor(fresh.color);
      setTurnSeat(0);
      setDirection(1);
      setWinnerSeat(null);
      setPendingWild(null);
      setUnoCalled(false);
      setSkippedSeat(null);
      setBeatBusy(false);
      setSeatActions({});
      setActionLog([]);
      setCallout(null);
      sfx.click();
      if (remote?.role === "host") {
        pushState((targetSeat) =>
          buildUnoSnapshotForSeat(targetSeat, {
            seatCount: nextCount,
            hands: fresh.hands,
            deckCount: fresh.deck.length,
            topCard: fresh.top,
            discardPile: fresh.discard,
            activeColor: fresh.color,
            turnSeat: 0,
            winnerSeat: null,
            direction: 1,
            playSeq: 0,
            lastPlayBy: 0,
            skippedSeat: null,
            seatActions: {},
            oppAction: "",
            actionLog: [],
            callout: null,
          }),
        );
      }
    },
    [remote, playSeq, pushState],
  );

  const drawFromDeck = useCallback(
    (
      count: number,
      currentDeck: UnoCard[],
      currentDiscard: UnoCard[],
    ): { drawn: UnoCard[]; rest: UnoCard[]; nextDiscard: UnoCard[] } => {
      const pool = [...currentDeck];
      let nextDiscard = [...currentDiscard];
      if (pool.length < count && nextDiscard.length > 1) {
        const recycled = refillStockFromDiscard(nextDiscard, getMatchRng("uno"));
        pool.push(...recycled.stock);
        nextDiscard = recycled.keptTop;
      }
      if (pool.length < count) {
        pool.push(...buildDeck(getMatchRng("uno")));
      }
      const drawn = pool.splice(0, count);
      return { drawn, rest: pool, nextDiscard };
    },
    [],
  );

  const playHostCard = useCallback(
    (card: UnoCard, chosenWildColor?: UnoColor, remoteUnoCalled?: boolean) => {
      if (winnerSeat !== null || !canPlay(card, topCard, activeColor)) return;

      const curSeat = turnSeat;
      const curHand = hands[curSeat] ?? [];
      let nextCur = curHand.filter((c) => c.id !== card.id);
      let nextDeck = [...deck];
      let nextDiscard = [...discardPile, card];
      const nextHands = hands.map((h, i) => (i === curSeat ? nextCur : [...h]));

      const actor = getSeatName(curSeat);
      let forgotUno = false;
      const unoWasCalled = remote && curSeat > 0 ? Boolean(remoteUnoCalled) : unoCalled;

      if (curHand.length === 2) {
        const isHuman = curSeat === 0 || config.opponent === "friend" || Boolean(remote);
        const aiForgetChance =
          config.difficulty === "casual" ? 0.32 : config.difficulty === "tactical" ? 0.14 : 0.05;
        const missedUno = isHuman ? !unoWasCalled : getMatchRng("uno")() < aiForgetChance;
        if (missedUno) {
          forgotUno = true;
          const pen = drawFromDeck(2, nextDeck, nextDiscard);
          nextCur = [...nextCur, ...pen.drawn];
          nextHands[curSeat] = nextCur;
          nextDeck = pen.rest;
          nextDiscard = pen.nextDiscard;
          onCommentary(`${actor} forgot to call UNO! +2 penalty cards.`);
        }
      }
      setUnoCalled(false);

      const nextColor: UnoColor = card.color === "W" ? (chosenWildColor ?? "R") : card.color;
      const nextSeq = playSeq + 1;
      const label = formatUnoLabel(card, nextColor);

      let nextDir = direction;
      if (card.kind === "REV") {
        nextDir = (direction === 1 ? -1 : 1) as 1 | -1;
        setDirection(nextDir);
      }

      const stepIndex = (from: number, steps: number, dir: 1 | -1) =>
        (from + steps * dir + effectiveSeats * 4) % effectiveSeats;

      let nextSeatIdx = stepIndex(curSeat, 1, nextDir);
      let nextSkipped: number | null = null;
      let nextCallout: { id: number; text: string; color: string } | null = null;
      let logEntry = `${actor} PLAYED ${label}`;

      if (card.kind === "+2" || card.kind === "W+4") {
        const penalty = card.kind === "W+4" ? 4 : 2;
        const victim = stepIndex(curSeat, 1, nextDir);
        const penDraw = drawFromDeck(penalty, nextDeck, nextDiscard);
        nextHands[victim] = [...nextHands[victim], ...penDraw.drawn];
        nextDeck = penDraw.rest;
        nextDiscard = penDraw.nextDiscard;
        nextSkipped = victim;
        nextSeatIdx = stepIndex(curSeat, 2, nextDir);
        sfx.explosion();
        emitAsciiFx("capture", { label: `+${penalty}!` });
        logEntry = `${actor} PLAYED ${label} → ${getSeatName(victim)} +${penalty} & SKIPPED`;
        nextCallout = {
          id: nextCalloutId(),
          text: `${actor} DROPPED ${card.kind} · ${getSeatName(victim)} +${penalty} CARDS & SKIPPED!`,
          color: card.kind === "W+4" ? "#f43f5e" : "#facc15",
        };
      } else if (card.kind === "SKIP" || (card.kind === "REV" && effectiveSeats === 2)) {
        const victim = stepIndex(curSeat, 1, nextDir);
        nextSkipped = victim;
        nextSeatIdx = stepIndex(curSeat, 2, nextDir);
        sfx.capture();
        logEntry =
          card.kind === "REV"
            ? `${actor} PLAYED ⇄ REV → ${getSeatName(victim)} SKIPPED`
            : `${actor} PLAYED ⊘ SKIP → ${getSeatName(victim)} SKIPPED`;
        nextCallout = {
          id: nextCalloutId(),
          text: `${getSeatName(victim)} TURN SKIPPED!`,
          color: UNO_COLOR_STYLE[nextColor].hex,
        };
      } else if (card.kind === "REV") {
        sfx.capture();
        logEntry = `${actor} REVERSED RING (${nextDir === 1 ? "↻ CW" : "↺ CCW"})`;
        nextCallout = {
          id: nextCalloutId(),
          text: `${actor} FLIPPED DIRECTION → ${nextDir === 1 ? "CLOCKWISE ↻" : "COUNTER-CW ↺"}`,
          color: UNO_COLOR_STYLE[nextColor].hex,
        };
      } else {
        sfx.cardSlap();
        if (forgotUno) {
          logEntry = `${actor} PLAYED ${label} (FORGOT UNO! +2)`;
          nextCallout = {
            id: nextCalloutId(),
            text: `${actor} FORGOT UNO! +2 PENALTY`,
            color: "#f43f5e",
          };
        } else if (nextCur.length === 1) {
          logEntry = `${actor} CALLED UNO! (1 LEFT)`;
          nextCallout = { id: nextCalloutId(), text: `${actor} CALLED UNO!`, color: "#facc15" };
        }
      }

      const nextLog = appendLog(logEntry, actionLog);
      const actionTag = `PLAYED ${label}`;
      setHands(nextHands);
      setDeck(nextDeck);
      setDiscardPile(nextDiscard);
      setTopCard(card);
      setActiveColor(nextColor);
      setPendingWild(null);
      setPlaySeq(nextSeq);
      setLastPlayBy(curSeat);
      setLastDrawnId(null);
      setSkippedSeat(nextSkipped);
      setCallout(nextCallout);
      setActionLog(nextLog);
      const nextSeatActions = { ...seatActions, [curSeat]: actionTag };
      const nextOppAction = curSeat > 0 || remote ? `${actor} ${actionTag}` : oppAction;
      setSeatActions(nextSeatActions);
      if (curSeat > 0 || remote) setOppAction(nextOppAction);

      if (nextCur.length === 0) {
        setWinnerSeat(curSeat);
        pushState((targetSeat) =>
          buildUnoSnapshotForSeat(targetSeat, {
            seatCount: effectiveSeats,
            hands: nextHands,
            deckCount: nextDeck.length,
            topCard: card,
            discardPile: nextDiscard,
            activeColor: nextColor,
            turnSeat: curSeat,
            winnerSeat: curSeat,
            direction: nextDir,
            playSeq: nextSeq,
            lastPlayBy: curSeat,
            skippedSeat: nextSkipped,
            seatActions: nextSeatActions,
            oppAction: nextOppAction,
            actionLog: nextLog,
            callout: nextCallout,
          }),
        );
        const localWon = remote ? curSeat === localSeatIdx : curSeat === 0 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose", winnerSeat: (curSeat + 1) as SeatNumber });
        return;
      }

      setTurnSeat(nextSeatIdx);
      if (config.opponent === "friend" && !remote && nextSeatIdx !== curSeat) {
        setCurtainOpen(false);
      }

      // Pause briefly after AI actions / chained skips so player clearly reads what happened
      if (!remote && config.opponent !== "friend" && (curSeat > 0 || nextSeatIdx > 0)) {
        const beatMs = card.kind === "W+4" || card.kind === "+2" ? 1250 : card.kind === "SKIP" || card.kind === "REV" ? 1050 : 720;
        scheduleChoreographyPause(beatMs);
      }

      pushState((targetSeat) =>
        buildUnoSnapshotForSeat(targetSeat, {
          seatCount: effectiveSeats,
          hands: nextHands,
          deckCount: nextDeck.length,
          topCard: card,
          discardPile: nextDiscard,
          activeColor: nextColor,
          turnSeat: nextSeatIdx,
          winnerSeat: null,
          direction: nextDir,
          playSeq: nextSeq,
          lastPlayBy: curSeat,
          skippedSeat: nextSkipped,
          seatActions: nextSeatActions,
          oppAction: nextOppAction,
          actionLog: nextLog,
          callout: nextCallout,
        }),
      );
    },
    [
      winnerSeat,
      topCard,
      activeColor,
      turnSeat,
      hands,
      deck,
      discardPile,
      getSeatName,
      remote,
      unoCalled,
      config.opponent,
      config.difficulty,
      playSeq,
      direction,
      effectiveSeats,
      actionLog,
      appendLog,
      drawFromDeck,
      onCommentary,
      localSeatIdx,
      onMatchEnd,
      scheduleChoreographyPause,
      seatActions,
      oppAction,
      pushState,
    ],
  );

  const handleHostDraw = useCallback(() => {
    if (winnerSeat !== null) return;
    const curSeat = turnSeat;
    const actor = getSeatName(curSeat);
    const { drawn, rest, nextDiscard } = drawFromDeck(1, deck, discardPile);
    const drawnCard = drawn[0];
    const nextHands = hands.map((h, i) => (i === curSeat ? [...h, ...drawn] : h));
    const nextSeatIdx = (curSeat + direction + effectiveSeats * 4) % effectiveSeats;

    setDeck(rest);
    setDiscardPile(nextDiscard);
    setHands(nextHands);
    setPendingWild(null);
    setUnoCalled(false);
    setSkippedSeat(null);
    setLastDrawnId(drawnCard?.id ?? null);
    sfx.cardFlip();

    const drawCallout = {
      id: nextCalloutId(),
      text: `${actor} DREW 1 CARD`,
      color: SEAT_ACCENTS[curSeat % 4],
    };
    setCallout(drawCallout);
    const nextLog = appendLog(`${actor} DREW 1 CARD FROM DECK`, actionLog);
    const nextSeatActions = { ...seatActions, [curSeat]: "DREW 1 CARD" };
    const nextOppAction = curSeat > 0 || remote ? `${actor} DREW FROM DECK` : oppAction;
    setActionLog(nextLog);
    setSeatActions(nextSeatActions);
    if (curSeat > 0 || remote) setOppAction(nextOppAction);

    setTurnSeat(nextSeatIdx);
    if (config.opponent === "friend" && !remote && nextSeatIdx !== curSeat) {
      setCurtainOpen(false);
    }

    if (!remote && config.opponent !== "friend" && curSeat > 0) {
      scheduleChoreographyPause(720);
    }

    pushState((targetSeat) =>
      buildUnoSnapshotForSeat(targetSeat, {
        seatCount: effectiveSeats,
        hands: nextHands,
        deckCount: rest.length,
        topCard,
        discardPile: nextDiscard,
        activeColor,
        turnSeat: nextSeatIdx,
        winnerSeat: null,
        direction,
        playSeq,
        lastPlayBy,
        skippedSeat: null,
        seatActions: nextSeatActions,
        oppAction: nextOppAction,
        actionLog: nextLog,
        callout: drawCallout,
      }),
    );
  }, [
    winnerSeat,
    turnSeat,
    getSeatName,
    drawFromDeck,
    deck,
    discardPile,
    hands,
    direction,
    effectiveSeats,
    appendLog,
    actionLog,
    remote,
    config.opponent,
    scheduleChoreographyPause,
    topCard,
    activeColor,
    playSeq,
    lastPlayBy,
    seatActions,
    oppAction,
    pushState,
  ]);

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      const seatIdx = fromSeat - 1;
      if (turnSeat !== seatIdx || winnerSeat !== null) return;
      if (act.type === "DRAW") {
        handleHostDraw();
      } else if (act.type === "PLAY") {
        const card = (hands[seatIdx] ?? []).find((c) => c.id === act.cardId);
        if (card) playHostCard(card, act.wildColor, act.unoCalled);
      }
    };
  }, [turnSeat, winnerSeat, hands, handleHostDraw, playHostCard]);

  const playCard = useCallback(
    (card: UnoCard, chosenWildColor?: UnoColor) => {
      if (!canLocalAct) return;
      if (remote && remote.role === "guest") {
        sendIntent({ type: "PLAY", cardId: card.id, wildColor: chosenWildColor, unoCalled });
        setPendingWild(null);
        setUnoCalled(false);
        return;
      }
      playHostCard(card, chosenWildColor);
    },
    [canLocalAct, remote, unoCalled, sendIntent, playHostCard],
  );

  const handleDraw = useCallback(() => {
    if (!canLocalAct) return;
    if (remote && remote.role === "guest") {
      sendIntent({ type: "DRAW" });
      setPendingWild(null);
      return;
    }
    handleHostDraw();
  }, [canLocalAct, remote, sendIntent, handleHostDraw]);

  useEffect(() => {
    if (!isAiTurn || beatBusy) return;
    const aiHand = hands[turnSeat] ?? [];
    const t = setTimeout(() => {
      const playable = aiHand.filter((c) => canPlay(c, topCard, activeColor));
      if (playable.length === 0) {
        handleHostDraw();
        getOpponentComment(config, "UNO", "Drawing a card.", "setback").then(onCommentary);
        return;
      }
      const sorted = [...playable].sort((a, b) => {
        if (config.difficulty === "casual") return getMatchRng("uno")() - 0.5;
        const score = (c: UnoCard) =>
          c.kind === "W+4" ? 5 : c.kind === "+2" ? 4 : c.kind === "SKIP" || c.kind === "REV" ? 3 : c.color === "W" ? 1 : 2;
        return score(b) - score(a);
      });
      const pick = sorted[0];
      const counts: Record<UnoColor, number> = { R: 0, G: 0, B: 0, Y: 0 };
      aiHand.forEach((c) => {
        if (c.color !== "W") counts[c.color]++;
      });
      const bestColor = (Object.keys(counts) as UnoColor[]).sort((a, b) => counts[b] - counts[a])[0];
      playHostCard(pick, bestColor);
      getOpponentComment(
        config,
        "UNO",
        `Played ${pick.kind} (${UNO_COLOR_STYLE[pick.color === "W" ? bestColor : pick.color].name}).`,
        pick.kind === "W+4" || pick.kind === "+2" ? "big_play" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, beatBusy, hands, turnSeat, topCard, activeColor, config, playHostCard, handleHostDraw, onCommentary]);

  const isGuestView = remote?.role === "guest";
  const viewedSeat = remote ? localSeatIdx : config.opponent === "friend" ? turnSeat : 0;

  const opponentsList: TableOpponentSeat[] | undefined = useMemo(() => {
    if (effectiveSeats <= 2) return undefined;
    const list: TableOpponentSeat[] = [];
    for (let offset = 1; offset < effectiveSeats; offset++) {
      const idx = (viewedSeat + offset) % effectiveSeats;
      const count = isGuestView ? (guestSeatCounts[idx] ?? 0) : (hands[idx] ?? []).length;
      const seatEntry = remote?.seats.find((s) => s.seat === idx + 1);
      list.push({
        id: `seat-${idx}`,
        label: getSeatName(idx),
        count,
        isTurn: turnSeat === idx && winnerSeat === null,
        action: seatActions[idx],
        uno: count === 1,
        skipped: skippedSeat === idx,
        disconnected: Boolean(remote && seatEntry && !seatEntry.connected),
        accentColor: SEAT_ACCENTS[idx % 4],
      });
    }
    return list;
  }, [
    effectiveSeats,
    viewedSeat,
    isGuestView,
    guestSeatCounts,
    hands,
    remote,
    turnSeat,
    winnerSeat,
    seatActions,
    skippedSeat,
    getSeatName,
  ]);

  if (config.opponent === "friend" && !remote && !curtainOpen && winnerSeat === null) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = hands[viewedSeat] ?? [];
  const oppSeat2P = viewedSeat === 0 ? 1 : 0;
  const oppCount2P = isGuestView ? (guestSeatCounts[oppSeat2P] ?? 0) : (hands[oppSeat2P] ?? []).length;
  const visibleDeckCount = isGuestView ? guestDeckCount : deck.length;
  const recentDiscards = isGuestView
    ? guestRecentDiscards
    : discardPile.slice(Math.max(0, discardPile.length - 4), Math.max(0, discardPile.length - 1));

  const cardAnim =
    playSeq === 0
      ? ""
      : lastPlayBy === viewedSeat
        ? "animate-card-play-up"
        : "animate-card-play-down";

  return (
    <CardTableDesk
      accentColor={UNO_COLOR_STYLE[activeColor].hex}
      cardBackVariant="uno"
      directionBadge={effectiveSeats >= 3 ? (direction === 1 ? "CW" : "CCW") : undefined}
      actionLog={actionLog}
      opponents={opponentsList}
      opponentLabel={getSeatName(oppSeat2P)}
      opponentCount={oppCount2P}
      opponentTurn={turnSeat === oppSeat2P && winnerSeat === null}
      opponentAction={oppAction}
      opponentUno={oppCount2P === 1}
      opponentSkipped={skippedSeat === oppSeat2P}
      playerLabel={remote ? `YOUR HAND (P${localSeatIdx + 1})` : config.opponent === "friend" ? `PLAYER ${viewedSeat + 1} HAND` : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turnSeat === viewedSeat && winnerSeat === null}
      playerSkipped={skippedSeat === viewedSeat}
      tableTag={`${effectiveSeats}P LAST CARD · ${visibleDeckCount} IN DECK`}
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-3 py-1 w-full">
          {(!remote || remote.role === "host") && playSeq === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
              <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => changeSeatCount(n)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    seatCount === n
                      ? "border-[#facc15] text-[#facc15] font-bold bg-[#facc15]/10"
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

          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-8">
            <button
              type="button"
              disabled={!canLocalAct}
              onClick={handleDraw}
              className="flex flex-col items-center gap-1 hover:-translate-y-1 transition-transform duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97]"
            >
              <UnoCardView color="W" kind="0" faceDown size="lg" />
              <span className="text-[10px] font-bold text-[#a3a3a3] tabular-nums">
                +DRAW ({visibleDeckCount})
              </span>
            </button>

            <div className="flex items-center gap-2">
              {recentDiscards.length > 0 && (
                <div className="hidden sm:flex items-center -space-x-8 opacity-45 scale-90">
                  {recentDiscards.map((rc) => (
                    <UnoCardView key={rc.id} color={rc.color} kind={rc.kind} size="md" />
                  ))}
                </div>
              )}

              <div className="flex flex-col items-center gap-1">
                <UnoCardView
                  key={playSeq}
                  color={topCard.color}
                  kind={topCard.kind}
                  resolvedColor={activeColor}
                  size="lg"
                  animClass={cardAnim}
                />
                <span
                  className="text-[10px] font-bold tracking-widest"
                  style={{ color: UNO_COLOR_STYLE[activeColor].hex }}
                >
                  ACTIVE: {UNO_COLOR_STYLE[activeColor].name}
                </span>
              </div>
            </div>
          </div>
        </div>
      }
      controls={
        <>
          {pendingWild && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 border border-[#2e2e2e] bg-[#070707] p-2.5 sm:p-3 max-w-full animate-card-draw">
              <span className="text-xs text-[#e5e5e5] w-full sm:w-auto text-center sm:mr-2">
                CHOOSE WILD COLOR:
              </span>
              {(["R", "G", "B", "Y"] as const).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => playCard(pendingWild, col)}
                  className="px-3 py-1.5 text-xs font-bold border cursor-pointer active:scale-[0.97] transition-transform"
                  style={{ borderColor: UNO_COLOR_STYLE[col].hex, color: UNO_COLOR_STYLE[col].hex }}
                >
                  {UNO_COLOR_STYLE[col].name}
                </button>
              ))}
            </div>
          )}

          {activeHand.length === 2 && canLocalAct && (
            <button
              type="button"
              onClick={() => {
                sfx.capture();
                setUnoCalled(true);
              }}
              className={`px-4 py-1.5 text-xs font-bold border cursor-pointer ${
                unoCalled
                  ? "border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80]"
                  : "border-[#facc15] text-[#facc15]"
              }`}
            >
              {unoCalled ? "[ LAST CARD! CALLED ✓ ]" : "[ ! CALL LAST CARD! ]"}
            </button>
          )}
        </>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2 max-w-4xl">
          {activeHand.map((card, idx) => {
            const playable = canLocalAct && canPlay(card, topCard, activeColor);
            const isWildPicking = pendingWild?.id === card.id;
            return (
              <button
                key={card.id}
                type="button"
                disabled={!playable}
                onClick={() => {
                  if (!playable) return;
                  if (card.color === "W") setPendingWild(card);
                  else playCard(card);
                }}
                className={`transition-transform duration-150 ${
                  playable
                    ? isWildPicking
                      ? "-translate-y-2.5 cursor-pointer"
                      : "cursor-pointer hover:-translate-y-2 active:scale-[0.97]"
                    : "cursor-not-allowed"
                }`}
              >
                <UnoCardView
                  color={card.color}
                  kind={card.kind}
                  selected={isWildPicking}
                  dimmed={!playable}
                  size="md"
                  animClass={
                    card.id === lastDrawnId
                      ? "animate-card-draw-arc"
                      : playSeq === 0
                        ? "animate-card-deal"
                        : ""
                  }
                  animDelayMs={playSeq === 0 ? idx * 45 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
