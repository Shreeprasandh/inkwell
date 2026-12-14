"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import type { GameComponentProps, RemotePacket, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import {
  applyShotInput,
  CUE_FIXED_DT,
  quantizeCoord,
  raycastCueAim,
  stepCueWorld,
  type CueBody,
  type PhysicsEvent,
  type ShotInput,
  type TableGeometry,
} from "@/lib/games/cuePhysics";
import { getMatchRng } from "@/lib/games/rng";
import {
  BAULK_LINE_X,
  buildCueShotFromPolar,
  clampCueToDZone,
  CLEARANCE_ORDER,
  computeSnookerAiConcedeDecision,
  computeSnookerAiShot,
  createInitialSnookerState,
  createSnookerTable,
  D_CENTER_X,
  D_CENTER_Y,
  D_RADIUS,
  getCurrentTargetLabel,
  getLegalTargetKinds,
  hydrateSnookerBodies,
  resolveSnookerShot,
  serializeBodiesToSnapshot,
  SNOOKER_BALL_RADIUS,
  SNOOKER_COLOR_SPOTS,
  type SnookerColorKind,
  type SnookerPreset,
  type SnookerSnapshot,
} from "@/lib/games/snookerEngine";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const TABLE_PAD = 50;
const CANVAS_W = 1100;
const CANVAS_H = 600;

const BALL_STYLES: Record<string, { fill: string; shade: string; spec: string }> = {
  cue: { fill: "#f7f3e9", shade: "#cfc6b4", spec: "#ffffff" },
  red: { fill: "#dc2626", shade: "#7f1d1d", spec: "#fca5a5" },
  yellow: { fill: "#facc15", shade: "#a16207", spec: "#fef08a" },
  green: { fill: "#22c55e", shade: "#14532d", spec: "#bbf7d0" },
  brown: { fill: "#a16207", shade: "#451a03", spec: "#fde68a" },
  blue: { fill: "#2563eb", shade: "#1e3a8a", spec: "#bfdbfe" },
  pink: { fill: "#f472b6", shade: "#9d174d", spec: "#fbcfe8" },
  black: { fill: "#1d1d20", shade: "#050506", spec: "#71717a" },
};

type SnookerIntent =
  | { type: "SET_PRESET"; preset: SnookerPreset }
  | { type: "NOMINATE_COLOR"; color: SnookerColorKind }
  | { type: "MOVE_CUE_IN_D"; x: number; y: number }
  | {
      type: "SHOOT";
      angleQ: number;
      powerQ: number;
      spinX: number;
      spinY: number;
      cueX?: number;
      cueY?: number;
      nominatedColor?: SnookerColorKind | null;
    }
  | { type: "FOUL_DECISION"; choice: "play" | "pass-back" };

interface ShotCommitPayload {
  shot: ShotInput;
  cueX: number;
  cueY: number;
  nominatedColor?: SnookerColorKind | null;
}

export function SnookerGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [boot] = useState(() => createInitialSnookerState("6-red"));
  const [snap, setSnap] = useState<SnookerSnapshot>(boot.snapshot);
  const [isPortrait, setIsPortrait] = useState(false);
  const [fineAim, setFineAim] = useState(false);
  const [powerPull, setPowerPull] = useState(0);
  const [aimDegDisplay, setAimDegDisplay] = useState(0);
  const [spinState, setSpinState] = useState<{ x: number; y: number }>({ x: 0, y: 0.15 });
  const [hoveredTargetBall, setHoveredTargetBall] = useState<string | null>(null);
  const [clientShooting, setClientShooting] = useState(false);

  const snapRef = useRef<SnookerSnapshot>(boot.snapshot);
  const tableRef = useRef<TableGeometry>(createSnookerTable(boot.snapshot.preset));
  const bodiesRef = useRef<CueBody[]>(boot.bodies);
  const simAccRef = useRef(0);
  const simClockRef = useRef(0);
  const shotEventsRef = useRef<PhysicsEvent[]>([]);
  const aimAngleRef = useRef(0);
  const pullPowerRef = useRef(0);
  const spinRef = useRef<{ x: number; y: number }>({ x: 0, y: 0.15 });
  const draggingFeltRef = useRef<{ mode: "aim" | "place-cue"; lastAngle: number } | null>(null);
  const draggingPowerRef = useRef(false);
  const shotInProgressRef = useRef(false);
  const pendingCanonicalRef = useRef<SnookerSnapshot | null>(null);
  const strikeAnimRef = useRef(0);
  const lastRemoteAimSentRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const localShotCounterRef = useRef(0);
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
    const updateOrientation = () => {
      setIsPortrait(window.innerWidth < 640);
    };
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
        const seatEntry = remote.seats.find((s) => s.seat === idx + 1);
        if (seatEntry) return seatEntry.name.slice(0, 10).toUpperCase();
        return `P${idx + 1}`;
      }
      if (config.opponent === "friend") return idx === 0 ? "PLAYER 1" : "PLAYER 2";
      return idx === 0 ? "YOU" : "LUNA";
    },
    [remote, localIdx, isSpectator, config.opponent],
  );

  const getSharedSeatLabel = useCallback(
    (idx: 0 | 1) => {
      if (remote) {
        const seatEntry = remote.seats.find((s) => s.seat === idx + 1);
        return seatEntry ? seatEntry.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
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
    (nextSnap: SnookerSnapshot) => {
      onScoreChange?.(Math.max(nextSnap.scores[localIdx], nextSnap.highestBreak[localIdx]));
      if (nextSnap.phase === "GAME_OVER" && !endFiredRef.current && nextSnap.winnerIdx !== null) {
        endFiredRef.current = true;
        const won =
          nextSnap.winnerIdx === localIdx || (!remote && config.opponent === "friend");
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        if (!remote) {
          void getOpponentComment(
            config,
            "Snooker",
            `${getSeatLabel(nextSnap.winnerIdx)} took the frame ${nextSnap.scores[0]}–${nextSnap.scores[1]}!`,
            won ? "lose" : "win",
          ).then((m) => mountedRef.current && onCommentary(m));
        }
        onMatchEnd?.({
          kind: won ? "win" : "lose",
          score: nextSnap.scores[localIdx] + nextSnap.highestBreak[localIdx],
          winnerSeat: ((nextSnap.winnerIdx + 1) as SeatNumber),
        });
      }
    },
    [localIdx, onScoreChange, remote, config, getSeatLabel, onCommentary, onMatchEnd],
  );

  const guestHandlerRef = useRef<(act: SnookerIntent, fromSeat: SeatNumber) => void>(() => {});

  const { pushState, sendIntent } = useRemoteGameSync<SnookerSnapshot, SnookerIntent>({
    gameId: "snooker",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      tableRef.current = createSnookerTable(next.preset);
      // If guest physics is still rolling out the final frames, defer snap replacement until settled
      if (shotInProgressRef.current) {
        pendingCanonicalRef.current = next;
        return;
      }
      bodiesRef.current = hydrateSnookerBodies(next);
      snapRef.current = next;
      setSnap(next);
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  // Subscribe to ephemeral low-overhead CUE_AIM and CUE_SHOT packets
  useEffect(() => {
    if (!remote) return;
    return remote.subscribePackets((pkt: RemotePacket) => {
      if (pkt.kind === "CUE_AIM" && pkt.gameId === "snooker") {
        if (pkt.fromSeat === localSeat) return;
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
      } else if (pkt.kind === "CUE_SHOT" && pkt.gameId === "snooker" && remote.role === "guest") {
        const payload = pkt.shot as ShotCommitPayload;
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
        applyShotInput(bodiesRef.current, payload.shot, true);
        const spd = Math.hypot(payload.shot.vx, payload.shot.vy);
        sfx.cueStrike(Math.min(1, spd / 1580), (payload.cueX / 1000) * 2 - 1);
      }
    });
  }, [remote, localSeat]);

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const canActTurn =
    (snap.phase === "AIMING" || snap.phase === "FOUL_CHOICE") &&
    !clientShooting &&
    !isBotSeat(snap.turnIdx) &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && snap.turnIdx === localIdx));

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
        gameId: "snooker",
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
    (shot: ShotInput, cueX: number, cueY: number, nominatedColor?: SnookerColorKind | null) => {
      const cur = snapRef.current;
      if (cur.phase !== "AIMING" || shotInProgressRef.current) return;

      const cue = bodiesRef.current.find((b) => b.id === 0);
      if (cue) {
        cue.pocketed = false;
        cue.x = quantizeCoord(cueX);
        cue.y = quantizeCoord(cueY);
      }

      const preShotSnap: SnookerSnapshot = {
        ...serializeBodiesToSnapshot(cur, bodiesRef.current),
        phase: "SHOOTING",
        nominatedColor: nominatedColor !== undefined ? nominatedColor : cur.nominatedColor,
        hasShotOnce: true,
        banner: `${getSharedSeatLabel(cur.turnIdx)} STRIKES...`,
      };
      snapRef.current = preShotSnap;
      setSnap(preShotSnap);

      shotEventsRef.current = [];
      simAccRef.current = 0;
      simClockRef.current = 0;
      shotInProgressRef.current = true;
      setClientShooting(true);
      strikeAnimRef.current = 1;
      pullPowerRef.current = 0;
      setPowerPull(0);

      applyShotInput(bodiesRef.current, shot, true);
      const spd = Math.hypot(shot.vx, shot.vy);
      sfx.cueStrike(Math.min(1, spd / 1580), (cueX / 1000) * 2 - 1);

      if (remote?.role === "host") {
        localShotCounterRef.current += 1;
        remote.sendPacket({
          kind: "CUE_SHOT",
          gameId: "snooker",
          shotId: localShotCounterRef.current,
          cueX: quantizeCoord(cueX),
          cueY: quantizeCoord(cueY),
          nominatedColor: preShotSnap.nominatedColor,
          shot: { shot, cueX: quantizeCoord(cueX), cueY: quantizeCoord(cueY), nominatedColor: preShotSnap.nominatedColor },
        });
      }
    },
    [getSharedSeatLabel, remote],
  );

  const handleHostIntent = useCallback(
    (act: SnookerIntent, actorIdx: 0 | 1) => {
      const cur = snapRef.current;
      if (shotInProgressRef.current) return;

      if (act.type === "SET_PRESET") {
        if (cur.hasShotOnce) return;
        const fresh = createInitialSnookerState(act.preset);
        tableRef.current = createSnookerTable(act.preset);
        bodiesRef.current = fresh.bodies;
        snapRef.current = fresh.snapshot;
        setSnap(fresh.snapshot);
        sfx.click();
        pushState(fresh.snapshot);
        return;
      }

      if (actorIdx !== cur.turnIdx) return;

      if (act.type === "NOMINATE_COLOR" && cur.phase === "AIMING" && cur.targetMode === "COLOR") {
        const next: SnookerSnapshot = { ...cur, nominatedColor: act.color };
        snapRef.current = next;
        setSnap(next);
        sfx.click();
        pushState(next);
        return;
      }

      if (act.type === "MOVE_CUE_IN_D" && cur.phase === "AIMING" && cur.ballInHand) {
        const clamped = clampCueToDZone(bodiesRef.current, act.x, act.y);
        if (!clamped) return;
        const cue = bodiesRef.current.find((b) => b.id === 0);
        if (cue) {
          cue.x = clamped.x;
          cue.y = clamped.y;
          const next = serializeBodiesToSnapshot(cur, bodiesRef.current);
          snapRef.current = next;
          setSnap(next);
        }
        return;
      }

      if (act.type === "FOUL_DECISION" && cur.phase === "FOUL_CHOICE") {
        const nextTurn: 0 | 1 = act.choice === "play" ? cur.turnIdx : cur.turnIdx === 0 ? 1 : 0;
        const next: SnookerSnapshot = {
          ...cur,
          phase: "AIMING",
          turnIdx: nextTurn,
          isFreeBall: act.choice === "play" ? cur.isFreeBall : false,
          banner: `${getSharedSeatLabel(nextTurn)} TURN · ${getCurrentTargetLabel({
            ...cur,
            isFreeBall: act.choice === "play" ? cur.isFreeBall : false,
          })}`,
        };
        snapRef.current = next;
        setSnap(next);
        sfx.click();
        pushState(next);
        return;
      }

      if (act.type === "SHOOT" && cur.phase === "AIMING") {
        const cue = bodiesRef.current.find((b) => b.id === 0);
        let cx = cue?.x ?? 162;
        let cy = cue?.y ?? 274;
        if (cur.ballInHand && typeof act.cueX === "number" && typeof act.cueY === "number") {
          const valid = clampCueToDZone(bodiesRef.current, act.cueX, act.cueY);
          if (valid) {
            cx = valid.x;
            cy = valid.y;
          }
        }
        const shot = buildCueShotFromPolar(act.angleQ, act.powerQ, act.spinX, act.spinY);
        startHostShot(shot, cx, cy, act.nominatedColor);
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
    (act: SnookerIntent) => {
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
      const cue = bodiesRef.current.find((b) => b.id === 0);
      const spin = spinRef.current;
      // Auto-nominate aimed color if player is on COLOR phase
      let nomColor = snapRef.current.nominatedColor;
      if (snapRef.current.targetMode === "COLOR" && cue) {
        const hit = raycastCueAim(
          bodiesRef.current,
          tableRef.current,
          0,
          Math.cos(aimAngleRef.current),
          Math.sin(aimAngleRef.current),
        );
        if (hit?.hitBallId !== undefined) {
          const targetBall = bodiesRef.current.find((b) => b.id === hit.hitBallId);
          if (targetBall && targetBall.kind !== "red" && targetBall.kind !== "cue") {
            nomColor = targetBall.kind as SnookerColorKind;
          }
        }
        if (!nomColor) nomColor = "black";
      }

      dispatchAction({
        type: "SHOOT",
        angleQ: Math.round(aimAngleRef.current * 4096) / 4096,
        powerQ: Math.round(power * 100) / 100,
        spinX: spin.x,
        spinY: spin.y,
        cueX: cue?.x,
        cueY: cue?.y,
        nominatedColor: nomColor,
      });
    },
    [canActTurn, dispatchAction],
  );

  // Bot AI Turn Execution (Host or Offline Solo vs Luna)
  const botTurnActive =
    (snap.phase === "AIMING" || snap.phase === "FOUL_CHOICE") &&
    !clientShooting &&
    isBotSeat(snap.turnIdx) &&
    (!remote || remote.role === "host");

  useEffect(() => {
    if (!botTurnActive) return;
    const delay = snap.phase === "FOUL_CHOICE" ? 650 : 880;
    const t = setTimeout(() => {
      if (!mountedRef.current || shotInProgressRef.current) return;
      const cur = snapRef.current;
      if (cur.phase === "FOUL_CHOICE") {
        const choice = computeSnookerAiConcedeDecision(cur);
        handleHostIntent({ type: "FOUL_DECISION", choice }, cur.turnIdx);
        return;
      }
      if (cur.phase === "AIMING") {
        const rng = getMatchRng("snooker-ai");
        const { shot, nominatedColor } = computeSnookerAiShot(
          cur,
          bodiesRef.current,
          tableRef.current,
          config.difficulty,
          rng,
        );
        const angle = Math.atan2(shot.vy, shot.vx);
        aimAngleRef.current = angle;
        const cue = bodiesRef.current.find((b) => b.id === 0);
        startHostShot(shot, cue?.x ?? 162, cue?.y ?? 274, nominatedColor);
      }
    }, delay);
    return () => clearTimeout(t);
  }, [botTurnActive, snap.phase, snap.turnIdx, config.difficulty, handleHostIntent, startHostShot]);

  // Keyboard aiming & shot release
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      keysRef.current[e.code] = true;
      if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
        setFineAim(true);
      }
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
        const p = pullPowerRef.current >= 0.05 ? pullPowerRef.current : 0.68;
        fireHumanShot(p);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
      if (e.code === "ShiftLeft" || e.code === "ShiftRight") {
        setFineAim(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [canActTurn, fireHumanShot]);

  // Main 60fps Canvas Loop (Physics + Audio + Rendering)
  useCanvasStage(canvasRef, {
    width: isPortrait ? CANVAS_H : CANVAS_W,
    height: isPortrait ? CANVAS_W : CANVAS_H,
    paused: false,
    keysRef,
    onFrame: (ctx, dt, simTime) => {
      // Smooth keyboard rotation
      if (canActTurn && dt > 0 && snapRef.current.phase === "AIMING") {
        const rate = (keysRef.current.ShiftLeft || keysRef.current.ShiftRight || fineAim) ? 0.35 : 1.55;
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

      // Advance fixed-timestep TOI cue physics during shot playback
      if (shotInProgressRef.current && dt > 0) {
        simAccRef.current += dt;
        const frameEvents: PhysicsEvent[] = [];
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

        for (let i = prevLen; i < shotEventsRef.current.length; i++) {
          frameEvents.push(shotEventsRef.current[i]);
        }

        // Velocity & stereo pan spatialized audio
        let clackCount = 0;
        let railCount = 0;
        for (let i = 0; i < frameEvents.length; i++) {
          const ev = frameEvents[i];
          const pan = (ev.x / 1000) * 2 - 1;
          if (ev.type === "pocket") {
            sfx.pocketDrop(pan);
          } else if (ev.type === "ball-ball" && clackCount < 3) {
            sfx.ballClack(ev.speed, pan);
            clackCount += 1;
          } else if (ev.type === "rail" && railCount < 2) {
            sfx.railThud(ev.speed, pan);
            railCount += 1;
          }
        }

        if (stepRes.stopped) {
          shotInProgressRef.current = false;
          setClientShooting(false);
          if (remote?.role === "guest") {
            // Apply canonical host checkpoint if already received
            if (pendingCanonicalRef.current) {
              const canon = pendingCanonicalRef.current;
              pendingCanonicalRef.current = null;
              bodiesRef.current = hydrateSnookerBodies(canon);
              snapRef.current = canon;
              setSnap(canon);
              finishMatchCheck(canon);
            }
          } else {
            const settled = resolveSnookerShot(
              snapRef.current,
              bodiesRef.current,
              shotEventsRef.current,
              getSharedSeatLabel,
            );
            bodiesRef.current = hydrateSnookerBodies(settled);
            snapRef.current = settled;
            setSnap(settled);
            pushState(settled);
            finishMatchCheck(settled);
            if (settled.currentBreak >= 14) {
              emitAsciiFx("combo", { label: `BREAK ${settled.currentBreak}!` });
            }
          }
        }
      }

      // Render Championship Obsidian-Emerald Table
      ctx.save();
      ctx.clearRect(0, 0, isPortrait ? CANVAS_H : CANVAS_W, isPortrait ? CANVAS_W : CANVAS_H);
      if (isPortrait) {
        ctx.translate(CANVAS_H, 0);
        ctx.rotate(Math.PI / 2);
      }

      drawSnookerTable(
        ctx,
        tableRef.current,
        bodiesRef.current,
        snapRef.current,
        {
          canAim: snapRef.current.phase === "AIMING" && !shotInProgressRef.current,
          angle: aimAngleRef.current,
          power: pullPowerRef.current,
          spin: spinRef.current,
          strikeRecoil: strikeAnimRef.current,
          simTime,
          isInteractive: canActTurn,
        },
      );
      ctx.restore();
    },
  });

  // Inverse screen-to-table coordinate conversion (handles portrait rotation seamlessly)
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
          x: ny * CANVAS_W - TABLE_PAD,
          y: (1 - nx) * CANVAS_H - TABLE_PAD,
        };
      }
      return {
        x: nx * CANVAS_W - TABLE_PAD,
        y: ny * CANVAS_H - TABLE_PAD,
      };
    },
    [isPortrait],
  );

  const handleFeltPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
    const pt = pointerToTable(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    const cue = bodiesRef.current.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return;

    // If ball-in-hand in "D", tapping near cue ball OR inside "D" slides cue ball cleanly
    const distToCue = Math.hypot(pt.x - cue.x, pt.y - cue.y);
    const inD = pt.x <= BAULK_LINE_X && Math.hypot(pt.x - D_CENTER_X, pt.y - D_CENTER_Y) <= D_RADIUS;
    if (snap.ballInHand && (distToCue < 26 || (inD && pt.x < BAULK_LINE_X))) {
      draggingFeltRef.current = { mode: "place-cue", lastAngle: aimAngleRef.current };
      const clamped = clampCueToDZone(bodiesRef.current, pt.x, pt.y);
      if (clamped) {
        cue.x = clamped.x;
        cue.y = clamped.y;
        dispatchAction({ type: "MOVE_CUE_IN_D", x: clamped.x, y: clamped.y });
      }
      return;
    }

    // Direct aim toward touch point in normal mode; relative micro-adjust when Fine Aim is active
    const a = Math.atan2(pt.y - cue.y, pt.x - cue.x);
    if (!fineAim) {
      aimAngleRef.current = a;
      setAimDegDisplay(Math.round(((a * 180) / Math.PI + 360) % 360));
      broadcastAim(a, pullPowerRef.current, spinRef.current.x, spinRef.current.y, true);
    }
    draggingFeltRef.current = { mode: "aim", lastAngle: a };
  };

  const handleFeltPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = pointerToTable(e.clientX, e.clientY);
    if (!pt) return;

    // Update target ball tooltip on hover
    const overBall = bodiesRef.current.find(
      (b) => !b.pocketed && b.id !== 0 && Math.hypot(pt.x - b.x, pt.y - b.y) <= b.r + 7,
    );
    setHoveredTargetBall(
      overBall ? `${overBall.kind.toUpperCase()} (${overBall.value} PT${overBall.value > 1 ? "S" : ""})` : null,
    );

    const drag = draggingFeltRef.current;
    if (!drag || !canActTurn || snap.phase !== "AIMING") return;

    const cue = bodiesRef.current.find((b) => b.id === 0 && !b.pocketed);
    if (!cue) return;

    if (drag.mode === "place-cue") {
      const clamped = clampCueToDZone(bodiesRef.current, pt.x, pt.y);
      if (clamped) {
        cue.x = clamped.x;
        cue.y = clamped.y;
        dispatchAction({ type: "MOVE_CUE_IN_D", x: clamped.x, y: clamped.y });
      }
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
    if (draggingFeltRef.current) {
      draggingFeltRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
  };

  // Dedicated Strike Power Pull-Bar handlers (slide right-to-left or along track, release >=5% fires)
  const handlePowerPointer = (e: React.PointerEvent<HTMLDivElement>, release = false) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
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

  // Cue-Tip English Pad handler
  const handleSpinPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canActTurn || snap.phase !== "AIMING") return;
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

  const redsLeft = snap.bodies.filter((b) => b.kind === "red" && !b.pocketed).length;
  const maxRemainingPts =
    redsLeft * 8 +
    CLEARANCE_ORDER.reduce((sum, k) => {
      const ball = snap.bodies.find((b) => b.kind === k);
      return ball && !ball.pocketed ? sum + ball.value : sum;
    }, 0);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      {/* Top Scoreboard & Frame Target HUD */}
      <div className="w-full max-w-[920px] grid grid-cols-3 items-center gap-2 border border-[#252420] bg-[#0a0b09]/95 px-2.5 sm:px-4 py-2 tabular-nums">
        {/* P1 Score */}
        <div
          className={`flex flex-col border-l-2 pl-2 ${
            snap.turnIdx === 0 && snap.phase !== "GAME_OVER" ? "border-[#f5c451]" : "border-[#262626] opacity-75"
          }`}
        >
          <span className="text-[10px] sm:text-xs font-bold text-[#f5c451] truncate">
            {snap.turnIdx === 0 && snap.phase !== "GAME_OVER" ? "▸ " : ""}
            {getSeatLabel(0)}
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-base sm:text-xl font-black text-[#ededed]">{snap.scores[0]}</span>
            <span className="text-[9px] text-[#858585]">HI BRK {snap.highestBreak[0]}</span>
          </div>
        </div>

        {/* Center Target & Break Info */}
        <div className="flex flex-col items-center justify-center text-center gap-0.5">
          <div className="px-2 py-0.5 text-[9px] sm:text-[11px] font-bold border border-[#34d399]/50 text-[#34d399] bg-[#34d399]/10 truncate max-w-full">
            {getCurrentTargetLabel(snap)}
          </div>
          <div className="text-[9px] sm:text-[10px] text-[#9a9589]">
            BRK {snap.currentBreak} · {redsLeft} RED{redsLeft === 1 ? "" : "S"} · MAX {maxRemainingPts}
          </div>
          {!snap.hasShotOnce && (!remote || remote.role === "host") && (
            <div className="flex items-center gap-1 mt-0.5">
              {(["6-red", "15-red"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => dispatchAction({ type: "SET_PRESET", preset: p })}
                  className={`px-1.5 py-0.5 text-[9px] border uppercase cursor-pointer ${
                    snap.preset === p
                      ? "border-[#f5c451] text-[#f5c451] font-bold bg-[#f5c451]/10"
                      : "border-[#2a2a2a] text-[#858585]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* P2 Score */}
        <div
          className={`flex flex-col items-end border-r-2 pr-2 ${
            snap.turnIdx === 1 && snap.phase !== "GAME_OVER" ? "border-[#34d399]" : "border-[#262626] opacity-75"
          }`}
        >
          <span className="text-[10px] sm:text-xs font-bold text-[#34d399] truncate">
            {getSeatLabel(1)}
            {snap.turnIdx === 1 && snap.phase !== "GAME_OVER" ? " ◂" : ""}
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-[9px] text-[#858585]">HI BRK {snap.highestBreak[1]}</span>
            <span className="text-base sm:text-xl font-black text-[#ededed]">{snap.scores[1]}</span>
          </div>
        </div>
      </div>

      {/* Color Nomination Bar when ON COLOR */}
      {snap.targetMode === "COLOR" && snap.phase === "AIMING" && canActTurn && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
          <span className="text-[#858585] font-bold">NOMINATE COLOR:</span>
          {CLEARANCE_ORDER.map((c) => {
            const spec = SNOOKER_COLOR_SPOTS[c];
            const active = snap.nominatedColor === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => dispatchAction({ type: "NOMINATE_COLOR", color: c })}
                className={`px-2 py-1 border font-bold cursor-pointer transition-transform ${
                  active ? "scale-105 ring-1 ring-white" : "opacity-75 hover:opacity-100"
                }`}
                style={{
                  borderColor: active ? "#f5c451" : "#333",
                  backgroundColor: `${spec.hex}25`,
                  color: c === "black" ? "#ededed" : spec.hex,
                }}
              >
                {spec.label.slice(0, 3)} ({spec.value})
              </button>
            );
          })}
        </div>
      )}

      {/* Foul Decision Banner (Play vs Pass Back) */}
      {snap.phase === "FOUL_CHOICE" && canActTurn && (
        <div className="w-full max-w-[600px] border border-[#f5c451] bg-[#141007] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span className="font-bold text-[#f5c451]">
              FOUL +{snap.foulPoints} ({snap.foulReason})
            </span>
            <p className="text-[10px] text-[#c7c0b0]">Play the table yourself or force opponent to play again.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dispatchAction({ type: "FOUL_DECISION", choice: "play" })}
              className="px-3 py-1.5 text-[11px] font-bold border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/10 cursor-pointer"
            >
              PLAY TABLE
            </button>
            <button
              type="button"
              onClick={() => dispatchAction({ type: "FOUL_DECISION", choice: "pass-back" })}
              className="px-3 py-1.5 text-[11px] font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/10 cursor-pointer"
            >
              PASS BACK
            </button>
          </div>
        </div>
      )}

      {/* Main Championship Table Canvas */}
      <div className="relative flex justify-center w-full">
        <canvas
          ref={canvasRef}
          onPointerDown={handleFeltPointerDown}
          onPointerMove={handleFeltPointerMove}
          onPointerUp={handleFeltPointerUp}
          onPointerCancel={handleFeltPointerUp}
          className={`touch-none select-none border border-[#2e261c] bg-[#070707] shadow-[0_18px_50px_rgba(0,0,0,0.85)] ${
            isPortrait
              ? "w-[min(92vw,356px,calc(64dvh*6/11))] aspect-[6/11]"
              : "w-[min(100%,920px,calc(64dvh*11/6))] aspect-[11/6]"
          } ${canActTurn ? "cursor-crosshair" : "cursor-default"}`}
          aria-label="Snooker table canvas"
        />
        {hoveredTargetBall && (
          <div className="pointer-events-none absolute top-2 right-4 px-2 py-0.5 text-[10px] font-bold bg-[#070707]/90 border border-[#333] text-[#ededed]">
            {hoveredTargetBall}
          </div>
        )}
        {snap.ballInHand && snap.phase === "AIMING" && canActTurn && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 text-[10px] font-bold bg-[#070707]/90 border border-[#f5c451] text-[#f5c451] whitespace-nowrap">
            BALL IN HAND · DRAG CUE BALL INSIDE THE D
          </div>
        )}
      </div>

      {/* Ergonomic Strike Pull-Bar + Fine Aim + Cue Tip Spin Selector */}
      <div className="w-full max-w-[920px] border border-[#252420] bg-[#0a0b09]/95 p-2.5 sm:p-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 select-none">
        {/* Fine Aim & Quick Angle Info */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setFineAim((v) => !v);
            }}
            className={`px-2.5 py-2 text-[10px] sm:text-xs font-bold border cursor-pointer ${
              fineAim
                ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/15"
                : "border-[#2e2e2e] text-[#9a9589] hover:text-[#ededed]"
            }`}
          >
            {fineAim ? "⌖ FINE 0.16×" : "⌖ FINE AIM"}
          </button>
          <span className="text-[10px] text-[#7a756b] tabular-nums hidden sm:inline">
            {aimDegDisplay}°
          </span>
        </div>

        {/* Dedicated 48px Strike Power Pull-Strip */}
        <div className="flex-1 min-w-[180px] flex flex-col gap-1">
          <div
            role="slider"
            aria-label="Cue strike power slider"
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
            }}
            className={`relative h-11 border touch-none overflow-hidden flex items-center justify-between px-3 cursor-ew-resize ${
              !canActTurn || snap.phase !== "AIMING"
                ? "border-[#222] bg-[#080808] opacity-40 cursor-not-allowed"
                : powerPull > 0 && powerPull < 0.05
                  ? "border-[#ef4444] bg-[#140707]"
                  : "border-[#3a3326] bg-[#0c0b09]"
            }`}
          >
            {/* Dynamic Fill Gradient */}
            <div
              className="absolute inset-y-0 left-0 pointer-events-none transition-[width] duration-75"
              style={{
                width: `${Math.round(powerPull * 100)}%`,
                background:
                  powerPull < 0.05
                    ? "rgba(239,68,68,0.28)"
                    : "linear-gradient(90deg, rgba(52,211,153,0.35), rgba(245,196,81,0.55), rgba(244,63,94,0.65))",
              }}
            />
            <span className="relative z-10 text-[10px] sm:text-xs font-bold text-[#d4cfc4]">
              {powerPull === 0
                ? "DRAG & RELEASE TO STRIKE"
                : powerPull < 0.05
                  ? "CANCEL ZONE (<5%)"
                  : `STRIKE POWER ${Math.round(powerPull * 100)}%`}
            </span>
            <span className="relative z-10 text-[9px] text-[#858585] hidden sm:inline">
              [←/→] AIM · [SPACE]
            </span>
          </div>
        </div>

        {/* Cue-Tip Spin (English / Follow / Draw) Pad */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              handleSpinPointer(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons > 0 || e.pointerType === "touch") handleSpinPointer(e);
            }}
            onDoubleClick={() => {
              spinRef.current = { x: 0, y: 0 };
              setSpinState({ x: 0, y: 0 });
              broadcastAim(aimAngleRef.current, pullPowerRef.current, 0, 0, true);
            }}
            title="Cue Tip English · Double-click to center"
            className="relative w-11 h-11 rounded-full border-2 border-[#4b4335] bg-[#ede8dc] shadow-inner cursor-pointer touch-none"
          >
            <div className="absolute inset-x-0 top-1/2 h-px bg-[#a8a29e]/50" />
            <div className="absolute inset-y-0 left-1/2 w-px bg-[#a8a29e]/50" />
            <div
              className="absolute w-2.5 h-2.5 rounded-full bg-[#dc2626] border border-[#070707] -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{
                left: `${50 + spinState.x * 50}%`,
                top: `${50 - spinState.y * 50}%`,
              }}
            />
          </div>
          <div className="flex flex-col text-[9px] text-[#8f897c] leading-tight">
            <span className="font-bold text-[#ededed]">TIP SPIN</span>
            <button
              type="button"
              onClick={() => {
                spinRef.current = { x: 0, y: 0 };
                setSpinState({ x: 0, y: 0 });
              }}
              className="text-left text-[#f5c451] hover:underline cursor-pointer"
            >
              {spinState.y > 0.2 ? "FOLLOW" : spinState.y < -0.2 ? "DRAW" : "CENTER"} · CLR
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// CHAMPIONSHIP TABLE & BALL CANVAS RENDERER
// =============================================================================

function drawSnookerTable(
  ctx: CanvasRenderingContext2D,
  table: TableGeometry,
  bodies: CueBody[],
  snap: SnookerSnapshot,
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
  const W = table.width;
  const H = table.height;
  ctx.save();
  ctx.translate(TABLE_PAD, TABLE_PAD);

  // Outer Walnut-Ebony Cushion Cabinet
  ctx.fillStyle = "#17110c";
  ctx.beginPath();
  ctx.roundRect(-TABLE_PAD, -TABLE_PAD, W + TABLE_PAD * 2, H + TABLE_PAD * 2, 18);
  ctx.fill();

  ctx.strokeStyle = "#3a2c1d";
  ctx.lineWidth = 2;
  ctx.strokeRect(-TABLE_PAD + 4, -TABLE_PAD + 4, W + TABLE_PAD * 2 - 8, H + TABLE_PAD * 2 - 8);

  // Cushion Rail Gold Diamond Sights
  ctx.fillStyle = "#d4a843";
  const topBottomSights = [125, 250, 375, 625, 750, 875];
  for (const sx of topBottomSights) {
    drawDiamond(ctx, sx, -26, 3.2);
    drawDiamond(ctx, sx, H + 26, 3.2);
  }
  const sideSights = [125, 250, 375];
  for (const sy of sideSights) {
    drawDiamond(ctx, -26, sy, 3.2);
    drawDiamond(ctx, W + 26, sy, 3.2);
  }

  // Deep Championship Emerald Felt
  const feltGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, 40, W * 0.5, H * 0.5, W * 0.68);
  feltGrad.addColorStop(0, "#0a3222");
  feltGrad.addColorStop(0.7, "#072619");
  feltGrad.addColorStop(1, "#051b12");
  ctx.fillStyle = feltGrad;
  ctx.fillRect(0, 0, W, H);

  // Sculpted Inner Cushion Lips
  ctx.fillStyle = "#0e432d";
  // Top-left & Top-right rails
  ctx.fillRect(25, -14, 454, 14);
  ctx.fillRect(521, -14, 454, 14);
  // Bottom-left & Bottom-right rails
  ctx.fillRect(25, H, 454, 14);
  ctx.fillRect(521, H, 454, 14);
  // Left & Right rails
  ctx.fillRect(-14, 25, 14, H - 50);
  ctx.fillRect(W, 25, 14, H - 50);

  // Inner Hairline Felt Edge
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, W, H);

  // Baulk Line, "D" Zone, and Color Spots
  ctx.strokeStyle = "rgba(237, 232, 220, 0.28)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(BAULK_LINE_X, 0);
  ctx.lineTo(BAULK_LINE_X, H);
  ctx.stroke();

  if (snap.ballInHand && aim.canAim) {
    ctx.fillStyle = "rgba(245, 196, 81, 0.08)";
    ctx.beginPath();
    ctx.arc(D_CENTER_X, D_CENTER_Y, D_RADIUS, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(D_CENTER_X, D_CENTER_Y, D_RADIUS, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.stroke();

  // Brass Spot Markers
  CLEARANCE_ORDER.forEach((c) => {
    const sp = SNOOKER_COLOR_SPOTS[c];
    ctx.strokeStyle = "rgba(245, 196, 81, 0.32)";
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 2.8, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 6 Brass-Rimmed Pockets
  for (const p of table.pockets) {
    ctx.fillStyle = "#b58b32";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius + 4.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#040404";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Legal Target Ring Highlights (crisp, non-garish cue hint)
  const legalKinds = snap.isFreeBall
    ? ["red", ...CLEARANCE_ORDER]
    : getLegalTargetKinds(snap);
  const pulse = 0.35 + 0.2 * Math.sin(aim.simTime * 4);

  // Balls
  for (const b of bodies) {
    if (b.pocketed) continue;

    if (aim.canAim && aim.isInteractive && b.id !== 0 && legalKinds.includes(b.kind)) {
      ctx.strokeStyle = `rgba(245, 196, 81, ${pulse})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r + 3.2, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Drop shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.beginPath();
    ctx.arc(b.x + 1.8, b.y + 2.2, b.r, 0, Math.PI * 2);
    ctx.fill();

    const style = BALL_STYLES[b.kind] ?? BALL_STYLES.red;
    const grad = ctx.createRadialGradient(
      b.x - b.r * 0.34,
      b.y - b.r * 0.34,
      b.r * 0.12,
      b.x,
      b.y,
      b.r,
    );
    grad.addColorStop(0, style.spec);
    grad.addColorStop(0.28, style.fill);
    grad.addColorStop(1, style.shade);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = b.kind === "black" ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.5)";
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Subtle crimson spin dot on Cue Ball
    if (b.kind === "cue") {
      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.arc(b.x + aim.spin.x * b.r * 0.48, b.y - aim.spin.y * b.r * 0.48, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ghost-Ball Aiming Guide + Tapered Cue Stick
  const cue = bodies.find((b) => b.id === 0 && !b.pocketed);
  if (cue && aim.canAim) {
    const ux = Math.cos(aim.angle);
    const uy = Math.sin(aim.angle);
    const hit = raycastCueAim(bodies, table, 0, ux, uy);

    if (hit) {
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = "rgba(247, 243, 233, 0.52)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cue.x, cue.y);
      ctx.lineTo(hit.ghostX, hit.ghostY);
      ctx.stroke();

      // Ghost contact circle
      ctx.setLineDash([]);
      ctx.strokeStyle = "rgba(247, 243, 233, 0.7)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(hit.ghostX, hit.ghostY, SNOOKER_BALL_RADIUS, 0, Math.PI * 2);
      ctx.stroke();

      // Object-ball & cue-ball post-impact tangent vectors
      if (hit.hitType === "ball" && hit.targetDirX !== undefined && hit.targetDirY !== undefined) {
        const hitObj = bodies.find((b) => b.id === hit.hitBallId);
        if (hitObj) {
          const cutAlpha = 0.35 + (hit.cutCos ?? 0.5) * 0.6;
          const objLen = 40 + (hit.cutCos ?? 0.5) * 85;
          ctx.strokeStyle = `rgba(245, 196, 81, ${cutAlpha})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(hitObj.x, hitObj.y);
          ctx.lineTo(hitObj.x + hit.targetDirX * objLen, hitObj.y + hit.targetDirY * objLen);
          ctx.stroke();
        }
        if (hit.cueDeflectX !== undefined && hit.cueDeflectY !== undefined) {
          ctx.strokeStyle = "rgba(255, 255, 255, 0.4)";
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(hit.ghostX, hit.ghostY);
          ctx.lineTo(hit.ghostX + hit.cueDeflectX * 48, hit.ghostY + hit.cueDeflectY * 48);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Tapered Ebony-and-Maple Cue Stick behind cue ball
    const pullBack = 14 + aim.power * 68 - aim.strikeRecoil * 12;
    const tipX = cue.x - ux * pullBack;
    const tipY = cue.y - uy * pullBack;
    const buttX = cue.x - ux * (pullBack + 210);
    const buttY = cue.y - uy * (pullBack + 210);
    const px = -uy;
    const py = ux;

    // Shadow under cue
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(tipX + 2, tipY + 4);
    ctx.lineTo(buttX + 2, buttY + 4);
    ctx.stroke();

    // Brass ferrule + shaft
    ctx.fillStyle = "#e6d2a2";
    ctx.beginPath();
    ctx.moveTo(tipX + px * 1.6, tipY + py * 1.6);
    ctx.lineTo(tipX - px * 1.6, tipY - py * 1.6);
    ctx.lineTo(buttX - px * 4.2, buttY - py * 4.2);
    ctx.lineTo(buttX + px * 4.2, buttY + py * 4.2);
    ctx.closePath();
    ctx.fill();

    // Ebony butt wrap on rear third
    const midX = cue.x - ux * (pullBack + 140);
    const midY = cue.y - uy * (pullBack + 140);
    ctx.fillStyle = "#1c1510";
    ctx.beginPath();
    ctx.moveTo(midX + px * 3.2, midY + py * 3.2);
    ctx.lineTo(midX - px * 3.2, midY - py * 3.2);
    ctx.lineTo(buttX - px * 4.2, buttY - py * 4.2);
    ctx.lineTo(buttX + px * 4.2, buttY + py * 4.2);
    ctx.closePath();
    ctx.fill();

    // Chalk blue cue tip
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(tipX, tipY, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
}
