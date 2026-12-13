"use client";

import type { ReactNode } from "react";

export interface TableOpponentSeat {
  id: string;
  label: string;
  count: number;
  isTurn: boolean;
  action?: string;
  uno?: boolean;
  skipped?: boolean;
  out?: boolean;
  disconnected?: boolean;
  accentColor: string;
}

interface CardTableDeskProps {
  accentColor: string;
  opponentLabel: string;
  opponentCount: number;
  opponentTurn: boolean;
  opponentAction?: string;
  opponentUno?: boolean;
  opponentSkipped?: boolean;
  opponents?: TableOpponentSeat[];
  cardBackVariant?: "standard" | "uno";
  directionBadge?: "CW" | "CCW";
  actionLog?: string[];
  playerLabel: string;
  playerCount: number;
  playerTurn: boolean;
  playerSkipped?: boolean;
  tableTag?: string;
  callout?: { id: number; text: string; color: string } | null;
  deskFx?: "bust" | "win" | "deal" | null;
  centerContent: ReactNode;
  controls?: ReactNode;
  handContent: ReactNode;
}

/**
 * Multi-zone ASCII card table desk:
 * - Single or multi-opponent North Strip (with stable-keyed backs & skipped flash)
 * - Center Felt Desk (dedicated non-overlapping callout strip + play-by-play ticker)
 * - Controls + South Active Seat
 */
export function CardTableDesk({
  accentColor,
  opponentLabel,
  opponentCount,
  opponentTurn,
  opponentAction,
  opponentUno,
  opponentSkipped,
  opponents,
  cardBackVariant = "standard",
  directionBadge,
  actionLog,
  playerLabel,
  playerCount,
  playerTurn,
  playerSkipped,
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
    <div className="flex flex-col items-center gap-3 w-full max-w-4xl mx-auto">
      {/* North Seat Row (single 1v1 or 2-3 opponents for 3P/4P tables) */}
      {opponents && opponents.length > 0 ? (
        <div
          className={`w-full grid gap-2 ${
            opponents.length === 1
              ? "grid-cols-1"
              : opponents.length === 2
                ? "grid-cols-1 sm:grid-cols-2"
                : "grid-cols-1 sm:grid-cols-3"
          }`}
        >
          {opponents.map((opp) => {
            const seatShown = Math.min(6, Math.max(0, opp.count));
            const seatExtra = Math.max(0, opp.count - seatShown);
            return (
              <div
                key={opp.id}
                className={`border px-3 py-2 bg-[#0a0a0a] flex flex-col gap-1.5 transition-all duration-150 ${
                  opp.skipped ? "animate-tile-pop" : ""
                } ${opp.out ? "opacity-50" : ""}`}
                style={{
                  borderColor: opp.skipped
                    ? "#f43f5e"
                    : opp.isTurn
                      ? opp.accentColor
                      : "#242424",
                  boxShadow: opp.isTurn ? `0 0 18px -10px ${opp.accentColor}88` : undefined,
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 shrink-0"
                      style={{ backgroundColor: opp.isTurn ? opp.accentColor : "#525252" }}
                    />
                    <span
                      className="font-bold tracking-wider truncate"
                      style={{ color: opp.isTurn ? opp.accentColor : "#d4d4d4" }}
                    >
                      {opp.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {opp.disconnected && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 border border-[#7f1d1d] text-[#f87171]">
                        OFFLINE
                      </span>
                    )}
                    {opp.uno && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 border border-[#facc15] bg-[#facc15]/15 text-[#facc15]">
                        LAST!
                      </span>
                    )}
                    {opp.skipped && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 border border-[#f43f5e] text-[#f43f5e]">
                        SKIP
                      </span>
                    )}
                    <span className="text-[10px] border border-[#242424] px-1.5 py-0.5 text-[#a3a3a3] tabular-nums">
                      {opp.count}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 min-h-[26px]">
                  <div className="flex items-center overflow-hidden">
                    {Array.from({ length: seatShown }).map((_, i) => (
                      <div
                        key={i}
                        className={`w-4 h-6 border flex items-center justify-center text-[7px] font-bold -ml-1.5 first:ml-0 select-none ${
                          cardBackVariant === "uno"
                            ? "border-[#f43f5e]/70 bg-[#14070a] text-[#facc15]"
                            : "border-[#2e2e2e] bg-[#0e0e0e] text-[#707070]"
                        }`}
                      >
                        {cardBackVariant === "uno" ? "LC" : "░"}
                      </div>
                    ))}
                    {seatExtra > 0 && (
                      <span className="ml-1.5 text-[9px] text-[#858585] tabular-nums">+{seatExtra}</span>
                    )}
                  </div>
                  <span
                    className="text-[10px] truncate max-w-[140px]"
                    style={{ color: opp.action ? opp.accentColor : "#707070" }}
                  >
                    {opp.action || (opp.isTurn ? "THINKING..." : "WAIT")}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className={`w-full border px-3 sm:px-4 py-2.5 sm:py-3 bg-[#0a0a0a] flex flex-col sm:flex-row items-center justify-between gap-2.5 transition-colors duration-150 ${
            opponentSkipped ? "animate-tile-pop" : ""
          }`}
          style={{
            borderColor: opponentSkipped ? "#f43f5e" : opponentTurn ? accentColor : "#242424",
          }}
        >
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            <span
              className="w-2 h-2 shrink-0"
              style={{ backgroundColor: opponentTurn ? accentColor : "#525252" }}
            />
            <span
              className="font-bold tracking-wider"
              style={{ color: opponentTurn ? accentColor : "#d4d4d4" }}
            >
              {opponentLabel}
            </span>
            <span className="text-[11px] border border-[#242424] px-2 py-0.5 text-[#a3a3a3] tabular-nums">
              {opponentCount} CARDS
            </span>
            {opponentUno && (
              <span className="text-[10px] font-bold px-2 py-0.5 border border-[#facc15] bg-[#facc15]/15 text-[#facc15]">
                ! LAST CARD !
              </span>
            )}
            {opponentSkipped && (
              <span className="text-[10px] font-bold px-2 py-0.5 border border-[#f43f5e] bg-[#f43f5e]/15 text-[#f43f5e]">
                ⊘ SKIPPED
              </span>
            )}
          </div>

          {/* Stable-keyed face-down opponent hand */}
          <div className="flex items-center justify-center max-w-full overflow-hidden">
            <div className="flex items-center py-0.5">
              {Array.from({ length: shownBacks }).map((_, i) => (
                <div
                  key={i}
                  className={`w-[22px] h-[30px] border flex items-center justify-center text-[8px] leading-none font-bold -ml-1.5 first:ml-0 select-none transition-transform duration-150 ${
                    cardBackVariant === "uno"
                      ? "bg-[#14070a]"
                      : "bg-[#0d0d0d]"
                  } ${opponentTurn && i === shownBacks - 1 ? "animate-card-draw" : ""}`}
                  style={{
                    borderColor:
                      cardBackVariant === "uno"
                        ? opponentTurn
                          ? "#f43f5e"
                          : "#5c1d2a"
                        : opponentTurn
                          ? accentColor
                          : "#2e2e2e",
                    color:
                      cardBackVariant === "uno"
                        ? "#facc15"
                        : opponentTurn
                          ? accentColor
                          : "#707070",
                    transform: `translateY(${i % 2 === 0 ? 0 : -2}px)`,
                  }}
                >
                  {cardBackVariant === "uno" ? "LC" : "░░"}
                </div>
              ))}
              {extraBacks > 0 && (
                <span className="ml-2 text-[10px] font-bold text-[#a3a3a3] border border-[#2e2e2e] px-1.5 py-0.5 tabular-nums">
                  +{extraBacks}
                </span>
              )}
            </div>
          </div>

          <div className="text-[11px] min-w-[120px] text-center sm:text-right">
            {opponentAction ? (
              <span
                key={opponentAction}
                className="inline-block font-bold animate-card-draw px-2 py-0.5 border border-[#2e2e2e] bg-[#0d0d0d]"
                style={{ color: accentColor }}
              >
                {opponentAction}
              </span>
            ) : (
              <span className="text-[#858585]">{opponentTurn ? "THINKING..." : "STANDING BY"}</span>
            )}
          </div>
        </div>
      )}

      {/* Center Felt Desk */}
      <div
        className={`relative w-full border px-3 sm:px-8 pt-3.5 pb-4 sm:pt-4 sm:pb-6 flex flex-col items-center gap-3 bg-[#09120e] transition-colors ${
          deskFx === "bust" ? "animate-stage-shake" : ""
        }`}
        style={{
          borderColor:
            deskFx === "bust" ? "#f43f5e" : deskFx === "win" ? "#4ade80" : `${accentColor}55`,
          boxShadow:
            deskFx === "win"
              ? "0 0 24px -6px rgba(74, 222, 128, 0.45)"
              : deskFx === "bust"
                ? "0 0 24px -6px rgba(244, 63, 94, 0.45)"
                : undefined,
        }}
      >
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[10px] tracking-[0.16em] text-[#858585] border-b border-white/10 pb-2 tabular-nums">
          <div className="flex items-center gap-2">
            <span>DESK · FELT SURFACE</span>
            {directionBadge && (
              <span
                className="px-1.5 py-0.5 border text-[9px] font-bold"
                style={{ borderColor: `${accentColor}66`, color: accentColor }}
              >
                {directionBadge === "CW" ? "↻ CLOCKWISE" : "↺ COUNTER-CW"}
              </span>
            )}
          </div>
          <span>{tableTag ?? "LIVE MATCH"}</span>
        </div>

        {/* Dedicated non-overlapping Callout Banner Strip */}
        {callout && (
          <div className="w-full flex justify-center -my-1">
            <div
              key={callout.id}
              className="animate-float-callout px-3 py-1 border text-xs font-bold tracking-widest bg-[#070707] text-center max-w-full break-words"
              style={{ borderColor: callout.color, color: callout.color }}
            >
              {callout.text}
            </div>
          </div>
        )}

        <div className="w-full flex flex-col items-center justify-center gap-3">{centerContent}</div>

        {/* Compact Play-by-Play Ticker when provided */}
        {actionLog && actionLog.length > 0 && (
          <div className="w-full border-t border-white/10 pt-2 flex flex-col gap-0.5 text-[10px] font-mono">
            {actionLog.slice(0, 3).map((entry, idx) => (
              <div
                key={`${idx}-${entry}`}
                className={`truncate ${idx === 0 ? "text-[#ededed] font-bold" : "text-[#858585]"}`}
              >
                {idx === 0 ? "▸ " : "  "}
                {entry}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Controls Strip */}
      {controls && <div className="w-full flex flex-wrap items-center justify-center gap-2">{controls}</div>}

      {/* South Active Seat */}
      <div
        className={`w-full border bg-[#0a0a0a] px-2.5 sm:px-4 py-3 sm:py-4 flex flex-col items-center gap-3 transition-colors ${
          playerSkipped ? "border-[#f43f5e] animate-tile-pop" : "border-[#242424]"
        }`}
      >
        <div className="w-full flex flex-wrap items-center justify-between gap-1 text-xs border-b border-[#1c1c1c] pb-2">
          <div className="flex items-center gap-2">
            <span
              className="w-2 h-2 shrink-0"
              style={{ backgroundColor: playerTurn ? "#4ade80" : playerSkipped ? "#f43f5e" : "#525252" }}
            />
            <span className="font-bold text-[#f2f2f2]">{playerLabel}</span>
            {playerSkipped && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 border border-[#f43f5e] bg-[#f43f5e]/15 text-[#f43f5e]">
                ⊘ TURN SKIPPED
              </span>
            )}
          </div>
          <span className="text-[11px] text-[#a3a3a3] tabular-nums">{playerCount} CARDS IN HAND</span>
        </div>
        {handContent}
      </div>
    </div>
  );
}
