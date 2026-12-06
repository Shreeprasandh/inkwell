"use client";

import { useEffect, useRef } from "react";

interface CanvasStageOptions {
  width: number;
  height: number;
  paused: boolean;
  onFrame: (ctx: CanvasRenderingContext2D, dt: number, simTime: number) => void;
  keysRef?: React.MutableRefObject<Record<string, boolean>>;
}

/**
 * Shared DPR-scaled 60fps canvas animation loop with accumulated `simTime` (freezes buff/combo
 * timers cleanly while paused), automatic pause on modal/blur/hidden tab, and key buffer reset.
 */
export function useCanvasStage(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  { width, height, paused, onFrame, keysRef }: CanvasStageOptions,
) {
  const simTimeRef = useRef(0);
  const pausedRef = useRef(paused);
  const onFrameRef = useRef(onFrame);

  useEffect(() => {
    pausedRef.current = paused;
    if (paused && keysRef) {
      keysRef.current = {};
    }
  }, [paused, keysRef]);

  useEffect(() => {
    onFrameRef.current = onFrame;
  }, [onFrame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const rawDt = Math.min(0.035, (now - last) / 1000);
      last = now;

      const modalOpen = Boolean(document.querySelector('[role="dialog"]'));
      const effectivePaused = pausedRef.current || document.hidden || modalOpen;

      if (!effectivePaused) {
        simTimeRef.current += rawDt;
        onFrameRef.current(ctx, rawDt, simTimeRef.current);
      } else {
        onFrameRef.current(ctx, 0, simTimeRef.current);
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [canvasRef, width, height]);

  return simTimeRef;
}
