"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, rollDieFace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { DIE_FACES } from "@/components/AsciiDie";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const FACES = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const SEAT_COLORS = ["#fbbf24", "#f43f5e", "#4ade80", "#38bdf8"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function rollDice(n: number): number[] {
  const rng = getMatchRng("liars-dice");
  return Array.from({ length: n }, () => rollDieFace(rng));
}

function dealCups(seatCount: number): number[][] {
  return Array.from({ length: seatCount }, () => rollDice(5));
}

interface LiarsDiceRedactedSnapshot {
  seatCount: 2 | 3 | 4;
  seatCounts: number[];
  myDice: number[];
  revealedCups: number[][] | null;
  turnSeat: number;
  currentBid: { qty: number; face: number; by: number } | null;
  revealState: { message: string; counts: number[]; starter: number } | null;
  winnerSeat: number | null;
  rolling: boolean;
  landTick: number;
  roundStarted: boolean;
}

type LiarsDiceIntent =
  | { type: "PLACE_BID"; qty: number; face: number }
  | { type: "CALL_LIAR" }
  | { type: "NEXT_ROUND" };

export function buildLiarsSnapshotForSeat(
  targetSeat: SeatNumber | "spectator",
  src: {
    seatCount: 2 | 3 | 4;
    cups: number[][];
    turnSeat: number;
    currentBid: { qty: number; face: number; by: number } | null;
    revealState: { message: string; counts: number[]; starter: number } | null;
    winnerSeat: number | null;
    rolling: boolean;
    landTick: number;
    roundStarted: boolean;
  },
): LiarsDiceRedactedSnapshot {
  const myDice =
    targetSeat === "spectator" ? [] : (src.cups[targetSeat - 1] ?? []);
  return {
    seatCount: src.seatCount,
    seatCounts: src.cups.slice(0, src.seatCount).map((c) => c.length),
    myDice: src.rolling ? [] : myDice,
    revealedCups: src.revealState ? src.cups.slice(0, src.seatCount) : null,
    turnSeat: src.turnSeat,
    currentBid: src.currentBid,
    revealState: src.revealState,
    winnerSeat: src.winnerSeat,
    rolling: src.rolling,
    landTick: src.landTick,
    roundStarted: src.roundStarted,
  };
}

export function LiarsDiceGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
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
  const [cups, setCups] = useState<number[][]>(() => dealCups(defaultSeats));
  const [guestSeatCounts, setGuestSeatCounts] = useState<number[]>(() =>
    Array.from({ length: defaultSeats }, () => 5),
  );
  const [guestTumbleTick, setGuestTumbleTick] = useState(0);
  const [turnSeat, setTurnSeat] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(Boolean(remote) || config.opponent !== "friend");
  const [bidQty, setBidQty] = useState(1);
  const [bidFace, setBidFace] = useState(2);
  const [currentBid, setCurrentBid] = useState<{ qty: number; face: number; by: number } | null>(null);
  const [revealState, setRevealState] = useState<{
    message: string;
    counts: number[];
    starter: number;
  } | null>(null);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);
  const [rolling, setRolling] = useState(false);
  const [landTick, setLandTick] = useState(0);
  const [roundStarted, setRoundStarted] = useState(false);
  const tumbleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: LiarsDiceIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    return () => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
    };
  }, []);

  const isGuestView = remote?.role === "guest";
  const localSeatIdx = remote ? (remote.localSeat ?? 1) - 1 : 0;

  useEffect(() => {
    if (!isGuestView || !rolling) return;
    const t = setInterval(() => setGuestTumbleTick((n) => n + 1), 90);
    return () => clearInterval(t);
  }, [isGuestView, rolling]);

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

  const nextAliveSeat = useCallback((from: number, curCups: number[][]) => {
    for (let step = 1; step <= curCups.length; step++) {
      const cand = (from + step) % curCups.length;
      if (curCups[cand].length > 0) return cand;
    }
    return from;
  }, []);

  const totalDice = isGuestView
    ? guestSeatCounts.reduce((sum, n) => sum + n, 0)
    : cups.reduce((sum, cup) => sum + cup.length, 0);

  const isSeatOfflineFallback = useMemo(() => {
    if (!remote || remote.role !== "host" || turnSeat <= 0) return false;
    const entry = remote.seats.find((s) => s.seat === turnSeat + 1);
    return !entry || !entry.connected;
  }, [remote, turnSeat]);

  const isAiTurn =
    ((!remote && config.opponent !== "friend" && turnSeat > 0) || isSeatOfflineFallback) &&
    winnerSeat === null &&
    !revealState &&
    !rolling;

  const canLocalAct =
    !isAiTurn &&
    winnerSeat === null &&
    !revealState &&
    !rolling &&
    (!remote || (remote.status === "connected" && localSeatIdx < seatCount && turnSeat === localSeatIdx));

  const { sendIntent, pushState } = useRemoteGameSync<LiarsDiceRedactedSnapshot, LiarsDiceIntent>({
    gameId: "liars-dice",
    remote,
    getSnapshot: () =>
      buildLiarsSnapshotForSeat(2, {
        seatCount,
        cups,
        turnSeat,
        currentBid,
        revealState,
        winnerSeat,
        rolling,
        landTick,
        roundStarted,
      }),
    getSnapshotForSeat: (targetSeat) =>
      buildLiarsSnapshotForSeat(targetSeat, {
        seatCount,
        cups,
        turnSeat,
        currentBid,
        revealState,
        winnerSeat,
        rolling,
        landTick,
        roundStarted,
      }),
    getHostCheckpoint: () => ({
      seatCount,
      cups,
      turnSeat,
      currentBid,
      revealState,
      winnerSeat,
      landTick,
      roundStarted,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        seatCount: 2 | 3 | 4;
        cups: number[][];
        turnSeat: number;
        currentBid: { qty: number; face: number; by: number } | null;
        revealState: { message: string; counts: number[]; starter: number } | null;
        winnerSeat: number | null;
        landTick: number;
        roundStarted: boolean;
      };
      setSeatCount(cp.seatCount);
      setCups(cp.cups);
      setTurnSeat(cp.turnSeat);
      setCurrentBid(cp.currentBid);
      setRevealState(cp.revealState);
      setWinnerSeat(cp.winnerSeat);
      setRolling(false);
      setLandTick(cp.landTick);
      setRoundStarted(cp.roundStarted);
    },
    applySnapshot: (snap) => {
      setSeatCount(snap.seatCount);
      setGuestSeatCounts(snap.seatCounts);
      if (snap.revealedCups) {
        setCups(snap.revealedCups);
      } else {
        setCups(
          Array.from({ length: snap.seatCount }, (_, i) => (i === localSeatIdx ? snap.myDice : [])),
        );
      }
      setTurnSeat(snap.turnSeat);
      setCurrentBid(snap.currentBid);
      if (snap.currentBid) {
        setBidQty(Math.min(Math.max(1, snap.seatCounts.reduce((a, b) => a + b, 0)), snap.currentBid.face < 6 ? snap.currentBid.qty : snap.currentBid.qty + 1));
        setBidFace(snap.currentBid.face < 6 ? snap.currentBid.face + 1 : 2);
      } else {
        setBidQty(1);
        setBidFace(2);
      }
      setRevealState(snap.revealState);
      setWinnerSeat(snap.winnerSeat);
      setRolling(snap.rolling);
      setLandTick(snap.landTick);
      setRoundStarted(snap.roundStarted);
      onScoreChange?.(snap.seatCounts[localSeatIdx] ?? 0);
      if (snap.rolling) sfx.dice();
      else if (snap.revealState && snap.winnerSeat === null) sfx.explosion();
      if (snap.winnerSeat !== null && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winnerSeat === localSeatIdx;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: won ? "win" : "lose",
          score: snap.seatCounts[localSeatIdx] ?? 0,
          winnerSeat: (snap.winnerSeat + 1) as SeatNumber,
        });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    if (winnerSeat !== null) {
      const prefix = revealState ? `${revealState.message} · ` : "";
      onStatusChange(`${prefix}${getSeatName(winnerSeat)} WINS LIAR'S DICE!`);
    } else if (rolling) {
      onStatusChange("SHAKING VELVET DICE CUPS...");
    } else if (revealState) {
      onStatusChange(revealState.message);
    } else {
      onStatusChange(
        currentBid
          ? `BID: ${currentBid.qty}× ${FACES[currentBid.face]} (${getSeatName(currentBid.by)}) · ${getSeatName(turnSeat)} ACT`
          : `${seatCount}P OPENING · ${getSeatName(turnSeat)} PLACE FIRST BID`,
      );
    }
  }, [winnerSeat, rolling, revealState, currentBid, turnSeat, seatCount, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback(
    (n: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || roundStarted || currentBid || revealState) return;
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
      const nextCups = dealCups(n);
      setSeatCount(n);
      setCups(nextCups);
      setTurnSeat(0);
      setCurrentBid(null);
      setBidQty(1);
      setBidFace(2);
      setWinnerSeat(null);
      setRevealState(null);
      sfx.click();
      if (remote?.role === "host") {
        pushState((targetSeat) =>
          buildLiarsSnapshotForSeat(targetSeat, {
            seatCount: n,
            cups: nextCups,
            turnSeat: 0,
            currentBid: null,
            revealState: null,
            winnerSeat: null,
            rolling: false,
            landTick,
            roundStarted: false,
          }),
        );
      }
    },
    [remote, roundStarted, currentBid, revealState, landTick, pushState],
  );

  const startHostNextRound = useCallback(
    (counts: number[], starter: number) => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
      if (config.opponent === "friend" && !remote) setCurtainOpen(false);
      const safeStarter = Math.max(
        0,
        counts[starter] > 0 ? starter : counts.findIndex((c) => c > 0),
      );
      setRolling(true);
      setRevealState(null);
      setCurrentBid(null);
      setBidQty(1);
      setBidFace(2);
      setTurnSeat(safeStarter);
      sfx.dice();

      const finals = counts.map((cnt) => rollDice(cnt));
      pushState((targetSeat) =>
        buildLiarsSnapshotForSeat(targetSeat, {
          seatCount,
          cups: finals,
          turnSeat: safeStarter,
          currentBid: null,
          revealState: null,
          winnerSeat: null,
          rolling: true,
          landTick,
          roundStarted: true,
        }),
      );

      let step = 0;
      tumbleTimerRef.current = setInterval(() => {
        step++;
        sfx.dieTick(step);
        setCups(
          counts.map((cnt) =>
            Array.from({ length: cnt }, () => 1 + Math.floor(Math.random() * 6)),
          ),
        );
        if (step >= 7) {
          if (tumbleTimerRef.current) {
            clearInterval(tumbleTimerRef.current);
            tumbleTimerRef.current = null;
          }
          const nextLand = landTick + 1;
          sfx.dieLand();
          setCups(finals);
          setLandTick(nextLand);
          setRolling(false);
          pushState((targetSeat) =>
            buildLiarsSnapshotForSeat(targetSeat, {
              seatCount,
              cups: finals,
              turnSeat: safeStarter,
              currentBid: null,
              revealState: null,
              winnerSeat: null,
              rolling: false,
              landTick: nextLand,
              roundStarted: true,
            }),
          );
        }
      }, 85);
    },
    [config.opponent, remote, seatCount, landTick, pushState],
  );

  const callHostLiar = useCallback(
    (caller: number) => {
      if (!currentBid || currentBid.by === caller || winnerSeat !== null || rolling) return;
      const all = cups.flat();
      const actual = all.filter((d) => d === currentBid.face || d === 1).length;
      const bidderWon = actual >= currentBid.qty;
      const loser = bidderWon ? caller : currentBid.by;
      const loserName = getSeatName(loser);

      sfx.explosion();
      emitAsciiFx("explosion");
      const msg = `REVEAL: ${actual}× ${FACES[currentBid.face]} (1s wild) vs bid ${currentBid.qty}×! ${loserName} LOSES 1 DIE.`;

      const nextCounts = cups.map((c, idx) => (idx === loser ? Math.max(0, c.length - 1) : c.length));
      const starter =
        nextCounts[loser] > 0
          ? loser
          : nextAliveSeat(
              loser,
              nextCounts.map((c) => Array(c).fill(1)),
            );
      const nextReveal = { message: msg, counts: nextCounts, starter };
      setRevealState(nextReveal);

      const aliveSeats = nextCounts
        .map((cnt, idx) => ({ cnt, idx }))
        .filter((x) => x.cnt > 0);
      if (aliveSeats.length === 1) {
        const winIdx = aliveSeats[0].idx;
        setWinnerSeat(winIdx);
        onScoreChange?.(nextCounts[localSeatIdx] ?? 0);
        pushState((targetSeat) =>
          buildLiarsSnapshotForSeat(targetSeat, {
            seatCount,
            cups,
            turnSeat,
            currentBid,
            revealState: nextReveal,
            winnerSeat: winIdx,
            rolling: false,
            landTick,
            roundStarted: true,
          }),
        );
        const localWon = remote ? winIdx === localSeatIdx : winIdx === 0 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: localWon ? "win" : "lose",
          score: nextCounts[localSeatIdx] ?? 0,
          winnerSeat: (winIdx + 1) as SeatNumber,
        });
        return;
      }

      onScoreChange?.(nextCounts[localSeatIdx] ?? 0);
      pushState((targetSeat) =>
        buildLiarsSnapshotForSeat(targetSeat, {
          seatCount,
          cups,
          turnSeat,
          currentBid,
          revealState: nextReveal,
          winnerSeat: null,
          rolling: false,
          landTick,
          roundStarted: true,
        }),
      );
    },
    [
      currentBid,
      winnerSeat,
      rolling,
      cups,
      getSeatName,
      nextAliveSeat,
      onScoreChange,
      localSeatIdx,
      pushState,
      seatCount,
      turnSeat,
      landTick,
      remote,
      config.opponent,
      onMatchEnd,
    ],
  );

  const isValidRaise = useCallback(
    (q: number, f: number) => {
      if (!Number.isInteger(q) || !Number.isInteger(f) || q < 1 || q > totalDice || f < 2 || f > 6) {
        return false;
      }
      if (!currentBid) return true;
      return q > currentBid.qty || (q === currentBid.qty && f > currentBid.face);
    },
    [totalDice, currentBid],
  );

  const placeHostBid = useCallback(
    (qty: number, face: number, by: number) => {
      if (rolling || !isValidRaise(qty, face)) return;
      sfx.click();
      const nextBid = { qty, face, by };
      const next = nextAliveSeat(by, cups);
      setRoundStarted(true);
      setCurrentBid(nextBid);
      setBidQty(Math.min(totalDice, face < 6 ? qty : qty + 1));
      setBidFace(face < 6 ? face + 1 : 2);
      setTurnSeat(next);
      if (config.opponent === "friend" && !remote && next !== by) setCurtainOpen(false);
      pushState((targetSeat) =>
        buildLiarsSnapshotForSeat(targetSeat, {
          seatCount,
          cups,
          turnSeat: next,
          currentBid: nextBid,
          revealState: null,
          winnerSeat: null,
          rolling: false,
          landTick,
          roundStarted: true,
        }),
      );
    },
    [rolling, isValidRaise, nextAliveSeat, cups, totalDice, config.opponent, remote, pushState, seatCount, landTick],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      const seatIdx = fromSeat - 1;
      if (winnerSeat !== null || rolling) return;
      if (act.type === "NEXT_ROUND") {
        if (revealState && seatIdx === revealState.starter) {
          startHostNextRound(revealState.counts, revealState.starter);
        }
        return;
      }
      if (revealState || turnSeat !== seatIdx || (cups[seatIdx]?.length ?? 0) === 0) return;
      if (act.type === "PLACE_BID") {
        placeHostBid(act.qty, act.face, seatIdx);
      } else if (act.type === "CALL_LIAR") {
        callHostLiar(seatIdx);
      }
    };
  }, [winnerSeat, rolling, revealState, turnSeat, cups, startHostNextRound, placeHostBid, callHostLiar]);

  const placeBid = useCallback(
    (qty: number, face: number) => {
      if (!canLocalAct || !isValidRaise(qty, face)) return;
      if (remote?.role === "guest") {
        sendIntent({ type: "PLACE_BID", qty, face });
        return;
      }
      placeHostBid(qty, face, turnSeat);
    },
    [canLocalAct, isValidRaise, remote?.role, sendIntent, placeHostBid, turnSeat],
  );

  const callLiar = useCallback(() => {
    if (!canLocalAct || !currentBid || currentBid.by === turnSeat) return;
    if (remote?.role === "guest") {
      sendIntent({ type: "CALL_LIAR" });
      return;
    }
    callHostLiar(turnSeat);
  }, [canLocalAct, currentBid, turnSeat, remote?.role, sendIntent, callHostLiar]);

  const handleNextRoundClick = useCallback(() => {
    if (!revealState || winnerSeat !== null || rolling) return;
    if (remote?.role === "guest") {
      if (localSeatIdx === revealState.starter) {
        sendIntent({ type: "NEXT_ROUND" });
      }
      return;
    }
    startHostNextRound(revealState.counts, revealState.starter);
  }, [revealState, winnerSeat, rolling, remote?.role, localSeatIdx, sendIntent, startHostNextRound]);

  useEffect(() => {
    if (!isAiTurn) return;
    const myCup = cups[turnSeat] ?? [];
    if (myCup.length === 0) return;
    const delay = isSeatOfflineFallback
      ? 1800
      : humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal");
    const timer = setTimeout(() => {
      if (currentBid) {
        const myMatch = myCup.filter((d) => d === currentBid.face || d === 1).length;
        const otherDice = totalDice - myCup.length;
        const expectedOther = otherDice / 3;
        const threshold =
          config.difficulty === "casual" ? 1.5 : config.difficulty === "tactical" ? 0.9 : 0.45;
        if (currentBid.qty > myMatch + expectedOther + threshold || currentBid.qty >= totalDice) {
          callHostLiar(turnSeat);
          if (!remote) {
            getOpponentComment(config, "Liar's Dice", "Calling your bluff!", "big_play").then(onCommentary);
          }
          return;
        }
      }
      const nextQ = currentBid
        ? currentBid.face < 6
          ? currentBid.qty
          : Math.min(totalDice, currentBid.qty + 1)
        : 1;
      const nextF = currentBid ? (currentBid.face < 6 ? currentBid.face + 1 : 2) : 3;
      placeHostBid(nextQ, nextF, turnSeat);
      if (!remote) {
        getOpponentComment(config, "Liar's Dice", `I bid ${nextQ}× ${FACES[nextF]}.`, "move").then(onCommentary);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [
    isAiTurn,
    isSeatOfflineFallback,
    cups,
    turnSeat,
    currentBid,
    totalDice,
    config,
    seatCount,
    remote,
    callHostLiar,
    placeHostBid,
    onCommentary,
  ]);

  if (config.opponent === "friend" && !remote && !curtainOpen && winnerSeat === null && !revealState) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const viewedSeat = remote ? localSeatIdx : config.opponent === "friend" ? turnSeat : 0;
  const activeCountForViewer = isGuestView
    ? (guestSeatCounts[viewedSeat] ?? 0)
    : (cups[viewedSeat]?.length ?? 0);
  const activeDice = isGuestView && rolling
    ? Array.from({ length: activeCountForViewer }, (_, i) => ((guestTumbleTick + i) % 6) + 1)
    : (cups[viewedSeat] ?? []);
  const displayCounts = isGuestView ? guestSeatCounts : cups.map((c) => c.length);
  const canStartNextRound =
    Boolean(revealState && winnerSeat === null && !rolling) &&
    (!remote || remote.role === "host" || localSeatIdx === revealState?.starter);

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {(!remote || remote.role === "host") && !roundStarted && !revealState && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
          <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
          {([2, 3, 4] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => changeSeatCount(n)}
              className={`px-2 py-0.5 border cursor-pointer ${
                seatCount === n
                  ? "border-[#f43f5e] text-[#f43f5e] font-bold bg-[#f43f5e]/10"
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

      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-4 text-xs tabular-nums">
        {displayCounts.map((cnt, idx) => {
          const isTurn = turnSeat === idx && winnerSeat === null && !revealState;
          return (
            <span
              key={idx}
              className={`px-2 py-0.5 border font-bold ${cnt === 0 ? "opacity-40 line-through" : ""}`}
              style={{
                borderColor: isTurn ? SEAT_COLORS[idx % 4] : "#242424",
                color: SEAT_COLORS[idx % 4],
              }}
            >
              {getSeatName(idx)}: {cnt > 0 ? `${cnt} DICE` : "OUT"}
            </span>
          );
        })}
      </div>

      <div className="border-2 border-[#3f1622] bg-[#0d0609] p-3 sm:p-5 flex flex-col items-center gap-4 w-full max-w-[540px]">
        <div className="text-[9px] sm:text-[10px] text-[#f43f5e] tracking-widest text-center">
          ╔══ {seatCount}P VELVET DICE TRAY · 1s ARE WILD ══╗
        </div>

        {revealState ? (
          <div className="w-full space-y-3">
            {cups.map((cup, sIdx) => (
              <div
                key={sIdx}
                className="flex flex-col items-center gap-1.5 pt-2 first:pt-0 border-t first:border-t-0 border-[#2a1219]"
              >
                <span className="text-[10px] font-bold" style={{ color: SEAT_COLORS[sIdx % 4] }}>
                  {getSeatName(sIdx)} ({cup.length === 0 ? "OUT" : `${cup.length} DICE`})
                </span>
                {cup.length > 0 && (
                  <div className="flex flex-wrap justify-center items-center gap-1.5 sm:gap-2">
                    {cup.map((d, i) => (
                      <pre
                        key={`rev-${sIdx}-${i}`}
                        className="text-[9px] sm:text-[11px] leading-[1.08] font-bold animate-card-slam"
                        style={{ color: SEAT_COLORS[sIdx % 4], animationDelay: `${(sIdx * 3 + i) * 45}ms` }}
                      >
                        {(DIE_FACES[d] ?? DIE_FACES[1]).join("\n")}
                      </pre>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <>
            <span className="text-[11px] text-[#a3a3a3]">
              {remote
                ? viewedSeat < seatCount
                  ? activeCountForViewer === 0
                    ? "YOU ARE ELIMINATED (SPECTATING ROUND)"
                    : `YOUR PRIVATE CUP (P${viewedSeat + 1})`
                  : "SPECTATING ROUND"
                : config.opponent === "friend"
                  ? `PLAYER ${turnSeat + 1} PRIVATE CUP`
                  : "YOUR CUP"}
            </span>
            <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3">
              {activeDice.map((d, i) => (
                <pre
                  key={rolling ? `spin-${i}` : `land-${landTick}-${i}`}
                  className={`text-[10px] sm:text-xs leading-[1.12] font-bold transition-transform ${
                    rolling ? "animate-dice-tumble" : landTick > 0 ? "animate-dice-land" : "hover:scale-105"
                  }`}
                  style={{ color: rolling ? "#fde68a" : SEAT_COLORS[viewedSeat % 4] }}
                >
                  {(DIE_FACES[d] ?? DIE_FACES[1]).join("\n")}
                </pre>
              ))}
            </div>
          </>
        )}
      </div>

      {revealState && winnerSeat === null && (
        canStartNextRound ? (
          <button
            type="button"
            onClick={handleNextRoundClick}
            className="px-5 py-2.5 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer"
          >
            [ NEXT ROUND → ]
          </button>
        ) : (
          <span className="text-[11px] text-[#858585]">
            Waiting for {getSeatName(revealState.starter)} or Host to roll next round...
          </span>
        )
      )}

      {canLocalAct && (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <div className="flex items-center gap-1 border border-[#2e2e2e] px-2 py-1">
            <span className="text-[11px] text-[#858585] mr-1">QTY:</span>
            <button
              type="button"
              onClick={() => setBidQty((q) => Math.max(1, q - 1))}
              className="px-2 py-0.5 border border-[#242424] text-xs cursor-pointer"
            >
              -
            </button>
            <span className="px-2 text-sm font-bold tabular-nums">{bidQty}</span>
            <button
              type="button"
              onClick={() => setBidQty((q) => Math.min(totalDice, q + 1))}
              className="px-2 py-0.5 border border-[#242424] text-xs cursor-pointer"
            >
              +
            </button>
          </div>

          <div className="flex items-center gap-1 border border-[#2e2e2e] px-1.5 py-1">
            {[2, 3, 4, 5, 6].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setBidFace(f)}
                className={`px-1.5 sm:px-2 py-0.5 text-base sm:text-lg cursor-pointer border ${
                  bidFace === f ? "border-[#fbbf24] text-[#fbbf24]" : "border-transparent text-[#858585]"
                }`}
              >
                {FACES[f]}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!isValidRaise(bidQty, bidFace)}
            onClick={() => placeBid(bidQty, bidFace)}
            className="px-4 py-2 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] disabled:opacity-30 cursor-pointer"
          >
            [ PLACE BID ]
          </button>

          {currentBid && currentBid.by !== turnSeat && (
            <button
              type="button"
              onClick={callLiar}
              className="px-4 py-2 text-xs font-bold border border-[#f43f5e] bg-[#f43f5e]/15 text-[#f43f5e] cursor-pointer"
            >
              [ ! CALL LIAR ]
            </button>
          )}
        </div>
      )}
    </div>
  );
}
