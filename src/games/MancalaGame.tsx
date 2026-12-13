"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

function initPits(): number[] {
  return [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0];
}

function simulateAiPit(pits: number[], pitIdx: number): number {
  const next = [...pits];
  let seeds = next[pitIdx];
  next[pitIdx] = 0;
  let idx = pitIdx;
  while (seeds > 0) {
    idx = (idx + 1) % 14;
    if (idx === 6) continue;
    next[idx]++;
    seeds--;
  }
  let bonus = 0;
  if (idx === 13) bonus += 24;
  if (idx >= 7 && idx <= 12 && next[idx] === 1) {
    const opp = 12 - idx;
    if (next[opp] > 0) {
      next[13] += next[opp] + 1;
      bonus += next[opp] * 4;
    }
  }
  return (next[13] - pits[13]) * 5 + bonus;
}

interface MancalaSnapshot {
  pits: number[];
  turn: 1 | 2;
  activePit: number | null;
  sowing?: boolean;
  gameOver: boolean;
}

export function MancalaGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [pits, setPits] = useState<number[]>(() => initPits());
  const [turn, setTurn] = useState<1 | 2>(1);
  const [activePit, setActivePit] = useState<number | null>(null);
  const [sowing, setSowing] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearActiveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rngRef = useRef<(() => number) | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (clearActiveRef.current) clearTimeout(clearActiveRef.current);
    };
  }, []);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !gameOver && !sowing;
  const localSeat = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && localSeat > 2);
  const p1Name = remote?.seats?.[1]?.name || (remote?.role === "host" ? "YOU" : remote?.peerName || "P1");
  const p2Name = remote?.seats?.[2]?.name || (remote ? (localSeat === 2 ? "YOU" : remote.peerName) : config.opponent === "friend" ? "P2" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !gameOver &&
    !sowing &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: MancalaSnapshot) => void>(() => {});

  useEffect(() => {
    if (gameOver) {
      const p1 = pits[6];
      const p2 = pits[13];
      onStatusChange(
        p1 > p2 ? `${p1Name} WINS (${p1} - ${p2})` : p2 > p1 ? `${p2Name} WINS (${p2} - ${p1})` : `DRAW (${p1} - ${p2})`,
      );
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} SOWING`
            : turn === localSeat
              ? `YOUR TURN · PICK YOUR ${localSeat === 1 ? "BOTTOM (→)" : "TOP (←)"} PIT`
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? "P1 TERRACOTTA TURN — PICK A BOTTOM PIT (→)"
            : config.opponent === "friend"
              ? "P2 LIME TURN — PICK A TOP PIT (←)"
              : "LUNA SOWING SEEDS...",
      );
    }
  }, [gameOver, pits, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const sowHost = useCallback(
    (pitIdx: number) => {
      if (pits[pitIdx] === 0 || gameOver || sowing) return;
      if (clearActiveRef.current) {
        clearTimeout(clearActiveRef.current);
        clearActiveRef.current = null;
      }
      setSowing(true);
      const working = [...pits];
      let seeds = working[pitIdx];
      working[pitIdx] = 0;
      setPits([...working]);
      let idx = pitIdx;

      const step = () => {
        if (seeds > 0) {
          do {
            idx = (idx + 1) % 14;
          } while ((turn === 1 && idx === 13) || (turn === 2 && idx === 6));
          working[idx]++;
          seeds--;
          sfx.drop();
          setActivePit(idx);
          const curArr = [...working];
          setPits(curArr);
          pushRef.current({ pits: curArr, turn, activePit: idx, sowing: true, gameOver: false });
          timerRef.current = setTimeout(step, 85);
          return;
        }

        if (turn === 1 && idx >= 0 && idx <= 5 && working[idx] === 1) {
          const opp = 12 - idx;
          if (working[opp] > 0) {
            working[6] += working[opp] + 1;
            working[opp] = 0;
            working[idx] = 0;
            sfx.capture();
            emitAsciiFx("capture");
          }
        } else if (turn === 2 && idx >= 7 && idx <= 12 && working[idx] === 1) {
          const opp = 12 - idx;
          if (working[opp] > 0) {
            working[13] += working[opp] + 1;
            working[opp] = 0;
            working[idx] = 0;
            sfx.capture();
            emitAsciiFx("capture");
          }
        }

        clearActiveRef.current = setTimeout(() => setActivePit(null), 220);

        const p1Empty = working.slice(0, 6).every((v) => v === 0);
        const p2Empty = working.slice(7, 13).every((v) => v === 0);
        if (p1Empty || p2Empty) {
          working[6] += working.slice(0, 6).reduce((a, b) => a + b, 0);
          working[13] += working.slice(7, 13).reduce((a, b) => a + b, 0);
          for (let i = 0; i < 6; i++) working[i] = 0;
          for (let i = 7; i < 13; i++) working[i] = 0;
          const finalArr = [...working];
          setPits(finalArr);
          onScoreChange?.(remote ? (localSeat === 1 ? finalArr[6] : finalArr[13]) : finalArr[6]);
          setGameOver(true);
          setSowing(false);
          pushRef.current({ pits: finalArr, turn, activePit: null, gameOver: true });
          const localWon = remote
            ? localSeat === 1
              ? finalArr[6] > finalArr[13]
              : finalArr[13] > finalArr[6]
            : finalArr[6] > finalArr[13] || (config.opponent === "friend" && finalArr[13] > finalArr[6]);
          if (localWon) {
            emitAsciiFx("win");
            sfx.win();
          } else if (finalArr[6] !== finalArr[13]) {
            sfx.lose();
          }
          onMatchEnd?.({
            kind: finalArr[6] === finalArr[13] ? "draw" : localWon ? "win" : "lose",
            score: localSeat === 1 ? finalArr[6] : finalArr[13],
          });
          if (turn === 2 && !remote && config.opponent !== "friend") {
            getOpponentComment(
              config,
              "Mancala",
              `Match over: ${finalArr[13]} vs ${finalArr[6]}.`,
              finalArr[13] > finalArr[6] ? "win" : finalArr[6] > finalArr[13] ? "lose" : "draw",
            ).then(onCommentary);
          }
          return;
        }

        const nextArr = [...working];
        onScoreChange?.(remote ? (localSeat === 1 ? nextArr[6] : nextArr[13]) : nextArr[6]);
        setPits(nextArr);
        setSowing(false);
        const extraTurn = (turn === 1 && idx === 6) || (turn === 2 && idx === 13);
        const nextTurn: 1 | 2 = extraTurn ? turn : turn === 1 ? 2 : 1;
        if (extraTurn) {
          onCommentary(`${turn === 1 ? "P1" : remote ? remote.peerName : config.opponent === "friend" ? "P2" : "Luna"} landed in store — EXTRA TURN!`);
        } else {
          setTurn(nextTurn);
          if (turn === 2 && !remote) {
            getOpponentComment(config, "Mancala", `Sowed from pit ${13 - pitIdx}.`, "move").then(onCommentary);
          }
        }
        pushRef.current({ pits: nextArr, turn: nextTurn, activePit: null, sowing: false, gameOver: false });
      };

      timerRef.current = setTimeout(step, 85);
    },
    [pits, gameOver, sowing, turn, config, remote, localSeat, onCommentary, onMatchEnd, onScoreChange],
  );

  const { sendIntent, pushState } = useRemoteGameSync<MancalaSnapshot, { pitIdx: number }>({
    gameId: "mancala",
    remote,
    getSnapshot: () => ({ pits, turn, activePit, sowing, gameOver }),
    applySnapshot: (snap) => {
      setPits(snap.pits);
      setTurn(snap.turn);
      setActivePit(snap.activePit);
      setSowing(Boolean(snap.sowing));
      setGameOver(snap.gameOver);
      if (snap.activePit !== null) sfx.drop();
      onScoreChange?.(isSpectator ? snap.pits[6] : localSeat === 1 ? snap.pits[6] : snap.pits[13]);
      if (snap.gameOver && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const p1 = snap.pits[6];
          const p2 = snap.pits[13];
          const won = localSeat === 1 ? p1 > p2 : p2 > p1;
          if (p1 === p2) {
            onMatchEnd?.({ kind: "draw", score: p1 });
          } else {
            if (won) {
              emitAsciiFx("win");
              sfx.win();
            } else {
              sfx.lose();
            }
            onMatchEnd?.({ kind: won ? "win" : "lose", score: localSeat === 1 ? p1 : p2 });
          }
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat === 2 && turn === 2 && act.pitIdx >= 7 && act.pitIdx <= 12) {
        sowHost(act.pitIdx);
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const sow = useCallback(
    (pitIdx: number) => {
      if (!canLocalAct || pits[pitIdx] === 0) return;
      if (remote && remote.role === "guest") {
        sendIntent({ pitIdx });
        return;
      }
      sowHost(pitIdx);
    },
    [remote, canLocalAct, pits, sendIntent, sowHost],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const legal = [7, 8, 9, 10, 11, 12].filter((i) => pits[i] > 0);
    if (legal.length === 0) return;
    if (!rngRef.current) rngRef.current = getMatchRng("mancala");
    const rng = rngRef.current;

    const timer = setTimeout(() => {
      let chosen = legal[0];
      if (config.difficulty === "casual") {
        chosen = legal[Math.floor(rng() * legal.length)];
      } else if (config.difficulty === "tactical") {
        let best = -Infinity;
        for (const i of legal) {
          // Exact step distance to AI store (13) accounting for full 13-pit lap skipping P1 store (6)
          const wrapsToStore = pits[i] > 0 && (pits[i] - (13 - i)) % 13 === 0;
          const score = (wrapsToStore ? 20 : 0) + pits[i] * 0.5 + rng() * 0.5;
          if (score > best) {
            best = score;
            chosen = i;
          }
        }
      } else {
        let best = -Infinity;
        for (const i of legal) {
          const score = simulateAiPit(pits, i);
          if (score > best) {
            best = score;
            chosen = i;
          }
        }
      }
      sowHost(chosen);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(timer);
  }, [isAiTurn, pits, config.difficulty, sowHost]);

  const topPits = [12, 11, 10, 9, 8, 7];
  const botPits = [0, 1, 2, 3, 4, 5];

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="text-[10px] text-[#a3e635]/70 tracking-widest">
        ← {remote ? p2Name : config.opponent === "friend" ? "PLAYER 2" : "LUNA"} SOWS LEFT
      </div>

      <div className="border-2 border-[#3b2820] bg-[#0b0806]/90 p-3 sm:p-5 w-full max-w-3xl">
        <div className="text-[10px] text-[#e87949]/80 pb-2 text-center tracking-widest">
          ╔══ MANCALA · KALAH TRAY ══╗
        </div>
        <div className="grid grid-cols-8 gap-1 sm:gap-2 items-center">
          {/* P2 Store */}
          <div
            className="row-span-2 h-28 sm:h-32 border flex flex-col items-center justify-center gap-1"
            style={{
              borderColor: activePit === 13 ? "#a3e635" : "#3b2820",
              color: "#a3e635",
            }}
          >
            <span className="text-[9px] sm:text-[10px] opacity-70">
              {remote ? p2Name : config.opponent === "friend" ? "P2" : "LUNA"}
            </span>
            <span className="text-xl sm:text-2xl font-bold">{pits[13]}</span>
          </div>

          {topPits.map((idx) => {
            const canClick =
              turn === 2 &&
              (config.opponent === "friend" || (remote?.localSeat === 2 && remote.status === "connected")) &&
              pits[idx] > 0 &&
              !gameOver &&
              !sowing;
            return (
              <button
                key={idx}
                type="button"
                disabled={!canClick}
                onClick={() => canClick && sow(idx)}
                className={`h-13 sm:h-14 border flex flex-col items-center justify-center transition-all ${
                  canClick ? "cursor-pointer hover:bg-lime-500/10" : "cursor-default"
                }`}
                style={{
                  borderColor: activePit === idx ? "#a3e635" : "#2d221c",
                  color: "#a3e635",
                }}
              >
                <span className="text-sm sm:text-base font-bold">{pits[idx]}</span>
                <span className="text-[9px] opacity-60 hidden sm:inline">
                  {"•".repeat(Math.min(6, pits[idx]))}
                </span>
              </button>
            );
          })}

          {/* P1 Store */}
          <div
            className="row-span-2 h-28 sm:h-32 border flex flex-col items-center justify-center gap-1"
            style={{
              borderColor: activePit === 6 ? "#e87949" : "#3b2820",
              color: "#e87949",
            }}
          >
            <span className="text-[9px] sm:text-[10px] opacity-70">{remote ? p1Name : "P1"}</span>
            <span className="text-xl sm:text-2xl font-bold">{pits[6]}</span>
          </div>

          {botPits.map((idx) => {
            const canClick =
              turn === 1 &&
              (!remote || (remote.localSeat === 1 && remote.status === "connected")) &&
              pits[idx] > 0 &&
              !gameOver &&
              !sowing;
            return (
              <button
                key={idx}
                type="button"
                disabled={!canClick}
                onClick={() => canClick && sow(idx)}
                className={`h-13 sm:h-14 border flex flex-col items-center justify-center transition-all ${
                  canClick ? "cursor-pointer hover:bg-orange-500/10" : "cursor-default"
                }`}
                style={{
                  borderColor: activePit === idx ? "#e87949" : "#2d221c",
                  color: "#e87949",
                }}
              >
                <span className="text-sm sm:text-base font-bold">{pits[idx]}</span>
                <span className="text-[9px] opacity-60 hidden sm:inline">
                  {"•".repeat(Math.min(6, pits[idx]))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="text-[10px] text-[#e87949]/70 tracking-widest">
        PLAYER 1 SOWS RIGHT →
      </div>
    </div>
  );
}
