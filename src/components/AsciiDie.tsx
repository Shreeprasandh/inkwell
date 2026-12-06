"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
 * Decelerating physics die roller: cycles random faces with friction ticks,
 * then settles onto a crisp final face before invoking `onSettled`.
 */
export function useAnimatedDieRoll() {
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach(clearTimeout);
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

    const finalFace = 1 + Math.floor(Math.random() * 6);
    sfx.dice();

    let elapsed = 0;
    let prevFace = 0;
    ROLL_INTERVALS.forEach((stepMs, idx) => {
      elapsed += stepMs;
      const t = setTimeout(() => {
        let next = 1 + Math.floor(Math.random() * 6);
        if (next === prevFace) next = (next % 6) + 1;
        prevFace = next;
        sfx.dieTick(idx);
        onFrame(next, true);
      }, elapsed);
      timersRef.current.push(t);
    });

    const settleTimer = setTimeout(() => {
      sfx.dieLand();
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

  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || !onClick}
        aria-label={`Dice tray showing ${value}`}
        className={`relative border px-5 py-3 bg-[#06070b] transition-colors ${
          onClick && !disabled ? "cursor-pointer hover:bg-white/[0.04]" : "cursor-default"
        }`}
        style={{
          borderColor: rolling ? accentColor : landCount > 0 ? `${accentColor}99` : "#2a2f3e",
          boxShadow: rolling
            ? `0 0 18px ${accentColor}30`
            : landCount > 0
              ? `0 0 10px ${accentColor}1c`
              : "none",
        }}
      >
        <div className="text-[9px] tracking-[0.2em] text-[#64748b] mb-1 text-center">
          {rolling ? "TUMBLING" : "DICE TRAY"}
        </div>
        <pre
          key={rolling ? "rolling" : `land-${landCount}-${value}`}
          className={`text-sm sm:text-base leading-[1.12] font-bold select-none ${
            rolling ? "animate-dice-tumble" : landCount > 0 ? "animate-dice-land" : ""
          }`}
          style={{ color: rolling ? "#fde68a" : accentColor }}
        >
          {faceLines.join("\n")}
        </pre>
      </button>
      {caption && (
        <span className="text-[10px] tracking-widest font-bold" style={{ color: accentColor }}>
          {caption}
        </span>
      )}
    </div>
  );
}
