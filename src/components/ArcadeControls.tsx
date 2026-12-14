"use client";

import type { MutableRefObject } from "react";
import { triggerHaptic } from "@/lib/platform/device";

interface HoldBtnProps {
  label: string;
  accentColor: string;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  className?: string;
}

function HoldButton({ label, accentColor, onHoldStart, onHoldEnd, className = "" }: HoldBtnProps) {
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore environments without pointer capture
        }
        triggerHaptic(8);
        onHoldStart();
      }}
      onPointerUp={(e) => {
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore
        }
        onHoldEnd();
      }}
      onPointerCancel={onHoldEnd}
      className={`touch-none select-none px-3.5 sm:px-4 py-2.5 min-h-[42px] text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer ${className}`}
      style={{ borderColor: accentColor, color: accentColor }}
    >
      {label}
    </button>
  );
}

interface ArcadeKeyControlsProps {
  keysRef: MutableRefObject<Record<string, boolean>>;
  preset: "lr-fire" | "platformer" | "paddle";
  primaryColor: string;
  secondaryColor?: string;
}

export function ArcadeKeyControls({
  keysRef,
  preset,
  primaryColor,
  secondaryColor = "#facc15",
}: ArcadeKeyControlsProps) {
  const bind = (code: string) => ({
    onHoldStart: () => {
      keysRef.current[code] = true;
    },
    onHoldEnd: () => {
      keysRef.current[code] = false;
    },
  });

  if (preset === "lr-fire") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2.5 w-full max-w-[460px]">
        <div className="flex items-center gap-2">
          <HoldButton label="[ < ]" accentColor={primaryColor} {...bind("ArrowLeft")} className="px-4 sm:px-5" />
          <HoldButton label="[ > ]" accentColor={primaryColor} {...bind("ArrowRight")} className="px-4 sm:px-5" />
        </div>
        <HoldButton label="[ FIRE (SPACE) ]" accentColor={secondaryColor} {...bind("Space")} />
      </div>
    );
  }

  if (preset === "paddle") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2.5 w-full max-w-[460px]">
        <div className="flex items-center gap-2">
          <HoldButton label="[ < MOVE ]" accentColor={primaryColor} {...bind("ArrowLeft")} />
          <HoldButton label="[ MOVE > ]" accentColor={primaryColor} {...bind("ArrowRight")} />
        </div>
        <HoldButton label="[ LAUNCH / FIRE ]" accentColor={secondaryColor} {...bind("Space")} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full max-w-[540px]">
      <div className="flex items-center gap-1.5 sm:gap-2">
        <HoldButton label="[ < RUN ]" accentColor={primaryColor} {...bind("ArrowLeft")} />
        <HoldButton label="[ RUN > ]" accentColor={primaryColor} {...bind("ArrowRight")} />
        <HoldButton label="[ v ]" accentColor="#22d3ee" {...bind("ArrowDown")} />
      </div>
      <div className="flex items-center gap-1.5 sm:gap-2">
        <HoldButton label="[ + SPRINT ]" accentColor="#38bdf8" {...bind("VirtualSprint")} />
        <HoldButton label="[ JUMP ]" accentColor={secondaryColor} {...bind("Space")} className="px-4 sm:px-5" />
      </div>
    </div>
  );
}

interface DPadProps {
  accentColor: string;
  onDirection: (dx: number, dy: number) => void;
}

export function DPadControls({ accentColor, onDirection }: DPadProps) {
  const tap = (dx: number, dy: number) => {
    triggerHaptic(8);
    onDirection(dx, dy);
  };

  return (
    <div className="flex flex-col items-center gap-1.5 touch-none select-none">
      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          tap(0, -1);
        }}
        className="touch-none select-none px-5 py-2.5 min-h-[44px] text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
        style={{ borderColor: accentColor, color: accentColor }}
      >
        [ ^ UP ]
      </button>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tap(-1, 0);
          }}
          className="touch-none select-none px-4 sm:px-5 py-2.5 min-h-[44px] text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          {"[ < LEFT ]"}
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tap(0, 1);
          }}
          className="touch-none select-none px-4 sm:px-5 py-2.5 min-h-[44px] text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          {"[ v DOWN ]"}
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            tap(1, 0);
          }}
          className="touch-none select-none px-4 sm:px-5 py-2.5 min-h-[44px] text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          {"[ RIGHT > ]"}
        </button>
      </div>
    </div>
  );
}
