"use client";

import { useEffect, useRef } from "react";

export interface StrokeSample {
  pointerId: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  dt: number;
  speed: number;
}

interface CoalescedStrokeOptions {
  logicalWidth: number;
  logicalHeight: number;
  enabled?: boolean;
  maxPointers?: number;
  onSegment: (sample: StrokeSample) => void;
  onStrokeEnd?: (pointerId: number) => void;
}

/**
 * Multi-touch coalesced pointer-stroke capture mapped cleanly into logical canvas coordinates.
 * Safely guards `getCoalescedEvents()` (WebKit can return `[]` on touch/synthetic events)
 * and locks native `touchmove` scrolling on iOS/Android.
 */
export function useCoalescedStroke(
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  {
    logicalWidth,
    logicalHeight,
    enabled = true,
    maxPointers = 2,
    onSegment,
    onStrokeEnd,
  }: CoalescedStrokeOptions,
) {
  const onSegmentRef = useRef(onSegment);
  const onStrokeEndRef = useRef(onStrokeEnd);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    onSegmentRef.current = onSegment;
    onStrokeEndRef.current = onStrokeEnd;
    enabledRef.current = enabled;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled) return;

    const prevTouchAction = canvas.style.touchAction;
    canvas.style.touchAction = "none";

    const active = new Map<number, { x: number; y: number; t: number }>();

    const mapPoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const innerW = rect.width - canvas.clientLeft * 2;
      const innerH = rect.height - canvas.clientTop * 2;
      if (innerW <= 0 || innerH <= 0) return null;
      return {
        x: ((clientX - rect.left - canvas.clientLeft) / innerW) * logicalWidth,
        y: ((clientY - rect.top - canvas.clientTop) / innerH) * logicalHeight,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (enabledRef.current && e.cancelable) {
        e.preventDefault();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!enabledRef.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (active.size >= maxPointers && !active.has(e.pointerId)) return;
      const pt = mapPoint(e.clientX, e.clientY);
      if (!pt) return;
      active.set(e.pointerId, { x: pt.x, y: pt.y, t: performance.now() });
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!enabledRef.current) return;
      const prev = active.get(e.pointerId);
      if (!prev) return;
      const rawSamples = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      const events: PointerEvent[] = rawSamples.length > 0 ? rawSamples : [e];
      const nowMs = performance.now();
      const sampleCount = events.length;

      let curPrev = prev;
      for (let i = 0; i < sampleCount; i++) {
        const ev = events[i];
        const pt = mapPoint(ev.clientX, ev.clientY);
        if (!pt) continue;
        // Distribute monotonic timestamps smoothly across coalesced sub-samples
        const ts = sampleCount > 1 ? prev.t + ((nowMs - prev.t) * (i + 1)) / sampleCount : nowMs;
        const dtMs = Math.max(2, ts - curPrev.t);
        const dt = dtMs / 1000;
        const dist = Math.hypot(pt.x - curPrev.x, pt.y - curPrev.y);
        if (dist >= 1.5) {
          onSegmentRef.current({
            pointerId: e.pointerId,
            x: pt.x,
            y: pt.y,
            prevX: curPrev.x,
            prevY: curPrev.y,
            dt,
            speed: dist / dt,
          });
          curPrev = { x: pt.x, y: pt.y, t: ts };
        }
      }
      active.set(e.pointerId, curPrev);
    };

    const endPointer = (pointerId: number) => {
      if (!active.has(pointerId)) return;
      active.delete(pointerId);
      try {
        canvas.releasePointerCapture(pointerId);
      } catch {
        // Ignore
      }
      onStrokeEndRef.current?.(pointerId);
    };

    const clearAll = () => {
      const ids = [...active.keys()];
      active.clear();
      for (const id of ids) onStrokeEndRef.current?.(id);
    };

    const onPointerUp = (e: PointerEvent) => endPointer(e.pointerId);

    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);
    canvas.addEventListener("lostpointercapture", onPointerUp);
    window.addEventListener("blur", clearAll);

    return () => {
      clearAll();
      canvas.style.touchAction = prevTouchAction;
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("lostpointercapture", onPointerUp);
      window.removeEventListener("blur", clearAll);
    };
  }, [canvasRef, enabled, logicalWidth, logicalHeight, maxPointers]);
}
