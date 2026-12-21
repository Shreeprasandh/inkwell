"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  CANNON_X,
  CANNON_Y,
  cloneOrbGrid,
  createOrbGrid,
  DANGER_LINE_Y,
  hexCellCenter,
  ORB_EVEN_COLS,
  ORB_H,
  ORB_MAX_ROWS,
  ORB_R,
  ORB_SPECS,
  ORB_TOP_Y,
  ORB_W,
  pickBestOrbAngle,
  pushCeilingRow,
  resolveOrbLanding,
  rollNextOrb,
  traceOrbTrajectory,
  type HexOrb,
  type OrbGrid,
} from "@/lib/games/orbCannonEngine";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { triggerHaptic, useWakeLock } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

const DUEL_SHOTS_PER_PLAYER = 14;
const MISSES_PER_CEILING_DROP = 5;

interface FlyingOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  orb: HexOrb;
  actorSeat: 1 | 2;
  targetCell: { r: number; c: number };
  waypoints: Array<{ x: number; y: number }>;
  wpIdx: number;
}

interface FallingOrbFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: number;
  special: HexOrb["special"];
  alpha: number;
}

interface PopShard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  life: number;
  maxLife: number;
}

interface OrbRemoteSnapshot {
  grid: OrbGrid;
  rowParity: number;
  currentOrb: HexOrb;
  nextOrb: HexOrb;
  turn: 1 | 2;
  scores: [number, number];
  shotsLeft: [number, number];
  wave: number;
  over: boolean;
  banner: string;
}

interface OrbGuestIntent {
  angle?: number;
  swap?: boolean;
}

export function OrbCannonGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const initialMode: "solo" | "duel" =
    remote || config.opponent === "friend" ? "duel" : "solo";

  const [initState] = useState(() => {
    const rng = getMatchRng(`orb-cannon-${initialMode}`);
    const g = createOrbGrid(5, 0, rng, 1, false);
    const cur = rollNextOrb(g.grid, rng, g.nextId, true);
    const nxt = rollNextOrb(g.grid, rng, g.nextId + 1, true);
    return { rng, grid: g.grid, nextId: g.nextId + 2, cur, nxt };
  });

  const [mode, setMode] = useState<"solo" | "duel">(initialMode);
  const [phase, setPhase] = useState<"playing" | "over">("playing");
  const [turn, setTurn] = useState<1 | 2>(1);
  const [scores, setScores] = useState<[number, number]>([0, 0]);
  const [shotsLeft, setShotsLeft] = useState<[number, number]>(
    initialMode === "duel" ? [DUEL_SHOTS_PER_PLAYER, DUEL_SHOTS_PER_PLAYER] : [0, 0],
  );
  const [wave, setWave] = useState(1);
  const [missesUntilDrop, setMissesUntilDrop] = useState(MISSES_PER_CEILING_DROP);
  const [banner, setBanner] = useState("AIM BANK SHOTS · DROP FLOATING CLUSTERS");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rngRef = useRef<() => number>(initState.rng);
  const nextIdRef = useRef(initState.nextId);
  const gridRef = useRef<OrbGrid>(initState.grid);
  const rowParityRef = useRef(0);
  const curOrbRef = useRef<HexOrb>(initState.cur);
  const nextOrbRef = useRef<HexOrb>(initState.nxt);
  const aimAngleRef = useRef(-Math.PI / 2);
  const recoilRef = useRef(0);
  const flyingRef = useRef<FlyingOrb | null>(null);
  const fallingRef = useRef<FallingOrbFx[]>([]);
  const shardsRef = useRef<PopShard[]>([]);
  const clockRef = useRef(0);

  const modeRef = useRef<"solo" | "duel">(initialMode);
  const phaseRef = useRef<"playing" | "over">("playing");
  const turnRef = useRef<1 | 2>(1);
  const scoresRef = useRef<[number, number]>([0, 0]);
  const shotsRef = useRef<[number, number]>(
    initialMode === "duel" ? [DUEL_SHOTS_PER_PLAYER, DUEL_SHOTS_PER_PLAYER] : [0, 0],
  );
  const waveRef = useRef(1);
  const missCountRef = useRef(0);
  const bannerRef = useRef(banner);
  const remoteEndFiredRef = useRef(false);
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushRef = useRef<(s?: OrbRemoteSnapshot) => void>(() => {});

  const p1Name = remote ? (remote.role === "host" ? "YOU" : remote.peerName) : "P1";
  const p2Name = remote
    ? remote.role === "guest"
      ? "YOU"
      : remote.peerName
    : config.opponent === "friend"
      ? "P2"
      : "LUNA";

  useWakeLock(phase === "playing");

  const endMatch = useCallback(
    (finalScores: [number, number], reason: string) => {
      phaseRef.current = "over";
      bannerRef.current = reason;
      setPhase("over");
      setBanner(reason);

      if (modeRef.current === "solo") {
        const won = finalScores[0] >= 1800 || waveRef.current >= 2;
        if (won) {
          emitAsciiFx("win", { label: `SCORE ${finalScores[0]}` });
          sfx.win();
        } else {
          sfx.explosion();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose", score: finalScores[0] });
        return;
      }

      const [s1, s2] = finalScores;
      if (s1 === s2) {
        sfx.banner();
        onMatchEnd?.({ kind: "draw", score: s1 });
        return;
      }
      const winner: SeatNumber = s1 > s2 ? 1 : 2;
      const localSeat: SeatNumber = remote?.localSeat ?? 1;
      const localWon = remote
        ? winner === localSeat
        : winner === 1 || config.opponent === "friend";
      if (localWon) {
        emitAsciiFx("win", { label: `${Math.max(s1, s2)} PTS` });
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({
        kind: localWon ? "win" : "lose",
        score: remote ? finalScores[localSeat - 1] : s1,
      });

      if (!remote && config.opponent !== "friend") {
        getOpponentComment(
          config,
          "Orb Cannon",
          winner === 2 ? `Clean avalanche finish — ${s2} to ${s1}!` : `Sharp bank shots, you got me ${s1} to ${s2}.`,
          winner === 2 ? "win" : "lose",
        ).then(onCommentary);
      }
    },
    [config, onCommentary, onMatchEnd, remote],
  );

  const finalizeLanding = useCallback(
    (flight: FlyingOrb) => {
      const res = resolveOrbLanding(
        gridRef.current,
        rowParityRef.current,
        flight.targetCell.r,
        flight.targetCell.c,
        flight.orb,
      );

      // Spawn crisp pop shards + avalanche falling orbs!
      for (const pop of res.popped) {
        const col = pop.color >= 0 ? ORB_SPECS[pop.color].hi : "#fde68a";
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + pop.r;
          shardsRef.current.push({
            x: pop.x,
            y: pop.y,
            vx: Math.cos(a) * 110,
            vy: Math.sin(a) * 110 - 30,
            color: col,
            size: 3.5,
            life: 0,
            maxLife: 0.35,
          });
        }
      }
      for (const dr of res.dropped) {
        fallingRef.current.push({
          x: dr.x,
          y: dr.y,
          vx: (rngRef.current() - 0.5) * 90,
          vy: -65 - rngRef.current() * 50,
          color: dr.color,
          special: dr.special,
          alpha: 1,
        });
      }

      const nextScores: [number, number] = [...scoresRef.current] as [number, number];
      const nextShots: [number, number] = [...shotsRef.current] as [number, number];
      const idx = modeRef.current === "duel" ? flight.actorSeat - 1 : 0;
      nextScores[idx] += res.points;

      if (res.popped.length > 0) {
        sfx.cascade(res.dropped.length > 0 ? 3 : 1);
        triggerHaptic(res.dropped.length > 0 ? [12, 16, 12] : 8);
        if (res.dropped.length >= 3) {
          emitAsciiFx("combo", { label: `AVALANCHE ×${res.dropped.length}!`, shake: true });
        }
        missCountRef.current = 0;
      } else {
        sfx.drop();
        missCountRef.current += 1;
      }

      let overflowed = res.overflowed;
      let nextBanner =
        res.dropped.length > 0
          ? `AVALANCHE DROP! +${res.points} PTS`
          : res.popped.length > 0
            ? `POPPED ${res.popped.length} (+${res.points})`
            : "NO MATCH — WATCH CEILING METER";

      // Board clear -> launch next wave with Iron Blockers!
      if (res.boardCleared) {
        waveRef.current += 1;
        setWave(waveRef.current);
        rowParityRef.current = 0;
        const fresh = createOrbGrid(
          Math.min(7, 4 + waveRef.current),
          0,
          rngRef.current,
          nextIdRef.current,
          waveRef.current >= 2,
        );
        gridRef.current = fresh.grid;
        nextIdRef.current = fresh.nextId;
        missCountRef.current = 0;
        nextBanner = `VAULT CLEARED! WAVE ${waveRef.current} (+650)`;
        sfx.win();
        emitAsciiFx("stage", { label: `WAVE ${waveRef.current}` });
      } else if (
        modeRef.current === "solo" &&
        missCountRef.current >= MISSES_PER_CEILING_DROP
      ) {
        missCountRef.current = 0;
        const pushed = pushCeilingRow(
          gridRef.current,
          rowParityRef.current,
          rngRef.current,
          nextIdRef.current,
          waveRef.current >= 2,
        );
        gridRef.current = pushed.grid;
        rowParityRef.current = pushed.nextParity;
        nextIdRef.current = pushed.nextId;
        if (pushed.overflowed) overflowed = true;
        nextBanner = "CEILING DROPPED A NEW ROW!";
        sfx.error();
      }

      // Advance orb queue
      curOrbRef.current = nextOrbRef.current;
      nextOrbRef.current = rollNextOrb(
        gridRef.current,
        rngRef.current,
        nextIdRef.current++,
        true,
      );

      let nextTurn: 1 | 2 = flight.actorSeat;
      let isOver = false;
      if (modeRef.current === "duel") {
        nextShots[idx] = Math.max(0, nextShots[idx] - 1);
        if (overflowed || (nextShots[0] <= 0 && nextShots[1] <= 0)) {
          isOver = true;
          nextBanner = overflowed
            ? "VAULT OVERFLOWED — FINAL SCORE"
            : nextScores[0] === nextScores[1]
              ? `DRAW · ${nextScores[0]} - ${nextScores[1]}`
              : nextScores[0] > nextScores[1]
                ? `${p1Name} WINS · ${nextScores[0]} - ${nextScores[1]}`
                : `${p2Name} WINS · ${nextScores[1]} - ${nextScores[0]}`;
        } else {
          const otherIdx = idx === 0 ? 1 : 0;
          nextTurn = nextShots[otherIdx] > 0 ? (flight.actorSeat === 1 ? 2 : 1) : flight.actorSeat;
        }
      } else if (overflowed) {
        isOver = true;
        nextBanner = `ORBS CROSSED DANGER LINE · ${nextScores[0]} PTS`;
      }

      scoresRef.current = nextScores;
      shotsRef.current = nextShots;
      turnRef.current = nextTurn;
      bannerRef.current = nextBanner;
      setScores(nextScores);
      setShotsLeft(nextShots);
      setTurn(nextTurn);
      setMissesUntilDrop(MISSES_PER_CEILING_DROP - missCountRef.current);
      setBanner(nextBanner);
      onScoreChange?.(remote ? nextScores[(remote.localSeat ?? 1) - 1] : nextScores[0]);

      if (remote && remote.role === "host") {
        pushRef.current({
          grid: gridRef.current,
          rowParity: rowParityRef.current,
          currentOrb: curOrbRef.current,
          nextOrb: nextOrbRef.current,
          turn: nextTurn,
          scores: nextScores,
          shotsLeft: nextShots,
          wave: waveRef.current,
          over: isOver,
          banner: nextBanner,
        });
      }

      if (isOver) endMatch(nextScores, nextBanner);
    },
    [endMatch, onScoreChange, p1Name, p2Name, remote],
  );

  const launchShotInternal = useCallback(
    (angleRad: number, actorSeat: 1 | 2) => {
      if (phaseRef.current !== "playing" || flyingRef.current) return;
      const clamped = Math.max(-Math.PI + 0.16, Math.min(-0.16, angleRad));
      aimAngleRef.current = clamped;
      const trace = traceOrbTrajectory(gridRef.current, rowParityRef.current, clamped);
      if (!trace.snapCell || trace.points.length < 2) return;

      recoilRef.current = 1.0;
      sfx.laneWhoosh(Math.cos(clamped) * 0.5);
      triggerHaptic(6);

      const destCtr = hexCellCenter(trace.snapCell.r, trace.snapCell.c, rowParityRef.current);
      const wps = [...trace.points.slice(1, -1), destCtr];
      flyingRef.current = {
        x: CANNON_X,
        y: CANNON_Y,
        vx: 0,
        vy: 0,
        orb: { ...curOrbRef.current },
        actorSeat,
        targetCell: trace.snapCell,
        waypoints: wps,
        wpIdx: 0,
      };
    },
    [],
  );

  const swapQueuedOrbsInternal = useCallback(() => {
    if (phaseRef.current !== "playing" || flyingRef.current) return;
    const tmp = curOrbRef.current;
    curOrbRef.current = nextOrbRef.current;
    nextOrbRef.current = tmp;
    sfx.click();
    if (remote && remote.role === "host") {
      pushRef.current({
        grid: gridRef.current,
        rowParity: rowParityRef.current,
        currentOrb: curOrbRef.current,
        nextOrb: nextOrbRef.current,
        turn: turnRef.current,
        scores: scoresRef.current,
        shotsLeft: shotsRef.current,
        wave: waveRef.current,
        over: false,
        banner: bannerRef.current,
      });
    }
  }, [remote]);

  const { sendIntent, pushState, localSeat, isSpectator } = useRemoteGameSync<
    OrbRemoteSnapshot,
    OrbGuestIntent
  >({
    gameId: "orb-cannon",
    remote,
    getSnapshot: () => ({
      grid: gridRef.current,
      rowParity: rowParityRef.current,
      currentOrb: curOrbRef.current,
      nextOrb: nextOrbRef.current,
      turn: turnRef.current,
      scores: scoresRef.current,
      shotsLeft: shotsRef.current,
      wave: waveRef.current,
      over: phaseRef.current === "over",
      banner: bannerRef.current,
    }),
    applySnapshot: (snap) => {
      gridRef.current = cloneOrbGrid(snap.grid);
      rowParityRef.current = snap.rowParity;
      curOrbRef.current = { ...snap.currentOrb };
      nextOrbRef.current = { ...snap.nextOrb };
      turnRef.current = snap.turn;
      scoresRef.current = [...snap.scores] as [number, number];
      shotsRef.current = [...snap.shotsLeft] as [number, number];
      waveRef.current = snap.wave;
      bannerRef.current = snap.banner;
      flyingRef.current = null;
      setTurn(snap.turn);
      setScores([...snap.scores] as [number, number]);
      setShotsLeft([...snap.shotsLeft] as [number, number]);
      setWave(snap.wave);
      setBanner(snap.banner);
      onScoreChange?.(snap.scores[(remote?.localSeat ?? 1) - 1] ?? snap.scores[0]);
      sfx.cascade(1);
      if (snap.over && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) endMatch(snap.scores, snap.banner);
        else {
          phaseRef.current = "over";
          setPhase("over");
        }
      }
    },
    onGuestIntent: (act, fromSeat) => {
      if (fromSeat !== 2 || turnRef.current !== 2 || phaseRef.current !== "playing") return;
      if (act.swap) swapQueuedOrbsInternal();
      else if (typeof act.angle === "number" && Number.isFinite(act.angle)) {
        launchShotInternal(act.angle, 2);
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const canHumanShoot = useCallback((): boolean => {
    if (phaseRef.current !== "playing" || flyingRef.current) return false;
    if (remote) {
      if (isSpectator || remote.status !== "connected") return false;
      return turnRef.current === localSeat;
    }
    if (modeRef.current === "duel" && config.opponent !== "friend" && turnRef.current === 2) {
      return false;
    }
    return true;
  }, [config.opponent, isSpectator, localSeat, remote]);

  const requestShoot = useCallback(
    (angleRad: number) => {
      if (!canHumanShoot()) return;
      if (remote && remote.role === "guest") {
        sendIntent({ angle: angleRad });
        return;
      }
      launchShotInternal(angleRad, modeRef.current === "duel" ? turnRef.current : 1);
    },
    [canHumanShoot, launchShotInternal, remote, sendIntent],
  );

  const requestSwapOrbs = useCallback(() => {
    if (!canHumanShoot()) return;
    if (remote && remote.role === "guest") {
      sendIntent({ swap: true });
      return;
    }
    swapQueuedOrbsInternal();
  }, [canHumanShoot, remote, sendIntent, swapQueuedOrbsInternal]);

  const resetGame = useCallback(
    (nextMode: "solo" | "duel" = modeRef.current) => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
      modeRef.current = nextMode;
      setMode(nextMode);
      rngRef.current = getMatchRng(`orb-cannon-${nextMode}`);
      const fresh = createOrbGrid(5, 0, rngRef.current, 1, false);
      gridRef.current = fresh.grid;
      rowParityRef.current = 0;
      curOrbRef.current = rollNextOrb(fresh.grid, rngRef.current, fresh.nextId, true);
      nextOrbRef.current = rollNextOrb(fresh.grid, rngRef.current, fresh.nextId + 1, true);
      nextIdRef.current = fresh.nextId + 2;

      phaseRef.current = "playing";
      turnRef.current = 1;
      scoresRef.current = [0, 0];
      shotsRef.current =
        nextMode === "duel" ? [DUEL_SHOTS_PER_PLAYER, DUEL_SHOTS_PER_PLAYER] : [0, 0];
      waveRef.current = 1;
      missCountRef.current = 0;
      flyingRef.current = null;
      fallingRef.current = [];
      shardsRef.current = [];
      remoteEndFiredRef.current = false;
      bannerRef.current =
        nextMode === "duel"
          ? "SHARED HEX VAULT · 14 SHOTS EACH"
          : "AIM BANK SHOTS · DROP FLOATING CLUSTERS";

      setPhase("playing");
      setTurn(1);
      setScores([0, 0]);
      setShotsLeft(shotsRef.current);
      setWave(1);
      setMissesUntilDrop(MISSES_PER_CEILING_DROP);
      setBanner(bannerRef.current);
      onScoreChange?.(0);

      if (remote && remote.role === "host") {
        pushRef.current({
          grid: fresh.grid,
          rowParity: 0,
          currentOrb: curOrbRef.current,
          nextOrb: nextOrbRef.current,
          turn: 1,
          scores: [0, 0],
          shotsLeft: shotsRef.current,
          wave: 1,
          over: false,
          banner: bannerRef.current,
        });
      }
    },
    [onScoreChange, remote],
  );

  // Luna AI driver in Duel mode
  useEffect(() => {
    if (remote || mode !== "duel" || config.opponent === "friend") return;
    if (phase !== "playing" || turn !== 2) return;

    aiTimerRef.current = setTimeout(() => {
      if (phaseRef.current !== "playing" || turnRef.current !== 2 || flyingRef.current) return;
      const angle = pickBestOrbAngle(
        gridRef.current,
        rowParityRef.current,
        curOrbRef.current,
        config.difficulty,
        rngRef.current,
      );
      launchShotInternal(angle, 2);
    }, humanThinkMs(config.difficulty, "quick"));

    return () => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current);
    };
  }, [config.difficulty, config.opponent, launchShotInternal, mode, phase, remote, shotsLeft, turn]);

  // Keyboard aim & fire
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const key = e.key.toLowerCase();
      if (key === "r" && phaseRef.current === "over" && (!remote || remote.role === "host")) {
        e.preventDefault();
        resetGame();
        return;
      }
      if (!canHumanShoot()) return;
      if (key === "arrowleft" || key === "a") {
        e.preventDefault();
        aimAngleRef.current = Math.max(-Math.PI + 0.16, aimAngleRef.current - 0.06);
      } else if (key === "arrowright" || key === "d") {
        e.preventDefault();
        aimAngleRef.current = Math.min(-0.16, aimAngleRef.current + 0.06);
      } else if (key === " " || key === "arrowup" || key === "w" || key === "enter") {
        e.preventDefault();
        requestShoot(aimAngleRef.current);
      } else if (key === "c" || key === "shift") {
        e.preventDefault();
        requestSwapOrbs();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canHumanShoot, remote, requestShoot, requestSwapOrbs, resetGame]);

  useEffect(() => {
    if (phase === "over") onStatusChange(banner);
    else if (mode === "duel") {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TURN`
            : turn === localSeat
              ? `YOUR SHOT · ${shotsLeft[localSeat - 1]} LEFT`
              : `WAITING FOR ${remote.peerName}...`
          : turn === 1
            ? `${p1Name} TURN · ${shotsLeft[0]} SHOTS LEFT`
            : config.opponent !== "friend"
              ? "LUNA LINING UP BANK SHOT..."
              : `${p2Name} TURN · ${shotsLeft[1]} SHOTS LEFT`,
      );
    } else {
      onStatusChange(`WAVE ${wave} · SCORE ${scores[0]} · DROP IN ${missesUntilDrop}`);
    }
    emitHudState({
      intensity: Math.min(1, wave / 6),
      combo: wave,
      buff: null,
      urgent: mode === "solo" && missesUntilDrop <= 1,
    });
  }, [
    banner,
    config.opponent,
    isSpectator,
    localSeat,
    missesUntilDrop,
    mode,
    onStatusChange,
    p1Name,
    p2Name,
    phase,
    remote,
    scores,
    shotsLeft,
    turn,
    wave,
  ]);

  const updateAimFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const lx = ((clientX - rect.left) / rect.width) * ORB_W;
    const ly = ((clientY - rect.top) / rect.height) * ORB_H;
    // Clicking Next-Orb tray swaps active & next orb!
    if (Math.hypot(lx - (CANNON_X - 78), ly - (CANNON_Y + 8)) < 26) {
      return { isSwap: true, angle: aimAngleRef.current };
    }
    const ang = Math.atan2(Math.min(-18, ly - CANNON_Y), lx - CANNON_X);
    aimAngleRef.current = Math.max(-Math.PI + 0.16, Math.min(-0.16, ang));
    return { isSwap: false, angle: aimAngleRef.current };
  };

  useCanvasStage(canvasRef, {
    width: ORB_W,
    height: ORB_H,
    paused: false,
    onFrame: (ctx, dt) => {
      clockRef.current += dt;
      recoilRef.current = Math.max(0, recoilRef.current - dt * 5.5);

      // Advance flying projectile cleanly along waypoints
      const fl = flyingRef.current;
      if (fl) {
        let budget = 1120 * dt;
        while (budget > 0 && fl.wpIdx < fl.waypoints.length) {
          const wp = fl.waypoints[fl.wpIdx];
          const dx = wp.x - fl.x;
          const dy = wp.y - fl.y;
          const dist = Math.hypot(dx, dy);
          if (dist <= budget) {
            fl.x = wp.x;
            fl.y = wp.y;
            budget -= dist;
            fl.wpIdx += 1;
          } else {
            fl.x += (dx / dist) * budget;
            fl.y += (dy / dist) * budget;
            budget = 0;
          }
        }
        if (fl.wpIdx >= fl.waypoints.length) {
          flyingRef.current = null;
          finalizeLanding(fl);
        }
      }

      // Avalanche falling orbs & shards
      const falls = fallingRef.current;
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i];
        f.vy += 880 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.y > ORB_H + 40) falls.splice(i, 1);
      }
      const shards = shardsRef.current;
      for (let i = shards.length - 1; i >= 0; i--) {
        const p = shards[i];
        p.life += dt;
        if (p.life >= p.maxLife) shards.splice(i, 1);
        else {
          p.vy += 280 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
      }

      renderOrbArena(
        ctx,
        gridRef.current,
        rowParityRef.current,
        curOrbRef.current,
        nextOrbRef.current,
        aimAngleRef.current,
        recoilRef.current,
        flyingRef.current,
        fallingRef.current,
        shardsRef.current,
        clockRef.current,
        canHumanShoot(),
        bannerRef.current,
      );
    },
  });

  const showModeTabs = !remote && config.opponent !== "friend";
  const canRematch = !remote || remote.role === "host";

  return (
    <div className="flex w-full flex-col items-center gap-2 select-none">
      {/* Telemetry Strip */}
      <div className="flex w-[min(100%,var(--inkwell-arcade-tall-max))] flex-wrap items-center justify-between gap-2 border border-[#242424] bg-[#0a0a0a]/95 px-3 py-2 font-mono text-[11px]">
        {mode === "duel" ? (
          <>
            <div
              className={`flex items-center gap-2 rounded px-2 py-0.5 ${
                turn === 1 && phase === "playing"
                  ? "bg-amber-400/15 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-slate-400"
              }`}
            >
              <span className="font-semibold">{p1Name}</span>
              <span className="text-white">{scores[0]}</span>
              <span className="text-[10px] opacity-75">({shotsLeft[0]}s)</span>
            </div>
            <span className="text-[10px] text-amber-300/80">WAVE {wave}</span>
            <div
              className={`flex items-center gap-2 rounded px-2 py-0.5 ${
                turn === 2 && phase === "playing"
                  ? "bg-sky-400/15 text-sky-200 ring-1 ring-sky-400/40"
                  : "text-slate-400"
              }`}
            >
              <span className="font-semibold">{p2Name}</span>
              <span className="text-white">{scores[1]}</span>
              <span className="text-[10px] opacity-75">({shotsLeft[1]}s)</span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <span className="text-slate-400">
                SCORE <strong className="text-amber-300">{scores[0]}</strong>
              </span>
              <span className="text-slate-400">
                WAVE <strong className="text-sky-300">{wave}</strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
              <span>CEILING</span>
              {Array.from({ length: MISSES_PER_CEILING_DROP }).map((_, i) => (
                <span
                  key={i}
                  className={`inline-block h-2 w-2 rounded-full ${
                    i < missesUntilDrop ? "bg-emerald-400" : "bg-rose-500/40"
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {showModeTabs && (
        <div className="flex items-center gap-1 rounded-md border border-white/10 bg-[#0b1018] p-1 font-mono text-[10px]">
          {(
            [
              ["solo", "ENDLESS WAVES"],
              ["duel", "VS LUNA"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => resetGame(id)}
              className={`rounded px-2.5 py-1 tracking-wider transition-colors ${
                mode === id
                  ? "bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Hex Vault Canvas */}
      <div className="relative w-[min(100%,var(--inkwell-arcade-tall-max),calc(var(--inkwell-arcade-tall-dvh)*460/620))]">
        <canvas
          ref={canvasRef}
          onPointerMove={(e) => {
            if (!canHumanShoot()) return;
            updateAimFromPointer(e.clientX, e.clientY);
          }}
          onPointerDown={(e) => {
            if (e.button === 2) {
              requestSwapOrbs();
              return;
            }
            if (!canHumanShoot()) return;
            const res = updateAimFromPointer(e.clientX, e.clientY);
            if (!res) return;
            if (res.isSwap) {
              requestSwapOrbs();
              return;
            }
            if (e.pointerType === "mouse") {
              requestShoot(res.angle);
            } else {
              // Touch: drag-to-aim trajectory preview, release-to-shoot!
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore
              }
            }
          }}
          onPointerUp={(e) => {
            if (e.pointerType === "mouse" || !canHumanShoot()) return;
            const res = updateAimFromPointer(e.clientX, e.clientY);
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            if (res && !res.isSwap) requestShoot(res.angle);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            requestSwapOrbs();
          }}
          className="block w-full cursor-crosshair touch-none rounded-xl border border-white/15 bg-[#060910] shadow-2xl"
          style={{ aspectRatio: `${ORB_W} / ${ORB_H}` }}
        />

        {phase === "over" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-[#060910]/86 p-6 text-center backdrop-blur-[2px]">
            <div className="font-mono text-xs tracking-[0.22em] text-amber-300 uppercase">
              ORB VAULT COMPLETE
            </div>
            <div className="font-mono text-lg font-bold text-white">{banner}</div>
            {canRematch && (
              <button
                type="button"
                onClick={() => resetGame(mode)}
                className="mt-1 rounded-md border border-amber-400/50 bg-amber-400/15 px-4 py-1.5 font-mono text-xs font-semibold tracking-wider text-amber-200 hover:bg-amber-400/25"
              >
                PLAY AGAIN
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        <span>AIM & CLICK / TAP TO FIRE · BANK OFF SIDE WALLS</span>
        <span>TAP NEXT ORB OR PRESS C TO SWAP</span>
      </div>
    </div>
  );
}

function drawGlassOrb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: number,
  special: HexOrb["special"],
  clock: number,
) {
  ctx.save();
  ctx.translate(x, y);

  if (special === "iron") {
    const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
    grad.addColorStop(0, "#94a3b8");
    grad.addColorStop(0.55, "#334155");
    grad.addColorStop(1, "#0f172a");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // Rivet cross
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-6, -6);
    ctx.lineTo(6, 6);
    ctx.moveTo(6, -6);
    ctx.lineTo(-6, 6);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (special === "wild") {
    const hues = ["#f43f5e", "#f59e0b", "#10b981", "#38bdf8", "#c084fc", "#fb923c"];
    const spin = clock * 2.2;
    for (let i = 0; i < 6; i++) {
      const a0 = spin + (i * Math.PI) / 3;
      const a1 = a0 + Math.PI / 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r - 1, a0, a1);
      ctx.closePath();
      ctx.fillStyle = hues[i];
      ctx.fill();
    }
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (special === "nova") {
    const pulse = 0.85 + 0.15 * Math.sin(clock * 12);
    ctx.fillStyle = "#18181b";
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fef9c3";
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const spec = ORB_SPECS[color] ?? ORB_SPECS[0];
  // Realistic curved glass sphere gradient
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.34, r * 0.08, 0, 0, r);
  grad.addColorStop(0, spec.hi);
  grad.addColorStop(0.32, spec.fill);
  grad.addColorStop(1, spec.deep);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Glossy top-left curved specular highlight arc
  ctx.fillStyle = "rgba(255, 255, 255, 0.52)";
  ctx.beginPath();
  ctx.ellipse(-r * 0.3, -r * 0.34, r * 0.28, r * 0.14, -0.55, 0, Math.PI * 2);
  ctx.fill();

  // Subtle etched colorblind geometric sigil at center
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = 1.4;
  const s = r * 0.32;
  ctx.beginPath();
  if (spec.sigil === "diamond") {
    ctx.moveTo(0, -s);
    ctx.lineTo(s, 0);
    ctx.lineTo(0, s);
    ctx.lineTo(-s, 0);
    ctx.closePath();
  } else if (spec.sigil === "circle") {
    ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
  } else if (spec.sigil === "triangle") {
    ctx.moveTo(0, -s);
    ctx.lineTo(s, s * 0.8);
    ctx.lineTo(-s, s * 0.8);
    ctx.closePath();
  } else if (spec.sigil === "square") {
    ctx.rect(-s * 0.78, -s * 0.78, s * 1.56, s * 1.56);
  } else if (spec.sigil === "plus") {
    ctx.moveTo(-s, 0);
    ctx.lineTo(s, 0);
    ctx.moveTo(0, -s);
    ctx.lineTo(0, s);
  } else {
    ctx.moveTo(-s * 0.8, -s * 0.8);
    ctx.lineTo(s * 0.8, s * 0.8);
    ctx.moveTo(s * 0.8, -s * 0.8);
    ctx.lineTo(-s * 0.8, s * 0.8);
  }
  ctx.stroke();
  ctx.restore();
}

function renderOrbArena(
  ctx: CanvasRenderingContext2D,
  grid: OrbGrid,
  rowParity: number,
  curOrb: HexOrb,
  nextOrb: HexOrb,
  aimAngle: number,
  recoil: number,
  flying: FlyingOrb | null,
  falling: readonly FallingOrbFx[],
  shards: readonly PopShard[],
  clock: number,
  showAim: boolean,
  banner: string,
) {
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, ORB_W, ORB_H);

  // Side steel ricochet rails
  const leftRail = (ORB_W - ORB_EVEN_COLS * ORB_R * 2) / 2;
  const rightRail = ORB_W - leftRail;
  ctx.fillStyle = "#0b111d";
  ctx.fillRect(leftRail, ORB_TOP_Y - ORB_R, rightRail - leftRail, DANGER_LINE_Y - ORB_TOP_Y + ORB_R);
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftRail, 12);
  ctx.lineTo(leftRail, ORB_H - 96);
  ctx.moveTo(rightRail, 12);
  ctx.lineTo(rightRail, ORB_H - 96);
  ctx.stroke();

  // Danger threshold line
  ctx.strokeStyle = "rgba(244, 63, 94, 0.45)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(leftRail, DANGER_LINE_Y + ORB_R);
  ctx.lineTo(rightRail, DANGER_LINE_Y + ORB_R);
  ctx.stroke();
  ctx.setLineDash([]);

  // Ricochet dotted trajectory laser preview!
  if (showAim) {
    const trace = traceOrbTrajectory(grid, rowParity, aimAngle);
    ctx.save();
    ctx.strokeStyle =
      curOrb.color >= 0 ? ORB_SPECS[curOrb.color].hi : "rgba(254, 240, 138, 0.85)";
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 7]);
    ctx.beginPath();
    trace.points.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    if (trace.snapCell) {
      const sc = hexCellCenter(trace.snapCell.r, trace.snapCell.c, rowParity);
      ctx.strokeStyle = "rgba(245, 215, 150, 0.55)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, ORB_R - 2, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Hex Grid Orbs
  for (let r = 0; r < ORB_MAX_ROWS; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const cell = grid[r][c];
      if (!cell) continue;
      const ctr = hexCellCenter(r, c, rowParity);
      drawGlassOrb(ctx, ctr.x, ctr.y, ORB_R, cell.color, cell.special, clock);
    }
  }

  // Avalanche falling orbs & shards
  for (const f of falling) {
    drawGlassOrb(ctx, f.x, f.y, ORB_R * 0.92, f.color, f.special, clock);
  }
  for (const p of shards) {
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  // Flying projectile orb
  if (flying) {
    drawGlassOrb(ctx, flying.x, flying.y, ORB_R, flying.orb.color, flying.orb.special, clock);
  }

  // Mechanical Brass Swivel Cannon Turret
  ctx.save();
  ctx.translate(CANNON_X, CANNON_Y);
  ctx.rotate(aimAngle + Math.PI / 2);
  const rec = recoil * 7;
  ctx.fillStyle = "#1e293b";
  ctx.strokeStyle = "#d4a84f";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-14, -44 + rec, 28, 44, 6);
  ctx.fill();
  ctx.stroke();
  // Muzzle brass ring
  ctx.fillStyle = "#f5d796";
  ctx.fillRect(-16, -46 + rec, 32, 6);
  ctx.restore();

  // Turret pedestal ring + loaded active orb
  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = "#d4a84f";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(CANNON_X, CANNON_Y, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (!flying) {
    drawGlassOrb(ctx, CANNON_X, CANNON_Y, ORB_R * 0.92, curOrb.color, curOrb.special, clock);
  }

  // Next-Orb Swap Tray (left of turret)
  const trayX = CANNON_X - 78;
  const trayY = CANNON_Y + 8;
  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(trayX, trayY, 20, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  drawGlassOrb(ctx, trayX, trayY, ORB_R * 0.68, nextOrb.color, nextOrb.special, clock);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 9px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText("SWAP", trayX, trayY - 25);

  // Bottom ticker caption
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 10px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText(banner.slice(0, 50), ORB_W / 2, ORB_H - 8);
}
