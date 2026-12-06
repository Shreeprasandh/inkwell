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
  centerContent: ReactNode;
  controls?: ReactNode;
  handContent: ReactNode;
}

/**
 * 3-zone ASCII card table desk: North Opponent Seat (with face-down fanned hand),
 * layered Center Felt Desk (stock + discard + live callouts), and South Player Seat.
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
  centerContent,
  controls,
  handContent,
}: CardTableDeskProps) {
  const shownBacks = Math.min(11, Math.max(0, opponentCount));
  const extraBacks = Math.max(0, opponentCount - shownBacks);

  return (
    <div className="flex flex-col items-center gap-4 w-full max-w-4xl mx-auto">
      {/* North Opponent Seat */}
      <div
        className="w-full border px-4 py-3 bg-[#090b10]/90 flex flex-col sm:flex-row items-center justify-between gap-3 transition-colors"
        style={{
          borderColor: opponentTurn ? accentColor : "#232734",
          boxShadow: opponentTurn ? `0 0 18px ${accentColor}22` : "none",
        }}
      >
        <div className="flex items-center gap-2.5 text-xs">
          <span
            className={`w-2 h-2 ${opponentTurn ? "animate-ping" : ""}`}
            style={{ backgroundColor: opponentTurn ? accentColor : "#475569" }}
          />
          <span className="font-bold tracking-wider" style={{ color: opponentTurn ? accentColor : "#cbd5e1" }}>
            {opponentLabel}
          </span>
          <span className="text-[11px] border border-[#232734] px-2 py-0.5 text-[#9ca3af]">
            {opponentCount} CARDS
          </span>
          {opponentUno && (
            <span className="text-[10px] font-bold px-2 py-0.5 border border-[#facc15] bg-[#facc15]/15 text-[#facc15] animate-pulse">
              ! UNO !
            </span>
          )}
        </div>

        {/* Face-down fanned opponent hand */}
        <div className="flex items-center justify-center">
          <div className="flex items-center">
            {Array.from({ length: shownBacks }).map((_, i) => (
              <pre
                key={`${i}-${opponentCount}`}
                className={`text-[10px] leading-[1.02] font-bold -ml-2 first:ml-0 select-none transition-transform ${
                  opponentTurn && i === shownBacks - 1 ? "animate-card-draw" : ""
                }`}
                style={{
                  color: opponentTurn ? `${accentColor}cc` : "#64748b",
                  transform: `translateY(${i % 2 === 0 ? 0 : -2}px)`,
                }}
              >
                {"┌──┐\n│░░│\n└──┘"}
              </pre>
            ))}
            {extraBacks > 0 && (
              <span className="ml-2 text-[10px] font-bold text-[#9ca3af] border border-[#2b3040] px-1.5 py-0.5">
                +{extraBacks}
              </span>
            )}
          </div>
        </div>

        <div className="text-[11px] min-w-[140px] text-center sm:text-right">
          {opponentAction ? (
            <span
              key={opponentAction}
              className="inline-block font-bold animate-card-draw px-2 py-0.5 border border-[#2b3040] bg-[#0d1018]"
              style={{ color: accentColor }}
            >
              {opponentAction}
            </span>
          ) : (
            <span className="text-[#64748b]">{opponentTurn ? "THINKING..." : "STANDING BY"}</span>
          )}
        </div>
      </div>

      {/* Center Felt Desk */}
      <div
        className="relative w-full border-2 px-5 sm:px-8 py-6 flex flex-col items-center gap-4 overflow-hidden"
        style={{
          borderColor: `${accentColor}44`,
          background:
            "radial-gradient(ellipse at center, rgba(20, 42, 32, 0.42) 0%, rgba(10, 12, 18, 0.94) 75%)",
          boxShadow: `inset 0 0 40px rgba(0, 0, 0, 0.7), 0 0 24px ${accentColor}10`,
        }}
      >
        <div className="w-full flex items-center justify-between text-[10px] tracking-[0.18em] text-[#7c8296] border-b border-white/5 pb-2">
          <span>DESK · TABLE FELT</span>
          <span>{tableTag ?? "LIVE MATCH"}</span>
        </div>

        {callout && (
          <div
            key={callout.id}
            className="animate-float-callout px-3 py-1 border text-xs font-bold tracking-widest bg-[#07080c]/90"
            style={{ borderColor: callout.color, color: callout.color }}
          >
            {callout.text}
          </div>
        )}

        <div className="w-full flex flex-col items-center justify-center gap-4">{centerContent}</div>
      </div>

      {/* Controls Strip */}
      {controls && <div className="w-full flex flex-wrap items-center justify-center gap-2.5">{controls}</div>}

      {/* South Active Seat */}
      <div className="w-full border border-[#232734] bg-[#080a0f]/90 px-4 py-4 flex flex-col items-center gap-3">
        <div className="w-full flex items-center justify-between text-xs border-b border-[#191d28] pb-2">
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2"
              style={{ backgroundColor: playerTurn ? "#4ade80" : "#475569" }}
            />
            <span className="font-bold text-[#f4f1ea]">{playerLabel}</span>
          </div>
          <span className="text-[11px] text-[#9ca3af]">{playerCount} CARDS IN HAND</span>
        </div>
        {handContent}
      </div>
    </div>
  );
}
