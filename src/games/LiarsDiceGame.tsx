"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, rollDieFace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { DIE_FACES } from "@/components/AsciiDie";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const FACES = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

function rollDice(n: number): number[] {
  const rng = getMatchRng("liars-dice");
  return Array.from({ length: n }, () => rollDieFace(rng));
}

export function LiarsDiceGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [p1Dice, setP1Dice] = useState<number[]>(() => rollDice(5));
  const [p2Dice, setP2Dice] = useState<number[]>(() => rollDice(5));
  const [turn, setTurn] = useState<1 | 2>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [bidQty, setBidQty] = useState(1);
  const [bidFace, setBidFace] = useState(2);
  const [currentBid, setCurrentBid] = useState<{ qty: number; face: number; by: 1 | 2 } | null>(null);
  const [revealState, setRevealState] = useState<{
    message: string;
    nextP1: number;
    nextP2: number;
    starter: 1 | 2;
  } | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [rolling, setRolling] = useState(false);
  const [landTick, setLandTick] = useState(0);
  const tumbleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
    };
  }, []);

  const totalDice = p1Dice.length + p2Dice.length;
  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner && !revealState && !rolling;

  useEffect(() => {
    if (winner) {
      const prefix = revealState ? `${revealState.message} · ` : "";
      onStatusChange(
        `${prefix}${
          winner === 1
            ? "PLAYER 1 WINS LIAR'S DICE!"
            : config.opponent === "friend"
              ? "PLAYER 2 WINS!"
              : "LUNA WINS!"
        }`,
      );
    } else if (rolling) {
      onStatusChange("SHAKING VELVET DICE CUPS...");
    } else if (revealState) {
      onStatusChange(revealState.message);
    } else {
      onStatusChange(
        currentBid
          ? `CURRENT BID: ${currentBid.qty}× ${FACES[currentBid.face]} (BY P${currentBid.by}) · P${turn} TO ACT`
          : `OPENING ROUND · P${turn} PLACE FIRST BID`,
      );
    }
  }, [winner, rolling, revealState, currentBid, turn, config.opponent, onStatusChange]);

  const startNextRound = useCallback(
    (p1Count: number, p2Count: number, starter: 1 | 2) => {
      if (tumbleTimerRef.current) clearInterval(tumbleTimerRef.current);
      if (config.opponent === "friend") setCurtainOpen(false);
      setRolling(true);
      setRevealState(null);
      setCurrentBid(null);
      setBidQty(1);
      setBidFace(2);
      setTurn(starter);
      sfx.dice();

      const finalP1 = rollDice(p1Count);
      const finalP2 = rollDice(p2Count);
      let step = 0;

      tumbleTimerRef.current = setInterval(() => {
        step++;
        sfx.dieTick(step);
        setP1Dice(Array.from({ length: p1Count }, () => 1 + Math.floor(Math.random() * 6)));
        setP2Dice(Array.from({ length: p2Count }, () => 1 + Math.floor(Math.random() * 6)));
        if (step >= 7) {
          if (tumbleTimerRef.current) {
            clearInterval(tumbleTimerRef.current);
            tumbleTimerRef.current = null;
          }
          sfx.dieLand();
          setP1Dice(finalP1);
          setP2Dice(finalP2);
          setLandTick((s) => s + 1);
          setRolling(false);
        }
      }, 85);
    },
    [config.opponent],
  );

  const callLiar = useCallback(
    (caller: 1 | 2) => {
      if (!currentBid || winner || rolling) return;
      const all = [...p1Dice, ...p2Dice];
      const actual = all.filter((d) => d === currentBid.face || d === 1).length;
      const bidderWon = actual >= currentBid.qty;
      const loser: 1 | 2 = bidderWon ? caller : currentBid.by;

      sfx.explosion();
      emitAsciiFx("explosion");
      const msg = `REVEAL: ${actual}× ${FACES[currentBid.face]} (1s wild) vs bid ${currentBid.qty}×! P${loser} LOSES 1 DIE.`;

      const nextP1 = loser === 1 ? p1Dice.length - 1 : p1Dice.length;
      const nextP2 = loser === 2 ? p2Dice.length - 1 : p2Dice.length;
      setRevealState({ message: msg, nextP1, nextP2, starter: loser });

      if (nextP1 <= 0) {
        setWinner(2);
        if (config.opponent === "friend") {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
      } else if (nextP2 <= 0) {
        setWinner(1);
        emitAsciiFx("win");
        sfx.win();
      }
    },
    [currentBid, winner, rolling, p1Dice, p2Dice, config.opponent],
  );

  const isValidRaise = (q: number, f: number) => {
    if (q > totalDice) return false;
    if (!currentBid) return q >= 1 && f >= 2 && f <= 6;
    return q > currentBid.qty || (q === currentBid.qty && f > currentBid.face);
  };

  const placeBid = useCallback(
    (qty: number, face: number, by: 1 | 2) => {
      if (rolling || qty > totalDice) return;
      if (
        !currentBid
          ? !(qty >= 1 && face >= 2 && face <= 6)
          : !(qty > currentBid.qty || (qty === currentBid.qty && face > currentBid.face))
      ) {
        return;
      }
      sfx.click();
      setCurrentBid({ qty, face, by });
      setBidQty(Math.min(totalDice, face < 6 ? qty : qty + 1));
      setBidFace(face < 6 ? face + 1 : 2);
      setTurn(by === 1 ? 2 : 1);
      if (config.opponent === "friend") setCurtainOpen(false);
    },
    [rolling, currentBid, totalDice, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const timer = setTimeout(() => {
      if (currentBid) {
        const myMatch = p2Dice.filter((d) => d === currentBid.face || d === 1).length;
        const expectedOther = p1Dice.length / 3;
        const threshold =
          config.difficulty === "casual" ? 1.4 : config.difficulty === "tactical" ? 0.9 : 0.4;
        if (currentBid.qty > myMatch + expectedOther + threshold || currentBid.qty >= totalDice) {
          callLiar(2);
          getOpponentComment(config, "Liar's Dice", "Calling your bluff!", "big_play").then(onCommentary);
          return;
        }
      }
      const nextQ = currentBid ? (currentBid.face < 6 ? currentBid.qty : Math.min(totalDice, currentBid.qty + 1)) : 1;
      const nextF = currentBid ? (currentBid.face < 6 ? currentBid.face + 1 : 2) : 3;
      placeBid(nextQ, nextF, 2);
      getOpponentComment(config, "Liar's Dice", `I bid ${nextQ}× ${FACES[nextF]}.`, "move").then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(timer);
  }, [isAiTurn, p1Dice.length, p2Dice, currentBid, totalDice, config, callLiar, placeBid, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner && !revealState) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeDice = turn === 1 || config.opponent !== "friend" ? p1Dice : p2Dice;

  return (
    <div className="flex flex-col items-center gap-5 w-full">
      <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-8 text-xs tabular-nums">
        <span className="text-[#fbbf24] font-bold">P1 DICE: {p1Dice.length}</span>
        <span className="text-[#f43f5e] font-bold">
          {config.opponent === "friend" ? "P2" : "LUNA"} DICE: {p2Dice.length}
        </span>
      </div>

      <div className="border-2 border-[#3f1622] bg-[#0d0609] p-3 sm:p-5 flex flex-col items-center gap-4 w-full max-w-[440px]">
        <div className="text-[9px] sm:text-[10px] text-[#f43f5e] tracking-widest text-center">
          ╔══ VELVET DICE TRAY · 1s ARE WILD ══╗
        </div>
        <span className="text-[11px] text-[#9ca3af]">
          {revealState
            ? "PLAYER 1 DICE"
            : config.opponent === "friend"
              ? `PLAYER ${turn} PRIVATE CUP`
              : "YOUR CUP"}
        </span>
        <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3">
          {(revealState ? p1Dice : activeDice).map((d, i) => (
            <pre
              key={rolling ? `spin-${i}` : `land-${landTick}-${i}`}
              className={`text-[10px] sm:text-xs leading-[1.12] font-bold transition-transform ${
                rolling ? "animate-dice-tumble" : landTick > 0 ? "animate-dice-land" : "hover:scale-105"
              }`}
              style={{ color: rolling ? "#fde68a" : "#fbbf24" }}
            >
              {(DIE_FACES[d] ?? DIE_FACES[1]).join("\n")}
            </pre>
          ))}
        </div>
        {revealState && (
          <>
            <span className="text-[11px] text-[#9ca3af] pt-3 border-t border-[#2a1219] w-full text-center">
              {config.opponent === "friend" ? "PLAYER 2 DICE" : "LUNA DICE"}
            </span>
            <div className="flex flex-wrap justify-center items-center gap-2 sm:gap-3">
              {p2Dice.map((d, i) => (
                <pre
                  key={`rev-${i}`}
                  className="text-[10px] sm:text-xs leading-[1.12] font-bold animate-card-slam"
                  style={{ color: "#f43f5e", animationDelay: `${i * 55}ms` }}
                >
                  {(DIE_FACES[d] ?? DIE_FACES[1]).join("\n")}
                </pre>
              ))}
            </div>
          </>
        )}
      </div>

      {revealState && !winner && (
        <button
          type="button"
          onClick={() => startNextRound(revealState.nextP1, revealState.nextP2, revealState.starter)}
          className="px-5 py-2.5 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer"
        >
          [ NEXT ROUND → ]
        </button>
      )}

      {!winner && !revealState && !isAiTurn && !rolling && (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <div className="flex items-center gap-1 border border-[#2b3040] px-2 py-1">
            <span className="text-[11px] text-[#8e95aa] mr-1">QTY:</span>
            <button
              type="button"
              onClick={() => setBidQty((q) => Math.max(1, q - 1))}
              className="px-2 py-0.5 border border-[#232734] text-xs cursor-pointer"
            >
              -
            </button>
            <span className="px-2 text-sm font-bold tabular-nums">{bidQty}</span>
            <button
              type="button"
              onClick={() => setBidQty((q) => Math.min(totalDice, q + 1))}
              className="px-2 py-0.5 border border-[#232734] text-xs cursor-pointer"
            >
              +
            </button>
          </div>

          <div className="flex items-center gap-1 border border-[#2b3040] px-1.5 py-1">
            {[2, 3, 4, 5, 6].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setBidFace(f)}
                className={`px-1.5 sm:px-2 py-0.5 text-base sm:text-lg cursor-pointer border ${
                  bidFace === f ? "border-[#fbbf24] text-[#fbbf24]" : "border-transparent text-[#8e95aa]"
                }`}
              >
                {FACES[f]}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={!isValidRaise(bidQty, bidFace)}
            onClick={() => placeBid(bidQty, bidFace, turn)}
            className="px-4 py-2 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] disabled:opacity-30 cursor-pointer"
          >
            [ PLACE BID ]
          </button>

          {currentBid && (
            <button
              type="button"
              onClick={() => callLiar(turn)}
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
