"use client";

import { useEffect, useRef } from "react";

interface CanvasStageOptions {
  width: number;
  height: number;
  paused: boolean;
  onFrame: (ctx: CanvasRenderingContext2D, dt: number, simTime: number) => void;
  /** Optional fixed physics substep callback (e.g. `1/60`s) for 60Hz/120Hz bit-identical Score-Duels */
  fixedStep?: number;
  onFixedStep?: (dt: number, simTime: number) => void;
  keysRef?: React.MutableRefObject<Record<string, boolean>>;
}

/**
 * Shared DPR-scaled 60fps canvas animation loop with accumulated `simTime` (freezes buff/combo
 * timers cleanly while paused), 1-frame `dt = 0` guard on resume, optional deterministic fixed-step
 * physics accumulator, automatic pause on modal/hidden tab, and key buffer reset.
 */
export function useCanvasStage(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  { width, height, paused, onFrame, fixedStep, onFixedStep, keysRef }: CanvasStageOptions,
) {
  const simTimeRef = useRef(0);
  const pausedRef = useRef(paused);
  const onFrameRef = useRef(onFrame);
  const onFixedStepRef = useRef(onFixedStep);

  useEffect(() => {
    pausedRef.current = paused;
    if (paused && keysRef) {
      keysRef.current = {};
    }
  }, [paused, keysRef]);

  useEffect(() => {
    onFrameRef.current = onFrame;
    onFixedStepRef.current = onFixedStep;
  }, [onFrame, onFixedStep]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let curDpr = 0;
    let pausedPainted = false;

    const syncBuffer = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (dpr === curDpr && canvas.width === Math.round(width * dpr) && canvas.height === Math.round(height * dpr)) {
        return;
      }
      curDpr = dpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pausedPainted = false;
    };
    syncBuffer();
    window.addEventListener("resize", syncBuffer);

    let raf = 0;
    let last = performance.now();
    let wasPaused = false;
    let fixedAcc = 0;

    const loop = (now: number) => {
      const rawDt = Math.min(0.035, Math.max(0, (now - last) / 1000));
      last = now;

      const modalOpen = Boolean(document.querySelector('[role="dialog"]'));
      const effectivePaused = pausedRef.current || document.hidden || modalOpen;

      if (!effectivePaused) {
        // Prevent 35ms resume spike on first frame returning from hidden tab / dialog
        const dt = wasPaused ? 0 : rawDt;
        wasPaused = false;
        pausedPainted = false;

        if (fixedStep && fixedStep > 0 && onFixedStepRef.current) {
          fixedAcc = Math.min(fixedStep * 4, fixedAcc + dt);
          let steps = 0;
          while (fixedAcc >= fixedStep && steps < 4) {
            simTimeRef.current += fixedStep;
            onFixedStepRef.current(fixedStep, simTimeRef.current);
            fixedAcc -= fixedStep;
            steps += 1;
          }
          onFrameRef.current(ctx, dt, simTimeRef.current);
        } else {
          simTimeRef.current += dt;
          onFrameRef.current(ctx, dt, simTimeRef.current);
        }
      } else {
        wasPaused = true;
        if (!pausedPainted && !document.hidden) {
          pausedPainted = true;
          onFrameRef.current(ctx, 0, simTimeRef.current);
        }
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncBuffer);
    };
  }, [canvasRef, width, height, fixedStep]);

  return simTimeRef;
}
