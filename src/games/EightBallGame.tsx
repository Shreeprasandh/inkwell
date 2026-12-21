"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import type { GameComponentProps, RemotePacket, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  computePullBackShot,
  CUE_FIXED_DT,
  quantizeCoord,
  stepCueWorld,
  type CueBody,
  type PhysicsEvent,
  type ShotInput,
  type TableGeometry,
} from "@/lib/games/cuePhysics";
import {
  dispatchCuePhysicsSfx,
  drawGhostAimAndStick,
  drawSixPocketCabinet,
  SIX_POCKET_CANVAS_H,
  SIX_POCKET_CANVAS_W,
  TABLE_PAD,
} from "@/lib/games/cueRender";
import {
  applyEightBallShotCommit,
  buildEightBallShotFromPolar,
  clampPoolCuePosition,
  computeEightBallAiShot,
  createEightBallTable,
  createInitialEightBallState,
  EIGHT_BALL_MAX_SPEED,
  EIGHT_BALL_RADIUS,
  FOOT_SPOT_X,
  FOOT_SPOT_Y,
  getLegalPoolKinds,
  HEAD_STRING_X,
  hydrateEightBallBodies,
  isPlayerOnEight,
  POOL_BALL_COLORS,
  POOL_POCKET_NAMES,
  resolveEightBallShot,
  type EightBallSnapshot,
  type PoolGroup,
} from "@/lib/games/eightBallEngine";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

type EightBallIntent =
  | { type: "CALL_POCKET"; pocketId: number }
  | { type: "MOVE_CUE"; x: number; y: number }
  | {
      type: "SHOOT";
      angleQ: number;
      powerQ: number;
      spinX: number;
      spinY: number;
      cueX?: number;
      cueY?: number;
      calledPocketId?: number | null;
    }
  | { type: "BREAK_DECISION"; choice: "accept" | "rerack" }
  | { type: "GROUP_DECISION"; group: PoolGroup };

interface PoolShotPayload {
  shot: ShotInput;
  cueX: number;
  cueY: number;
  calledPocketId: number | null;
}

const SLATE_CABINET_THEME = {
  woodFill: "#14110e",
  woodStroke: "#3b3226",
  feltInner: "#0a2a36",
  feltMid: "#071e28",
  feltEdge: "#05141c",
  cushionFill: "#0e3747",
  pocketTrim: "#b58b32",
  diamondFill: "#f5c451",
  cornerCut: 37,
  sideHalf: 30,
};

export function EightBallGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [boot] = useState(() => createInitialEightBallState());
  const [snap, setSnap] = useState<EightBallSnapshot>(boot.snapshot);
  const [isPortrait, setIsPortrait] = useState(false);
  const [fineAim, setFineAim] = useState(false);
  const [pullMode, setPullMode] = useState(false);
  const [powerPull, setPowerPull] = useState(0);
  const [aimDegDisplay, setAimDegDisplay] = useState(0);
  const [spinState, setSpinState] = useState<{ x: number; y: number }>({ x: 0, y: 0.12 });
  const [clientShooting, setClientShooting] = useState(false);

  const snapRef = useRef<EightBallSnapshot>(boot.snapshot);
  const tableRef = useRef<TableGeometry>(createEightBallTable());
  const bodiesRef = useRef<CueBody[]>(boot.bodies);
  const simAccRef = useRef(0);
  const simClockRef = useRef(0);
  const shotEventsRef = useRef<PhysicsEvent[]>([]);
  const aimAngleRef = useRef(0);
  const pullPowerRef = useRef(0);
  const spinRef = useRef<{ x: number; y: number }>({ x: 0, y: 0.12 });
  const draggingFeltRef = useRef<{
    mode: "aim" | "place-cue" | "pull";
    lastAngle: number;
    anchorX?: number;
    anchorY?: number;
  } | null>(null);
  const draggingPowerRef = useRef(false);
  const shotInProgressRef = useRef(false);
  const pendingCanonicalRef = useRef<EightBallSnapshot | null>(null);
  const strikeAnimRef = useRef(0);
  const lastRemoteAimSentRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const shotCounterRef = useRef(0);
  const keysRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  useEffect(() => {
    const updateOrientation = () => setIsPortrait(window.innerWidth < 640);
    updateOrientation();
    window.addEventListener("resize", updateOrientation);
    return () => window.removeEventListener("resize", updateOrientation);
  }, []);

  const localSeat = remote?.localSeat ?? 1;
  const localIdx: 0 | 1 = localSeat === 2 ? 1 : 0;
  const isSpectator = Boolean(remote && remote.localSeat > 2);

  const getSeatLabel = useCallback(
    (idx: 0 | 1) => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s ? s.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
      }
      if (config.opponent === "friend") return idx === 0 ? "PLAYER 1" : "PLAYER 2";
      return idx === 0 ? "YOU" : "LUNA";
    },
    [remote, localIdx, isSpectator, config.opponent],
  );

  const getSharedSeatLabel = useCallback(
    (idx: 0 | 1) => {
      if (remote) {
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s ? s.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const isSeatOfflineFallback = useCallback(
    (idx: 0 | 1) => {
      if (!remote || remote.role !== "host" || idx === 0) return false;
      const s = remote.seats.find((x) => x.seat === idx + 1);
      return !s || !s.connected;
    },
    [remote],
  );

  const isBotSeat = useCallback(
    (idx: 0 | 1) =>
      (!remote && (config.opponent === "luna" || config.opponent === "ollama") && idx === 1) ||
      isSeatOfflineFallback(idx),
    [remote, config.opponent, isSeatOfflineFallback],
  );

  const finishMatchCheck = useCallback(
    (nextSnap: EightBallSnapshot) => {
      const grp = nextSnap.groups[localIdx];
      const pottedOwn = grp
        ? nextSnap.bodies.filter((b) => b.kind === grp && b.pocketed).length
        : 0;
      onScoreChange?.(pottedOwn);
      if (nextSnap.phase === "GAME_OVER" && !endFiredRef.current && nextSnap.winnerIdx !== null) {
        endFiredRef.current = true;
        const won = nextSnap.winnerIdx === localIdx || (!remote && config.opponent === "friend");
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        if (!remote) {
          void getOpponentComment(
            config,
            "Eight-Ball",
            `${getSeatLabel(nextSnap.winnerIdx)} sank the 8-Ball!`,
            won ? "lose" : "win",
          ).then((m) => mountedRef.current && onCommentary(m));
        }
        onMatchEnd?.({
          kind: won ? "win" : "lose",
          score: won ? 8 : pottedOwn,
          winnerSeat: (nextSnap.winnerIdx + 1) as SeatNumber,
        });
      }
    },
    [localIdx, onScoreChange, remote, config, getSeatLabel, onCommentary, onMatchEnd],
  );

  const guestHandlerRef = useRef<(act: EightBallIntent, fromSeat: SeatNumber) => void>(() => {});

  const { pushState, sendIntent } = useRemoteGameSync<EightBallSnapshot, EightBallIntent>({
    gameId: "eight-ball",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      const turnChanged = next.turnIdx !== snapRef.current.turnIdx;
      // If guest physics is still rolling out the final frames, defer snap replacement until settled
      if (shotInProgressRef.current) {
        pendingCanonicalRef.current = next;
        return;
      }
      bodiesRef.current = hydrateEightBallBodies(next);
      snapRef.current = next;
      setSnap(next);
      if (turnChanged) {
        spinRef.current = { x: 0, y: 0 };
        setSpinState({ x: 0, y: 0 });
      }
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    if (!remote) return;
    return remote.subscribePackets((pkt: RemotePacket) => {
      if (pkt.kind === "CUE_AIM" && pkt.gameId === "eight-ball") {
        if (pkt.fromSeat === localSeat || pkt.fromSeat !== snapRef.current.turnIdx + 1) return;
        aimAngleRef.current = pkt.angleQ;
        pullPowerRef.current = pkt.powerQ;
        spinRef.current = { x: pkt.spinX, y: pkt.spinY };
        setPowerPull(pkt.powerQ);
        setSpinState({ x: pkt.spinX, y: pkt.spinY });
        if (typeof pkt.cueX === "number" && typeof pkt.cueY === "number") {
          const cue = bodiesRef.current.find((b) => b.id === 0);
          if (cue) {
            cue.x = pkt.cueX;
            cue.y = pkt.cueY;
          }
        }
      } else if (pkt.kind === "CUE_SHOT" && pkt.gameId === "eight-ball" && remote.role === "guest") {
        const payload = pkt.shot as PoolShotPayload;
        if (!payload?.shot) return;
        const cue = bodiesRef.current.find((b) => b.id === 0);
        if (cue) {
          cue.pocketed = false;
          cue.x = payload.cueX;
          cue.y = payload.cueY;
        }
        shotEventsRef.current = [];
        simAccRef.current = 0;
        simClockRef.current = 0;
        shotInProgressRef.current = true;
        setClientShooting(true);
        strikeAnimRef.current = 1;
        pullPowerRef.current = 0;
        setPowerPull(0);
        applyEightBallShotCommit(bodiesRef.current, payload.shot);
        const spd = Math.hypot(payload.shot.vx, payload.shot.vy);
        sfx.cueStrike(Math.min(1, spd / EIGHT_BALL_MAX_SPEED), (payload.cueX / 1000) * 2 - 1);
      }
    });
  }, [remote, localSeat]);

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const canActTurn =
    (snap.phase === "AIMING" || snap.phase === "BREAK_CHOICE" || snap.phase === "GROUP_CHOICE") &&
    !clientShooting &&
    !isBotSeat(snap.turnIdx) &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && snap.turnIdx === localIdx));

  const onEightNow = isPlayerOnEight(snap, snap.turnIdx);
  const needsPocketCall = snap.phase === "AIMING" && onEightNow && snap.calledPocketId === null;

  const broadcastAim = useCallback(
    (angle: number, power: number, sx: number, sy: number, force = false) => {
      if (!remote || remote.status !== "connected" || isSpectator) return;
      if (snapRef.current.turnIdx !== localIdx) return;
      const now = performance.now();
      if (!force && now - lastRemoteAimSentRef.current < 95) return;
      lastRemoteAimSentRef.current = now;
      const cue = bodiesRef.current.find((b) => b.id === 0);
      remote.sendPacket({
        kind: "CUE_AIM",
        gameId: "eight-ball",
        angleQ: Math.round(angle * 4096) / 4096,
        powerQ: Math.round(power * 100) / 100,
        spinX: sx,
        spinY: sy,
        cueX: cue ? quantizeCoord(cue.x) : undefined,
        cueY: cue ? quantizeCoord(cue.y) : undefined,
      });
    },
    [remote, isSpectator, localIdx],
  );

  const startHostShot = useCallback(
    (shot: ShotInput, cueX: number, cueY: number, calledPocketId: number | null) => {
      const cur = snapRef.current;
      if (cur.phase !== "AIMING" || shotInProgressRef.current) return;

      const cue = bodiesRef.current.find((b) => b.id === 0);
      if (cue) {
        cue.pocketed = false;
        cue.x = quantizeCoord(cueX);
        cue.y = quantizeCoord(cueY);
      }

        const shooter = getSharedSeatLabel(cur.turnIdx);
        const preSnap: EightBallSnapshot = {
          ...cur,
          phase: "SHOOTING",
          calledPocketId,
          hasShotOnce: true,
          banner: shooter === "YOU" ? "YOU SHOOT..." : `${shooter} SHOOTS...`,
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

      applyEightBallShotCommit(bodiesRef.current, shot);
      const spd = Math.hypot(shot.vx, shot.vy);
      sfx.cueStrike(Math.min(1, spd / EIGHT_BALL_MAX_SPEED), (cueX / 1000) * 2 - 1);

      if (remote?.role === "host") {
        shotCounterRef.current += 1;
        remote.sendPacket({
          kind: "CUE_SHOT",
          gameId: "eight-ball",
          shotId: shotCounterRef.current,
          cueX: quantizeCoord(cueX),
          cueY: quantizeCoord(cueY),
          shot: { shot, cueX: quantizeCoord(cueX), cueY: quantizeCoord(cueY), calledPocketId },
        });
      }
    },
    [getSharedSeatLabel, remote],
  );

  const handleHostIntent = useCallback(
    (act: EightBallIntent, actorIdx: 0 | 1) => {
      const cur = snapRef.current;
      if (shotInProgressRef.current || actorIdx !== cur.turnIdx) return;

      if (act.type === "CALL_POCKET" && cur.phase === "AIMING" && act.pocketId >= 0 && act.pocketId <= 5) {
        const next: EightBallSnapshot = { ...cur, calledPocketId: act.pocketId };
        snapRef.current = next;
        setSnap(next);
        sfx.click();
        pushState(next);
        return;
      }

      if (act.type === "MOVE_CUE" && cur.phase === "AIMING" && cur.ballInHandZone !== "none") {
        const clamped = clampPoolCuePosition(bodiesRef.current, act.x, act.y, cur.ballInHandZone);
        if (!clamped) return;
        const cue = bodiesRef.current.find((b) => b.id === 0);
        if (cue) {
          cue.x = clamped.x;
          cue.y = clamped.y;
          const next: EightBallSnapshot = {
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
        }
        return;
      }

      if (act.type === "BREAK_DECISION" && cur.phase === "BREAK_CHOICE") {
        if (act.choice === "accept") {
          const next: EightBallSnapshot = {
            ...cur,
            phase: "AIMING",
            banner: `${getSharedSeatLabel(cur.turnIdx)} ACCEPTED TABLE · OPEN`,
          };
          snapRef.current = next;
          setSnap(next);
          sfx.click();
          pushState(next);
        } else {
          const fresh = createInitialEightBallState();
          const reSnap: EightBallSnapshot = {
            ...fresh.snapshot,
            turnIdx: cur.turnIdx,
            banner: `${getSharedSeatLabel(cur.turnIdx)} RE-RACKED · BREAK FROM KITCHEN`,
          };
          bodiesRef.current = fresh.bodies;
          snapRef.current = reSnap;
          setSnap(reSnap);
          sfx.cardFlip();
          pushState(reSnap);
        }
        return;
      }

      if (act.type === "GROUP_DECISION" && cur.phase === "GROUP_CHOICE") {
        const other: PoolGroup = act.group === "solid" ? "stripe" : "solid";
        const groups: [PoolGroup | null, PoolGroup | null] =
          cur.turnIdx === 0 ? [act.group, other] : [other, act.group];
        const next: EightBallSnapshot = {
          ...cur,
          phase: "AIMING",
          groups,
          banner: `${getSharedSeatLabel(cur.turnIdx)} CLAIMED ${act.group === "solid" ? "SOLIDS (1–7)" : "STRIPES (9–15)"}`,
        };
        snapRef.current = next;
        setSnap(next);
        sfx.coin();
        pushState(next);
        return;
      }

      if (act.type === "SHOOT" && cur.phase === "AIMING") {
        if (isPlayerOnEight(cur, cur.turnIdx) && (act.calledPocketId ?? cur.calledPocketId) === null) {
          return;
        }
        const cue = bodiesRef.current.find((b) => b.id === 0);
        let cx = cue?.x ?? 220;
        let cy = cue?.y ?? 250;
        if (cur.ballInHandZone !== "none" && typeof act.cueX === "number" && typeof act.cueY === "number") {
          const valid = clampPoolCuePosition(bodiesRef.current, act.cueX, act.cueY, cur.ballInHandZone);
          if (valid) {
            cx = valid.x;
            cy = valid.y;
          }
        }
        const shot = buildEightBallShotFromPolar(act.angleQ, act.powerQ, act.spinX, act.spinY);
        startHostShot(shot, cx, cy, act.calledPocketId ?? cur.calledPocketId);
      }
    },
    [getSharedSeatLabel, pushState, startHostShot],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      handleHostIntent(act, fromSeat === 2 ? 1 : 0);
    };
  }, [handleHostIntent]);

  const dispatchAction = useCallback(
    (act: EightBallIntent) => {
      if (isSpectator) return;
      if (remote?.role === "guest") {
        sendIntent(act);
        return;
      }
      handleHostIntent(act, snapRef.current.turnIdx);
    },
    [isSpectator, remote, sendIntent, handleHostIntent],
  );

  const fireHumanShot = useCallback(
    (power: number) => {
      if (!canActTurn || snapRef.current.phase !== "AIMING" || power < 0.05) return;
      if (isPlayerOnEight(snapRef.current, snapRef.current.turnIdx) && snapRef.current.calledPocketId === null) {
        sfx.error();
        return;
      }
      const cue = bodiesRef.current.find((b) => b.id === 0);
      dispatchAction({
        type: "SHOOT",
        angleQ: Math.round(aimAngleRef.current * 4096) / 4096,
        powerQ: Math.round(power * 100) / 100,
        spinX: spinRef.current.x,
        spinY: spinRef.current.y,
        cueX: cue?.x,
        cueY: cue?.y,
        calledPocketId: snapRef.current.calledPocketId,
      });
    },
    [canActTurn, dispatchAction],
  );

  const botTurnActive =
    (snap.phase === "AIMING" || snap.phase === "BREAK_CHOICE" || snap.phase === "GROUP_CHOICE") &&
    !clientShooting &&
    isBotSeat(snap.turnIdx) &&
    (!remote || remote.role === "host");

  useEffect(() => {
    if (!botTurnActive) return;
    const delay = snap.phase === "AIMING" ? Math.round(1050 + Math.random() * 550) : 900;
    const t = setTimeout(() => {
      if (!mountedRef.current || shotInProgressRef.current) return;
      const cur = snapRef.current;
      if (cur.phase === "BREAK_CHOICE") {
        handleHostIntent({ type: "BREAK_DECISION", choice: "rerack" }, cur.turnIdx);
        return;
      }
      if (cur.phase === "GROUP_CHOICE") {
        const sLeft = cur.bodies.filter((b) => b.kind === "solid" && !b.pocketed).length;
        const stLeft = cur.bodies.filter((b) => b.kind === "stripe" && !b.pocketed).length;
        handleHostIntent({ type: "GROUP_DECISION", group: sLeft <= stLeft ? "solid" : "stripe" }, cur.turnIdx);
        return;
      }
      if (cur.phase === "AIMING") {
        const rng = getMatchRng("pool-ai");
        const { shot, calledPocketId, nextCuePos } = computeEightBallAiShot(
          cur,
          bodiesRef.current,
          tableRef.current,
          config.difficulty,
          rng,
        );
        const cue = bodiesRef.current.find((b) => b.id === 0);
        const cx = nextCuePos?.x ?? cue?.x ?? 220;
        const cy = nextCuePos?.y ?? cue?.y ?? 250;
        aimAngleRef.current = Math.atan2(shot.vy, shot.vx);
        startHostShot(shot, cx, cy, calledPocketId);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [botTurnActive, snap.phase, snap.turnIdx, config.difficulty, handleHostIntent, startHostShot]);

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
        const defaultPow = snapRef.current.isBreakShot ? 0.94 : 0.74;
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
    width: isPortrait ? SIX_POCKET_CANVAS_H : SIX_POCKET_CANVAS_W,
    height: isPortrait ? SIX_POCKET_CANVAS_W : SIX_POCKET_CANVAS_H,
    paused: false,
    keysRef,
    onFrame: (ctx, dt, simTime) => {
      if (canActTurn && dt > 0 && snapRef.current.phase === "AIMING") {
        const rate = keysRef.current.ShiftLeft || keysRef.current.ShiftRight || fineAim ? 0.35 : 1.55;
        let changed = false;
        if (keysRef.current.ArrowLeft || keysRef.current.KeyA) {
          aimAngleRef.current -= rate * dt;
          changed = true;
        }
        if (keysRef.current.ArrowRight || keysRef.current.KeyD) {
          aimAngleRef.current += rate * dt;
          changed = true;
        }
        if (changed) {
          setAimDegDisplay(Math.round(((aimAngleRef.current * 180) / Math.PI + 360) % 360));
          broadcastAim(aimAngleRef.current, pullPowerRef.current, spinRef.current.x, spinRef.current.y);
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
              const turnChanged = canon.turnIdx !== snapRef.current.turnIdx;
              pendingCanonicalRef.current = null;
              bodiesRef.current = hydrateEightBallBodies(canon);
              snapRef.current = canon;
              setSnap(canon);
              if (turnChanged) {
                spinRef.current = { x: 0, y: 0 };
                setSpinState({ x: 0, y: 0 });
              }
              finishMatchCheck(canon);
            }
          } else {
            const turnBefore = snapRef.current.turnIdx;
            const settled = resolveEightBallShot(
              snapRef.current,
              bodiesRef.current,
              shotEventsRef.current,
              getSharedSeatLabel,
            );
            bodiesRef.current = hydrateEightBallBodies(settled);
            snapRef.current = settled;
            setSnap(settled);
            if (settled.turnIdx !== turnBefore) {
              spinRef.current = { x: 0, y: 0 };
              setSpinState({ x: 0, y: 0 });
            }
            pushState(settled);
            finishMatchCheck(settled);
          }
        }
      }

      ctx.save();
      ctx.clearRect(
        0,
        0,
        isPortrait ? SIX_POCKET_CANVAS_H : SIX_POCKET_CANVAS_W,
        isPortrait ? SIX_POCKET_CANVAS_W : SIX_POCKET_CANVAS_H,
      );
      if (isPortrait) {
        ctx.translate(SIX_POCKET_CANVAS_H, 0);
        ctx.rotate(Math.PI / 2);
      }

      drawEightBallTable(ctx, tableRef.current, bodiesRef.current, snapRef.current, {
        canAim: snapRef.current.phase === "AIMING" && !shotInProgressRef.current,
        angle: aimAngleRef.current,
        power: pullPowerRef.current,
        spin: spinRef.current,
        strikeRecoil: strikeAnimRef.current,
        simTime,
        isInteractive: canActTurn,
      });
      ctx.restore();
    },
  });

  const pointerToTable = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const nx = (clientX - rect.left) / rect.width;
      const ny = (clientY - rect.top) / rect.height;
      if (isPortrait) {
        return {
          x: ny * SIX_POCKET_CANVAS_W - TABLE_PAD,
          y: (1 - nx) * SIX_POCKET_CANVAS_H - TABLE_PAD,
        };
      }
      return {
        x: nx * SIX_POCKET_CANVAS_W - TABLE_PAD,
        y: ny * SIX_POCKET_CANVAS_H - TABLE_PAD,
      };
    },
    [isPortrait],
  );

  const handleFeltPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
    const pt = pointerToTable(e.clientX, e.clientY);
    if (!pt) return;

    // Allow tapping directly on any pocket ring when calling 8-Ball pocket
    if (onEightNow) {
      const tappedPocket = tableRef.current.pockets.find(
        (p) => Math.hypot(pt.x - p.x, pt.y - p.y) <= p.drawRadius + 24,
      );
      if (tappedPocket) {
        dispatchAction({ type: "CALL_POCKET", pocketId: tappedPocket.id });
        return;
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const cue = bodiesRef.current.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return;

    if (snap.ballInHandZone !== "none" && Math.hypot(pt.x - cue.x, pt.y - cue.y) < 34) {
      draggingFeltRef.current = { mode: "place-cue", lastAngle: aimAngleRef.current };
      const clamped = clampPoolCuePosition(bodiesRef.current, pt.x, pt.y, snap.ballInHandZone);
      if (clamped) {
        cue.x = clamped.x;
        cue.y = clamped.y;
        dispatchAction({ type: "MOVE_CUE", x: clamped.x, y: clamped.y });
      }
      return;
    }

    const distToCue = Math.hypot(pt.x - cue.x, pt.y - cue.y);
    const pullCheck = computePullBackShot(cue.x, cue.y, pt.x, pt.y, aimAngleRef.current, 165, 10);
    if (!needsPocketCall && (pullMode || (pullCheck.isBehindCue && distToCue >= EIGHT_BALL_RADIUS * 1.1 && distToCue <= 220))) {
      const anchorX = pullMode ? pt.x : cue.x;
      const anchorY = pullMode ? pt.y : cue.y;
      const initPull = computePullBackShot(cue.x, cue.y, pt.x, pt.y, aimAngleRef.current, 155, 8, anchorX, anchorY);
      draggingFeltRef.current = { mode: "pull", lastAngle: aimAngleRef.current, anchorX, anchorY };
      pullPowerRef.current = initPull.power;
      setPowerPull(initPull.power);
      broadcastAim(aimAngleRef.current, initPull.power, spinRef.current.x, spinRef.current.y, true);
      return;
    }

    const a = Math.atan2(pt.y - cue.y, pt.x - cue.x);
    if (!fineAim) {
      aimAngleRef.current = a;
      setAimDegDisplay(Math.round(((a * 180) / Math.PI + 360) % 360));
      broadcastAim(a, pullPowerRef.current, spinRef.current.x, spinRef.current.y, true);
    }
    draggingFeltRef.current = { mode: "aim", lastAngle: a };
  };

  const handleFeltPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = draggingFeltRef.current;
    if (!drag || !canActTurn || snap.phase !== "AIMING") return;
    const pt = pointerToTable(e.clientX, e.clientY);
    if (!pt) return;
    const cue = bodiesRef.current.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return;

    if (drag.mode === "place-cue") {
      const clamped = clampPoolCuePosition(bodiesRef.current, pt.x, pt.y, snap.ballInHandZone);
      if (clamped) {
        cue.x = clamped.x;
        cue.y = clamped.y;
        dispatchAction({ type: "MOVE_CUE", x: clamped.x, y: clamped.y });
      }
      return;
    }

    if (drag.mode === "pull") {
      const pullCheck = computePullBackShot(
        cue.x,
        cue.y,
        pt.x,
        pt.y,
        aimAngleRef.current,
        155,
        8,
        drag.anchorX ?? cue.x,
        drag.anchorY ?? cue.y,
      );
      pullPowerRef.current = pullCheck.power;
      setPowerPull(pullCheck.power);
      broadcastAim(aimAngleRef.current, pullCheck.power, spinRef.current.x, spinRef.current.y);
      return;
    }

    const rawA = Math.atan2(pt.y - cue.y, pt.x - cue.x);
    let delta = rawA - drag.lastAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    drag.lastAngle = rawA;

    const scale = fineAim || keysRef.current.ShiftLeft ? 0.16 : 1.0;
    aimAngleRef.current += delta * scale;
    setAimDegDisplay(Math.round(((aimAngleRef.current * 180) / Math.PI + 360) % 360));
    broadcastAim(aimAngleRef.current, pullPowerRef.current, spinRef.current.x, spinRef.current.y);
  };

  const handleFeltPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = draggingFeltRef.current;
    if (drag) {
      draggingFeltRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (drag.mode === "pull") {
        const shotPow = pullPowerRef.current;
        if (shotPow >= 0.05) {
          fireHumanShot(shotPow);
        } else {
          pullPowerRef.current = 0;
          setPowerPull(0);
          broadcastAim(aimAngleRef.current, 0, spinRef.current.x, spinRef.current.y, true);
        }
      }
    }
  };

  const handlePowerPointer = (e: React.PointerEvent<HTMLDivElement>, release = false) => {
    if (!canActTurn || snap.phase !== "AIMING" || needsPocketCall) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (!release) {
      pullPowerRef.current = frac;
      setPowerPull(frac);
      broadcastAim(aimAngleRef.current, frac, spinRef.current.x, spinRef.current.y);
    } else {
      const shotPow = pullPowerRef.current;
      draggingPowerRef.current = false;
      if (shotPow >= 0.05) {
        fireHumanShot(shotPow);
      } else {
        pullPowerRef.current = 0;
        setPowerPull(0);
        broadcastAim(aimAngleRef.current, 0, spinRef.current.x, spinRef.current.y, true);
      }
    }
  };

  const handleSpinPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canActTurn || snapRef.current.phase !== "AIMING") return;
    const rect = e.currentTarget.getBoundingClientRect();
    let nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    let ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    const mag = Math.hypot(nx, ny);
    if (mag > 0.75) {
      nx = (nx / mag) * 0.75;
      ny = (ny / mag) * 0.75;
    }
    const qx = Math.round(nx * 20) / 20;
    const qy = Math.round(ny * 20) / 20;
    spinRef.current = { x: qx, y: qy };
    setSpinState({ x: qx, y: qy });
    broadcastAim(aimAngleRef.current, pullPowerRef.current, qx, qy);
  };

  const renderGroupBalls = (group: PoolGroup | null) => {
    if (!group) return <span className="text-[9px] text-[#7c7a74]">OPEN TABLE</span>;
    const ids = group === "solid" ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
    const allDown = ids.every((id) => snap.bodies.find((b) => b.id === id)?.pocketed);
    if (allDown) {
      return <span className="text-[10px] font-bold text-[#f5c451]">ON 8-BALL ●</span>;
    }
    return (
      <div className="flex items-center gap-1 flex-wrap">
        {ids.map((id) => {
          const down = snap.bodies.find((b) => b.id === id)?.pocketed;
          const col = POOL_BALL_COLORS[id]?.fill ?? "#fff";
          return (
            <span
              key={id}
              className={`w-3.5 h-3.5 rounded-full text-[7px] font-black flex items-center justify-center border border-[#070707] ${
                down ? "opacity-20 scale-75" : ""
              }`}
              style={{
                backgroundColor: group === "stripe" ? "#f5f5f5" : col,
                color: "#070707",
                boxShadow: group === "stripe" ? `inset 0 0 0 2px ${col}` : undefined,
              }}
            >
              {id}
            </span>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      {/* Top 8-Ball HUD */}
      <div className="w-full max-w-[920px] grid grid-cols-3 items-center gap-2 border border-[#222c30] bg-[#080b0d]/95 px-2.5 sm:px-4 py-2 tabular-nums">
        <div
          className={`flex flex-col gap-1 border-l-2 pl-2 ${
            snap.turnIdx === 0 && snap.phase !== "GAME_OVER" ? "border-[#38bdf8]" : "border-[#262626] opacity-75"
          }`}
        >
          <span className="text-[10px] sm:text-xs font-bold text-[#38bdf8] truncate">
            {snap.turnIdx === 0 && snap.phase !== "GAME_OVER" ? "▸ " : ""}
            {getSeatLabel(0)}
          </span>
          {renderGroupBalls(snap.groups[0])}
        </div>

        <div className="text-center flex flex-col items-center gap-0.5">
          <span className="px-2 py-0.5 text-[9px] sm:text-[11px] font-bold border border-[#38bdf8]/40 text-[#38bdf8] bg-[#38bdf8]/10">
            {snap.groups[0] ? (onEightNow ? "CALL 8-BALL POCKET" : `${snap.groups[snap.turnIdx]?.toUpperCase()} TURN`) : "OPEN TABLE"}
          </span>
          <span className="text-[9px] text-[#8f999c]">
            {snap.ballInHandZone !== "none" ? `BALL IN HAND (${snap.ballInHandZone.toUpperCase()})` : "8-BALL WPA"}
          </span>
        </div>

        <div
          className={`flex flex-col items-end gap-1 border-r-2 pr-2 ${
            snap.turnIdx === 1 && snap.phase !== "GAME_OVER" ? "border-[#f5c451]" : "border-[#262626] opacity-75"
          }`}
        >
          <span className="text-[10px] sm:text-xs font-bold text-[#f5c451] truncate">
            {getSeatLabel(1)}
            {snap.turnIdx === 1 && snap.phase !== "GAME_OVER" ? " ◂" : ""}
          </span>
          {renderGroupBalls(snap.groups[1])}
        </div>
      </div>

      {/* Interactive Decisions (Illegal Break / Open-Table Both Potted / Call 8-Ball Pocket) */}
      {snap.phase === "BREAK_CHOICE" && canActTurn && (
        <div className="w-full max-w-[560px] border border-[#f5c451] bg-[#12100a] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#f5c451]">ILLEGAL BREAK (&lt;4 RAILS HIT)</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => dispatchAction({ type: "BREAK_DECISION", choice: "accept" })}
              className="px-3 py-1 border border-[#34d399] text-[#34d399] font-bold cursor-pointer"
            >
              PLAY AS IS
            </button>
            <button
              type="button"
              onClick={() => dispatchAction({ type: "BREAK_DECISION", choice: "rerack" })}
              className="px-3 py-1 border border-[#f5c451] text-[#f5c451] font-bold cursor-pointer"
            >
              RE-RACK & BREAK
            </button>
          </div>
        </div>
      )}

      {snap.phase === "GROUP_CHOICE" && canActTurn && (
        <div className="w-full max-w-[560px] border border-[#38bdf8] bg-[#070d12] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[#38bdf8]">SOLIDS & STRIPES POTTED — PICK YOUR GROUP:</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => dispatchAction({ type: "GROUP_DECISION", group: "solid" })}
              className="px-3 py-1 border border-[#eab308] text-[#eab308] font-bold cursor-pointer"
            >
              SOLIDS (1–7)
            </button>
            <button
              type="button"
              onClick={() => dispatchAction({ type: "GROUP_DECISION", group: "stripe" })}
              className="px-3 py-1 border border-[#f5f5f5] text-[#f5f5f5] font-bold cursor-pointer"
            >
              STRIPES (9–15)
            </button>
          </div>
        </div>
      )}

      {snap.phase === "AIMING" && onEightNow && canActTurn && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
          <span className="font-bold text-[#f5c451]">
            {snap.calledPocketId === null ? "TAP POCKET TO CALL 8-BALL:" : "CALLED POCKET:"}
          </span>
          {POOL_POCKET_NAMES.map((label, pid) => (
            <button
              key={label}
              type="button"
              onClick={() => dispatchAction({ type: "CALL_POCKET", pocketId: pid })}
              className={`px-2 py-1 border font-bold cursor-pointer ${
                snap.calledPocketId === pid
                  ? "border-[#f5c451] bg-[#f5c451]/20 text-[#f5c451]"
                  : "border-[#2a3136] text-[#9aa5aa] hover:text-[#ededed]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Slate-Teal Billiards Table Canvas */}
      <div className="relative flex justify-center w-full">
        <canvas
          ref={canvasRef}
          onPointerDown={handleFeltPointerDown}
          onPointerMove={handleFeltPointerMove}
          onPointerUp={handleFeltPointerUp}
          onPointerCancel={handleFeltPointerUp}
          style={{
            aspectRatio: isPortrait
              ? `${SIX_POCKET_CANVAS_H} / ${SIX_POCKET_CANVAS_W}`
              : `${SIX_POCKET_CANVAS_W} / ${SIX_POCKET_CANVAS_H}`,
          }}
          className={`touch-none select-none bg-transparent ${
            isPortrait
              ? "w-[min(92vw,var(--inkwell-cue-max),calc(var(--inkwell-cue-mobile-dvh)*860/1360))]"
              : "w-[min(100%,var(--inkwell-cue-max),calc(var(--inkwell-cue-dvh)*1360/860))]"
          } ${canActTurn ? "cursor-crosshair" : "cursor-default"}`}
          aria-label="Eight-Ball Pool canvas"
        />
      </div>

      {snap.ballInHandZone !== "none" && snap.phase === "AIMING" && canActTurn && (
        <div className="px-2.5 py-0.5 text-[10px] font-bold bg-[#070707] border border-[#f5c451]/70 text-[#f5c451] text-center">
          {snap.ballInHandZone === "kitchen"
            ? "BALL IN HAND · DRAG CUE BALL BEHIND HEAD STRING"
            : "BALL IN HAND · DRAG CUE BALL ANYWHERE ON FELT"}
        </div>
      )}

      {/* Controls Strip: Fine Aim + Pull Mode + Strike Power + Tip Spin */}
      <div className="w-full max-w-[920px] border border-[#222c30] bg-[#080b0d]/95 p-2 sm:p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 select-none">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setFineAim((v) => !v);
            }}
            className={`px-2 py-1.5 sm:px-2.5 sm:py-2 text-[10px] sm:text-xs font-bold border cursor-pointer ${
              fineAim
                ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/15"
                : "border-[#2a3338] text-[#9aa5aa] hover:text-[#ededed]"
            }`}
          >
            {fineAim ? "⌖ 0.16×" : "⌖ FINE"}
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setPullMode((v) => !v);
            }}
            title="Toggle Pull-Shot to drag backward anywhere on felt to strike"
            className={`px-2 py-1.5 sm:px-2.5 sm:py-2 text-[10px] sm:text-xs font-bold border cursor-pointer ${
              pullMode
                ? "border-[#34d399] text-[#34d399] bg-[#34d399]/15"
                : "border-[#2a3338] text-[#9aa5aa] hover:text-[#ededed]"
            }`}
          >
            {pullMode ? "↺ PULL ON" : "↺ PULL"}
          </button>
          <span className="text-[10px] text-[#7c888c] tabular-nums hidden sm:inline">{aimDegDisplay}°</span>
        </div>

        <div className="flex-1 min-w-[180px]">
          <div
            role="slider"
            aria-label="Pool cue strike power slider"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(powerPull * 100)}
            tabIndex={0}
            onPointerDown={(e) => {
              if (!canActTurn || snap.phase !== "AIMING" || needsPocketCall) return;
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
            }}
            className={`relative h-11 border touch-none overflow-hidden flex items-center justify-between px-3 cursor-ew-resize ${
              !canActTurn || snap.phase !== "AIMING" || needsPocketCall
                ? "border-[#222] bg-[#080808] opacity-40 cursor-not-allowed"
                : powerPull > 0 && powerPull < 0.05
                  ? "border-[#ef4444] bg-[#140707]"
                  : "border-[#2a3b42] bg-[#090d10]"
            }`}
          >
            <div
              className="absolute inset-y-0 left-0 pointer-events-none"
              style={{
                width: `${(powerPull * 100).toFixed(1)}%`,
                background:
                  powerPull < 0.05
                    ? "rgba(239,68,68,0.28)"
                    : "linear-gradient(90deg, rgba(56,189,248,0.38), rgba(245,196,81,0.58), rgba(244,63,94,0.65))",
              }}
            />
            <span className="relative z-10 text-[10px] sm:text-xs font-bold text-[#d4dce0]">
              {needsPocketCall
                ? "CALL A POCKET FOR 8-BALL FIRST"
                : powerPull === 0
                  ? "DRAG & RELEASE TO BREAK / SHOOT"
                  : powerPull < 0.05
                    ? "CANCEL ZONE (<5%)"
                    : `STRIKE POWER ${Math.round(powerPull * 100)}%`}
            </span>
            <span className="relative z-10 text-[9px] text-[#858585] hidden sm:inline">
              [←/→] AIM · [SPACE]
            </span>
          </div>
        </div>

        <div
          className={`flex items-center gap-2 shrink-0 ${
            !canActTurn || snap.phase !== "AIMING" ? "opacity-40 cursor-not-allowed" : ""
          }`}
        >
          <div
            onPointerDown={(e) => {
              if (!canActTurn || snap.phase !== "AIMING") return;
              e.currentTarget.setPointerCapture(e.pointerId);
              handleSpinPointer(e);
            }}
            onPointerMove={(e) => {
              if (!canActTurn || snap.phase !== "AIMING") return;
              if (e.buttons > 0 || e.pointerType === "touch") handleSpinPointer(e);
            }}
            onDoubleClick={() => {
              if (!canActTurn || snap.phase !== "AIMING") return;
              spinRef.current = { x: 0, y: 0 };
              setSpinState({ x: 0, y: 0 });
              broadcastAim(aimAngleRef.current, pullPowerRef.current, 0, 0, true);
            }}
            title={
              canActTurn && snap.phase === "AIMING"
                ? "Cue Tip English · Double-click to center"
                : "Locked until your turn"
            }
            aria-disabled={!canActTurn || snap.phase !== "AIMING"}
            className={`relative w-11 h-11 rounded-full border-2 border-[#3c4a52] bg-[#ede8dc] shadow-inner touch-none ${
              canActTurn && snap.phase === "AIMING" ? "cursor-pointer" : "pointer-events-none"
            }`}
          >
            <div className="absolute inset-x-0 top-1/2 h-px bg-[#a8a29e]/50" />
            <div className="absolute inset-y-0 left-1/2 w-px bg-[#a8a29e]/50" />
            <div
              className="absolute w-2.5 h-2.5 rounded-full bg-[#2563eb] border border-[#070707] -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{
                left: `${50 + spinState.x * 50}%`,
                top: `${50 - spinState.y * 50}%`,
              }}
            />
          </div>
          <div className="flex flex-col text-[9px] text-[#8c9699] leading-tight">
            <span className="font-bold text-[#ededed]">TIP SPIN</span>
            <button
              type="button"
              disabled={!canActTurn || snap.phase !== "AIMING"}
              onClick={() => {
                if (!canActTurn || snap.phase !== "AIMING") return;
                spinRef.current = { x: 0, y: 0 };
                setSpinState({ x: 0, y: 0 });
                broadcastAim(aimAngleRef.current, pullPowerRef.current, 0, 0, true);
              }}
              className="mt-0.5 px-2 py-1 border border-[#233238] bg-[#070707] text-left text-[10px] text-[#38bdf8] hover:border-[#38bdf8] cursor-pointer disabled:border-[#222] disabled:text-[#666] disabled:cursor-not-allowed"
            >
              {!canActTurn || snap.phase !== "AIMING"
                ? "LOCKED"
                : `${spinState.y > 0.2 ? "FOLLOW" : spinState.y < -0.2 ? "DRAW" : "CENTER"} · CLR`}
            </button>
          </div>
        </div>
      </div>

      {/* Pocketed Ball Return Tray */}
      <div className="w-full max-w-[920px] flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 border border-[#192024] bg-[#060809] text-[9px] sm:text-[10px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[#7c888c] font-bold">POCKETED:</span>
          {snap.bodies.filter((b) => b.id !== 0 && b.pocketed).length === 0 ? (
            <span className="text-[#525e63]">NONE YET · PULL BEHIND CUE BALL OR DRAG BAR TO STRIKE</span>
          ) : (
            snap.bodies
              .filter((b) => b.id !== 0 && b.pocketed)
              .map((b) => {
                const col = POOL_BALL_COLORS[b.id]?.fill ?? "#f5f5f5";
                const isStripe = b.id > 8;
                return (
                  <span
                    key={b.id}
                    className="w-4 h-4 rounded-full text-[7px] font-black flex items-center justify-center border border-[#070707]"
                    style={{
                      backgroundColor: isStripe ? "#f5f5f5" : col,
                      color: b.id === 8 ? "#ffffff" : "#070707",
                      boxShadow: isStripe ? `inset 0 0 0 2.5px ${col}` : undefined,
                    }}
                    title={`Ball #${b.id}`}
                  >
                    {b.id}
                  </span>
                );
              })
          )}
        </div>
        <span className="text-[#697479] hidden sm:inline">PULL BEHIND CUE BALL ON FELT TO SHOOT</span>
      </div>
    </div>
  );
}

// =============================================================================
// NUMBERED STRIPES & SOLIDS POOL TABLE RENDERER
// =============================================================================

function drawEightBallTable(
  ctx: CanvasRenderingContext2D,
  table: TableGeometry,
  bodies: CueBody[],
  snap: EightBallSnapshot,
  aim: {
    canAim: boolean;
    angle: number;
    power: number;
    spin: { x: number; y: number };
    strikeRecoil: number;
    simTime: number;
    isInteractive: boolean;
  },
): void {
  const H = table.height;
  const onEight = isPlayerOnEight(snap, snap.turnIdx);

  ctx.save();
  ctx.translate(TABLE_PAD, TABLE_PAD);

  drawSixPocketCabinet(
    ctx,
    table,
    SLATE_CABINET_THEME,
    snap.calledPocketId,
    onEight && aim.canAim && aim.isInteractive,
    aim.simTime,
    () => {
      // Head string, Ball-in-Hand Highlight & Foot Spot (strictly on felt, beneath cushions & pockets)
      ctx.strokeStyle = "rgba(245, 196, 81, 0.24)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(HEAD_STRING_X, 0);
      ctx.lineTo(HEAD_STRING_X, H);
      ctx.stroke();

      if (snap.ballInHandZone !== "none" && aim.canAim) {
        ctx.fillStyle = "rgba(56, 189, 248, 0.06)";
        ctx.fillRect(0, 0, snap.ballInHandZone === "kitchen" ? HEAD_STRING_X : table.width, H);
      }

      ctx.strokeStyle = "rgba(245, 196, 81, 0.35)";
      ctx.beginPath();
      ctx.arc(FOOT_SPOT_X, FOOT_SPOT_Y, 3.2, 0, Math.PI * 2);
      ctx.stroke();
    },
  );

  const legalKinds = getLegalPoolKinds(snap, snap.turnIdx);
  const pulse = 0.35 + 0.22 * Math.sin(aim.simTime * 4);

  for (const b of bodies) {
    if (b.pocketed) continue;

    if (aim.canAim && aim.isInteractive && b.id !== 0 && legalKinds.includes(b.kind)) {
      ctx.strokeStyle = `rgba(56, 189, 248, ${pulse})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r + 3.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Shadow
    ctx.fillStyle = "rgba(0,0,0,0.46)";
    ctx.beginPath();
    ctx.arc(b.x + 2, b.y + 2.5, b.r, 0, Math.PI * 2);
    ctx.fill();

    if (b.kind === "cue") {
      const grad = ctx.createRadialGradient(b.x - b.r * 0.34, b.y - b.r * 0.34, 1.5, b.x, b.y, b.r);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.35, "#f5f2e8");
      grad.addColorStop(1, "#c7bfae");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#2563eb";
      ctx.beginPath();
      ctx.arc(b.x + aim.spin.x * b.r * 0.5, b.y - aim.spin.y * b.r * 0.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    const col = POOL_BALL_COLORS[b.id] ?? { fill: "#141416", shade: "#050506" };

    if (b.kind === "stripe") {
      // Base ivory sphere + clipped color stripe band
      ctx.save();
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = "#f5f2eb";
      ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);

      ctx.fillStyle = col.fill;
      ctx.fillRect(b.x - b.r, b.y - b.r * 0.52, b.r * 2, b.r * 1.04);

      const shadeGrad = ctx.createRadialGradient(
        b.x - b.r * 0.34,
        b.y - b.r * 0.34,
        1.5,
        b.x,
        b.y,
        b.r,
      );
      shadeGrad.addColorStop(0, "rgba(255,255,255,0.45)");
      shadeGrad.addColorStop(0.45, "rgba(0,0,0,0)");
      shadeGrad.addColorStop(1, "rgba(0,0,0,0.45)");
      ctx.fillStyle = shadeGrad;
      ctx.fillRect(b.x - b.r, b.y - b.r, b.r * 2, b.r * 2);
      ctx.restore();
    } else {
      const grad = ctx.createRadialGradient(
        b.x - b.r * 0.34,
        b.y - b.r * 0.34,
        b.r * 0.12,
        b.x,
        b.y,
        b.r,
      );
      grad.addColorStop(0, "rgba(255,255,255,0.85)");
      grad.addColorStop(0.26, col.fill);
      grad.addColorStop(1, col.shade);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = b.id === 8 ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.5)";
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.stroke();

    // Small crisp number disc
    ctx.fillStyle = "#f7f3eb";
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r * 0.44, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#070707";
    ctx.font = `bold ${Math.round(b.r * 0.65)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(b.id), b.x, b.y + 0.5);
  }

  if (aim.canAim) {
    drawGhostAimAndStick(
      ctx,
      table,
      bodies,
      0,
      aim.angle,
      aim.power,
      aim.strikeRecoil,
      EIGHT_BALL_RADIUS,
      {
        ferrule: "#f5f5f5",
        shaft: "#e6d2a2",
        butt: "#1b2429",
        spin: aim.spin,
      },
    );
  }

  ctx.restore();
}
