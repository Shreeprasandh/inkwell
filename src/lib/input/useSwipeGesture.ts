"use client";

import { useEffect, useRef } from "react";

export type SwipeDirection = "left" | "right" | "up" | "down";

interface SwipeGestureOptions {
  enabled?: boolean;
  onSwipe: (dir: SwipeDirection) => void;
  onTap?: () => void;
  /** Allow firing a second swipe in a new direction without lifting the thumb */
  chained?: boolean;
  /** Minimum pixel travel (scaled with canvas width up to 22px) */
  minDistance?: number;
}

/**
 * Zero-latency 4-way swipe recognizer for mobile & desktop touch surfaces:
 * - Fires immediately inside `pointermove` (never waits for `touchend`).
 * - Attaches a native `{ passive: false }` `touchmove` guard so iOS Safari never hijacks swipes.
 * - Supports velocity flick detection + axis dominance ratio (1.35x) to eliminate diagonal misfires.
 */
export function useSwipeGesture(
  targetRef: React.RefObject<HTMLElement | null>,
  { enabled = true, onSwipe, onTap, chained = false, minDistance = 22 }: SwipeGestureOptions,
) {
  const onSwipeRef = useRef(onSwipe);
  const onTapRef = useRef(onTap);
  const enabledRef = useRef(enabled);

  useEffect(() => {
    onSwipeRef.current = onSwipe;
    onTapRef.current = onTap;
    enabledRef.current = enabled;
  });

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !enabled) return;

    let activeId: number | null = null;
    let originX = 0;
    let originY = 0;
    let originT = 0;
    let firedInStroke = false;
    let lastDir: SwipeDirection | null = null;
    let suppressNextClickUntil = 0;

    const reset = () => {
      activeId = null;
      firedInStroke = false;
      lastDir = null;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (enabledRef.current && e.cancelable) {
        e.preventDefault();
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (performance.now() < suppressNextClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        suppressNextClickUntil = 0;
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!enabledRef.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (activeId !== null) return;
      activeId = e.pointerId;
      originX = e.clientX;
      originY = e.clientY;
      originT = performance.now();
      firedInStroke = false;
      lastDir = null;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!enabledRef.current || activeId !== e.pointerId) return;
      const dx = e.clientX - originX;
      const dy = e.clientY - originY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      const dist = Math.hypot(dx, dy);
      const dtMs = Math.max(1, performance.now() - originT);
      const velocity = dist / dtMs;

      const cssW = el.clientWidth || 360;
      const threshold = Math.max(16, Math.min(minDistance, cssW * 0.055));
      const fastFlick = dist >= 16 && velocity >= 0.35;
      if (dist < threshold && !fastFlick) return;

      // Require clear dominant axis (1.35x) to prevent accidental diagonal swipes
      let dir: SwipeDirection | null = null;
      if (absX >= absY * 1.35) {
        dir = dx > 0 ? "right" : "left";
      } else if (absY >= absX * 1.35) {
        dir = dy > 0 ? "down" : "up";
      }
      if (!dir) return;

      if (firedInStroke && (!chained || dir === lastDir)) {
        if (chained && dist >= threshold * 1.85) {
          originX = e.clientX;
          originY = e.clientY;
          originT = performance.now();
          suppressNextClickUntil = performance.now() + 350;
          onSwipeRef.current(dir);
        }
        return;
      }

      firedInStroke = true;
      lastDir = dir;
      originX = e.clientX;
      originY = e.clientY;
      originT = performance.now();
      suppressNextClickUntil = performance.now() + 350;
      onSwipeRef.current(dir);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (activeId !== e.pointerId) return;
      const dist = Math.hypot(e.clientX - originX, e.clientY - originY);
      const wasTap = !firedInStroke && dist < 12;
      if (firedInStroke) {
        suppressNextClickUntil = performance.now() + 350;
      }
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      reset();
      if (wasTap && enabledRef.current) {
        onTapRef.current?.();
      }
    };

    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("click", onClickCapture, true);
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", reset);
    el.addEventListener("lostpointercapture", reset);
    window.addEventListener("blur", reset);

    return () => {
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("click", onClickCapture, true);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", reset);
      el.removeEventListener("lostpointercapture", reset);
      window.removeEventListener("blur", reset);
    };
  }, [targetRef, enabled, chained, minDistance]);
}
