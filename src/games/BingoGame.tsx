"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatchConfig, RemoteSession, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const LETTERS = ["B", "I", "N", "G", "O"];
const ORDERED_BOARD = Array.from({ length: 25 }, (_, i) => i + 1);
const SEAT_COLORS = ["#facc15", "#38bdf8", "#34d399", "#fb7185"] as const;

export type BingoPlayerCount = 2 | 3 | 4;

interface BingoSnapshot {
  myCard: number[];
  oppCard: number[] | null;
  revealedCards: Record<number, number[]> | null;
  isSpectatorView: boolean;
  p1LinesCount: number;
  p2LinesCount: number;
  linesCounts: number[];
  playerCount: BingoPlayerCount;
  calledList: number[];
  turn: number;
  winner: number | "DRAW" | null;
  winners: number[];
}

type BingoIntent =
  | { type: "CALL_NUMBER"; num: number }
  | { type: "SHUFFLE_OWN" };

function cardsEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Generates an independent random 5x5 card (numbers 1..25) for a given seat.
 * Uses per-seat/nonce salt when seeded and avoids colliding with any sibling card.
 */
export function createBingoCard(
  seatIndex: number,
  shuffleNonce = 0,
  avoidCards: number[][] = [],
): number[] {
  for (let attempt = 0; attempt < 16; attempt++) {
    const nums = Array.from({ length: 25 }, (_, i) => i + 1);
    const rng = getMatchRng(`bingo:seat-${seatIndex}:n-${shuffleNonce}:a-${attempt}`);
    const card = shuffleInPlace(nums, rng);
    if (!avoidCards.some((other) => cardsEqual(other, card))) {
      return card;
    }
  }
  const nums = Array.from({ length: 25 }, (_, i) => i + 1);
  return shuffleInPlace(nums, Math.random);
}

/**
 * Deals `count` guaranteed-distinct random 5x5 Bingo cards.
 */
export function dealDistinctBingoCards(count = 4, nonce = 0): number[][] {
  const dealt: number[][] = [];
  for (let i = 0; i < count; i++) {
    dealt.push(createBingoCard(i + 1, nonce, dealt));
  }
  return dealt;
}

function countCompletedLines(card: number[], called: Set<number>): { count: number; litCells: Set<number> } {
  const litCells = new Set<number>();
  let count = 0;

  // Rows
  for (let r = 0; r < 5; r++) {
    const idxs = [r * 5, r * 5 + 1, r * 5 + 2, r * 5 + 3, r * 5 + 4];
    if (idxs.every((i) => called.has(card[i]))) {
      count++;
      idxs.forEach((i) => litCells.add(i));
    }
  }
  // Cols
  for (let c = 0; c < 5; c++) {
    const idxs = [c, c + 5, c + 10, c + 15, c + 20];
    if (idxs.every((i) => called.has(card[i]))) {
      count++;
      idxs.forEach((i) => litCells.add(i));
    }
  }
  // Diagonals
  const d1 = [0, 6, 12, 18, 24];
  if (d1.every((i) => called.has(card[i]))) {
    count++;
    d1.forEach((i) => litCells.add(i));
  }
  const d2 = [4, 8, 12, 16, 20];
  if (d2.every((i) => called.has(card[i]))) {
    count++;
    d2.forEach((i) => litCells.add(i));
  }
  return { count, litCells };
}

function pickAiNumber(aiCard: number[], called: Set<number>, smart: boolean): number {
  const open = aiCard.filter((n) => !called.has(n));
  if (open.length === 0) return -1;
  if (!smart) {
    return open[Math.floor(Math.random() * open.length)];
  }
  let bestNum = open[0];
  let bestScore = -1;
  for (let i = 0; i < 25; i++) {
    const n = aiCard[i];
    if (called.has(n)) continue;
    const r = Math.floor(i / 5);
    const c = i % 5;
    let score = 0;
    for (let k = 0; k < 5; k++) {
      if (called.has(aiCard[r * 5 + k])) score += 2;
      if (called.has(aiCard[k * 5 + c])) score += 2;
    }
    if (r === c) score += 1;
    if (r + c === 4) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestNum = n;
    }
  }
  return bestNum;
}

function normalizePlayerCount(n?: number): BingoPlayerCount {
  if (n === 3) return 3;
  if (n === 4) return 4;
  return 2;
}

function toSeat(n: number): SeatNumber {
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 4) return 4;
  return 1;
}

export function buildBingoSnapshotForSeat(
  seat: SeatNumber | "spectator",
  src: {
    p1Card?: number[];
    p2Card?: number[];
    cards?: number[][];
    playerCount?: number;
    calledList: number[];
    turn: number;
    winner: number | "DRAW" | null;
    winners?: number[];
  },
): BingoSnapshot {
  const allCards =
    src.cards && src.cards.length >= 2
      ? src.cards
      : [src.p1Card ?? ORDERED_BOARD, src.p2Card ?? ORDERED_BOARD];
  const playerCount = normalizePlayerCount(src.playerCount ?? allCards.length);
  const activeCards = allCards.slice(0, playerCount);
  const cSet = new Set(src.calledList);
  const linesCounts = activeCards.map((card) => countCompletedLines(card, cSet).count);
  const p1Count = linesCounts[0] ?? 0;
  const p2Count = linesCounts[1] ?? 0;
  const revealAll = src.winner !== null;
  const winners =
    src.winners ??
    (typeof src.winner === "number" ? [src.winner] : []);

  const revealedCards: Record<number, number[]> | null = revealAll
    ? Object.fromEntries(activeCards.map((card, i) => [i + 1, card]))
    : null;

  if (seat === "spectator" || seat > playerCount) {
    return {
      myCard: revealAll ? activeCards[0] : ORDERED_BOARD,
      oppCard: revealAll ? (activeCards[1] ?? null) : null,
      revealedCards,
      isSpectatorView: true,
      p1LinesCount: p1Count,
      p2LinesCount: p2Count,
      linesCounts,
      playerCount,
      calledList: src.calledList,
      turn: src.turn,
      winner: src.winner,
      winners,
    };
  }

  const seatIdx = Math.max(0, seat - 1);
  const legacyOppIdx = seat === 2 ? 0 : 1;

  return {
    myCard: activeCards[seatIdx] ?? ORDERED_BOARD,
    oppCard: revealAll ? (activeCards[legacyOppIdx] ?? null) : null,
    revealedCards,
    isSpectatorView: false,
    p1LinesCount: p1Count,
    p2LinesCount: p2Count,
    linesCounts,
    playerCount,
    calledList: src.calledList,
    turn: src.turn,
    winner: src.winner,
    winners,
  };
}

export function BingoGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
  remote,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number; winnerSeat?: SeatNumber | "DRAW" }) => void;
  onScoreChange?: (score: number | null) => void;
  remote?: RemoteSession;
}) {
  const initialCount: BingoPlayerCount = remote
    ? normalizePlayerCount(remote.maxSeats || 2)
    : 4;

  const [playerCount, setPlayerCount] = useState<BingoPlayerCount>(initialCount);
  const [cards, setCards] = useState<number[][]>(() => dealDistinctBingoCards(4, 0));
  const [calledList, setCalledList] = useState<number[]>([]);
  const [turn, setTurn] = useState<number>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [awaitingPass, setAwaitingPass] = useState(false);
  const [winner, setWinner] = useState<number | "DRAW" | null>(null);
  const [winners, setWinners] = useState<number[]>([]);
  const [remoteView, setRemoteView] = useState<BingoSnapshot | null>(null);

  const shuffleNonceRef = useRef(1);
  const prevLinesTotalRef = useRef<{ total: number; called: number }>({ total: 0, called: 0 });
  const reportedEndRef = useRef<number | "DRAW" | null>(null);
  const guestHandlerRef = useRef<(action: BingoIntent, fromSeat: SeatNumber) => void>(() => {});
  const onCommentaryRef = useRef(onCommentary);
  const hostStateRef = useRef<{
    cards: number[][];
    playerCount: BingoPlayerCount;
    calledList: number[];
    turn: number;
    winner: number | "DRAW" | null;
    winners: number[];
  }>({ cards, playerCount, calledList, turn, winner, winners });

  useEffect(() => {
    onCommentaryRef.current = onCommentary;
    hostStateRef.current = { cards, playerCount, calledList, turn, winner, winners };
  });

  const buildSnapshotForSeat = useCallback(
    (
      seat: SeatNumber | "spectator",
      nextCards: number[][] = cards,
      nextCount: BingoPlayerCount = playerCount,
      list: number[] = calledList,
      nextTurn: number = turn,
      nextWinner: number | "DRAW" | null = winner,
      nextWinners: number[] = winners,
    ): BingoSnapshot =>
      buildBingoSnapshotForSeat(seat, {
        cards: nextCards,
        playerCount: nextCount,
        calledList: list,
        turn: nextTurn,
        winner: nextWinner,
        winners: nextWinners,
      }),
    [cards, playerCount, calledList, turn, winner, winners],
  );

  const getSnapshot = useCallback(() => buildSnapshotForSeat(1), [buildSnapshotForSeat]);

  const remoteLocalSeat = remote?.localSeat ?? 1;

  const applySnapshot = useCallback(
    (snap: BingoSnapshot) => {
      setRemoteView(snap);
      const prev = prevLinesTotalRef.current;
      const totalLines = snap.linesCounts.reduce((acc, n) => acc + n, 0);
      if (totalLines > prev.total) {
        sfx.capture();
        emitAsciiFx("capture");
      } else if (snap.calledList.length > prev.called && snap.winner === null) {
        sfx.click();
      }
      prevLinesTotalRef.current = {
        total: totalLines,
        called: snap.calledList.length,
      };

      const isSpec = snap.isSpectatorView;
      const mySeatIdx = Math.max(0, Math.min(snap.playerCount - 1, remoteLocalSeat - 1));
      const myLinesScore = snap.linesCounts[mySeatIdx] ?? 0;
      onScoreChange?.(Math.min(5, isSpec ? (snap.linesCounts[0] ?? 0) : myLinesScore));

      if (snap.winner !== null && reportedEndRef.current !== snap.winner) {
        reportedEndRef.current = snap.winner;
        if (!isSpec) {
          if (snap.winner === "DRAW") {
            const localTied = snap.winners.includes(remoteLocalSeat);
            if (localTied) {
              emitAsciiFx("win");
              sfx.win();
              onMatchEnd?.({ kind: "draw", score: myLinesScore, winnerSeat: "DRAW" });
            } else {
              sfx.lose();
              onMatchEnd?.({ kind: "lose", score: myLinesScore, winnerSeat: "DRAW" });
            }
          } else if (snap.winner === remoteLocalSeat || snap.winners.includes(remoteLocalSeat)) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "win", score: myLinesScore, winnerSeat: toSeat(snap.winner) });
          } else {
            sfx.lose();
            onMatchEnd?.({ kind: "lose", score: myLinesScore, winnerSeat: toSeat(snap.winner) });
          }
        }
      }
    },
    [onMatchEnd, onScoreChange, remoteLocalSeat],
  );

  const { isRemote, isHost, isSpectator, localSeat, pushState, sendIntent, canActForSeat } = useRemoteGameSync<
    BingoSnapshot,
    BingoIntent
  >({
    gameId: "bingo",
    remote,
    getSnapshot,
    getSnapshotForSeat: (seat) => buildSnapshotForSeat(seat),
    applySnapshot,
    onGuestIntent: (action, fromSeat) => guestHandlerRef.current(action, fromSeat),
    getHostCheckpoint: () => ({
      cards,
      playerCount,
      calledList,
      turn,
      winner,
      winners,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        cards?: number[][];
        p1Card?: number[];
        p2Card?: number[];
        playerCount?: number;
        calledList: number[];
        turn: number;
        winner: number | "DRAW" | null;
        winners?: number[];
      };
      const restoredCards =
        cp.cards && cp.cards.length >= 2
          ? cp.cards
          : [cp.p1Card ?? ORDERED_BOARD, cp.p2Card ?? ORDERED_BOARD, ...dealDistinctBingoCards(2, 99)];
      setCards(restoredCards);
      setPlayerCount(normalizePlayerCount(cp.playerCount));
      setCalledList(cp.calledList);
      setTurn(cp.turn);
      setWinner(cp.winner);
      setWinners(cp.winners ?? []);
      hostStateRef.current = {
        cards: restoredCards,
        playerCount: normalizePlayerCount(cp.playerCount),
        calledList: cp.calledList,
        turn: cp.turn,
        winner: cp.winner,
        winners: cp.winners ?? [],
      };
    },
  });

  const isGuestView = isRemote && !isHost;
  const activeCount: BingoPlayerCount = isGuestView
    ? normalizePlayerCount(remoteView?.playerCount ?? initialCount)
    : playerCount;
  const activeCalledList = useMemo(
    () => (isGuestView ? (remoteView?.calledList ?? []) : calledList),
    [isGuestView, remoteView?.calledList, calledList],
  );
  const activeTurn = isGuestView ? (remoteView?.turn ?? 1) : turn;
  const activeWinner = isGuestView ? (remoteView?.winner ?? null) : winner;
  const activeWinners = useMemo(
    () => (isGuestView ? (remoteView?.winners ?? []) : winners),
    [isGuestView, remoteView?.winners, winners],
  );

  const called = useMemo(() => new Set(activeCalledList), [activeCalledList]);

  const hostLineResults = useMemo(
    () => cards.slice(0, activeCount).map((card) => countCompletedLines(card, called)),
    [cards, activeCount, called],
  );
  const linesCounts = useMemo(
    () =>
      isGuestView
        ? (remoteView?.linesCounts ?? Array.from({ length: activeCount }, () => 0))
        : hostLineResults.map((r) => r.count),
    [isGuestView, remoteView?.linesCounts, hostLineResults, activeCount],
  );

  const isSeatBot = useCallback(
    (seatNum: number): boolean => {
      if (seatNum <= 1) return false;
      if (!isRemote) {
        return config.opponent === "friend" ? false : seatNum > 1;
      }
      const found = remote?.seats.find((s) => s.seat === seatNum);
      return !found?.connected;
    },
    [isRemote, config.opponent, remote],
  );

  const getSeatName = useCallback(
    (seatNum: number): string => {
      if (isRemote) {
        if (!isSpectator && seatNum === localSeat) return "YOU";
        const found = remote?.seats.find((s) => s.seat === seatNum);
        if (found?.connected && found.name) return found.name.slice(0, 10).toUpperCase();
        return `BOT-${seatNum}`;
      }
      if (config.opponent === "friend") return `P${seatNum}`;
      if (seatNum === 1) return "YOU";
      return seatNum === 2 ? "LUNA" : `BOT-${seatNum}`;
    },
    [isRemote, isSpectator, localSeat, remote, config.opponent],
  );

  const isBotTurn =
    (!isRemote && config.opponent !== "friend" && activeTurn > 1 && !activeWinner) ||
    (isRemote && isHost && activeWinner === null && isSeatBot(activeTurn));

  useEffect(() => {
    if (isRemote && !isHost) return;
    onScoreChange?.(Math.min(5, linesCounts[0] ?? 0));
  }, [isRemote, isHost, linesCounts, onScoreChange]);

  useEffect(() => {
    const activeName = getSeatName(activeTurn);
    if (activeWinner === "DRAW") {
      onStatusChange(`MULTI-BINGO TIE (${activeWinners.map((w) => getSeatName(w)).join(" & ")})!`);
    } else if (typeof activeWinner === "number") {
      onStatusChange(`B-I-N-G-O! ${getSeatName(activeWinner)} WINS!`);
    } else if (isRemote) {
      if (isSpectator) {
        onStatusChange(`SPECTATING · ${activeName} PICKING`);
      } else if (activeTurn === localSeat) {
        const myLines = linesCounts[localSeat - 1] ?? 0;
        onStatusChange(`YOUR CHANCE (${Math.min(5, myLines)}/5 LINES) — PICK A NUMBER`);
      } else {
        onStatusChange(`WAITING FOR ${activeName}...`);
      }
    } else if (awaitingPass) {
      const nextSeat = (activeTurn % activeCount) + 1;
      onStatusChange(`CALLED #${activeCalledList[activeCalledList.length - 1]} — PASS TO PLAYER ${nextSeat}`);
    } else if (config.opponent !== "friend") {
      onStatusChange(
        activeTurn === 1
          ? `YOUR CHANCE (${Math.min(5, linesCounts[0] ?? 0)}/5 LINES) — PICK A NUMBER`
          : `${activeName} PICKING NEXT NUMBER...`,
      );
    } else {
      const seatLines = linesCounts[activeTurn - 1] ?? 0;
      onStatusChange(`PLAYER ${activeTurn} CHANCE (${Math.min(5, seatLines)}/5 LINES) — PICK A NUMBER`);
    }
  }, [
    activeWinner,
    activeWinners,
    awaitingPass,
    activeCalledList,
    activeTurn,
    activeCount,
    linesCounts,
    config.opponent,
    onStatusChange,
    isRemote,
    isSpectator,
    localSeat,
    getSeatName,
  ]);

  const executeCallNumber = useCallback(
    (num: number, actingSeat?: number) => {
      if (isRemote && !isHost) {
        if (!isSpectator && activeTurn === localSeat && !activeWinner && !called.has(num)) {
          sendIntent({ type: "CALL_NUMBER", num });
        }
        return;
      }
      // Read live Host state ref so batched rapid/concurrent guest intents never clobber prior commits
      const cur = hostStateRef.current;
      const curCalled = new Set(cur.calledList);
      if (cur.winner || (!isRemote && awaitingPass) || curCalled.has(num)) return;
      if (!Number.isInteger(num) || num < 1 || num > 25) return;
      if (isRemote && actingSeat && actingSeat !== cur.turn) return;

      const nextCalled = new Set(curCalled);
      nextCalled.add(num);
      const nextList = [...cur.calledList, num];

      const prevCounts = cur.cards.slice(0, cur.playerCount).map((card) => countCompletedLines(card, curCalled).count);
      const nextCounts = cur.cards.slice(0, cur.playerCount).map((card) => countCompletedLines(card, nextCalled).count);

      const gainedLine = nextCounts.some((cnt, i) => cnt > (prevCounts[i] ?? 0));
      if (gainedLine) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      const bingoSeats: number[] = [];
      for (let i = 0; i < cur.playerCount; i++) {
        if ((nextCounts[i] ?? 0) >= 5) {
          bingoSeats.push(i + 1);
        }
      }

      if (bingoSeats.length > 0) {
        const resultWinner: number | "DRAW" = bingoSeats.length > 1 ? "DRAW" : bingoSeats[0];
        hostStateRef.current = {
          ...cur,
          calledList: nextList,
          winner: resultWinner,
          winners: bingoSeats,
        };
        setCalledList(nextList);
        setWinner(resultWinner);
        setWinners(bingoSeats);

        if (resultWinner === "DRAW") {
          const localTied = isRemote ? bingoSeats.includes(localSeat) : config.opponent === "friend" || bingoSeats.includes(1);
          if (localTied) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "draw", score: nextCounts[0] ?? 5, winnerSeat: "DRAW" });
          } else {
            sfx.lose();
            onMatchEnd?.({ kind: "lose", score: nextCounts[0] ?? 0, winnerSeat: "DRAW" });
          }
        } else {
          const localWon = isRemote
            ? resultWinner === localSeat
            : config.opponent === "friend" || resultWinner === 1;
          const winSeatNum = toSeat(resultWinner);
          if (localWon) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "win", score: nextCounts[resultWinner - 1] ?? 5, winnerSeat: winSeatNum });
          } else {
            sfx.lose();
            onMatchEnd?.({ kind: "lose", score: nextCounts[0] ?? 0, winnerSeat: winSeatNum });
          }
        }
        if (isRemote && isHost) {
          pushState((seat) =>
            buildSnapshotForSeat(seat, cur.cards, cur.playerCount, nextList, cur.turn, resultWinner, bingoSeats),
          );
        }
        return;
      }

      if (!isRemote && config.opponent === "friend") {
        hostStateRef.current = { ...cur, calledList: nextList };
        setCalledList(nextList);
        setAwaitingPass(true);
      } else {
        const nextTurn = (cur.turn % cur.playerCount) + 1;
        hostStateRef.current = { ...cur, calledList: nextList, turn: nextTurn };
        setCalledList(nextList);
        setTurn(nextTurn);
        if (isRemote && isHost) {
          pushState((seat) => buildSnapshotForSeat(seat, cur.cards, cur.playerCount, nextList, nextTurn, null, []));
        }
      }
    },
    [
      isRemote,
      isHost,
      isSpectator,
      activeTurn,
      localSeat,
      activeWinner,
      called,
      sendIntent,
      awaitingPass,
      onMatchEnd,
      config.opponent,
      pushState,
      buildSnapshotForSeat,
    ],
  );

  const shuffleOwnCard = useCallback(
    (actingSeat: number) => {
      if (isRemote && !isHost) {
        const canGuestShuffle =
          !isSpectator &&
          localSeat === actingSeat &&
          !activeWinner &&
          activeCalledList.length === 0;
        if (canGuestShuffle) {
          sfx.click();
          sendIntent({ type: "SHUFFLE_OWN" });
        }
        return;
      }
      const cur = hostStateRef.current;
      if (cur.winner) return;
      const seatIdx = actingSeat - 1;
      if (seatIdx < 0 || seatIdx >= cur.playerCount) return;
      const canActShuffle = isRemote
        ? cur.calledList.length === 0
        : cur.calledList.length === 0 || (config.opponent === "friend" && cur.calledList.length < cur.turn);
      if (!canActShuffle) return;

      const nonce = shuffleNonceRef.current++;
      const others = cur.cards.filter((_, idx) => idx !== seatIdx);
      const fresh = createBingoCard(actingSeat, nonce, others);
      const nextCards = cur.cards.map((card, idx) => (idx === seatIdx ? fresh : card));
      hostStateRef.current = { ...cur, cards: nextCards };
      setCards(nextCards);
      if (!isRemote || actingSeat === 1) sfx.click();
      if (isRemote && isHost) {
        pushState((seat) =>
          buildSnapshotForSeat(seat, nextCards, cur.playerCount, cur.calledList, cur.turn, cur.winner, cur.winners),
        );
      }
    },
    [
      isRemote,
      isHost,
      isSpectator,
      localSeat,
      activeWinner,
      activeCalledList.length,
      sendIntent,
      config.opponent,
      pushState,
      buildSnapshotForSeat,
    ],
  );

  const handlePlayerCountSelect = useCallback(
    (count: BingoPlayerCount) => {
      if (isRemote || calledList.length > 0 || winner) return;
      sfx.click();
      const nonce = shuffleNonceRef.current++;
      setPlayerCount(count);
      setCards(dealDistinctBingoCards(4, nonce));
      setTurn(1);
    },
    [isRemote, calledList.length, winner],
  );

  useEffect(() => {
    guestHandlerRef.current = (action, fromSeat) => {
      const cur = hostStateRef.current;
      if (!isHost || cur.winner) return;
      if (action.type === "CALL_NUMBER") {
        if (fromSeat === cur.turn && fromSeat >= 2 && fromSeat <= cur.playerCount) {
          executeCallNumber(action.num, fromSeat);
        }
      } else if (action.type === "SHUFFLE_OWN") {
        if (fromSeat >= 2 && fromSeat <= cur.playerCount) {
          shuffleOwnCard(fromSeat);
        }
      }
    };
  }, [isHost, executeCallNumber, shuffleOwnCard]);

  useEffect(() => {
    if (!isBotTurn) return;
    const botCard = cards[activeTurn - 1];
    if (!botCard) return;
    const t = setTimeout(() => {
      const smart = isRemote ? true : config.difficulty !== "casual";
      const pick = pickAiNumber(botCard, called, smart);
      if (pick !== -1) {
        executeCallNumber(pick, activeTurn);
        if (!isRemote && activeTurn === 2) {
          getOpponentComment(config, "Bingo", `Called number ${pick}.`, "move").then((m) =>
            onCommentaryRef.current(m),
          );
        }
      }
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [isBotTurn, activeTurn, cards, called, config, isRemote, executeCallNumber]);

  const displayCard = isGuestView
    ? (remoteView?.myCard ?? ORDERED_BOARD)
    : config.opponent === "friend" && !isRemote
      ? (cards[activeTurn - 1] ?? ORDERED_BOARD)
      : (cards[0] ?? ORDERED_BOARD);

  const displayLines = useMemo(
    () => countCompletedLines(displayCard, called),
    [displayCard, called],
  );

  const revealedOppEntries = useMemo(() => {
    if (!activeWinner) return [];
    const viewerSeat = isSpectator ? 1 : isRemote ? localSeat : 1;
    const entries: Array<{ seat: number; name: string; card: number[]; color: string }> = [];
    for (let seat = 1; seat <= activeCount; seat++) {
      if (seat === viewerSeat && (isRemote || config.opponent !== "friend")) continue;
      if (!isRemote && config.opponent === "friend" && seat === activeTurn) continue;
      const card = isGuestView ? remoteView?.revealedCards?.[seat] : cards[seat - 1];
      if (card) {
        entries.push({
          seat,
          name: getSeatName(seat),
          card,
          color: SEAT_COLORS[(seat - 1) % SEAT_COLORS.length],
        });
      }
    }
    return entries;
  }, [activeWinner, isSpectator, isRemote, localSeat, config.opponent, activeTurn, activeCount, isGuestView, remoteView?.revealedCards, cards, getSeatName]);

  if (!isRemote && config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor={SEAT_COLORS[(turn - 1) % SEAT_COLORS.length]}
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const lastCall = activeCalledList.length > 0 ? activeCalledList[activeCalledList.length - 1] : null;
  const activeSeatColor = SEAT_COLORS[(activeTurn - 1) % SEAT_COLORS.length];

  const canLocalAct = isRemote
    ? !isSpectator && !activeWinner && canActForSeat(toSeat(activeTurn)) && (!isGuestView || Boolean(remoteView))
    : !isBotTurn && !activeWinner && !awaitingPass;

  const canShuffle = isRemote
    ? !isSpectator && !activeWinner && activeCalledList.length === 0
    : !isBotTurn &&
      !winner &&
      (calledList.length === 0 || (config.opponent === "friend" && calledList.length < turn));

  const gridColsClass =
    activeCount === 4
      ? "grid-cols-2 sm:grid-cols-4"
      : activeCount === 3
        ? "grid-cols-1 sm:grid-cols-3"
        : "grid-cols-2";

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Player Count Selector (Local pre-match only) */}
      {!isRemote && calledList.length === 0 && !winner && (
        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
          <span className="text-[#8a8a8a] tracking-[0.14em]">PLAYERS:</span>
          {([2, 3, 4] as const).map((cnt) => (
            <button
              key={cnt}
              type="button"
              onClick={() => handlePlayerCountSelect(cnt)}
              className={`px-2.5 py-0.5 border font-bold cursor-pointer transition-colors ${
                playerCount === cnt
                  ? "border-[#facc15] bg-[#facc15]/15 text-[#facc15]"
                  : "border-[#27272a] text-[#8a8a8a] hover:text-[#ededed]"
              }`}
            >
              [ {cnt}P ]
            </button>
          ))}
        </div>
      )}

      {/* Multi-Seat Scoreboard with Unmistakable Active Turn Highlight */}
      <div className={`w-full max-w-[700px] grid ${gridColsClass} gap-2 text-xs tabular-nums`}>
        {Array.from({ length: activeCount }).map((_, idx) => {
          const seatNum = idx + 1;
          const color = SEAT_COLORS[idx % SEAT_COLORS.length];
          const isActive = !activeWinner && activeTurn === seatNum;
          const isSeatWinner =
            activeWinner === seatNum || (activeWinner === "DRAW" && activeWinners.includes(seatNum));
          const lines = Math.min(5, linesCounts[idx] ?? 0);
          const seatLabel = getSeatName(seatNum);
          const isBot = isSeatBot(seatNum);

          return (
            <div
              key={seatNum}
              className="px-2.5 py-2 border transition-all flex flex-col gap-1"
              style={{
                borderColor: isActive || isSeatWinner ? color : "#232329",
                backgroundColor: isActive || isSeatWinner ? `${color}1a` : "#09090d",
                boxShadow: isActive ? `0 0 18px -5px ${color}88` : "none",
                opacity: activeWinner && !isSeatWinner ? 0.6 : 1,
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-bold tracking-wider truncate" style={{ color }}>
                  P{seatNum} · {seatLabel}
                </span>
                <span className="font-black text-sm shrink-0" style={{ color }}>
                  {lines}/5
                </span>
              </div>

              <div className="flex items-center justify-between gap-1">
                <div className="flex gap-0.5">
                  {LETTERS.map((ch, lIdx) => (
                    <span
                      key={ch}
                      className="w-4 h-4 text-[9px] font-bold border flex items-center justify-center"
                      style={{
                        borderColor: lIdx < lines ? color : "#27272a",
                        backgroundColor: lIdx < lines ? `${color}28` : "#070709",
                        color: lIdx < lines ? color : "#52525b",
                      }}
                    >
                      {ch}
                    </span>
                  ))}
                </div>
                <span
                  className="text-[9px] font-bold tracking-wider truncate"
                  style={{ color: isActive || isSeatWinner ? color : "#6b7280" }}
                >
                  {isSeatWinner
                    ? "★ BINGO"
                    : isActive
                      ? isBot
                        ? "▸ PICKING"
                        : isRemote && !isSpectator && localSeat === seatNum
                          ? "▸ YOUR TURN"
                          : "▸ CHANCE"
                      : isBot
                        ? "AI"
                        : "WAIT"}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Prominent Active Chance + Last Call Strip */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs tabular-nums">
        {!activeWinner && (
          <span
            className="px-3 py-1 border font-bold tracking-[0.12em] transition-colors"
            style={{
              borderColor: activeSeatColor,
              backgroundColor: `${activeSeatColor}18`,
              color: activeSeatColor,
            }}
          >
            {isBotTurn
              ? `▸ ${getSeatName(activeTurn)} IS PICKING...`
              : isRemote
                ? activeTurn === localSeat && !isSpectator
                  ? "▸ YOUR CHANCE — PICK ANY NUMBER 1–25"
                  : `▸ WAITING FOR ${getSeatName(activeTurn)}...`
                : `▸ P${activeTurn} (${getSeatName(activeTurn)}) CHANCE — PICK A NUMBER`}
          </span>
        )}
        {lastCall !== null && (
          <span
            key={lastCall}
            className="animate-card-slam border border-[#38bdf8] bg-[#38bdf8]/12 px-2.5 py-1 text-[#38bdf8] font-bold"
          >
            LAST CALL: #{lastCall}
          </span>
        )}
      </div>

      {isRemote && isGuestView && !remoteView ? (
        <div className="border border-[#27272a] bg-[#0b0b0f] px-6 py-8 text-xs text-[#a3a3a3] tracking-wider">
          SYNCING BINGO CARDS FROM HOST...
        </div>
      ) : (
        <div className="flex flex-col items-center gap-5 w-full">
          <div
            className="border-2 bg-[#09090b] p-3 sm:p-5 max-w-full transition-colors"
            style={{
              borderColor: activeWinner ? "#facc15" : canLocalAct ? activeSeatColor : "#2e2a1b",
            }}
          >
            <div className="text-[10px] tracking-[0.16em] text-[#a3a3a3] mb-2 text-center font-bold">
              {isRemote
                ? isSpectator
                  ? activeWinner
                    ? `${getSeatName(1)} CARD (REVEALED)`
                    : "CALLED NUMBERS BOARD (CARDS HIDDEN)"
                  : `YOUR SECRET BINGO CARD (P${localSeat})`
                : config.opponent === "friend"
                  ? `PLAYER ${activeTurn} SECRET CARD`
                  : "YOUR BINGO CARD (UNIQUE RANDOM 1–25)"}
            </div>

            {/* B I N G O Header */}
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2 mb-2">
              {LETTERS.map((ch, idx) => {
                const done = !(isSpectator && !activeWinner) && idx < displayLines.count;
                return (
                  <div
                    key={ch}
                    className="h-10 sm:h-11 border flex items-center justify-center text-base sm:text-lg font-bold transition-all"
                    style={{
                      borderColor: done ? "#facc15" : "#27272a",
                      backgroundColor: done ? "rgba(250,204,21,0.18)" : "#0b0b0f",
                      color: done ? "#facc15" : "#52525b",
                      textDecoration: done ? "line-through" : "none",
                    }}
                  >
                    {ch}
                  </div>
                );
              })}
            </div>

            {/* 5x5 Number Grid */}
            <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
              {displayCard.map((num, idx) => {
                const struck = called.has(num);
                const inLine = !(isSpectator && !activeWinner) && displayLines.litCells.has(idx);
                const clickable = !struck && canLocalAct;
                return (
                  <button
                    key={`${idx}-${struck ? "x" : "o"}`}
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && executeCallNumber(num, localSeat)}
                    className={`w-12 h-12 sm:w-16 sm:h-16 border text-sm sm:text-lg font-bold flex items-center justify-center transition-colors tabular-nums ${
                      clickable ? "cursor-pointer hover:border-[#facc15] active:scale-95" : "cursor-default"
                    } ${struck && num === lastCall ? "animate-card-slam" : ""}`}
                    style={{
                      borderColor: inLine ? "#facc15" : struck ? "#38bdf8" : "#27272a",
                      backgroundColor: inLine
                        ? "rgba(250,204,21,0.2)"
                        : struck
                          ? "rgba(56,189,248,0.12)"
                          : "#0d0d12",
                      color: inLine ? "#fef08a" : struck ? "#38bdf8" : "#e4e4e7",
                    }}
                  >
                    {struck ? `✕${num}` : num}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-3 mt-3 border-t border-[#1e1e26] text-[11px] text-[#a3a3a3] tabular-nums">
              <span>CALLED: {activeCalledList.length}/25</span>
              {canShuffle && (
                <button
                  type="button"
                  onClick={() => {
                    if (isRemote) {
                      shuffleOwnCard(localSeat);
                    } else {
                      const targetSeat = config.opponent === "friend" ? turn : 1;
                      shuffleOwnCard(targetSeat);
                    }
                  }}
                  className="border border-[#3f3818] px-2.5 py-0.5 text-[#facc15] hover:bg-yellow-500/10 cursor-pointer"
                >
                  [ ↻ SHUFFLE CARD ]
                </button>
              )}
            </div>
          </div>

          {/* End-of-Match Revealed Opponent Cards (2P–4P) */}
          {revealedOppEntries.length > 0 && (
            <div className="w-full max-w-[780px] flex flex-col items-center gap-2">
              <div className="text-[10px] tracking-[0.18em] text-[#a3a3a3]">
                REVEALED TABLE CARDS
              </div>
              <div className="flex flex-wrap justify-center gap-3 w-full">
                {revealedOppEntries.map((entry) => {
                  const oppLines = countCompletedLines(entry.card, called);
                  return (
                    <div
                      key={entry.seat}
                      className="border bg-[#09090b] p-2.5 sm:p-3 max-w-full"
                      style={{ borderColor: `${entry.color}55` }}
                    >
                      <div
                        className="text-[10px] tracking-[0.14em] font-bold mb-2 text-center"
                        style={{ color: entry.color }}
                      >
                        P{entry.seat} · {entry.name} ({Math.min(5, oppLines.count)}/5)
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {entry.card.map((num, idx) => {
                          const struck = called.has(num);
                          const inLine = oppLines.litCells.has(idx);
                          return (
                            <div
                              key={`opp-${entry.seat}-${idx}`}
                              className="w-8 h-8 sm:w-9 sm:h-9 border text-[10px] sm:text-[11px] font-bold flex items-center justify-center tabular-nums"
                              style={{
                                borderColor: inLine ? "#facc15" : struck ? entry.color : "#27272a",
                                backgroundColor: inLine
                                  ? "rgba(250,204,21,0.16)"
                                  : struck
                                    ? `${entry.color}18`
                                    : "#0d0d12",
                                color: inLine ? "#fef08a" : struck ? entry.color : "#71717a",
                              }}
                            >
                              {struck ? `✕${num}` : num}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {!isRemote && awaitingPass && !winner && (
        <button
          type="button"
          onClick={() => {
            const nextSeat = (turn % playerCount) + 1;
            sfx.click();
            setAwaitingPass(false);
            setTurn(nextSeat);
            setCurtainOpen(false);
          }}
          className="px-4 py-2 text-xs font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
        >
          [ PASS TO PLAYER {(turn % playerCount) + 1} → ]
        </button>
      )}
    </div>
  );
}
