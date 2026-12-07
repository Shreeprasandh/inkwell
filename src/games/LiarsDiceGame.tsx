"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, rollDieFace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { DIE_FACES } from "@/components/AsciiDie";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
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

export function LiarsDiceGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const defaultSeats: 2 | 3 | 4 = config.opponent === "friend" ? 2 : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultSeats);
  const [cups, setCups] = useState<number[][]>(() => dealCups(defaultSeats));
  const [turnSeat, setTurnSeat] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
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

  useEffect(() => {
    return () => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
    };
  }, []);

  const getSeatName = useCallback(
    (s: number) => {
      if (config.opponent === "friend") return `P${s + 1}`;
      if (s === 0) return "YOU (P1)";
      return BOT_NAMES[(s - 1) % BOT_NAMES.length];
    },
    [config.opponent],
  );

  const nextAliveSeat = useCallback((from: number, curCups: number[][]) => {
    for (let step = 1; step <= curCups.length; step++) {
      const cand = (from + step) % curCups.length;
      if (curCups[cand].length > 0) return cand;
    }
    return from;
  }, []);

  const totalDice = cups.reduce((sum, cup) => sum + cup.length, 0);
  const isAiTurn =
    config.opponent !== "friend" &&
    turnSeat > 0 &&
    winnerSeat === null &&
    !revealState &&
    !rolling;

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

  const changeSeatCount = useCallback((n: 2 | 3 | 4) => {
    if (roundStarted || currentBid || revealState) return;
    if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
    setSeatCount(n);
    setCups(dealCups(n));
    setTurnSeat(0);
    setCurrentBid(null);
    setBidQty(1);
    setBidFace(2);
    setWinnerSeat(null);
    setRevealState(null);
    sfx.click();
  }, [roundStarted, currentBid, revealState]);

  const startNextRound = useCallback(
    (counts: number[], starter: number) => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
      if (config.opponent === "friend") setCurtainOpen(false);
      const safeStarter = counts[starter] > 0 ? starter : counts.findIndex((c) => c > 0);
      setRolling(true);
      setRevealState(null);
      setCurrentBid(null);
      setBidQty(1);
      setBidFace(2);
      setTurnSeat(Math.max(0, safeStarter));
      sfx.dice();

      const finals = counts.map((cnt) => rollDice(cnt));
      let step = 0;

      tumbleTimerRef.current = setInterval(() => {
        step++;
        sfx.dieTick(step);
        setCups(counts.map((cnt) => Array.from({ length: cnt }, () => 1 + Math.floor(Math.random() * 6))));
        if (step >= 7) {
          if (tumbleTimerRef.current) {
            clearInterval(tumbleTimerRef.current);
            tumbleTimerRef.current = null;
          }
          sfx.dieLand();
          setCups(finals);
          setLandTick((s) => s + 1);
          setRolling(false);
        }
      }, 85);
    },
    [config.opponent],
  );

  const callLiar = useCallback(
    (caller: number) => {
      if (!currentBid || winnerSeat !== null || rolling) return;
      const all = cups.flat();
      const actual = all.filter((d) => d === currentBid.face || d === 1).length;
      const bidderWon = actual >= currentBid.qty;
      const loser = bidderWon ? caller : currentBid.by;
      const loserName = getSeatName(loser);

      sfx.explosion();
      emitAsciiFx("explosion");
      const msg = `REVEAL: ${actual}× ${FACES[currentBid.face]} (1s wild) vs bid ${currentBid.qty}×! ${loserName} LOSES 1 DIE.`;

      const nextCounts = cups.map((c, idx) => (idx === loser ? Math.max(0, c.length - 1) : c.length));
      const starter = nextCounts[loser] > 0 ? loser : nextAliveSeat(loser, nextCounts.map((c) => Array(c).fill(1)));
      setRevealState({ message: msg, counts: nextCounts, starter });

      const aliveSeats = nextCounts
        .map((cnt, idx) => ({ cnt, idx }))
        .filter((x) => x.cnt > 0);
      if (aliveSeats.length === 1) {
        const winIdx = aliveSeats[0].idx;
        setWinnerSeat(winIdx);
        const localWon = winIdx === 0 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose" });
      }
    },
    [currentBid, winnerSeat, rolling, cups, getSeatName, nextAliveSeat, config.opponent, onMatchEnd],
  );

  const isValidRaise = (q: number, f: number) => {
    if (q > totalDice) return false;
    if (!currentBid) return q >= 1 && f >= 2 && f <= 6;
    return q > currentBid.qty || (q === currentBid.qty && f > currentBid.face);
  };

  const placeBid = useCallback(
    (qty: number, face: number, by: number) => {
      if (rolling || qty > totalDice) return;
      if (
        !currentBid
          ? !(qty >= 1 && face >= 2 && face <= 6)
          : !(qty > currentBid.qty || (qty === currentBid.qty && face > currentBid.face))
      ) {
        return;
      }
      sfx.click();
      setRoundStarted(true);
      setCurrentBid({ qty, face, by });
      setBidQty(Math.min(totalDice, face < 6 ? qty : qty + 1));
      setBidFace(face < 6 ? face + 1 : 2);
      const next = nextAliveSeat(by, cups);
      setTurnSeat(next);
      if (config.opponent === "friend" && next !== by) setCurtainOpen(false);
    },
    [rolling, totalDice, currentBid, nextAliveSeat, cups, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const myCup = cups[turnSeat] ?? [];
    const timer = setTimeout(() => {
      if (currentBid) {
        const myMatch = myCup.filter((d) => d === currentBid.face || d === 1).length;
        const otherDice = totalDice - myCup.length;
        const expectedOther = otherDice / 3;
        const threshold =
          config.difficulty === "casual" ? 1.5 : config.difficulty === "tactical" ? 0.9 : 0.45;
        if (currentBid.qty > myMatch + expectedOther + threshold || currentBid.qty >= totalDice) {
          callLiar(turnSeat);
          getOpponentComment(config, "Liar's Dice", "Calling your bluff!", "big_play").then(onCommentary);
          return;
        }
      }
      const nextQ = currentBid ? (currentBid.face < 6 ? currentBid.qty : Math.min(totalDice, currentBid.qty + 1)) : 1;
      const nextF = currentBid ? (currentBid.face < 6 ? currentBid.face + 1 : 2) : 3;
      placeBid(nextQ, nextF, turnSeat);
      getOpponentComment(config, "Liar's Dice", `I bid ${nextQ}× ${FACES[nextF]}.`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal"));
    return () => clearTimeout(timer);
  }, [isAiTurn, cups, turnSeat, currentBid, totalDice, config, seatCount, callLiar, placeBid, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && winnerSeat === null && !revealState) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const viewedSeat = config.opponent === "friend" ? turnSeat : 0;
  const activeDice = cups[viewedSeat] ?? [];

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {!roundStarted && !revealState && (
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
              {config.opponent === "friend" ? `${n}P` : `${n}P (${n - 1} ${n - 1 === 1 ? "BOT" : "BOTS"})`}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-4 text-xs tabular-nums">
        {cups.map((cup, idx) => {
          const isTurn = turnSeat === idx && winnerSeat === null && !revealState;
          return (
            <span
              key={idx}
              className={`px-2 py-0.5 border font-bold ${cup.length === 0 ? "opacity-40 line-through" : ""}`}
              style={{
                borderColor: isTurn ? SEAT_COLORS[idx % 4] : "#242424",
                color: SEAT_COLORS[idx % 4],
              }}
            >
              {getSeatName(idx)}: {cup.length > 0 ? `${cup.length} DICE` : "OUT"}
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
              {config.opponent === "friend" ? `PLAYER ${turnSeat + 1} PRIVATE CUP` : "YOUR CUP"}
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
        <button
          type="button"
          onClick={() => startNextRound(revealState.counts, revealState.starter)}
          className="px-5 py-2.5 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer"
        >
          [ NEXT ROUND → ]
        </button>
      )}

      {winnerSeat === null && !revealState && !isAiTurn && !rolling && (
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
            onClick={() => placeBid(bidQty, bidFace, turnSeat)}
            className="px-4 py-2 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] disabled:opacity-30 cursor-pointer"
          >
            [ PLACE BID ]
          </button>

          {currentBid && (
            <button
              type="button"
              onClick={() => callLiar(turnSeat)}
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
