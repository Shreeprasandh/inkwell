"use client";

import type { MutableRefObject } from "react";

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
        onHoldStart();
      }}
      onPointerUp={onHoldEnd}
      onPointerCancel={onHoldEnd}
      onPointerLeave={onHoldEnd}
      className={`touch-none select-none px-3.5 sm:px-4 py-2 text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer ${className}`}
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
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <HoldButton label="[ ◀ LEFT ]" accentColor={primaryColor} {...bind("ArrowLeft")} />
        <HoldButton label="[ FIRE (SPACE) ]" accentColor={secondaryColor} {...bind("Space")} />
        <HoldButton label="[ RIGHT ▶ ]" accentColor={primaryColor} {...bind("ArrowRight")} />
      </div>
    );
  }

  if (preset === "paddle") {
    return (
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <HoldButton label="[ ◀ MOVE LEFT ]" accentColor={primaryColor} {...bind("ArrowLeft")} />
        <HoldButton label="[ LAUNCH (SPACE) ]" accentColor={secondaryColor} {...bind("Space")} />
        <HoldButton label="[ MOVE RIGHT ▶ ]" accentColor={primaryColor} {...bind("ArrowRight")} />
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <HoldButton label="[ ◀ RUN ]" accentColor={primaryColor} {...bind("ArrowLeft")} />
      <HoldButton label="[ JUMP (HOLD) ]" accentColor={secondaryColor} {...bind("Space")} />
      <HoldButton label="[ RUN ▶ ]" accentColor={primaryColor} {...bind("ArrowRight")} />
      <HoldButton label="[ ▼ PIPE ]" accentColor="#4ade80" {...bind("ArrowDown")} />
      <HoldButton label="[ ⚡ SPRINT ]" accentColor="#38bdf8" {...bind("VirtualSprint")} />
    </div>
  );
}

interface DPadProps {
  accentColor: string;
  onDirection: (dx: number, dy: number) => void;
}

export function DPadControls({ accentColor, onDirection }: DPadProps) {
  return (
    <div className="flex flex-col items-center gap-1.5 touch-none select-none">
      <button
        type="button"
        onPointerDown={(e) => {
          e.preventDefault();
          onDirection(0, -1);
        }}
        className="touch-none select-none px-5 py-1.5 text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
        style={{ borderColor: accentColor, color: accentColor }}
      >
        [ ▲ UP ]
      </button>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            onDirection(-1, 0);
          }}
          className="touch-none select-none px-4 sm:px-5 py-1.5 text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          [ ◀ LEFT ]
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            onDirection(0, 1);
          }}
          className="touch-none select-none px-4 sm:px-5 py-1.5 text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          [ ▼ DOWN ]
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            onDirection(1, 0);
          }}
          className="touch-none select-none px-4 sm:px-5 py-1.5 text-xs font-bold border bg-[#070707] active:scale-[0.97] transition-transform cursor-pointer"
          style={{ borderColor: accentColor, color: accentColor }}
        >
          [ RIGHT ▶ ]
        </button>
      </div>
    </div>
  );
}
