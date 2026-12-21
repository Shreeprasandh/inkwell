"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, RemotePacket, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  applyCarromShotCommit,
  buildCarromShotFromPolar,
  CARROM_BASELINE_MAX,
  CARROM_BASELINE_MIN,
  CARROM_BASELINE_OFFSET,
  CARROM_BOARD_SIZE,
  CARROM_MAX_SPEED,
  CARROM_STRIKER_RADIUS,
  computeCarromAiShot,
  createCarromBoardTable,
  createInitialCarromState,
  findValidBaselineSlot,
  getBaselinePoint,
  getCarromBaselineSpec,
  getSeatCoinKind,
  getSliderFromPoint,
  hydrateCarromBodies,
  isStrikerPositionValid,
  resolveCarromShot,
  type CarromMode,
  type CarromSnapshot,
} from "@/lib/games/carromEngine";
import {
  computePullBackShot,
  CUE_FIXED_DT,
  quantizeCoord,
  raycastCueAim,
  stepCueWorld,
  type CueBody,
  type PhysicsEvent,
  type ShotInput,
  type TableGeometry,
} from "@/lib/games/cuePhysics";
import { dispatchCuePhysicsSfx, drawGhostAimAndStick } from "@/lib/games/cueRender";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const CARROM_PAD = 52;
const CARROM_CANVAS_SIZE = CARROM_BOARD_SIZE + CARROM_PAD * 2; // 904

type CarromIntent =
  | { type: "SET_CONFIG"; playerCount?: number; mode?: CarromMode }
  | { type: "MOVE_STRIKER"; slider: number }
  | { type: "SHOOT"; angleQ: number; powerQ: number; strikerX: number; strikerY: number };

interface CarromShotPayload {
  shot: ShotInput;
  strikerX: number;
  strikerY: number;
}

const SEAT_COLORS = ["#38bdf8", "#f5c451", "#34d399", "#fb7185"] as const;

function getSeatRotAngle(viewSeatIdx: number, playerCount: number): number {
  if (viewSeatIdx <= 0) return 0;
  if (playerCount <= 2) return viewSeatIdx % 2 === 1 ? Math.PI : 0;
  if (playerCount === 3) {
    if (viewSeatIdx === 1) return Math.PI / 2;
    return -Math.PI / 2;
  }
  return (viewSeatIdx % 4) * (Math.PI / 2);
}

export function CarromGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const initialCount = remote ? remote.maxSeats : 2;
  const [{ initSnap, initBodies, initTable }] = useState(() => {
    const res = createInitialCarromState({ playerCount: initialCount, mode: initialCount === 3 ? "points" : "classic" });
    return { initSnap: res.snapshot, initBodies: res.bodies, initTable: createCarromBoardTable() };
  });

  const [snap, setSnap] = useState<CarromSnapshot>(initSnap);
  const [powerPull, setPowerPull] = useState(0);
  const [strikerSlider, setStrikerSlider] = useState(0.5);
  const [fineAim, setFineAim] = useState(false);
  const [pullMode, setPullMode] = useState(false);
  const [aimDegDisplay, setAimDegDisplay] = useState(270);
  const [clientShooting, setClientShooting] = useState(false);
  const [liveStrikerValid, setLiveStrikerValid] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tableRef = useRef<TableGeometry>(initTable);
  const snapRef = useRef<CarromSnapshot>(initSnap);
  const bodiesRef = useRef<CueBody[]>(initBodies);
  const keysRef = useRef<Record<string, boolean>>({});
  const aimAngleRef = useRef<number>(-Math.PI / 2);
  const pullPowerRef = useRef<number>(0);
  const sliderRef = useRef<number>(0.5);
  const strikeAnimRef = useRef<number>(0);
  const shotInProgressRef = useRef<boolean>(false);
  const shotEventsRef = useRef<PhysicsEvent[]>([]);
  const simAccRef = useRef<number>(0);
  const simClockRef = useRef<number>(0);
  const pendingCanonicalRef = useRef<CarromSnapshot | null>(null);
  const reportedEndRef = useRef(false);
  const mountedRef = useRef(true);
  const lastAimNetRef = useRef(0);
  const shotCounterRef = useRef(0);

  const draggingBoardRef = useRef<{
    mode: "aim" | "slide" | "pull";
    lastAngle: number;
    anchorX?: number;
    anchorY?: number;
  } | null>(null);
  const draggingPowerRef = useRef(false);
  const guestHandlerRef = useRef<(action: CarromIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 1-based remote seat (1..4) mapped to 0-based engine index
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx = localSeatNum - 1;
  const isSpectator = Boolean(remote && localSeatNum > snap.playerCount);
  const viewSeatIdx = remote && !isSpectator ? localIdx : 0;

  const isSeatBot = useCallback(
    (idx: number): boolean => {
      if (!remote) return config.opponent === "friend" ? false : idx !== 0;
      const seat = remote.seats.find((s) => s.seat === idx + 1);
      return !seat?.connected;
    },
    [remote, config.opponent],
  );

  const getSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const seat = remote.seats.find((s) => s.seat === idx + 1);
        if (seat?.connected && seat.name) return seat.name.slice(0, 10).toUpperCase();
        return `BOT-${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      if (idx === 0) return "YOU";
      return snap.playerCount === 2 ? "LUNA" : `BOT-${idx + 1}`;
    },
    [remote, localIdx, isSpectator, config.opponent, snap.playerCount],
  );

  const getSharedSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        const seat = remote.seats.find((s) => s.seat === idx + 1);
        if (seat?.connected && seat.name) return seat.name.slice(0, 10).toUpperCase();
        return `BOT-${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const finishMatchCheck = useCallback(
    (nextSnap: CarromSnapshot) => {
      const safeIdx = isSpectator ? 0 : Math.min(nextSnap.playerCount - 1, Math.max(0, localIdx));
      const displayScore = nextSnap.mode === "points" ? nextSnap.scores[safeIdx] ?? 0 : nextSnap.pocketedCounts[safeIdx] ?? 0;
      onScoreChange?.(displayScore);
      if (nextSnap.phase !== "GAME_OVER" || !nextSnap.winnerSeatIndices || reportedEndRef.current) return;
      reportedEndRef.current = true;
      const won = nextSnap.winnerSeatIndices.includes(safeIdx) || (!remote && config.opponent === "friend");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      const winSeat = ((nextSnap.winnerSeatIndices[0] ?? 0) + 1) as SeatNumber;
      onMatchEnd?.({
        kind: won ? "win" : "lose",
        score: nextSnap.scores[safeIdx] ?? displayScore,
        winnerSeat: winSeat,
      });
    },
    [isSpectator, localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const syncTurnDefaults = useCallback((nextSnap: CarromSnapshot, bodies: CueBody[]) => {
    const spec = getCarromBaselineSpec(nextSnap.turnIdx, nextSnap.playerCount);
    aimAngleRef.current = spec.inwardAngle;
    setAimDegDisplay(Math.round(((spec.inwardAngle * 180) / Math.PI + 360) % 360));
    const striker = bodies.find((b) => b.id === 0);
    if (striker) {
      const s = getSliderFromPoint(nextSnap.turnIdx, nextSnap.playerCount, striker.x, striker.y);
      sliderRef.current = s;
      setStrikerSlider(s);
      setLiveStrikerValid(isStrikerPositionValid(bodies, striker.x, striker.y));
    } else {
      setLiveStrikerValid(true);
    }
  }, []);

  const { pushState, sendIntent } = useRemoteGameSync<CarromSnapshot, CarromIntent>({
    gameId: "carrom",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      if (shotInProgressRef.current) {
        pendingCanonicalRef.current = next;
        return;
      }
      const prev = snapRef.current;
      const shouldResetAim =
        next.turnIdx !== prev.turnIdx ||
        next.playerCount !== prev.playerCount ||
        next.hasShotOnce !== prev.hasShotOnce ||
        (prev.phase !== "AIMING" && next.phase === "AIMING");
      bodiesRef.current = hydrateCarromBodies(next);
      snapRef.current = next;
      setSnap(next);
      if (shouldResetAim) {
        syncTurnDefaults(next, bodiesRef.current);
      } else {
        const st = bodiesRef.current.find((b) => b.id === 0);
        if (st) setLiveStrikerValid(isStrikerPositionValid(bodiesRef.current, st.x, st.y));
      }
      if (next.phase !== "GAME_OVER") reportedEndRef.current = false;
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    if (!remote) return;
    return remote.subscribePackets((pkt: RemotePacket) => {
      if (pkt.kind === "CUE_AIM" && pkt.gameId === "carrom") {
        if (pkt.fromSeat === localSeatNum || pkt.fromSeat !== snapRef.current.turnIdx + 1) return;
        aimAngleRef.current = pkt.angleQ;
        pullPowerRef.current = pkt.powerQ;
        setPowerPull(pkt.powerQ);
        if (typeof pkt.cueX === "number" && typeof pkt.cueY === "number") {
          const striker = bodiesRef.current.find((b) => b.id === 0);
          if (striker) {
            striker.x = pkt.cueX;
            striker.y = pkt.cueY;
            const s = getSliderFromPoint(snapRef.current.turnIdx, snapRef.current.playerCount, pkt.cueX, pkt.cueY);
            sliderRef.current = s;
            setStrikerSlider(s);
          }
        }
        // In 3P/4P rooms, relay active Guest's live aim & striker slide to the other connected Guests
        if (remote.role === "host" && pkt.fromSeat && pkt.fromSeat >= 2) {
          remote.seats
            .filter((s) => s.seat !== 1 && s.connected && s.seat !== pkt.fromSeat)
            .forEach((s) => {
              remote.sendPacketToSeat(s.seat, pkt);
            });
        }
      } else if (pkt.kind === "CUE_SHOT" && pkt.gameId === "carrom" && remote.role === "guest") {
        const payload = pkt.shot as CarromShotPayload;
        if (!payload?.shot) return;
        // Flush any deferred canonical board state before applying the next shot so paused/throttled Guests never compound stale physics
        if (pendingCanonicalRef.current) {
          const canon = pendingCanonicalRef.current;
          pendingCanonicalRef.current = null;
          bodiesRef.current = hydrateCarromBodies(canon);
          snapRef.current = canon;
        }
        const striker = bodiesRef.current.find((b) => b.id === 0);
        if (striker) {
          striker.pocketed = false;
          striker.x = payload.strikerX;
          striker.y = payload.strikerY;
        }
        const shootingSnap: CarromSnapshot = {
          ...snapRef.current,
          phase: "SHOOTING",
          hasShotOnce: true,
        };
        snapRef.current = shootingSnap;
        setSnap(shootingSnap);
        shotEventsRef.current = [];
        simAccRef.current = 0;
        simClockRef.current = 0;
        shotInProgressRef.current = true;
        setClientShooting(true);
        strikeAnimRef.current = 1;
        pullPowerRef.current = 0;
        setPowerPull(0);
        applyCarromShotCommit(bodiesRef.current, payload.shot);
        const spd = Math.hypot(payload.shot.vx, payload.shot.vy);
        sfx.cueStrike(Math.min(1, spd / CARROM_MAX_SPEED), (payload.strikerX / CARROM_BOARD_SIZE) * 2 - 1);
      }
    });
  }, [remote, localSeatNum]);

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const canActTurn =
    snap.phase === "AIMING" &&
    !clientShooting &&
    !isSpectator &&
    (!remote ? !isSeatBot(snap.turnIdx) : remote.status === "connected" && snap.turnIdx === localIdx);

  const broadcastAim = useCallback(
    (angle: number, power: number, strikerX: number, strikerY: number, force = false) => {
      if (!remote || !canActTurn) return;
      const now = performance.now();
      if (!force && now - lastAimNetRef.current < 85) return;
      lastAimNetRef.current = now;
      remote.sendPacket({
        kind: "CUE_AIM",
        gameId: "carrom",
        fromSeat: localSeatNum as SeatNumber,
        angleQ: Math.round(angle * 4096) / 4096,
        powerQ: Math.round(power * 100) / 100,
        spinX: 0,
        spinY: 0,
        cueX: quantizeCoord(strikerX),
        cueY: quantizeCoord(strikerY),
      });
    },
    [remote, canActTurn, localSeatNum],
  );

  const startHostShot = useCallback(
    (shot: ShotInput, strikerX: number, strikerY: number) => {
      const cur = snapRef.current;
      if (shotInProgressRef.current || cur.phase !== "AIMING") return;

      const striker = bodiesRef.current.find((b) => b.id === 0);
      if (striker) {
        striker.pocketed = false;
        striker.x = quantizeCoord(strikerX);
        striker.y = quantizeCoord(strikerY);
      }

      const shooter = getSharedSeatLabel(cur.turnIdx);
      const preSnap: CarromSnapshot = {
        ...cur,
        phase: "SHOOTING",
        hasShotOnce: true,
        banner: shooter === "YOU" ? "YOU STRIKE..." : `${shooter} STRIKES...`,
        bodies: bodiesRef.current.map((b) => ({
          id: b.id,
          kind: b.kind,
          value: b.value,
          x: quantizeCoord(b.x),
          y: quantizeCoord(b.y),
          pocketed: b.pocketed,
        })),
      };
      snapRef.current = preSnap;
      setSnap(preSnap);

      shotEventsRef.current = [];
      simAccRef.current = 0;
      simClockRef.current = 0;
      shotInProgressRef.current = true;
      setClientShooting(true);
      strikeAnimRef.current = 1;
      pullPowerRef.current = 0;
      setPowerPull(0);

      applyCarromShotCommit(bodiesRef.current, shot);
      const spd = Math.hypot(shot.vx, shot.vy);
      sfx.cueStrike(Math.min(1, spd / CARROM_MAX_SPEED), (strikerX / CARROM_BOARD_SIZE) * 2 - 1);

      if (remote?.role === "host") {
        shotCounterRef.current += 1;
        remote.sendPacket({
          kind: "CUE_SHOT",
          gameId: "carrom",
          shotId: shotCounterRef.current,
          cueX: quantizeCoord(strikerX),
          cueY: quantizeCoord(strikerY),
          shot: { shot, strikerX: quantizeCoord(strikerX), strikerY: quantizeCoord(strikerY) },
        });
      }
    },
    [getSharedSeatLabel, remote],
  );

  const handleHostIntent = useCallback(
    (act: CarromIntent, fromSeat: SeatNumber) => {
      const actorIdx = fromSeat - 1;
      const cur = snapRef.current;
      if (shotInProgressRef.current) return;

      if (act.type === "SET_CONFIG" && !cur.hasShotOnce && actorIdx === 0) {
        const nextCount = act.playerCount ?? cur.playerCount;
        const nextMode = nextCount === 3 ? "points" : (act.mode ?? cur.mode);
        const fresh = createInitialCarromState({ playerCount: nextCount, mode: nextMode });
        bodiesRef.current = fresh.bodies;
        snapRef.current = fresh.snapshot;
        setSnap(fresh.snapshot);
        aimAngleRef.current = -Math.PI / 2;
        setAimDegDisplay(270);
        sliderRef.current = 0.5;
        setStrikerSlider(0.5);
        reportedEndRef.current = false;
        sfx.click();
        pushState(fresh.snapshot);
        return;
      }

      if (actorIdx !== cur.turnIdx || cur.phase !== "AIMING") return;

      if (act.type === "MOVE_STRIKER") {
        const pt = getBaselinePoint(cur.turnIdx, cur.playerCount, act.slider);
        const striker = bodiesRef.current.find((b) => b.id === 0);
        if (striker) {
          striker.x = pt.x;
          striker.y = pt.y;
          sliderRef.current = act.slider;
          setStrikerSlider(act.slider);
          const next = {
            ...cur,
            bodies: bodiesRef.current.map((b) => ({
              id: b.id,
              kind: b.kind,
              value: b.value,
              x: quantizeCoord(b.x),
              y: quantizeCoord(b.y),
              pocketed: b.pocketed,
            })),
          };
          snapRef.current = next;
          setSnap(next);
          setLiveStrikerValid(isStrikerPositionValid(bodiesRef.current, pt.x, pt.y));
          if (remote && remote.role === "host") {
            const moverSeat = (actorIdx + 1) as SeatNumber;
            const aimPkt: RemotePacket = {
              kind: "CUE_AIM",
              gameId: "carrom",
              fromSeat: moverSeat,
              angleQ: Math.round(aimAngleRef.current * 4096) / 4096,
              powerQ: Math.round(pullPowerRef.current * 100) / 100,
              spinX: 0,
              spinY: 0,
              cueX: quantizeCoord(pt.x),
              cueY: quantizeCoord(pt.y),
            };
            remote.seats
              .filter((s) => s.seat !== 1 && s.connected && s.seat !== moverSeat)
              .forEach((s) => remote.sendPacketToSeat(s.seat, aimPkt));
          }
        }
        return;
      }

      if (act.type === "SHOOT") {
        if (!isStrikerPositionValid(bodiesRef.current, act.strikerX, act.strikerY)) {
          const valid = findValidBaselineSlot(bodiesRef.current, cur.turnIdx, cur.playerCount, 0.5);
          act = { ...act, strikerX: valid.x, strikerY: valid.y };
        }
        const shot = buildCarromShotFromPolar(act.angleQ, act.powerQ, 0);
        startHostShot(shot, act.strikerX, act.strikerY);
      }
    },
    [pushState, remote, startHostShot],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const dispatchAction = useCallback(
    (act: CarromIntent) => {
      if (isSpectator) return;
      if (remote && remote.role === "guest") {
        sendIntent(act);
        return;
      }
      handleHostIntent(act, remote ? remote.localSeat : ((snapRef.current.turnIdx + 1) as SeatNumber));
    },
    [isSpectator, remote, sendIntent, handleHostIntent],
  );

  const fireHumanShot = useCallback(
    (power: number) => {
      if (!canActTurn || snapRef.current.phase !== "AIMING" || power < 0.05) return;
      const striker = bodiesRef.current.find((b) => b.id === 0);
      const sx = striker?.x ?? 400;
      const sy = striker?.y ?? 668;
      if (!isStrikerPositionValid(bodiesRef.current, sx, sy)) {
        pullPowerRef.current = 0;
        setPowerPull(0);
        setLiveStrikerValid(false);
        broadcastAim(aimAngleRef.current, 0, sx, sy, true);
        sfx.error();
        return;
      }
      dispatchAction({
        type: "SHOOT",
        angleQ: Math.round(aimAngleRef.current * 4096) / 4096,
        powerQ: Math.round(power * 100) / 100,
        strikerX: sx,
        strikerY: sy,
      });
    },
    [canActTurn, broadcastAim, dispatchAction],
  );

  const botTurnActive =
    snap.phase === "AIMING" &&
    !clientShooting &&
    isSeatBot(snap.turnIdx) &&
    (!remote || (remote.role === "host" && remote.status === "connected"));

  useEffect(() => {
    if (!botTurnActive) return;
    const t = setTimeout(() => {
      if (!mountedRef.current || shotInProgressRef.current) return;
      const cur = snapRef.current;
      const rng = getMatchRng("carrom-ai");
      const { shot, strikerPos } = computeCarromAiShot(cur, bodiesRef.current, tableRef.current, config.difficulty, rng);
      aimAngleRef.current = Math.atan2(shot.vy, shot.vx);
      startHostShot(shot, strikerPos.x, strikerPos.y);
    }, Math.round(1050 + Math.random() * 500));
    return () => clearTimeout(t);
  }, [botTurnActive, snap.phase, snap.turnIdx, config.difficulty, startHostShot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      keysRef.current[e.code] = true;
      if (e.code === "ShiftLeft" || e.code === "ShiftRight") setFineAim(true);
      if (e.code === "ArrowUp") {
        e.preventDefault();
        const next = Math.min(1, pullPowerRef.current + 0.08);
        pullPowerRef.current = next;
        setPowerPull(next);
      } else if (e.code === "ArrowDown") {
        e.preventDefault();
        const next = Math.max(0, pullPowerRef.current - 0.08);
        pullPowerRef.current = next;
        setPowerPull(next);
      } else if ((e.code === "Space" || e.code === "Enter") && canActTurn && snapRef.current.phase === "AIMING") {
        e.preventDefault();
        const defaultPow = !snapRef.current.hasShotOnce ? 0.9 : 0.72;
        fireHumanShot(pullPowerRef.current >= 0.05 ? pullPowerRef.current : defaultPow);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
      if (e.code === "ShiftLeft" || e.code === "ShiftRight") setFineAim(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canActTurn, fireHumanShot]);

  useCanvasStage(canvasRef, {
    width: CARROM_CANVAS_SIZE,
    height: CARROM_CANVAS_SIZE,
    paused: false,
    keysRef,
    onFrame: (ctx, dt, simTime) => {
      if (canActTurn && dt > 0 && snapRef.current.phase === "AIMING") {
        const rate = keysRef.current.ShiftLeft || keysRef.current.ShiftRight || fineAim ? 0.35 : 1.55;
        let aimChanged = false;
        if (keysRef.current.ArrowLeft) {
          aimAngleRef.current -= rate * dt;
          aimChanged = true;
        }
        if (keysRef.current.ArrowRight) {
          aimAngleRef.current += rate * dt;
          aimChanged = true;
        }
        let slideDelta = 0;
        if (keysRef.current.KeyA) slideDelta -= 0.45 * dt;
        if (keysRef.current.KeyD) slideDelta += 0.45 * dt;
        if (slideDelta !== 0) {
          const nextS = Math.max(0, Math.min(1, sliderRef.current + slideDelta));
          sliderRef.current = nextS;
          setStrikerSlider(nextS);
          const pt = getBaselinePoint(snapRef.current.turnIdx, snapRef.current.playerCount, nextS);
          const striker = bodiesRef.current.find((b) => b.id === 0);
          if (striker) {
            striker.x = pt.x;
            striker.y = pt.y;
          }
          setLiveStrikerValid(isStrikerPositionValid(bodiesRef.current, pt.x, pt.y));
          broadcastAim(aimAngleRef.current, pullPowerRef.current, pt.x, pt.y);
        } else if (aimChanged) {
          setAimDegDisplay(Math.round(((aimAngleRef.current * 180) / Math.PI + 360) % 360));
          const st = bodiesRef.current.find((b) => b.id === 0);
          broadcastAim(aimAngleRef.current, pullPowerRef.current, st?.x ?? 400, st?.y ?? 668);
        }
      }

      if (strikeAnimRef.current > 0 && dt > 0) {
        strikeAnimRef.current = Math.max(0, strikeAnimRef.current - dt * 6);
      }

      if (shotInProgressRef.current && dt > 0) {
        simAccRef.current += dt;
        const prevLen = shotEventsRef.current.length;
        const stepRes = stepCueWorld(
          bodiesRef.current,
          tableRef.current,
          simAccRef.current,
          shotEventsRef.current,
          simClockRef.current,
        );
        simAccRef.current = stepRes.remainingAcc;
        simClockRef.current += stepRes.stepsRun * CUE_FIXED_DT;

        dispatchCuePhysicsSfx(shotEventsRef.current.slice(prevLen), tableRef.current.width);

        if (stepRes.stopped) {
          shotInProgressRef.current = false;
          setClientShooting(false);
          if (remote?.role === "guest") {
            if (pendingCanonicalRef.current) {
              const canon = pendingCanonicalRef.current;
              pendingCanonicalRef.current = null;
              bodiesRef.current = hydrateCarromBodies(canon);
              snapRef.current = canon;
              setSnap(canon);
              syncTurnDefaults(canon, bodiesRef.current);
              finishMatchCheck(canon);
            }
          } else {
            const settled = resolveCarromShot(
              snapRef.current,
              bodiesRef.current,
              shotEventsRef.current,
              getSharedSeatLabel,
            );
            if (settled.queenState === "COVERED" && snapRef.current.queenState !== "COVERED") {
              sfx.levelUp();
            }
            bodiesRef.current = hydrateCarromBodies(settled);
            snapRef.current = settled;
            setSnap(settled);
            syncTurnDefaults(settled, bodiesRef.current);
            pushState(settled);
            finishMatchCheck(settled);
          }
        }
      }

      const rot = getSeatRotAngle(viewSeatIdx, snapRef.current.playerCount);
      ctx.save();
      ctx.clearRect(0, 0, CARROM_CANVAS_SIZE, CARROM_CANVAS_SIZE);
      ctx.translate(CARROM_CANVAS_SIZE / 2, CARROM_CANVAS_SIZE / 2);
      ctx.rotate(rot);
      ctx.translate(-CARROM_CANVAS_SIZE / 2, -CARROM_CANVAS_SIZE / 2);

      drawCarromBoard(ctx, tableRef.current, bodiesRef.current, snapRef.current, {
        canAim: snapRef.current.phase === "AIMING" && !shotInProgressRef.current,
        angle: aimAngleRef.current,
        power: pullPowerRef.current,
        strikeRecoil: strikeAnimRef.current,
        simTime,
        isInteractive: canActTurn,
      });
      ctx.restore();
    },
  });

  const pointerToBoard = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const nx = ((clientX - rect.left) / rect.width) * CARROM_CANVAS_SIZE - CARROM_CANVAS_SIZE / 2;
      const ny = ((clientY - rect.top) / rect.height) * CARROM_CANVAS_SIZE - CARROM_CANVAS_SIZE / 2;
      const rot = -getSeatRotAngle(viewSeatIdx, snapRef.current.playerCount);
      const rx = nx * Math.cos(rot) - ny * Math.sin(rot);
      const ry = nx * Math.sin(rot) + ny * Math.cos(rot);
      return {
        x: rx + CARROM_CANVAS_SIZE / 2 - CARROM_PAD,
        y: ry + CARROM_CANVAS_SIZE / 2 - CARROM_PAD,
      };
    },
    [viewSeatIdx],
  );

  const handleBoardPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
    const pt = pointerToBoard(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    const striker = bodiesRef.current.find((b) => b.id === 0);
    if (!striker) return;

    const dist = Math.hypot(pt.x - striker.x, pt.y - striker.y);
    const pullCheck = computePullBackShot(striker.x, striker.y, pt.x, pt.y, aimAngleRef.current, 155, 10);

    if (pullMode || (pullCheck.isBehindCue && dist > CARROM_STRIKER_RADIUS + 16 && dist <= 220)) {
      const anchorX = pullMode ? pt.x : striker.x;
      const anchorY = pullMode ? pt.y : striker.y;
      const initPull = computePullBackShot(striker.x, striker.y, pt.x, pt.y, aimAngleRef.current, 150, 8, anchorX, anchorY);
      draggingBoardRef.current = { mode: "pull", lastAngle: aimAngleRef.current, anchorX, anchorY };
      pullPowerRef.current = initPull.power;
      setPowerPull(initPull.power);
      broadcastAim(aimAngleRef.current, initPull.power, striker.x, striker.y, true);
      return;
    }

    // Slide by grabbing striker directly OR tapping anywhere along the active baseline segment
    const spec = getCarromBaselineSpec(snap.turnIdx, snap.playerCount);
    const perpToBase = Math.abs((pt.x - spec.x) * -spec.dy + (pt.y - spec.y) * spec.dx);
    const projOnBase = (pt.x - spec.x) * spec.dx + (pt.y - spec.y) * spec.dy;
    const onActiveBaseline =
      perpToBase <= 22 && projOnBase >= -16 && projOnBase <= CARROM_BASELINE_MAX - CARROM_BASELINE_MIN + 16;
    if (dist <= CARROM_STRIKER_RADIUS + 18 || (onActiveBaseline && !pullCheck.isBehindCue)) {
      if (onActiveBaseline && dist > CARROM_STRIKER_RADIUS + 18) {
        const nextS = getSliderFromPoint(snap.turnIdx, snap.playerCount, pt.x, pt.y);
        const nextPt = getBaselinePoint(snap.turnIdx, snap.playerCount, nextS);
        striker.x = nextPt.x;
        striker.y = nextPt.y;
        sliderRef.current = nextS;
        setStrikerSlider(nextS);
        broadcastAim(aimAngleRef.current, pullPowerRef.current, nextPt.x, nextPt.y);
      }
      draggingBoardRef.current = { mode: "slide", lastAngle: aimAngleRef.current };
      return;
    }

    const nextAngle = Math.atan2(pt.y - striker.y, pt.x - striker.x);
    if (!fineAim) {
      aimAngleRef.current = nextAngle;
      setAimDegDisplay(Math.round(((nextAngle * 180) / Math.PI + 360) % 360));
      broadcastAim(nextAngle, pullPowerRef.current, striker.x, striker.y);
    }
    draggingBoardRef.current = { mode: "aim", lastAngle: nextAngle };
  };

  const handleBoardPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = draggingBoardRef.current;
    if (!drag || !canActTurn || snap.phase !== "AIMING") return;
    const pt = pointerToBoard(e.clientX, e.clientY);
    const striker = bodiesRef.current.find((b) => b.id === 0);
    if (!pt || !striker) return;

    if (drag.mode === "slide") {
      const nextS = getSliderFromPoint(snap.turnIdx, snap.playerCount, pt.x, pt.y);
      const nextPt = getBaselinePoint(snap.turnIdx, snap.playerCount, nextS);
      striker.x = nextPt.x;
      striker.y = nextPt.y;
      sliderRef.current = nextS;
      setStrikerSlider(nextS);
      setLiveStrikerValid(isStrikerPositionValid(bodiesRef.current, nextPt.x, nextPt.y));
      broadcastAim(aimAngleRef.current, pullPowerRef.current, nextPt.x, nextPt.y);
      return;
    }

    if (drag.mode === "pull") {
      const pullCheck = computePullBackShot(
        striker.x,
        striker.y,
        pt.x,
        pt.y,
        aimAngleRef.current,
        150,
        8,
        drag.anchorX ?? striker.x,
        drag.anchorY ?? striker.y,
      );
      pullPowerRef.current = pullCheck.power;
      setPowerPull(pullCheck.power);
      broadcastAim(aimAngleRef.current, pullCheck.power, striker.x, striker.y);
      return;
    }

    const rawA = Math.atan2(pt.y - striker.y, pt.x - striker.x);
    let delta = rawA - drag.lastAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    drag.lastAngle = rawA;

    const scale = fineAim || keysRef.current.ShiftLeft ? 0.18 : 1.0;
    aimAngleRef.current += delta * scale;
    setAimDegDisplay(Math.round(((aimAngleRef.current * 180) / Math.PI + 360) % 360));
    broadcastAim(aimAngleRef.current, pullPowerRef.current, striker.x, striker.y);
  };

  const handleBoardPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = draggingBoardRef.current;
    if (drag) {
      draggingBoardRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (drag.mode === "slide") {
        dispatchAction({ type: "MOVE_STRIKER", slider: sliderRef.current });
      } else if (drag.mode === "pull") {
        const shotPow = pullPowerRef.current;
        if (shotPow >= 0.05) {
          fireHumanShot(shotPow);
        } else {
          pullPowerRef.current = 0;
          setPowerPull(0);
          const st = bodiesRef.current.find((b) => b.id === 0);
          broadcastAim(aimAngleRef.current, 0, st?.x ?? 400, st?.y ?? 668, true);
        }
      }
    }
  };

  const handleBoardPointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = draggingBoardRef.current;
    if (!drag) return;
    draggingBoardRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (drag.mode === "pull") {
      pullPowerRef.current = 0;
      setPowerPull(0);
      const st = bodiesRef.current.find((b) => b.id === 0);
      broadcastAim(aimAngleRef.current, 0, st?.x ?? 400, st?.y ?? 668, true);
    }
  };

  const handlePowerPointer = (e: React.PointerEvent<HTMLDivElement>, release = false) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const striker = bodiesRef.current.find((b) => b.id === 0);
    const sx = striker?.x ?? 400;
    const sy = striker?.y ?? 668;
    if (!release) {
      pullPowerRef.current = frac;
      setPowerPull(frac);
      broadcastAim(aimAngleRef.current, frac, sx, sy);
    } else {
      const shotPow = pullPowerRef.current;
      draggingPowerRef.current = false;
      if (shotPow >= 0.05) {
        fireHumanShot(shotPow);
      } else {
        pullPowerRef.current = 0;
        setPowerPull(0);
        broadcastAim(aimAngleRef.current, 0, sx, sy, true);
      }
    }
  };

  const handleSliderInput = (nextVal: number) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
    const pt = getBaselinePoint(snap.turnIdx, snap.playerCount, nextVal);
    const st = bodiesRef.current.find((b) => b.id === 0);
    if (st) {
      st.x = pt.x;
      st.y = pt.y;
    }
    sliderRef.current = nextVal;
    setStrikerSlider(nextVal);
    setLiveStrikerValid(isStrikerPositionValid(bodiesRef.current, pt.x, pt.y));
    broadcastAim(aimAngleRef.current, pullPowerRef.current, pt.x, pt.y);
  };

  const whitesLeft = snap.bodies.filter((b) => b.kind === "carrom-white" && !b.pocketed).length;
  const blacksLeft = snap.bodies.filter((b) => b.kind === "carrom-black" && !b.pocketed).length;
  const strikerPosValid = liveStrikerValid;
  const canEditSetup = !snap.hasShotOnce && (!remote || remote.role === "host");

  return (
    <div className="flex flex-col items-center gap-2 w-full">
      {/* Mode / Seats & Live Score Strip */}
      <div className="w-full max-w-[720px] flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border border-[#2d251d] bg-[#0b0907]/95 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {!remote && (
            <div className="flex border border-[#2d251d]">
              {([2, 3, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={!canEditSetup}
                  onClick={() => dispatchAction({ type: "SET_CONFIG", playerCount: cnt })}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    snap.playerCount === cnt
                      ? "bg-[#f5c451]/18 text-[#f5c451]"
                      : "text-[#8e8070] hover:text-[#ededed]"
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          )}
          {snap.playerCount !== 3 && (
            <div className="flex border border-[#2d251d]">
              {(["classic", "points"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={!canEditSetup}
                  onClick={() => dispatchAction({ type: "SET_CONFIG", mode: m })}
                  className={`px-2 py-0.5 text-[10px] font-bold uppercase cursor-pointer disabled:cursor-default ${
                    snap.mode === m
                      ? "bg-[#f5c451]/18 text-[#f5c451]"
                      : "text-[#8e8070] hover:text-[#ededed]"
                  }`}
                >
                  {m === "classic" ? (snap.playerCount === 4 ? "2V2" : "1V1") : "FFA PTS"}
                </button>
              ))}
            </div>
          )}
          <span
            className={`text-[10px] px-2 py-0.5 border font-bold ${
              snap.queenState === "PENDING_COVER"
                ? "border-[#fb7185] bg-[#e11d48]/25 text-[#fecdd3] animate-pulse"
                : "border-[#e11d48]/50 bg-[#e11d48]/12 text-[#fda4af]"
            }`}
          >
            QUEEN:{" "}
            {snap.queenState === "ON_BOARD"
              ? "ON BOARD"
              : snap.queenState === "PENDING_COVER"
                ? "COVER NOW!"
                : `COVERED (${
                    snap.queenHolderIdx !== null
                      ? snap.mode === "classic" && snap.playerCount === 4
                        ? snap.queenHolderIdx === 0
                          ? "WHITE TEAM"
                          : "BLACK TEAM"
                        : getSeatLabel(snap.queenHolderIdx)
                      : ""
                  })`}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-bold tabular-nums">
          <span className="text-[#f7f3e8]">○ {whitesLeft}</span>
          <span className="text-[#9ca3af]">● {blacksLeft}</span>
        </div>
      </div>

      {/* Seat / Team Strip */}
      <div className={`w-full max-w-[720px] grid gap-1.5 px-1 ${snap.playerCount === 2 ? "grid-cols-2" : snap.playerCount === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}>
        {Array.from({ length: snap.playerCount }, (_, idx) => {
          const active = idx === snap.turnIdx && snap.phase !== "GAME_OVER";
          const color = SEAT_COLORS[idx % 4];
          const coinKind = getSeatCoinKind(idx, snap.mode, snap.playerCount);
          const coinTag = coinKind === "carrom-white" ? "○ WHITE" : coinKind === "carrom-black" ? "● BLACK" : `${snap.scores[idx]} PTS`;
          return (
            <div
              key={idx}
              className={`border px-2.5 py-1 flex items-center justify-between gap-2 text-[10px] sm:text-xs ${
                active ? "bg-[#120e0b]" : "border-[#231d18] bg-[#080706]/80 opacity-75"
              }`}
              style={active ? { borderColor: color } : undefined}
            >
              <span className="font-bold truncate" style={{ color }}>
                {active ? "▸ " : ""}
                {getSeatLabel(idx)}
              </span>
              <span className="text-[#c9bda9] font-semibold tabular-nums shrink-0">
                {coinTag}
                {(snap.debtCoins[idx] ?? 0) > 0 ? ` · DEBT ${snap.debtCoins[idx]}` : ""}
              </span>
            </div>
          );
        })}
      </div>

      {/* Birchwood Carrom Board Canvas */}
      <div className="relative flex justify-center w-full">
        <canvas
          ref={canvasRef}
          onPointerDown={handleBoardPointerDown}
          onPointerMove={handleBoardPointerMove}
          onPointerUp={handleBoardPointerUp}
          onPointerCancel={handleBoardPointerCancel}
          className={`touch-none select-none border border-[#2d241c] bg-[#070605] shadow-[0_18px_50px_rgba(0,0,0,0.85)] w-[min(90vw,var(--inkwell-carrom-max),calc(var(--inkwell-carrom-dvh)))] aspect-square ${
            canActTurn ? "cursor-crosshair" : "cursor-default"
          }`}
          aria-label="Carrom board canvas"
        />
      </div>

      {canActTurn && snap.phase === "AIMING" && !strikerPosValid && (
        <div className="px-2.5 py-0.5 text-[10px] font-bold border border-[#f43f5e] bg-[#1f090f] text-[#fda4af]">
          STRIKER OVERLAPS COIN — SLIDE CLEAR ON BASELINE TO SHOOT
        </div>
      )}

      {/* Compact Control Dock */}
      <div className="w-full max-w-[720px] border border-[#2d251d] bg-[#0b0907]/95 p-2 sm:p-2.5 flex flex-col gap-2 select-none">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <span className="text-[10px] font-bold text-[#c7b38b] whitespace-nowrap">
            <span className="sm:hidden">SLIDE</span>
            <span className="hidden sm:inline">SLIDE STRIKER</span>
          </span>
          <input
            type="range"
            aria-label="Carrom striker baseline slider"
            min={0}
            max={100}
            step={1}
            disabled={!canActTurn || snap.phase !== "AIMING"}
            value={Math.round(strikerSlider * 100)}
            onChange={(e) => handleSliderInput(Number(e.target.value) / 100)}
            onPointerUp={() => {
              if (!canActTurn || snap.phase !== "AIMING") return;
              dispatchAction({ type: "MOVE_STRIKER", slider: sliderRef.current });
            }}
            className="flex-1 min-w-[90px] accent-[#f5c451] cursor-pointer disabled:opacity-40"
          />
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setFineAim((v) => !v);
            }}
            className={`px-2.5 py-1.5 min-h-[34px] text-[10px] font-bold border cursor-pointer shrink-0 ${
              fineAim ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/15" : "border-[#322921] text-[#a39481] hover:text-[#ededed]"
            }`}
          >
            {fineAim ? "⌖ 0.18×" : "⌖ FINE"}
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setPullMode((v) => !v);
            }}
            title="Toggle Pull-Shot to drag backward anywhere on the board to strike"
            className={`px-2.5 py-1.5 min-h-[34px] text-[10px] font-bold border cursor-pointer shrink-0 ${
              pullMode ? "border-[#34d399] text-[#34d399] bg-[#34d399]/15" : "border-[#322921] text-[#a39481] hover:text-[#ededed]"
            }`}
          >
            {pullMode ? "↺ PULL ON" : "↺ PULL"}
          </button>
          <span className="text-[10px] text-[#7c7163] tabular-nums hidden sm:inline w-8 text-right">{aimDegDisplay}°</span>
        </div>

        <div
          role="slider"
          aria-label="Carrom strike power slider"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(powerPull * 100)}
          tabIndex={0}
          onPointerDown={(e) => {
            if (!canActTurn || snap.phase !== "AIMING") return;
            draggingPowerRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            handlePowerPointer(e, false);
          }}
          onPointerMove={(e) => {
            if (!draggingPowerRef.current) return;
            handlePowerPointer(e, false);
          }}
          onPointerUp={(e) => {
            if (!draggingPowerRef.current) return;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            handlePowerPointer(e, true);
          }}
          onPointerCancel={() => {
            draggingPowerRef.current = false;
            pullPowerRef.current = 0;
            setPowerPull(0);
            const st = bodiesRef.current.find((b) => b.id === 0);
            broadcastAim(aimAngleRef.current, 0, st?.x ?? 400, st?.y ?? 668, true);
          }}
          className={`relative h-11 border border-[#3a2f24] bg-[#060504] overflow-hidden touch-none ${
            canActTurn ? "cursor-ew-resize" : "opacity-45 cursor-not-allowed"
          }`}
        >
          <div
            className="absolute inset-y-0 left-0 pointer-events-none"
            style={{
              width: `${(powerPull * 100).toFixed(1)}%`,
              background:
                powerPull < 0.05
                  ? "rgba(239,68,68,0.32)"
                  : powerPull > 0.78
                    ? "linear-gradient(90deg, #92400e, #e11d48)"
                    : "linear-gradient(90deg, #78350f, #f5c451)",
            }}
          />
          <div className="relative z-10 h-full px-3 flex items-center justify-between text-[10px] sm:text-xs font-bold tracking-wider">
            <span className="text-[#f5e7c9]">
              {powerPull >= 0.05
                ? `STRIKE ${Math.round(powerPull * 100)}% · RELEASE TO FLICK`
                : canActTurn
                  ? "DRAG & RELEASE TO STRIKE"
                  : isSeatBot(snap.turnIdx)
                    ? `${getSeatLabel(snap.turnIdx)} AIMING...`
                    : `${getSeatLabel(snap.turnIdx)} TO STRIKE`}
            </span>
            <span className="text-[#8d7d69] hidden sm:inline">[A/D] SLIDE · [←/→] AIM · [SPACE]</span>
          </div>
        </div>
      </div>

      {/* Captured Coin Rack */}
      <div className="w-full max-w-[720px] flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 border border-[#231d18] bg-[#080706] text-[9px] sm:text-[10px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[#8e8070] font-bold">POTTED:</span>
          {snap.bodies.filter((b) => b.id !== 0 && b.pocketed).length === 0 ? (
            <span className="text-[#5e5449]">NONE YET · SLIDE STRIKER OR PULL BEHIND IT TO FLICK</span>
          ) : (
            snap.bodies
              .filter((b) => b.id !== 0 && b.pocketed)
              .map((b) => (
                <span
                  key={b.id}
                  className={`w-3 h-3 rounded-full border ${
                    b.kind === "queen"
                      ? "bg-[#e11d48] border-[#fda4af]"
                      : b.kind === "carrom-white"
                        ? "bg-[#f7f3e8] border-[#8b7e6a]"
                        : "bg-[#26282e] border-[#71717a]"
                  }`}
                  title={b.kind.replace("carrom-", "").toUpperCase()}
                />
              ))
          )}
        </div>
        <span className="text-[#7c7163] hidden sm:inline">DRAG BEHIND STRIKER FOR SLINGSHOT FLICK</span>
      </div>

      {snap.mode === "classic" && snap.playerCount === 4 && (
        <div className="text-[10px] text-[#9b8d79] flex flex-wrap justify-center gap-3">
          <span className="text-[#f5e7c9]">WHITE TEAM: {getSeatLabel(0)} &amp; {getSeatLabel(2)}</span>
          <span>vs</span>
          <span className="text-[#f5c451]">BLACK TEAM: {getSeatLabel(1)} &amp; {getSeatLabel(3)}</span>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// BIRCHWOOD CARROM BOARD RENDERER
// =============================================================================

function drawBaselineMark(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  active: boolean,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const halfSep = 15;

  ctx.strokeStyle = active ? "rgba(24, 18, 13, 0.9)" : "rgba(42, 33, 24, 0.45)";
  ctx.lineWidth = active ? 2.1 : 1.5;
  ctx.beginPath();
  ctx.moveTo(x1 + nx * halfSep, y1 + ny * halfSep);
  ctx.lineTo(x2 + nx * halfSep, y2 + ny * halfSep);
  ctx.moveTo(x1 - nx * halfSep, y1 - ny * halfSep);
  ctx.lineTo(x2 - nx * halfSep, y2 - ny * halfSep);
  ctx.stroke();

  for (const [ex, ey] of [[x1, y1], [x2, y2]]) {
    ctx.fillStyle = "#b91c1c";
    ctx.beginPath();
    ctx.arc(ex, ey, 11.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1f1812";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
}

function drawCarromBoard(
  ctx: CanvasRenderingContext2D,
  table: TableGeometry,
  bodies: CueBody[],
  snap: CarromSnapshot,
  opts: {
    canAim: boolean;
    angle: number;
    power: number;
    strikeRecoil: number;
    simTime: number;
    isInteractive: boolean;
  },
): void {
  const S = table.width;
  const cx = S / 2;
  const cy = S / 2;

  ctx.save();
  ctx.translate(CARROM_PAD, CARROM_PAD);

  ctx.fillStyle = "#17110d";
  ctx.beginPath();
  ctx.roundRect(-CARROM_PAD, -CARROM_PAD, S + CARROM_PAD * 2, S + CARROM_PAD * 2, 22);
  ctx.fill();

  ctx.strokeStyle = "#3f3023";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(-CARROM_PAD + 5, -CARROM_PAD + 5, S + CARROM_PAD * 2 - 10, S + CARROM_PAD * 2 - 10, 18);
  ctx.stroke();

  ctx.fillStyle = "#b58b32";
  for (const offset of [S * 0.25, S * 0.5, S * 0.75]) {
    ctx.fillRect(offset - 6, -32, 12, 3);
    ctx.fillRect(offset - 6, S + 29, 12, 3);
    ctx.fillRect(-32, offset - 6, 3, 12);
    ctx.fillRect(S + 29, offset - 6, 3, 12);
  }

  const woodGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, S * 0.72);
  woodGrad.addColorStop(0, "#e3d6b8");
  woodGrad.addColorStop(0.75, "#d7c5a1");
  woodGrad.addColorStop(1, "#c2ae85");
  ctx.fillStyle = woodGrad;
  ctx.fillRect(0, 0, S, S);

  ctx.strokeStyle = "rgba(35, 25, 16, 0.7)";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(0, 0, S, S);

  for (const p of table.pockets) {
    ctx.fillStyle = "#2b2118";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius + 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#060504";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = "rgba(32, 24, 16, 0.55)";
  ctx.lineWidth = 1.6;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * 124, cy + sy * 124);
      ctx.lineTo(cx + sx * 292, cy + sy * 292);
      ctx.stroke();

      const arcCx = cx + sx * 270;
      const arcCy = cy + sy * 270;
      const baseA = Math.atan2(sy, sx);
      ctx.beginPath();
      ctx.arc(arcCx, arcCy, 24, baseA - 1.15, baseA + 1.15);
      ctx.stroke();
    }
  }

  ctx.strokeStyle = "rgba(32, 24, 16, 0.65)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 88, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(185, 28, 28, 0.55)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, 80, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.fillStyle = i % 2 === 0 ? "rgba(32, 24, 16, 0.35)" : "rgba(185, 28, 28, 0.35)";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a - 0.14) * 44, cy + Math.sin(a - 0.14) * 44);
    ctx.lineTo(cx + Math.cos(a) * 78, cy + Math.sin(a) * 78);
    ctx.lineTo(cx + Math.cos(a + 0.14) * 44, cy + Math.sin(a + 0.14) * 44);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = "#b91c1c";
  ctx.beginPath();
  ctx.arc(cx, cy, 18.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#1f1812";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  drawBaselineMark(
    ctx,
    CARROM_BASELINE_MIN,
    S - CARROM_BASELINE_OFFSET,
    CARROM_BASELINE_MAX,
    S - CARROM_BASELINE_OFFSET,
    snap.turnIdx === 0,
  );
  drawBaselineMark(
    ctx,
    CARROM_BASELINE_MAX,
    CARROM_BASELINE_OFFSET,
    CARROM_BASELINE_MIN,
    CARROM_BASELINE_OFFSET,
    snap.playerCount === 2 ? snap.turnIdx === 1 : snap.playerCount === 4 ? snap.turnIdx === 2 : false,
  );
  if (snap.playerCount >= 3) {
    drawBaselineMark(
      ctx,
      S - CARROM_BASELINE_OFFSET,
      CARROM_BASELINE_MAX,
      S - CARROM_BASELINE_OFFSET,
      CARROM_BASELINE_MIN,
      snap.turnIdx === 1,
    );
    drawBaselineMark(
      ctx,
      CARROM_BASELINE_OFFSET,
      CARROM_BASELINE_MIN,
      CARROM_BASELINE_OFFSET,
      CARROM_BASELINE_MAX,
      snap.playerCount === 3 ? snap.turnIdx === 2 : snap.turnIdx === 3,
    );
  }

  const striker = bodies.find((b) => b.id === 0);
  const strikerValid = striker ? isStrikerPositionValid(bodies, striker.x, striker.y) : true;

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    if (b.pocketed) continue;

    ctx.fillStyle = "rgba(0,0,0,0.34)";
    ctx.beginPath();
    ctx.arc(b.x + 2.2, b.y + 3, b.r, 0, Math.PI * 2);
    ctx.fill();

    if (b.id === 0) {
      const sg = ctx.createRadialGradient(b.x - 5, b.y - 5, 2, b.x, b.y, b.r);
      sg.addColorStop(0, "#fffdf5");
      sg.addColorStop(0.65, "#f5c451");
      sg.addColorStop(1, "#9a6c18");
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = strikerValid ? "#1f1812" : "#f43f5e";
      ctx.lineWidth = strikerValid ? 2 : 3.2;
      ctx.stroke();

      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * 0.56, 0, Math.PI * 2);
      ctx.stroke();

      if (opts.canAim && opts.isInteractive && !strikerValid) {
        const pulse = 0.55 + 0.4 * Math.sin(opts.simTime * 10);
        ctx.strokeStyle = `rgba(244, 63, 94, ${pulse})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      continue;
    }

    let baseFill = "#f7f3e8";
    let edgeFill = "#b5aa95";
    let ringStroke = "rgba(120, 108, 86, 0.45)";
    if (b.kind === "carrom-black") {
      baseFill = "#26282e";
      edgeFill = "#0f1014";
      ringStroke = "rgba(255, 255, 255, 0.22)";
    } else if (b.kind === "queen") {
      baseFill = "#e11d48";
      edgeFill = "#881337";
      ringStroke = "rgba(255, 228, 230, 0.5)";
    }

    const cg = ctx.createRadialGradient(b.x - 4, b.y - 4, 2, b.x, b.y, b.r);
    cg.addColorStop(0, baseFill);
    cg.addColorStop(1, edgeFill);
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    ctx.strokeStyle = ringStroke;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 0.64, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 0.34, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (opts.canAim && opts.isInteractive && striker && !striker.pocketed) {
    const aimHit = raycastCueAim(bodies, table, 0, Math.cos(opts.angle), Math.sin(opts.angle));
    const hitBody = aimHit?.hitBallId !== undefined ? bodies.find((b) => b.id === aimHit.hitBallId) : undefined;
    const seatCoin = getSeatCoinKind(snap.turnIdx, snap.mode, snap.playerCount);
    const hitsOpponent =
      snap.mode === "classic" &&
      hitBody !== undefined &&
      hitBody.kind !== "queen" &&
      hitBody.kind !== seatCoin;
    drawGhostAimAndStick(
      ctx,
      table,
      bodies,
      0,
      opts.angle,
      opts.power,
      opts.strikeRecoil,
      CARROM_STRIKER_RADIUS,
      {
        ferrule: "#f5c451",
        shaft: "#1f1812",
        butt: "#17110d",
        rayStroke: hitsOpponent ? "rgba(185, 28, 28, 0.45)" : "rgba(23, 17, 13, 0.72)",
        ghostStroke: hitsOpponent ? "rgba(185, 28, 28, 0.7)" : "rgba(23, 17, 13, 0.88)",
        targetStroke: hitsOpponent ? "#dc2626" : "#15803d",
        deflectStroke: "rgba(23, 17, 13, 0.45)",
        hideStick: true,
      },
    );
  }

  ctx.restore();
}
