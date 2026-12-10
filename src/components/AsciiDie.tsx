"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { rollDieFace } from "@/lib/games/rng";
import { sfx } from "@/lib/sound/sfx";

export const DIE_FACES: Record<number, [string, string, string, string, string]> = {
  1: ["╭───────╮", "│       │", "│   ●   │", "│       │", "╰───────╯"],
  2: ["╭───────╮", "│ ●     │", "│       │", "│     ● │", "╰───────╯"],
  3: ["╭───────╮", "│ ●     │", "│   ●   │", "│     ● │", "╰───────╯"],
  4: ["╭───────╮", "│ ●   ● │", "│       │", "│ ●   ● │", "╰───────╯"],
  5: ["╭───────╮", "│ ●   ● │", "│   ●   │", "│ ●   ● │", "╰───────╯"],
  6: ["╭───────╮", "│ ●   ● │", "│ ●   ● │", "│ ●   ● │", "╰───────╯"],
};

const ROLL_INTERVALS = [45, 55, 70, 90, 120, 165];

/**
 * Decelerating physics die roller: cycles random visual frames with friction ticks,
 * then settles onto an unbiased `rollDieFace()` outcome before invoking `onSettled`.
 */
export function useAnimatedDieRoll() {
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      timersRef.current.forEach(clearTimeout);
      timersRef.current = [];
    };
  }, []);

  const rollWithPhysics = useCallback(({
    onFrame,
    onSettled,
  }: {
    onFrame: (face: number, rolling: boolean) => void;
    onSettled: (finalFace: number) => void;
  }) => {
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];

    const finalFace = rollDieFace();
    sfx.dice();

    let elapsed = 0;
    let prevFace = 0;
    ROLL_INTERVALS.forEach((stepMs, idx) => {
      elapsed += stepMs;
      const t = setTimeout(() => {
        if (!mountedRef.current) return;
        let next = 1 + Math.floor(Math.random() * 6);
        if (next === prevFace) next = (next % 6) + 1;
        prevFace = next;
        sfx.dieTick(idx);
        onFrame(next, true);
      }, elapsed);
      timersRef.current.push(t);
    });

    const settleTimer = setTimeout(() => {
      if (!mountedRef.current) return;
      if (finalFace === 6) {
        sfx.diceSix();
        emitAsciiFx("dice", { label: "★ ROLLED A 6! ★", shape: "fountain-embers" });
      } else {
        sfx.dieLand();
      }
      onFrame(finalFace, false);
      onSettled(finalFace);
    }, elapsed + 185);
    timersRef.current.push(settleTimer);
  }, []);

  return { rollWithPhysics };
}

interface AsciiDieProps {
  value: number;
  rolling: boolean;
  accentColor?: string;
  onClick?: () => void;
  disabled?: boolean;
  caption?: string;
}

/**
 * Tactile ASCII die inside a felt/wooden dice tray with tumble + landing bounce physics.
 */
export function AsciiDie({
  value,
  rolling,
  accentColor = "#fbbf24",
  onClick,
  disabled,
  caption,
}: AsciiDieProps) {
  const [landCount, setLandCount] = useState(0);
  const wasRolling = useRef(false);

  useEffect(() => {
    if (wasRolling.current && !rolling) {
      const id = setTimeout(() => setLandCount((c) => c + 1), 0);
      wasRolling.current = false;
      return () => clearTimeout(id);
    }
    wasRolling.current = rolling;
  }, [rolling]);

  const faceLines = DIE_FACES[value] ?? DIE_FACES[1];
  const isSixLanded = !rolling && landCount > 0 && value === 6;

  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || !onClick}
        aria-label={`Dice tray showing ${value}`}
        className={`relative border px-5 py-3 bg-[#070707] transition-all ${
          onClick && !disabled ? "cursor-pointer hover:bg-white/[0.04] active:scale-[0.98]" : "cursor-default"
        } ${isSixLanded ? "animate-tile-pop" : ""}`}
        style={{
          borderColor: rolling || isSixLanded ? "#facc15" : landCount > 0 ? `${accentColor}aa` : "#262626",
          boxShadow: isSixLanded ? "0 0 18px -4px rgba(250, 204, 21, 0.55)" : undefined,
        }}
      >
        <div className="text-[9px] tracking-[0.2em] text-[#858585] mb-1 text-center">
          {rolling ? "TUMBLING" : isSixLanded ? "★ CRITICAL SIX ★" : "DICE TRAY"}
        </div>
        <pre
          key={rolling ? "rolling" : `land-${landCount}-${value}`}
          className={`text-sm sm:text-base leading-[1.12] font-bold select-none tabular-nums ${
            rolling ? "animate-dice-tumble" : landCount > 0 ? "animate-dice-land" : ""
          }`}
          style={{ color: rolling ? "#fde68a" : accentColor }}
        >
          {faceLines.join("\n")}
        </pre>
      </button>
      {caption && (
        <span className="text-[10px] tracking-widest font-bold tabular-nums" style={{ color: accentColor }}>
          {caption}
        </span>
      )}
    </div>
  );
}
