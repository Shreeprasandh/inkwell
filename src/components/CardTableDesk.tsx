"use client";

import type { ReactNode } from "react";

interface CardTableDeskProps {
  accentColor: string;
  opponentLabel: string;
  opponentCount: number;
  opponentTurn: boolean;
  opponentAction?: string;
  opponentUno?: boolean;
  playerLabel: string;
  playerCount: number;
  playerTurn: boolean;
  tableTag?: string;
  callout?: { id: number; text: string; color: string } | null;
  deskFx?: "bust" | "win" | "deal" | null;
  centerContent: ReactNode;
  controls?: ReactNode;
  handContent: ReactNode;
}

/**
 * 3-zone ASCII card table desk: North Opponent Seat (with face-down fanned hand),
 * Center Felt Desk (stock + discard + callout strip), and South Player Seat.
 */
export function CardTableDesk({
  accentColor,
  opponentLabel,
  opponentCount,
  opponentTurn,
  opponentAction,
  opponentUno,
  playerLabel,
  playerCount,
  playerTurn,
  tableTag,
  callout,
  deskFx,
  centerContent,
  controls,
  handContent,
}: CardTableDeskProps) {
  const shownBacks = Math.min(10, Math.max(0, opponentCount));
  const extraBacks = Math.max(0, opponentCount - shownBacks);

  return (
    <div className="flex flex-col items-center gap-3.5 w-full max-w-4xl mx-auto">
      {/* North Opponent Seat */}
      <div
        className="w-full border px-3 sm:px-4 py-2.5 sm:py-3 bg-[#080a0f] flex flex-col sm:flex-row items-center justify-between gap-2.5 transition-colors duration-150"
        style={{ borderColor: opponentTurn ? accentColor : "#232734" }}
      >
        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <span
            className="w-2 h-2 shrink-0"
            style={{ backgroundColor: opponentTurn ? accentColor : "#475569" }}
          />
          <span className="font-bold tracking-wider" style={{ color: opponentTurn ? accentColor : "#cbd5e1" }}>
            {opponentLabel}
          </span>
          <span className="text-[11px] border border-[#232734] px-2 py-0.5 text-[#9ca3af] tabular-nums">
            {opponentCount} CARDS
          </span>
          {opponentUno && (
            <span className="text-[10px] font-bold px-2 py-0.5 border border-[#facc15] bg-[#facc15]/15 text-[#facc15]">
              ! UNO !
            </span>
          )}
        </div>

        {/* Face-down fanned opponent hand */}
        <div className="flex items-center justify-center max-w-full overflow-hidden">
          <div className="flex items-center">
            {Array.from({ length: shownBacks }).map((_, i) => (
              <pre
                key={`${i}-${opponentCount}`}
                className={`text-[10px] leading-[1.02] font-bold -ml-2 first:ml-0 select-none ${
                  opponentTurn && i === shownBacks - 1 ? "animate-card-draw" : ""
                }`}
                style={{
                  color: opponentTurn ? accentColor : "#64748b",
                  transform: `translateY(${i % 2 === 0 ? 0 : -2}px)`,
                }}
              >
                {"┌──┐\n│░░│\n└──┘"}
              </pre>
            ))}
            {extraBacks > 0 && (
              <span className="ml-2 text-[10px] font-bold text-[#9ca3af] border border-[#2b3040] px-1.5 py-0.5 tabular-nums">
                +{extraBacks}
              </span>
            )}
          </div>
        </div>

        <div className="text-[11px] min-w-[120px] text-center sm:text-right">
          {opponentAction ? (
            <span
              key={opponentAction}
              className="inline-block font-bold animate-card-draw px-2 py-0.5 border border-[#2b3040] bg-[#0d1018]"
              style={{ color: accentColor }}
            >
              {opponentAction}
            </span>
          ) : (
            <span className="text-[#8e95aa]">{opponentTurn ? "THINKING..." : "STANDING BY"}</span>
          )}
        </div>
      </div>

      {/* Center Felt Desk */}
      <div
        className={`relative w-full border px-3 sm:px-8 pt-4 pb-5 sm:pt-6 sm:pb-6 flex flex-col items-center gap-3.5 bg-[#09120e] transition-colors ${
          deskFx === "bust" ? "animate-stage-shake" : ""
        }`}
        style={{
          borderColor: deskFx === "bust" ? "#f43f5e" : deskFx === "win" ? "#4ade80" : `${accentColor}55`,
          boxShadow:
            deskFx === "win"
              ? "0 0 24px -6px rgba(74, 222, 128, 0.45)"
              : deskFx === "bust"
                ? "0 0 24px -6px rgba(244, 63, 94, 0.45)"
                : undefined,
        }}
      >
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[10px] tracking-[0.16em] text-[#8e95aa] border-b border-white/10 pb-2 tabular-nums">
          <span>DESK · FELT SURFACE</span>
          <span>{tableTag ?? "LIVE MATCH"}</span>
        </div>

        {callout && (
          <div
            key={callout.id}
            className="pointer-events-none absolute top-9 left-1/2 -translate-x-1/2 z-20 animate-float-callout px-3 py-1 border text-xs font-bold tracking-widest bg-[#07080c] text-center whitespace-nowrap max-w-[92%] truncate"
            style={{ borderColor: callout.color, color: callout.color }}
          >
            {callout.text}
          </div>
        )}

        <div className="w-full flex flex-col items-center justify-center gap-3.5">{centerContent}</div>
      </div>

      {/* Controls Strip */}
      {controls && <div className="w-full flex flex-wrap items-center justify-center gap-2">{controls}</div>}

      {/* South Active Seat */}
      <div className="w-full border border-[#232734] bg-[#080a0f] px-2.5 sm:px-4 py-3 sm:py-4 flex flex-col items-center gap-3">
        <div className="w-full flex flex-wrap items-center justify-between gap-1 text-xs border-b border-[#191d28] pb-2">
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2 shrink-0"
              style={{ backgroundColor: playerTurn ? "#4ade80" : "#475569" }}
            />
            <span className="font-bold text-[#f4f1ea]">{playerLabel}</span>
          </div>
          <span className="text-[11px] text-[#9ca3af] tabular-nums">{playerCount} CARDS IN HAND</span>
        </div>
        {handContent}
      </div>
    </div>
  );
}
