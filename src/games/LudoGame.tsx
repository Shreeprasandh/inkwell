"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AsciiDie, useAnimatedDieRoll } from "@/components/AsciiDie";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

// 52-cell outer track coordinates [row, col] on 15x15 Ludo grid (clockwise from Red start (6,1))
const TRACK: Array<[number, number]> = [
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  [0, 7], [0, 8],
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  [7, 14], [8, 14],
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  [14, 7], [14, 6],
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  [7, 0], [6, 0],
];

const SAFE_TRACK = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

// Red (P1) starts at track index 0 -> home column row 7, cols 1..6
const RED_HOME: Array<[number, number]> = [
  [7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6],
];
// Yellow (P2/Luna) starts opposite at track index 26 -> home column row 7, cols 13..8
const YELLOW_HOME: Array<[number, number]> = [
  [7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8],
];

// Token progress: -1 = yard, 0..50 = outer track steps from player's start, 51..56 = home col, 57 = crown!
function getCoord(player: 1 | 2, prog: number): [number, number] | null {
  if (prog < 0 || prog >= 57) return null;
  if (prog <= 50) {
    const idx = ((player === 1 ? 0 : 26) + prog) % 52;
    return TRACK[idx];
  }
  const homeIdx = prog - 51;
  return player === 1 ? RED_HOME[homeIdx] : YELLOW_HOME[homeIdx];
}

function getGlobalTrackIdx(player: 1 | 2, prog: number): number | null {
  if (prog < 0 || prog > 50) return null;
  return ((player === 1 ? 0 : 26) + prog) % 52;
}

interface LudoSnapshot {
  p1Tokens: number[];
  p2Tokens: number[];
  turn: 1 | 2;
  die: number | null;
  spinFace: number;
  rolling: boolean;
  winner: 1 | 2 | null;
  note: string;
}

type LudoIntent = { type: "ROLL" } | { type: "MOVE"; tokenIdx: number };

export function LudoGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [p1Tokens, setP1Tokens] = useState<number[]>([-1, -1, -1, -1]);
  const [p2Tokens, setP2Tokens] = useState<number[]>([-1, -1, -1, -1]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [die, setDie] = useState<number | null>(null);
  const [spinFace, setSpinFace] = useState(6);
  const [rolling, setRolling] = useState(false);
  const [hopJob, setHopJob] = useState<{
    player: 1 | 2;
    tokenIdx: number;
    targetProg: number;
    rolled: number;
  } | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [note, setNote] = useState("ROLL DIE TO DEPLOY FROM YARD");
  const { rollWithPhysics } = useAnimatedDieRoll();
  const rngRef = useRef<(() => number) | null>(null);
  const stepping = hopJob !== null;
  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winner;
  const localSeat = remote?.localSeat ?? 1;
  const canLocalAct = !isAiTurn && !winner && (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: LudoSnapshot) => void>(() => {});

  const activeTokens = turn === 1 ? p1Tokens : p2Tokens;
  const movableIndices = useMemo(() => {
    if (die === null || winner) return [];
    const res: number[] = [];
    activeTokens.forEach((prog, i) => {
      if (prog === -1 && die === 6) res.push(i);
      else if (prog >= 0 && prog + die <= 57) res.push(i);
    });
    return res;
  }, [activeTokens, die, winner]);

  useEffect(() => {
    if (winner === 1) {
      onStatusChange(remote ? `${remote.role === "host" ? "YOU" : remote.peerName} (RED) WIN LUDO!` : "RED (PLAYER 1) WINS LUDO!");
    } else if (winner === 2) {
      onStatusChange(
        remote
          ? `${remote.role === "guest" ? "YOU" : remote.peerName} (GOLD) WIN LUDO!`
          : config.opponent === "friend"
            ? "GOLD (PLAYER 2) WINS LUDO!"
            : "LUNA WINS LUDO!",
      );
    } else {
      onStatusChange(note);
    }
  }, [winner, note, config.opponent, remote, onStatusChange]);

  const rollHostDie = useCallback(() => {
    if (winner || rolling || stepping || die !== null) return;
    setRolling(true);
    const who = turn === 1 ? "P1 RED" : remote ? remote.peerName : config.opponent === "friend" ? "P2 GOLD" : "LUNA";
    const rollMsg = `${who} ROLLING...`;
    setNote(rollMsg);
    pushRef.current({ p1Tokens, p2Tokens, turn, die: null, spinFace, rolling: true, winner: null, note: rollMsg });

    rollWithPhysics({
      onFrame: (face) => setSpinFace(face),
      onSettled: (rolled) => {
        setRolling(false);
        setSpinFace(rolled);
        setDie(rolled);

        const curTokens = turn === 1 ? p1Tokens : p2Tokens;
        const canMove = curTokens.some((p) => (p === -1 && rolled === 6) || (p >= 0 && p + rolled <= 57));
        const resMsg = !canMove
          ? `${who} ROLLED ${rolled} — NO MOVES, TURN PASSES`
          : `${who} ROLLED ${rolled} — PICK A HIGHLIGHTED TOKEN`;
        setNote(resMsg);
        pushRef.current({
          p1Tokens,
          p2Tokens,
          turn,
          die: rolled,
          spinFace: rolled,
          rolling: false,
          winner: null,
          note: resMsg,
        });
      },
    });
  }, [winner, rolling, stepping, die, turn, spinFace, p1Tokens, p2Tokens, config.opponent, remote, rollWithPhysics]);

  // Auto-pass turn cleanly when rolled die has zero legal moves (Host only)
  useEffect(() => {
    if (remote?.role === "guest") return;
    if (die === null || rolling || stepping || winner || movableIndices.length > 0) return;
    const t = setTimeout(() => {
      setDie(null);
      const next = turn === 1 ? 2 : 1;
      setTurn(next);
      const nextNote = `${next === 1 ? "P1 RED" : remote ? remote.peerName : config.opponent === "friend" ? "P2 GOLD" : "LUNA"} TURN — ROLL DIE`;
      setNote(nextNote);
      pushRef.current({ p1Tokens, p2Tokens, turn: next, die: null, spinFace, rolling: false, winner: null, note: nextNote });
    }, 720);
    return () => clearTimeout(t);
  }, [remote, die, rolling, stepping, winner, movableIndices.length, turn, p1Tokens, p2Tokens, spinFace, config.opponent]);

  const moveHostToken = useCallback(
    (tokenIdx: number) => {
      if (die === null || winner || stepping || !movableIndices.includes(tokenIdx)) return;
      const rolled = die;
      const curProg = (turn === 1 ? p1Tokens : p2Tokens)[tokenIdx];
      const nextProg = curProg === -1 ? 0 : curProg + rolled;
      setDie(null);
      setHopJob({ player: turn, tokenIdx, targetProg: nextProg, rolled });
    },
    [die, winner, stepping, movableIndices, turn, p1Tokens, p2Tokens],
  );

  const { sendIntent, pushState } = useRemoteGameSync<LudoSnapshot, LudoIntent>({
    gameId: "ludo",
    remote,
    getSnapshot: () => ({ p1Tokens, p2Tokens, turn, die, spinFace, rolling, winner, note }),
    applySnapshot: (snap) => {
      setP1Tokens(snap.p1Tokens);
      setP2Tokens(snap.p2Tokens);
      setTurn(snap.turn);
      setDie(snap.die);
      setSpinFace(snap.spinFace);
      setRolling(snap.rolling);
      setWinner(snap.winner);
      setNote(snap.note);
      if (snap.rolling) sfx.dice();
      else if (snap.die !== null) sfx.dieLand();
      else sfx.click();
      onScoreChange?.((localSeat === 1 ? snap.p1Tokens : snap.p2Tokens).filter((p) => p === 57).length);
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
    onGuestIntent: (act) => {
      if (turn !== 2) return;
      if (act.type === "ROLL") rollHostDie();
      else if (act.type === "MOVE") moveHostToken(act.tokenIdx);
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const rollDie = useCallback(() => {
    if (!canLocalAct || rolling || stepping || die !== null) return;
    if (remote && remote.role === "guest") {
      sendIntent({ type: "ROLL" });
      return;
    }
    rollHostDie();
  }, [canLocalAct, rolling, stepping, die, remote, sendIntent, rollHostDie]);

  const moveToken = useCallback(
    (tokenIdx: number) => {
      if (!canLocalAct || die === null || stepping || !movableIndices.includes(tokenIdx)) return;
      if (remote && remote.role === "guest") {
        sendIntent({ type: "MOVE", tokenIdx });
        return;
      }
      moveHostToken(tokenIdx);
    },
    [canLocalAct, die, stepping, movableIndices, remote, sendIntent, moveHostToken],
  );

  // Animate step-by-step token hopping along the track (Host)
  useEffect(() => {
    if (!hopJob) return;
    const { player, tokenIdx, targetProg, rolled } = hopJob;
    const curTokens = player === 1 ? p1Tokens : p2Tokens;
    const curProg = curTokens[tokenIdx];

    if (curProg < targetProg) {
      const nextStep = curProg === -1 ? 0 : curProg + 1;
      const t = setTimeout(() => {
        sfx.click();
        if (player === 1) {
          const nextArr = p1Tokens.map((v, i) => (i === tokenIdx ? nextStep : v));
          setP1Tokens(nextArr);
          pushRef.current({ p1Tokens: nextArr, p2Tokens, turn, die: null, spinFace, rolling: false, winner: null, note });
        } else {
          const nextArr = p2Tokens.map((v, i) => (i === tokenIdx ? nextStep : v));
          setP2Tokens(nextArr);
          pushRef.current({ p1Tokens, p2Tokens: nextArr, turn, die: null, spinFace, rolling: false, winner: null, note });
        }
      }, 90);
      return () => clearTimeout(t);
    }

    const t = setTimeout(() => {
      let nextP1 = [...p1Tokens];
      let nextP2 = [...p2Tokens];
      const oppTokens = [...(player === 1 ? p2Tokens : p1Tokens)];
      let captured = false;
      const landingTrack = getGlobalTrackIdx(player, targetProg);
      if (landingTrack !== null && !SAFE_TRACK.has(landingTrack)) {
        oppTokens.forEach((op, oi) => {
          const oppTrack = getGlobalTrackIdx(player === 1 ? 2 : 1, op);
          if (oppTrack === landingTrack) {
            oppTokens[oi] = -1;
            captured = true;
          }
        });
      }

      if (captured) {
        if (player === 1) {
          nextP2 = oppTokens;
          setP2Tokens(oppTokens);
        } else {
          nextP1 = oppTokens;
          setP1Tokens(oppTokens);
        }
        sfx.explosion();
        emitAsciiFx("capture");
      } else if (targetProg === 57) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.drop();
      }

      setHopJob(null);

      if (curTokens.every((p) => p === 57)) {
        setWinner(player);
        const p1Crowned = nextP1.filter((p) => p === 57).length;
        onScoreChange?.(remote ? (localSeat === 1 ? p1Crowned : nextP2.filter((p) => p === 57).length) : p1Crowned);
        pushRef.current({
          p1Tokens: nextP1,
          p2Tokens: nextP2,
          turn: player,
          die: null,
          spinFace,
          rolling: false,
          winner: player,
          note: `${player === 1 ? "RED" : "GOLD"} CROWNED ALL 4!`,
        });
        const localWon = remote ? player === localSeat : player === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
          if (!remote) getOpponentComment(config, "Ludo", "All 4 tokens crowned!", "win").then(onCommentary);
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose", score: p1Crowned });
        return;
      }

      const who = player === 1 ? "P1 RED" : remote ? remote.peerName : config.opponent === "friend" ? "P2 GOLD" : "LUNA";
      const bonus = rolled === 6 || captured || targetProg === 57;
      let nextTurn: 1 | 2 = turn;
      let nextNote = note;
      if (bonus) {
        nextNote = captured
          ? `${who} CAPTURED A TOKEN! BONUS ROLL!`
          : targetProg === 57
            ? `${who} TOKEN CROWNED! BONUS ROLL!`
            : `${who} ROLLED 6 — BONUS ROLL!`;
        setNote(nextNote);
      } else {
        nextTurn = player === 1 ? 2 : 1;
        setTurn(nextTurn);
        nextNote = `${nextTurn === 1 ? "P1 RED" : remote ? remote.peerName : config.opponent === "friend" ? "P2 GOLD" : "LUNA"} TURN — ROLL DIE`;
        setNote(nextNote);
      }

      pushRef.current({
        p1Tokens: nextP1,
        p2Tokens: nextP2,
        turn: nextTurn,
        die: null,
        spinFace,
        rolling: false,
        winner: null,
        note: nextNote,
      });

      if (player === 2 && !remote) {
        const mood = captured ? "big_play" : targetProg === 57 ? "capture" : "move";
        getOpponentComment(
          config,
          "Ludo",
          captured ? "Captured your token!" : `Moved token to ${targetProg}.`,
          mood,
        ).then(onCommentary);
      }
    }, 65);
    return () => clearTimeout(t);
  }, [hopJob, p1Tokens, p2Tokens, turn, spinFace, note, config, remote, localSeat, onCommentary, onMatchEnd, onScoreChange]);

  // AI Roll + Pick
  useEffect(() => {
    if (!isAiTurn || stepping) return;
    if (!rngRef.current) rngRef.current = getMatchRng("ludo");
    const rng = rngRef.current;
    if (die === null && !rolling) {
      const t = setTimeout(() => rollHostDie(), humanThinkMs(config.difficulty, "quick"));
      return () => clearTimeout(t);
    }
    if (die !== null && movableIndices.length > 0) {
      const t = setTimeout(() => {
        let bestIdx = movableIndices[0];
        if (config.difficulty === "casual") {
          bestIdx = movableIndices[Math.floor(rng() * movableIndices.length)];
        } else {
          let bestScore = -Infinity;
          for (const idx of movableIndices) {
            const cur = p2Tokens[idx];
            const nxt = cur === -1 ? 0 : cur + die;
            let score = nxt * 0.5;
            if (cur === -1) score += 35;
            if (nxt === 57) score += 90;
            const curTrack = getGlobalTrackIdx(2, cur);
            const land = getGlobalTrackIdx(2, nxt);
            if (land !== null && !SAFE_TRACK.has(land)) {
              const hits = p1Tokens.some((op) => getGlobalTrackIdx(1, op) === land);
              if (hits) score += 120;
            }
            if (land !== null && SAFE_TRACK.has(land)) score += 24;
            if (config.difficulty === "ruthless") {
              // Escape endangered tiles & avoid parking 1-6 ahead of opponent on unsafe squares
              if (curTrack !== null && !SAFE_TRACK.has(curTrack)) {
                const threatenedNow = p1Tokens.some((op) => {
                  const ot = getGlobalTrackIdx(1, op);
                  if (ot === null) return false;
                  const dist = (curTrack - ot + 52) % 52;
                  return dist >= 1 && dist <= 6;
                });
                if (threatenedNow) score += 26;
              }
              if (land !== null && !SAFE_TRACK.has(land)) {
                const threatenedNext = p1Tokens.some((op) => {
                  const ot = getGlobalTrackIdx(1, op);
                  if (ot === null) return false;
                  const dist = (land - ot + 52) % 52;
                  return dist >= 1 && dist <= 6;
                });
                if (threatenedNext) score -= 28;
              }
              if (nxt >= 51) score += 32; // Safe home corridor push
            }
            score += rng() * 0.5;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = idx;
            }
          }
        }
        moveHostToken(bestIdx);
      }, humanThinkMs(config.difficulty, "quick"));
      return () => clearTimeout(t);
    }
  }, [isAiTurn, stepping, die, rolling, movableIndices, config.difficulty, p1Tokens, p2Tokens, rollHostDie, moveHostToken]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (e.code === "Space" && canLocalAct && die === null && !rolling && !stepping) {
        e.preventDefault();
        rollDie();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalAct, die, rolling, stepping, rollDie]);

  // Build lookup of board cells -> tokens
  const cellTokens = new Map<string, Array<{ player: 1 | 2; idx: number }>>();
  p1Tokens.forEach((p, i) => {
    const c = getCoord(1, p);
    if (c) {
      const k = `${c[0]}-${c[1]}`;
      cellTokens.set(k, [...(cellTokens.get(k) ?? []), { player: 1, idx: i }]);
    }
  });
  p2Tokens.forEach((p, i) => {
    const c = getCoord(2, p);
    if (c) {
      const k = `${c[0]}-${c[1]}`;
      cellTokens.set(k, [...(cellTokens.get(k) ?? []), { player: 2, idx: i }]);
    }
  });

  const trackCoordSet = new Map<string, number>();
  TRACK.forEach(([r, c], i) => trackCoordSet.set(`${r}-${c}`, i));

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-6">
      {/* 15x15 Ludo Board */}
      <div className="border-2 border-[#3b2f1a] bg-[#090807]/90 p-1 sm:p-2">
        <div
          className="grid gap-px sm:gap-0.5"
          style={{ gridTemplateColumns: "repeat(15, minmax(0, 1fr))" }}
        >
          {Array.from({ length: 15 }).map((_, r) =>
            Array.from({ length: 15 }).map((__, c) => {
              const inRedYard = r < 6 && c < 6;
              const inGreenYard = r < 6 && c > 8;
              const inBlueYard = r > 8 && c < 6;
              const inYellowYard = r > 8 && c > 8;
              const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;

              const isRedHome = RED_HOME.some(([hr, hc]) => hr === r && hc === c);
              const isYellowHome = YELLOW_HOME.some(([hr, hc]) => hr === r && hc === c);
              const tIdx = trackCoordSet.get(`${r}-${c}`);
              const isSafe = tIdx !== undefined && SAFE_TRACK.has(tIdx);

              // Yard token slots (positions [2,2],[2,3],[3,2],[3,3] for Red; [11,11],[11,12],[12,11],[12,12] for Yellow)
              const redYardIdx =
                r === 2 && c === 2 ? 0 : r === 2 && c === 3 ? 1 : r === 3 && c === 2 ? 2 : r === 3 && c === 3 ? 3 : -1;
              const yellowYardIdx =
                r === 11 && c === 11 ? 0 : r === 11 && c === 12 ? 1 : r === 12 && c === 11 ? 2 : r === 12 && c === 12 ? 3 : -1;

              const tokensHere = cellTokens.get(`${r}-${c}`) ?? [];
              const yardToken =
                redYardIdx !== -1 && p1Tokens[redYardIdx] === -1
                  ? { player: 1 as const, idx: redYardIdx }
                  : yellowYardIdx !== -1 && p2Tokens[yellowYardIdx] === -1
                    ? { player: 2 as const, idx: yellowYardIdx }
                    : null;

              const interactiveToken =
                yardToken && yardToken.player === turn && movableIndices.includes(yardToken.idx) && canLocalAct
                  ? yardToken
                  : tokensHere.find((t) => t.player === turn && movableIndices.includes(t.idx) && canLocalAct) ?? null;

              let bg = "#0b0b10";
              let border = "#1b1d26";
              if (inRedYard) {
                bg = "rgba(248,113,113,0.12)";
                border = "#3d1e1e";
              } else if (inYellowYard) {
                bg = "rgba(251,191,36,0.12)";
                border = "#3d311a";
              } else if (inGreenYard) {
                bg = "rgba(74,222,128,0.06)";
                border = "#172b1d";
              } else if (inBlueYard) {
                bg = "rgba(56,189,248,0.06)";
                border = "#172536";
              } else if (inCenter) {
                bg = r === 7 && c === 7 ? "rgba(251,191,36,0.22)" : "#13131b";
                border = "#3b2f1a";
              } else if (isRedHome || tIdx === 0) {
                bg = "rgba(248,113,113,0.16)";
                border = "#7f1d1d";
              } else if (isYellowHome || tIdx === 26) {
                bg = "rgba(251,191,36,0.16)";
                border = "#78350f";
              }

              const hasRed = tokensHere.some((t) => t.player === 1);
              const hasYellow = tokensHere.some((t) => t.player === 2);
              const isMovingHere =
                hopJob !== null &&
                tokensHere.some((t) => t.player === hopJob.player && t.idx === hopJob.tokenIdx);

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!interactiveToken}
                  onClick={() => interactiveToken && moveToken(interactiveToken.idx)}
                  className={`w-[17px] h-[17px] sm:w-7 sm:h-7 border flex items-center justify-center text-[9px] sm:text-xs font-bold transition-all ${
                    interactiveToken ? "cursor-pointer scale-110 ring-1 ring-[#f4f1ea]" : "cursor-default"
                  } ${isMovingHere ? "animate-token-hop" : ""}`}
                  style={{ backgroundColor: bg, borderColor: border }}
                >
                  {yardToken ? (
                    <span style={{ color: yardToken.player === 1 ? "#f87171" : "#fbbf24" }}>●</span>
                  ) : hasRed && hasYellow ? (
                    <span className="flex items-center gap-px leading-none text-[7px] sm:text-[9px]">
                      <span className="text-[#f87171]">●</span>
                      <span className="text-[#fbbf24]">●</span>
                    </span>
                  ) : tokensHere.length > 0 ? (
                    <span
                      style={{
                        color: tokensHere[0].player === 1 ? "#f87171" : "#fbbf24",
                      }}
                    >
                      {tokensHere.length > 1 ? tokensHere.length : "●"}
                    </span>
                  ) : r === 7 && c === 7 ? (
                    <span className="text-[#fbbf24]">♔</span>
                  ) : isSafe ? (
                    <span className="text-[#64748b] text-[8px] sm:text-[9px]">★</span>
                  ) : null}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="border border-[#2b2519] bg-[#090807]/90 p-3.5 sm:p-5 flex flex-col items-center gap-4 w-full max-w-[260px] sm:w-auto sm:min-w-[230px]">
        <div className="text-xs space-y-1 text-center">
          <div className="text-[#f87171] font-bold">
            ● P1 RED CROWNED: {p1Tokens.filter((p) => p === 57).length}/4
          </div>
          <div className="text-[#fbbf24] font-bold">
            ● {config.opponent === "friend" ? "P2" : "LUNA"} GOLD CROWNED:{" "}
            {p2Tokens.filter((p) => p === 57).length}/4
          </div>
        </div>

        <AsciiDie
          value={die ?? spinFace}
          rolling={rolling}
          accentColor="#fbbf24"
          disabled={!canLocalAct || rolling || stepping || die !== null}
          onClick={rollDie}
          caption={
            rolling
              ? "ROLLING..."
              : stepping
                ? "STEPPING..."
                : die !== null
                  ? `ROLLED ${die}`
                  : "READY TO ROLL"
          }
        />

        <button
          type="button"
          disabled={!canLocalAct || rolling || stepping || die !== null}
          onClick={rollDie}
          className="px-5 py-2.5 text-xs font-bold border border-[#fbbf24] text-[#fbbf24] hover:bg-amber-500/15 disabled:opacity-35 cursor-pointer"
        >
          {rolling
            ? "[ ROLLING... ]"
            : stepping
              ? "[ MOVING... ]"
              : die !== null
                ? `ROLLED ${die} — MOVE TOKEN`
                : "[ ROLL DIE (SPACE) ]"}
        </button>

        {movableIndices.length > 0 && canLocalAct && (
          <div className="flex flex-wrap justify-center gap-1.5">
            {movableIndices.map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => moveToken(idx)}
                className="px-2.5 py-1 text-[11px] border border-[#e6e4dd] text-[#e6e4dd] hover:bg-white/10 cursor-pointer"
              >
                TOKEN #{idx + 1}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
