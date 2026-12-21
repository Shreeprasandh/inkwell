"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { AsciiDie, useAnimatedDieRoll } from "@/components/AsciiDie";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

// 52-cell outer track coordinates [row, col] on 15x15 Ludo grid (clockwise from Red start [6,1])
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

// 4 corner home columns [51..56] -> center [7,7] at 57
const CORNER_HOMES: Array<Array<[number, number]>> = [
  // 0 = RED (Top-Left, start track 0)
  [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6]],
  // 1 = GREEN (Top-Right, start track 13)
  [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]],
  // 2 = YELLOW (Bottom-Right, start track 26)
  [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9], [7, 8]],
  // 3 = BLUE (Bottom-Left, start track 39)
  [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7], [8, 7]],
];

const CORNER_STARTS = [0, 13, 26, 39] as const;

const CORNER_META = [
  { name: "RED", hex: "#f87171", bot: "YOU" },
  { name: "GREEN", hex: "#4ade80", bot: "NOVA" },
  { name: "GOLD", hex: "#fbbf24", bot: "LUNA" },
  { name: "BLUE", hex: "#38bdf8", bot: "KAI" },
] as const;

const YARD_SLOTS: Array<Array<[number, number]>> = [
  [[2, 2], [2, 3], [3, 2], [3, 3]],       // 0 RED
  [[2, 11], [2, 12], [3, 11], [3, 12]],   // 1 GREEN
  [[11, 11], [11, 12], [12, 11], [12, 12]], // 2 GOLD
  [[11, 2], [11, 3], [12, 2], [12, 3]],   // 3 BLUE
];

function cornersForCount(count: 2 | 3 | 4): number[] {
  if (count === 2) return [0, 2]; // Diagonal Red vs Gold
  if (count === 3) return [0, 1, 2];
  return [0, 1, 2, 3];
}

function getCoord(corner: number, prog: number): [number, number] | null {
  if (prog < 0 || prog >= 57) return null;
  if (prog <= 50) {
    const idx = (CORNER_STARTS[corner] + prog) % 52;
    return TRACK[idx];
  }
  return CORNER_HOMES[corner][prog - 51];
}

function getGlobalTrackIdx(corner: number, prog: number): number | null {
  if (prog < 0 || prog > 50) return null;
  return (CORNER_STARTS[corner] + prog) % 52;
}

interface LudoSnapshot {
  tokensByCorner: number[][];
  activeCorners: number[];
  turnCorner: number;
  die: number | null;
  spinFace: number;
  rolling: boolean;
  stepping?: boolean;
  winnerCorner: number | null;
  note: string;
}

type LudoIntent = { type: "ROLL" } | { type: "MOVE"; tokenIdx: number };

const INITIAL_4_TOKENS = () => [
  [-1, -1, -1, -1],
  [-1, -1, -1, -1],
  [-1, -1, -1, -1],
  [-1, -1, -1, -1],
];

export function LudoGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const remoteRequiredSeats = remote
    ? Math.min(4, Math.max(2, ...remote.seats.map((s) => s.seat)))
    : 2;
  const defaultCount: 2 | 3 | 4 = remote
    ? (remoteRequiredSeats as 2 | 3 | 4)
    : config.opponent === "friend"
      ? 2
      : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultCount);
  const [tokensByCorner, setTokensByCorner] = useState<number[][]>(INITIAL_4_TOKENS);
  const [turnCorner, setTurnCorner] = useState<number>(0);
  const [die, setDie] = useState<number | null>(null);
  const [spinFace, setSpinFace] = useState(6);
  const [rolling, setRolling] = useState(false);
  const [hopJob, setHopJob] = useState<{
    corner: number;
    tokenIdx: number;
    targetProg: number;
    rolled: number;
  } | null>(null);
  const [winnerCorner, setWinnerCorner] = useState<number | null>(null);
  const [hasMovedOnce, setHasMovedOnce] = useState(false);
  const [note, setNote] = useState("ROLL DIE TO DEPLOY FROM YARD");
  const { rollWithPhysics } = useAnimatedDieRoll();
  const rngRef = useRef<(() => number) | null>(null);

  const effectiveCount: 2 | 3 | 4 =
    remote && remote.role === "host" && !hasMovedOnce
      ? (Math.max(seatCount, remoteRequiredSeats) as 2 | 3 | 4)
      : seatCount;
  const activeCorners = useMemo(() => cornersForCount(effectiveCount), [effectiveCount]);
  const stepping = hopJob !== null;
  const [remoteStepping, setRemoteStepping] = useState(false);

  const localSeat = remote?.localSeat ?? 1;
  const localCorner: number | null = activeCorners[localSeat - 1] ?? null;

  const isSeatOfflineFallback = useCallback(
    (corner: number) => {
      if (!remote || remote.role !== "host") return false;
      const seatIdx = activeCorners.indexOf(corner);
      if (seatIdx <= 0) return false;
      const entry = remote.seats.find((s) => s.seat === seatIdx + 1);
      return !entry || !entry.connected;
    },
    [remote, activeCorners],
  );

  const isBotSeat = useCallback(
    (corner: number) =>
      (!remote && (config.opponent === "luna" || config.opponent === "ollama") && corner !== 0) ||
      isSeatOfflineFallback(corner),
    [remote, config.opponent, isSeatOfflineFallback],
  );

  const [guestPending, setGuestPending] = useState(false);
  const isAiTurn = isBotSeat(turnCorner) && winnerCorner === null && (!remote || remote.status === "connected");
  const canLocalAct =
    !isAiTurn &&
    winnerCorner === null &&
    !stepping &&
    !remoteStepping &&
    !guestPending &&
    (!remote ||
      (remote.status === "connected" &&
        localCorner !== null &&
        activeCorners.includes(localCorner) &&
        turnCorner === localCorner));

  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: LudoIntent, fromSeat: SeatNumber) => void>(() => {});
  const onCommentaryRef = useRef(onCommentary);
  const remoteRoleRef = useRef(remote?.role ?? null);
  useEffect(() => {
    onCommentaryRef.current = onCommentary;
    remoteRoleRef.current = remote?.role ?? null;
  });

  const getSeatLabel = useCallback(
    (corner: number) => {
      if (remote) {
        const seatIdx = activeCorners.indexOf(corner);
        const seatNum = seatIdx === -1 ? 1 : seatIdx + 1;
        if (seatNum === localSeat) return `YOU (${CORNER_META[corner].name})`;
        const entry = remote.seats.find((s) => s.seat === seatNum);
        if (entry) {
          return `${entry.name}${entry.connected ? "" : " OFF"} (${CORNER_META[corner].name})`;
        }
        return `BOT P${seatNum} (${CORNER_META[corner].name})`;
      }
      if (config.opponent === "friend") {
        const seatNum = activeCorners.indexOf(corner) + 1;
        return `P${seatNum} ${CORNER_META[corner].name}`;
      }
      if (corner === 0) return "YOU (RED)";
      return `${CORNER_META[corner].bot} (${CORNER_META[corner].name})`;
    },
    [remote, activeCorners, localSeat, config.opponent],
  );

  const { sendIntent, pushState } = useRemoteGameSync<LudoSnapshot, LudoIntent>({
    gameId: "ludo",
    remote,
    getSnapshot: () => ({
      tokensByCorner,
      activeCorners,
      turnCorner,
      die,
      spinFace,
      rolling,
      stepping,
      winnerCorner,
      note,
    }),
    applySnapshot: (snap) => {
      const nextCount = (snap.activeCorners.length === 2 || snap.activeCorners.length === 3 || snap.activeCorners.length === 4
        ? snap.activeCorners.length
        : 2) as 2 | 3 | 4;
      setSeatCount(nextCount);
      setTokensByCorner(snap.tokensByCorner);
      setTurnCorner(snap.turnCorner);
      setDie(snap.die);
      setSpinFace(snap.spinFace);
      setRolling(snap.rolling);
      setRemoteStepping(Boolean(snap.stepping));
      setGuestPending(false);
      setWinnerCorner(snap.winnerCorner);
      setNote(snap.note);
      if (snap.rolling) sfx.dice();
      else if (snap.die !== null) sfx.dieLand();
      else sfx.click();
      const myCorner = snap.activeCorners[localSeat - 1] ?? null;
      if (myCorner !== null) {
        onScoreChange?.((snap.tokensByCorner[myCorner] ?? []).filter((p) => p === 57).length);
      }
      if (snap.winnerCorner !== null && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (myCorner !== null) {
          const won = snap.winnerCorner === myCorner;
          if (won) {
            emitAsciiFx("win");
            sfx.win();
          } else {
            sfx.lose();
          }
          const winSeatIdx = snap.activeCorners.indexOf(snap.winnerCorner);
          onMatchEnd?.({
            kind: won ? "win" : "lose",
            winnerSeat: winSeatIdx >= 0 ? ((winSeatIdx + 1) as SeatNumber) : undefined,
          });
        }
      }
    },
    restoreHostCheckpoint: (saved) => {
      const cp = saved as LudoSnapshot | null;
      if (!cp || !Array.isArray(cp.tokensByCorner)) return;
      const count = (cp.activeCorners?.length === 3 ? 3 : cp.activeCorners?.length === 4 ? 4 : 2) as 2 | 3 | 4;
      setSeatCount(count);
      setTokensByCorner(cp.tokensByCorner);
      setTurnCorner(cp.turnCorner);
      setDie(cp.die);
      setSpinFace(cp.spinFace);
      // Clear transient animations so a Host reload mid-hop or mid-roll never locks out Seat 1 or freezes dice
      setRolling(false);
      setRemoteStepping(false);
      setHopJob(null);
      setGuestPending(false);
      setWinnerCorner(cp.winnerCorner);
      setNote(cp.rolling || cp.stepping ? `${CORNER_META[cp.turnCorner]?.name ?? "PLAYER"} TURN — ROLL DIE` : cp.note);
      if (cp.tokensByCorner.some((arr) => arr.some((p) => p >= 0)) || cp.turnCorner !== 0 || cp.die !== null) {
        setHasMovedOnce(true);
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  const pushStateRef = useRef(pushState);
  useEffect(() => {
    pushStateRef.current = pushState;
  });

  // Broadcast expanded activeCorners if a higher seat (e.g. Seat 4) joins before the first roll
  const lastBroadcastCountRef = useRef<number>(defaultCount);
  useEffect(() => {
    if (!remote || remote.role !== "host" || hasMovedOnce || rolling || stepping) return;
    if (effectiveCount !== lastBroadcastCountRef.current) {
      lastBroadcastCountRef.current = effectiveCount;
      pushStateRef.current({
        tokensByCorner,
        activeCorners,
        turnCorner: 0,
        die: null,
        spinFace,
        rolling: false,
        winnerCorner: null,
        note: `${effectiveCount}P LUDO READY · ROLL DIE TO DEPLOY`,
      });
    }
  }, [remote, effectiveCount, hasMovedOnce, rolling, stepping, tokensByCorner, activeCorners, spinFace]);

  const changeSeatCount = useCallback(
    (n: 2 | 3 | 4) => {
      if ((remote && remote.role !== "host") || hasMovedOnce || rolling || stepping) return;
      if (remote && n < remoteRequiredSeats) return;
      const freshTokens = INITIAL_4_TOKENS();
      const nextCorners = cornersForCount(n);
      const nextNote = `${n}P LUDO READY · ROLL DIE TO DEPLOY`;
      setSeatCount(n);
      setTokensByCorner(freshTokens);
      setTurnCorner(0);
      setDie(null);
      setWinnerCorner(null);
      setNote(nextNote);
      sfx.click();
      if (remote?.role === "host") {
        pushState({
          tokensByCorner: freshTokens,
          activeCorners: nextCorners,
          turnCorner: 0,
          die: null,
          spinFace,
          rolling: false,
          winnerCorner: null,
          note: nextNote,
        });
      }
    },
    [remote, remoteRequiredSeats, hasMovedOnce, rolling, stepping, pushState, spinFace],
  );

  const nextActiveCorner = useCallback(
    (fromCorner: number) => {
      const idx = activeCorners.indexOf(fromCorner);
      return activeCorners[(idx + 1) % activeCorners.length];
    },
    [activeCorners],
  );

  const movableIndices = useMemo(() => {
    if (die === null || winnerCorner !== null) return [];
    const curTokens = tokensByCorner[turnCorner] ?? [-1, -1, -1, -1];
    const res: number[] = [];
    curTokens.forEach((prog, i) => {
      if (prog === -1 && die === 6) res.push(i);
      else if (prog >= 0 && prog + die <= 57) res.push(i);
    });
    return res;
  }, [tokensByCorner, turnCorner, die, winnerCorner]);

  useEffect(() => {
    if (winnerCorner !== null) {
      onStatusChange(`${getSeatLabel(winnerCorner)} CROWNED ALL 4 — WINS LUDO!`);
    } else {
      onStatusChange(note);
    }
  }, [winnerCorner, note, getSeatLabel, onStatusChange]);

  const rollHostDie = useCallback(() => {
    if (winnerCorner !== null || rolling || stepping || die !== null) return;
    setRolling(true);
    setHasMovedOnce(true);
    const who = getSeatLabel(turnCorner);
    const rollMsg = `${who} ROLLING...`;
    setNote(rollMsg);
    pushState({
      tokensByCorner,
      activeCorners,
      turnCorner,
      die: null,
      spinFace,
      rolling: true,
      winnerCorner: null,
      note: rollMsg,
    });

    rollWithPhysics({
      onFrame: (face) => setSpinFace(face),
      onSettled: (rolled) => {
        setRolling(false);
        setSpinFace(rolled);
        setDie(rolled);

        const curTokens = tokensByCorner[turnCorner] ?? [];
        const canMove = curTokens.some(
          (p) => (p === -1 && rolled === 6) || (p >= 0 && p + rolled <= 57),
        );
        const resMsg = !canMove
          ? `${who} ROLLED ${rolled} — NO MOVES, TURN PASSES`
          : `${who} ROLLED ${rolled} — PICK A HIGHLIGHTED TOKEN`;
        setNote(resMsg);
        pushStateRef.current({
          tokensByCorner,
          activeCorners,
          turnCorner,
          die: rolled,
          spinFace: rolled,
          rolling: false,
          winnerCorner: null,
          note: resMsg,
        });
      },
    });
  }, [
    winnerCorner,
    rolling,
    stepping,
    die,
    getSeatLabel,
    turnCorner,
    tokensByCorner,
    activeCorners,
    spinFace,
    rollWithPhysics,
    pushState,
  ]);

  // Auto-pass turn cleanly when rolled die has zero legal moves (Host only)
  useEffect(() => {
    if (remoteRoleRef.current === "guest") return;
    if (die === null || rolling || stepping || winnerCorner !== null || movableIndices.length > 0) return;
    const passMs = isAiTurn ? 460 : 720;
    const t = setTimeout(() => {
      setDie(null);
      const next = nextActiveCorner(turnCorner);
      setTurnCorner(next);
      const nextNote = `${getSeatLabel(next)} TURN — ROLL DIE`;
      setNote(nextNote);
      pushStateRef.current({
        tokensByCorner,
        activeCorners,
        turnCorner: next,
        die: null,
        spinFace,
        rolling: false,
        winnerCorner: null,
        note: nextNote,
      });
    }, passMs);
    return () => clearTimeout(t);
  }, [
    die,
    rolling,
    stepping,
    winnerCorner,
    movableIndices.length,
    isAiTurn,
    nextActiveCorner,
    turnCorner,
    getSeatLabel,
    tokensByCorner,
    activeCorners,
    spinFace,
  ]);

  const moveHostToken = useCallback(
    (tokenIdx: number) => {
      if (die === null || winnerCorner !== null || stepping || !movableIndices.includes(tokenIdx)) return;
      const rolled = die;
      const curProg = (tokensByCorner[turnCorner] ?? [])[tokenIdx];
      const nextProg = curProg === -1 ? 0 : curProg + rolled;
      const moveNote = `${getSeatLabel(turnCorner)} MOVING TOKEN...`;
      setDie(null);
      setHasMovedOnce(true);
      setNote(moveNote);
      setHopJob({ corner: turnCorner, tokenIdx, targetProg: nextProg, rolled });
      pushState({
        tokensByCorner,
        activeCorners,
        turnCorner,
        die: null,
        spinFace,
        rolling: false,
        stepping: true,
        winnerCorner: null,
        note: moveNote,
      });
    },
    [die, winnerCorner, stepping, movableIndices, tokensByCorner, turnCorner, activeCorners, spinFace, getSeatLabel, pushState],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      const expectedCorner = activeCorners[fromSeat - 1];
      if (expectedCorner === undefined || turnCorner !== expectedCorner) return;
      if (act.type === "ROLL") rollHostDie();
      else if (act.type === "MOVE") moveHostToken(act.tokenIdx);
    };
  }, [activeCorners, turnCorner, rollHostDie, moveHostToken]);

  const rollDie = useCallback(() => {
    if (!canLocalAct || rolling || stepping || die !== null) return;
    if (remote && remote.role === "guest") {
      setGuestPending(true);
      sendIntent({ type: "ROLL" });
      return;
    }
    rollHostDie();
  }, [canLocalAct, rolling, stepping, die, remote, sendIntent, rollHostDie]);

  const moveToken = useCallback(
    (tokenIdx: number) => {
      if (!canLocalAct || die === null || stepping || !movableIndices.includes(tokenIdx)) return;
      if (remote && remote.role === "guest") {
        setGuestPending(true);
        sendIntent({ type: "MOVE", tokenIdx });
        return;
      }
      moveHostToken(tokenIdx);
    },
    [canLocalAct, die, stepping, movableIndices, remote, sendIntent, moveHostToken],
  );

  // Step-by-step token hopping along the 52-tile loop + home column
  useEffect(() => {
    if (!hopJob) return;
    const { corner, tokenIdx, targetProg, rolled } = hopJob;
    const curTokens = tokensByCorner[corner] ?? [];
    const curProg = curTokens[tokenIdx];

    if (curProg < targetProg) {
      const nextStep = curProg === -1 ? 0 : curProg + 1;
      const t = setTimeout(() => {
        sfx.click();
        const updated = tokensByCorner.map((arr, c) =>
          c === corner ? arr.map((v, i) => (i === tokenIdx ? nextStep : v)) : arr,
        );
        setTokensByCorner(updated);
        pushStateRef.current({
          tokensByCorner: updated,
          activeCorners,
          turnCorner,
          die: null,
          spinFace,
          rolling: false,
          stepping: true,
          winnerCorner: null,
          note,
        });
      }, 85);
      return () => clearTimeout(t);
    }

    const t = setTimeout(() => {
      let nextAll = tokensByCorner.map((arr) => [...arr]);
      const landingTrack = getGlobalTrackIdx(corner, targetProg);
      const capturedNames: string[] = [];

      if (landingTrack !== null && !SAFE_TRACK.has(landingTrack)) {
        nextAll = nextAll.map((arr, otherCorner) => {
          if (otherCorner === corner || !activeCorners.includes(otherCorner)) return arr;
          return arr.map((op) => {
            const oppTrack = getGlobalTrackIdx(otherCorner, op);
            if (oppTrack === landingTrack) {
              capturedNames.push(CORNER_META[otherCorner].name);
              return -1;
            }
            return op;
          });
        });
      }

      const captured = capturedNames.length > 0;
      if (captured) {
        setTokensByCorner(nextAll);
        sfx.explosion();
        emitAsciiFx("capture");
      } else if (targetProg === 57) {
        sfx.capture();
        emitAsciiFx("capture");
      } else {
        sfx.drop();
      }

      setHopJob(null);

      if (nextAll[corner].every((p) => p === 57)) {
        setWinnerCorner(corner);
        const myCrowned = localCorner !== null ? (nextAll[localCorner] ?? []).filter((p) => p === 57).length : 0;
        onScoreChange?.(myCrowned);
        const winMsg = `${getSeatLabel(corner)} CROWNED ALL 4!`;
        pushStateRef.current({
          tokensByCorner: nextAll,
          activeCorners,
          turnCorner: corner,
          die: null,
          spinFace,
          rolling: false,
          winnerCorner: corner,
          note: winMsg,
        });
        const localWon = remoteRoleRef.current
          ? corner === localCorner
          : corner === 0 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
          if (!remoteRoleRef.current) {
            getOpponentComment(config, "Ludo", `${CORNER_META[corner].bot} crowned all 4 tokens!`, "win").then((m) =>
              onCommentaryRef.current(m),
            );
          }
        }
        const winSeatIdx = activeCorners.indexOf(corner);
        onMatchEnd?.({
          kind: localWon ? "win" : "lose",
          score: myCrowned,
          winnerSeat: winSeatIdx >= 0 ? ((winSeatIdx + 1) as SeatNumber) : undefined,
        });
        return;
      }

      const who = getSeatLabel(corner);
      const bonus = rolled === 6 || captured || targetProg === 57;
      let nextCorner = corner;
      let nextNote = note;
      if (bonus) {
        nextNote = captured
          ? `${who} CAPTURED ${capturedNames[0]}! BONUS ROLL!`
          : targetProg === 57
            ? `${who} TOKEN CROWNED! BONUS ROLL!`
            : `${who} ROLLED 6 — BONUS ROLL!`;
        setNote(nextNote);
      } else {
        nextCorner = nextActiveCorner(corner);
        setTurnCorner(nextCorner);
        nextNote = `${getSeatLabel(nextCorner)} TURN — ROLL DIE`;
        setNote(nextNote);
      }

      pushStateRef.current({
        tokensByCorner: nextAll,
        activeCorners,
        turnCorner: nextCorner,
        die: null,
        spinFace,
        rolling: false,
        winnerCorner: null,
        note: nextNote,
      });

      if (isBotSeat(corner)) {
        const mood = captured ? "big_play" : targetProg === 57 ? "capture" : "move";
        getOpponentComment(
          config,
          "Ludo",
          captured ? `${CORNER_META[corner].bot} captured ${capturedNames[0]}!` : `Moved token to ${targetProg}.`,
          mood,
        ).then((m) => onCommentaryRef.current(m));
      }
    }, 65);
    return () => clearTimeout(t);
  }, [
    hopJob,
    tokensByCorner,
    activeCorners,
    turnCorner,
    spinFace,
    note,
    localCorner,
    config,
    getSeatLabel,
    nextActiveCorner,
    isBotSeat,
    onMatchEnd,
    onScoreChange,
  ]);

  // Multi-Bot AI Roll + Smart Capture/Threat Selection
  useEffect(() => {
    if (!isAiTurn || stepping) return;
    if (!rngRef.current) rngRef.current = getMatchRng("ludo");
    const rng = rngRef.current;

    if (die === null && !rolling) {
      const rollMs = effectiveCount > 2 ? 680 + rng() * 340 : 820 + rng() * 400;
      const t = setTimeout(() => rollHostDie(), rollMs);
      return () => clearTimeout(t);
    }

    if (die !== null && movableIndices.length > 0) {
      const pickMs = movableIndices.length === 1 ? 450 : effectiveCount > 2 ? 650 : 800;
      const botTokens = tokensByCorner[turnCorner] ?? [];
      const oppTrackSet = new Set<number>();
      activeCorners.forEach((c) => {
        if (c === turnCorner) return;
        (tokensByCorner[c] ?? []).forEach((op) => {
          const ot = getGlobalTrackIdx(c, op);
          if (ot !== null) oppTrackSet.add(ot);
        });
      });

      const t = setTimeout(() => {
        let bestIdx = movableIndices[0];
        if (config.difficulty === "casual") {
          bestIdx = movableIndices[Math.floor(rng() * movableIndices.length)];
        } else {
          let bestScore = -Infinity;
          for (const idx of movableIndices) {
            const cur = botTokens[idx];
            const nxt = cur === -1 ? 0 : cur + die;
            let score = nxt * 0.5;
            if (cur === -1) score += 35;
            if (nxt === 57) score += 90;
            const curTrack = getGlobalTrackIdx(turnCorner, cur);
            const land = getGlobalTrackIdx(turnCorner, nxt);
            if (land !== null && !SAFE_TRACK.has(land) && oppTrackSet.has(land)) {
              score += 120;
            }
            if (land !== null && SAFE_TRACK.has(land)) score += 24;
            if (config.difficulty === "ruthless") {
              if (curTrack !== null && !SAFE_TRACK.has(curTrack)) {
                const threatenedNow = Array.from(oppTrackSet).some((ot) => {
                  const dist = (curTrack - ot + 52) % 52;
                  return dist >= 1 && dist <= 6;
                });
                if (threatenedNow) score += 26;
              }
              if (land !== null && !SAFE_TRACK.has(land)) {
                const threatenedNext = Array.from(oppTrackSet).some((ot) => {
                  const dist = (land - ot + 52) % 52;
                  return dist >= 1 && dist <= 6;
                });
                if (threatenedNext) score -= 28;
              }
              if (nxt >= 51) score += 32;
            }
            score += rng() * 0.5;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = idx;
            }
          }
        }
        moveHostToken(bestIdx);
      }, pickMs);
      return () => clearTimeout(t);
    }
  }, [
    isAiTurn,
    stepping,
    die,
    rolling,
    effectiveCount,
    movableIndices,
    tokensByCorner,
    turnCorner,
    activeCorners,
    config.difficulty,
    rollHostDie,
    moveHostToken,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        if (canLocalAct && die === null && !rolling && !stepping) {
          rollDie();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canLocalAct, die, rolling, stepping, rollDie]);

  // Lookup map of active board cell -> all tokens standing there
  const cellTokens = new Map<string, Array<{ corner: number; idx: number }>>();
  activeCorners.forEach((corner) => {
    (tokensByCorner[corner] ?? []).forEach((p, i) => {
      const c = getCoord(corner, p);
      if (c) {
        const k = `${c[0]}-${c[1]}`;
        cellTokens.set(k, [...(cellTokens.get(k) ?? []), { corner, idx: i }]);
      }
    });
  });

  const trackCoordSet = new Map<string, number>();
  TRACK.forEach(([r, c], i) => trackCoordSet.set(`${r}-${c}`, i));

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-5 sm:gap-6">
      {/* 15x15 4-Corner Ludo Board */}
      <div className="border-2 border-[#3b2f1a] bg-[#090807]/90 p-1 sm:p-2">
        <div
          className="grid gap-px sm:gap-0.5"
          style={{ gridTemplateColumns: "repeat(15, minmax(0, 1fr))" }}
        >
          {Array.from({ length: 15 }).map((_, r) =>
            Array.from({ length: 15 }).map((__, c) => {
              const yardCorner =
                r < 6 && c < 6
                  ? 0
                  : r < 6 && c > 8
                    ? 1
                    : r > 8 && c > 8
                      ? 2
                      : r > 8 && c < 6
                        ? 3
                        : -1;
              const inCenter = r >= 6 && r <= 8 && c >= 6 && c <= 8;
              const homeCorner = CORNER_HOMES.findIndex((lane) =>
                lane.some(([hr, hc]) => hr === r && hc === c),
              );
              const tIdx = trackCoordSet.get(`${r}-${c}`);
              const isSafe = tIdx !== undefined && SAFE_TRACK.has(tIdx);
              const startCorner = tIdx !== undefined ? CORNER_STARTS.indexOf(tIdx as 0 | 13 | 26 | 39) : -1;

              let yardToken: { corner: number; idx: number } | null = null;
              if (yardCorner !== -1 && activeCorners.includes(yardCorner)) {
                const slotIdx = YARD_SLOTS[yardCorner].findIndex(([yr, yc]) => yr === r && yc === c);
                if (slotIdx !== -1 && (tokensByCorner[yardCorner]?.[slotIdx] ?? 0) === -1) {
                  yardToken = { corner: yardCorner, idx: slotIdx };
                }
              }

              const tokensHere = cellTokens.get(`${r}-${c}`) ?? [];
              const interactiveToken =
                yardToken && yardToken.corner === turnCorner && movableIndices.includes(yardToken.idx) && canLocalAct
                  ? yardToken
                  : tokensHere.find(
                      (t) => t.corner === turnCorner && movableIndices.includes(t.idx) && canLocalAct,
                    ) ?? null;

              let bg = "#0b0b0d";
              let border = "#1f1f22";

              if (yardCorner !== -1) {
                const enabled = activeCorners.includes(yardCorner);
                const rgb =
                  yardCorner === 0
                    ? "248,113,113"
                    : yardCorner === 1
                      ? "74,222,128"
                      : yardCorner === 2
                        ? "251,191,36"
                        : "56,189,248";
                bg = `rgba(${rgb},${enabled ? "0.13" : "0.04"})`;
                border = enabled ? `${CORNER_META[yardCorner].hex}55` : "#1e1e20";
              } else if (inCenter) {
                bg = r === 7 && c === 7 ? "rgba(251,191,36,0.22)" : "#141414";
                border = "#3b2f1a";
              } else if (homeCorner !== -1 && activeCorners.includes(homeCorner)) {
                const rgb =
                  homeCorner === 0
                    ? "248,113,113"
                    : homeCorner === 1
                      ? "74,222,128"
                      : homeCorner === 2
                        ? "251,191,36"
                        : "56,189,248";
                bg = `rgba(${rgb},0.16)`;
                border = `${CORNER_META[homeCorner].hex}66`;
              } else if (startCorner !== -1 && activeCorners.includes(startCorner)) {
                const rgb =
                  startCorner === 0
                    ? "248,113,113"
                    : startCorner === 1
                      ? "74,222,128"
                      : startCorner === 2
                        ? "251,191,36"
                        : "56,189,248";
                bg = `rgba(${rgb},0.18)`;
                border = `${CORNER_META[startCorner].hex}88`;
              }

              const uniqueCorners = Array.from(new Set(tokensHere.map((t) => t.corner)));
              const isMovingHere =
                hopJob !== null &&
                tokensHere.some((t) => t.corner === hopJob.corner && t.idx === hopJob.tokenIdx);

              return (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  disabled={!interactiveToken}
                  onClick={() => interactiveToken && moveToken(interactiveToken.idx)}
                  className={`relative w-[min(22px,5.9vw)] h-[min(22px,5.9vw)] sm:w-8 sm:h-8 md:w-9 md:h-9 border flex items-center justify-center text-[10px] sm:text-xs font-bold transition-all ${
                    interactiveToken
                      ? "cursor-pointer scale-110 z-20 ring-2 ring-white shadow-[0_0_12px_rgba(255,255,255,0.45)]"
                      : "cursor-default"
                  } ${isMovingHere ? "animate-token-hop z-30" : ""}`}
                  style={{ backgroundColor: bg, borderColor: border }}
                >
                  {yardToken ? (
                    <span
                      className={`w-[78%] h-[78%] rounded-full border sm:border-2 border-[#090807] flex items-center justify-center shadow-[0_2px_5px_rgba(0,0,0,0.85)] ${
                        yardToken.corner === localCorner ? "ring-1 sm:ring-2 ring-white/80" : ""
                      } ${interactiveToken ? "animate-pulse" : ""}`}
                      style={{ backgroundColor: CORNER_META[yardToken.corner].hex }}
                    >
                      {yardToken.corner === localCorner && (
                        <span className="w-[34%] h-[34%] rounded-full bg-[#090807]" />
                      )}
                    </span>
                  ) : uniqueCorners.length > 1 ? (
                    <span className="grid grid-cols-2 gap-0.5 place-items-center leading-none">
                      {uniqueCorners.map((cr) => (
                        <span
                          key={cr}
                          className={`w-2 h-2 sm:w-3 sm:h-3 md:w-3.5 md:h-3.5 rounded-full border border-[#090807] shadow-sm ${
                            cr === localCorner ? "ring-1 ring-white/90" : ""
                          }`}
                          style={{ backgroundColor: CORNER_META[cr].hex }}
                        />
                      ))}
                    </span>
                  ) : tokensHere.length > 0 ? (
                    <span
                      className={`w-[78%] h-[78%] rounded-full border sm:border-2 border-[#090807] flex items-center justify-center font-black shadow-[0_2px_6px_rgba(0,0,0,0.9)] ${
                        tokensHere[0].corner === localCorner ? "ring-1 sm:ring-2 ring-white/85" : ""
                      } ${interactiveToken ? "animate-pulse" : ""}`}
                      style={{
                        backgroundColor: CORNER_META[tokensHere[0].corner].hex,
                        color: "#090807",
                      }}
                    >
                      {tokensHere.length > 1 ? (
                        <span className="text-[9px] sm:text-xs md:text-sm leading-none">{tokensHere.length}</span>
                      ) : tokensHere[0].corner === localCorner ? (
                        <span className="w-[34%] h-[34%] rounded-full bg-[#090807]" />
                      ) : null}
                    </span>
                  ) : r === 7 && c === 7 ? (
                    <UiIcon kind="crown" className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-[#fbbf24]" />
                  ) : isSafe ? (
                    <UiIcon kind="star-filled" className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-[#858585]" />
                  ) : null}
                </button>
              );
            }),
          )}
        </div>
      </div>

      {/* Controls & Multi-Seat Scoreboard */}
      <div className="border border-[#2b2519] bg-[#090807]/90 p-3.5 sm:p-5 flex flex-col items-center gap-3.5 w-full max-w-[280px] sm:w-auto sm:min-w-[248px]">
        {(!remote || remote.role === "host") && !hasMovedOnce && (
          <div className="flex flex-wrap items-center justify-center gap-1 text-[10px]">
            <span className="text-[#858585] mr-1">SEATS:</span>
            {([2, 3, 4] as const).map((n) => (
              <button
                key={n}
                type="button"
                disabled={Boolean(remote && n < remoteRequiredSeats)}
                onClick={() => changeSeatCount(n)}
                className={`px-2 py-0.5 border cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                  effectiveCount === n
                    ? "border-[#fbbf24] text-[#fbbf24] font-bold bg-[#fbbf24]/10"
                    : "border-[#2e2e2e] text-[#858585] hover:text-[#ededed]"
                }`}
              >
                {n}P
              </button>
            ))}
          </div>
        )}

        <div className="w-full space-y-1 text-xs tabular-nums">
          {activeCorners.map((corner) => {
            const meta = CORNER_META[corner];
            const crowned = (tokensByCorner[corner] ?? []).filter((p) => p === 57).length;
            const active = turnCorner === corner && winnerCorner === null;
            return (
              <div
                key={corner}
                className="flex items-center justify-between px-2 py-1 border"
                style={{
                  borderColor: active ? meta.hex : "#202020",
                  backgroundColor: active ? `${meta.hex}18` : "transparent",
                  color: meta.hex,
                }}
              >
                <span className="font-bold truncate pr-2">
                  {active ? "▸ " : "● "}
                  {getSeatLabel(corner)}
                </span>
                <span className="font-bold shrink-0">{crowned}/4</span>
              </div>
            );
          })}
        </div>

        <AsciiDie
          value={die ?? spinFace}
          rolling={rolling}
          accentColor={CORNER_META[turnCorner].hex}
          disabled={!canLocalAct || rolling || stepping || die !== null}
          onClick={rollDie}
          caption={
            rolling
              ? "ROLLING..."
              : stepping || remoteStepping
                ? "STEPPING..."
                : die !== null
                  ? `ROLLED ${die}`
                  : `${CORNER_META[turnCorner].name} ROLL`
          }
        />

        <button
          type="button"
          disabled={!canLocalAct || rolling || stepping || die !== null}
          onClick={rollDie}
          className="px-5 py-2.5 text-xs font-bold border hover:bg-white/10 disabled:opacity-35 cursor-pointer"
          style={{
            borderColor: CORNER_META[turnCorner].hex,
            color: CORNER_META[turnCorner].hex,
          }}
        >
          {rolling
            ? "[ ROLLING... ]"
            : stepping || remoteStepping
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
                className="px-2.5 py-1 text-[11px] border border-[#ededed] text-[#ededed] hover:bg-white/10 cursor-pointer"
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
