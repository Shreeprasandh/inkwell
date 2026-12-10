"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const LETTERS = ["B", "I", "N", "G", "O"];

function shuffledCard(): number[] {
  const nums = Array.from({ length: 25 }, (_, i) => i + 1);
  return shuffleInPlace(nums, getMatchRng("bingo"));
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

function pickAiNumber(aiCard: number[], called: Set<number>, ruthless: boolean): number {
  const open = aiCard.filter((n) => !called.has(n));
  if (open.length === 0) return -1;
  if (!ruthless) {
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

export function BingoGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
}) {
  const [p1Card, setP1Card] = useState<number[]>(() => shuffledCard());
  const [p2Card, setP2Card] = useState<number[]>(() => shuffledCard());
  const [calledList, setCalledList] = useState<number[]>([]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [awaitingPass, setAwaitingPass] = useState(false);
  const [winner, setWinner] = useState<1 | 2 | "DRAW" | null>(null);

  const called = useMemo(() => new Set(calledList), [calledList]);
  const p1Lines = useMemo(() => countCompletedLines(p1Card, called), [p1Card, called]);
  const p2Lines = useMemo(() => countCompletedLines(p2Card, called), [p2Card, called]);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  useEffect(() => {
    if (winner === 1) onStatusChange("B-I-N-G-O! PLAYER 1 WINS!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "B-I-N-G-O! PLAYER 2 WINS!" : "B-I-N-G-O! LUNA WINS!");
    else if (winner === "DRAW") onStatusChange("DOUBLE BINGO — TIE!");
    else if (awaitingPass)
      onStatusChange(`CALLED #${calledList[calledList.length - 1]} — PASS TO PLAYER ${turn === 1 ? 2 : 1}`);
    else
      onStatusChange(
        turn === 1
          ? `P1 TURN (${p1Lines.count}/5 LINES) — PICK A NUMBER`
          : config.opponent === "friend"
            ? `P2 TURN (${p2Lines.count}/5 LINES) — PICK A NUMBER`
            : `LUNA CALLING NEXT NUMBER...`,
      );
  }, [winner, awaitingPass, calledList, turn, p1Lines.count, p2Lines.count, config.opponent, onStatusChange]);

  const callNumber = useCallback(
    (num: number) => {
      if (winner || awaitingPass || called.has(num)) return;
      const nextCalled = new Set(called);
      nextCalled.add(num);
      const nextList = [...calledList, num];
      setCalledList(nextList);

      const nextP1 = countCompletedLines(p1Card, nextCalled).count;
      const nextP2 = countCompletedLines(p2Card, nextCalled).count;

      if (nextP1 > p1Lines.count || nextP2 > p2Lines.count) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.click();
      }

      if (nextP1 >= 5 && nextP2 >= 5) {
        setWinner("DRAW");
        sfx.win();
        onMatchEnd?.({ kind: "draw", score: nextP1 });
        return;
      }
      if (nextP1 >= 5) {
        setWinner(1);
        emitAsciiFx("win");
        sfx.win();
        onMatchEnd?.({ kind: "win", score: nextP1 });
        return;
      }
      if (nextP2 >= 5) {
        setWinner(2);
        if (config.opponent === "friend") {
          emitAsciiFx("win");
          sfx.win();
          onMatchEnd?.({ kind: "win", score: nextP2 });
        } else {
          sfx.lose();
          onMatchEnd?.({ kind: "lose", score: nextP1 });
        }
        return;
      }

      if (config.opponent === "friend") {
        setAwaitingPass(true);
      } else {
        setTurn(turn === 1 ? 2 : 1);
      }
    },
    [winner, awaitingPass, called, calledList, p1Card, p2Card, p1Lines.count, p2Lines.count, config.opponent, turn, onMatchEnd],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => {
      const pick = pickAiNumber(p2Card, called, config.difficulty !== "casual");
      if (pick !== -1) {
        callNumber(pick);
        getOpponentComment(config, "Bingo", `Called number ${pick}.`, "move").then(onCommentary);
      }
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [isAiTurn, p2Card, called, config, callNumber, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#facc15"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeCard = turn === 1 || config.opponent !== "friend" ? p1Card : p2Card;
  const activeLines = turn === 1 || config.opponent !== "friend" ? p1Lines : p2Lines;
  const lastCall = calledList.length > 0 ? calledList[calledList.length - 1] : null;
  const canShuffle =
    !isAiTurn && !winner && ((turn === 1 && calledList.length === 0) || (config.opponent === "friend" && turn === 2 && calledList.length <= 1));

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-xs tabular-nums">
        <span className="text-[#facc15] font-bold">P1 LINES: {Math.min(5, p1Lines.count)}/5</span>
        <span className="text-[#7a7a7a]">|</span>
        <span className="text-[#38bdf8] font-bold">
          {config.opponent === "friend" ? "P2" : "LUNA"} LINES: {Math.min(5, p2Lines.count)}/5
        </span>
        {lastCall !== null && (
          <span
            key={lastCall}
            className="animate-card-slam border border-[#38bdf8] bg-[#38bdf8]/10 px-2 py-0.5 text-[#38bdf8] font-bold"
          >
            LAST CALL: #{lastCall}
          </span>
        )}
      </div>

      <div className="border-2 border-[#3f3818] bg-[#09090b] p-2.5 sm:p-4 max-w-full">
        {/* B I N G O Header */}
        <div className="grid grid-cols-5 gap-1.5 mb-2">
          {LETTERS.map((ch, idx) => {
            const done = idx < activeLines.count;
            return (
              <div
                key={ch}
                className="h-9 border flex items-center justify-center text-base font-bold transition-all"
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
        <div className="grid grid-cols-5 gap-1.5">
          {activeCard.map((num, idx) => {
            const struck = called.has(num);
            const inLine = activeLines.litCells.has(idx);
            const clickable = !struck && !isAiTurn && !winner && !awaitingPass;
            return (
              <button
                key={`${idx}-${struck ? "x" : "o"}`}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && callNumber(num)}
                className={`w-11 h-11 sm:w-14 sm:h-14 border text-xs sm:text-base font-bold flex items-center justify-center transition-colors tabular-nums ${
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
          <span>CALLED: {calledList.length}/25</span>
          {canShuffle && (
            <button
              type="button"
              onClick={() => {
                sfx.click();
                if (turn === 1 || config.opponent !== "friend") setP1Card(shuffledCard());
                else setP2Card(shuffledCard());
              }}
              className="border border-[#3f3818] px-2 py-0.5 text-[#facc15] hover:bg-yellow-500/10 cursor-pointer"
            >
              [ ↻ SHUFFLE CARD ]
            </button>
          )}
        </div>
      </div>

      {awaitingPass && !winner && (
        <button
          type="button"
          onClick={() => {
            sfx.click();
            setAwaitingPass(false);
            setTurn(turn === 1 ? 2 : 1);
            setCurtainOpen(false);
          }}
          className="px-4 py-2 text-xs font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
        >
          [ PASS TO PLAYER {turn === 1 ? 2 : 1} → ]
        </button>
      )}
    </div>
  );
}
