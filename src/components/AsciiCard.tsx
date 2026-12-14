"use client";

import { isRedSuit } from "@/lib/games/cards";
import { ChessPieceSvg, SuitSvg, UiIcon } from "@/components/InkwellIcons";

export type UnoColorKey = "R" | "G" | "B" | "Y" | "W";
export type UnoKindKey =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "SKIP"
  | "REV"
  | "+2"
  | "WILD"
  | "W+4";

export const UNO_COLOR_STYLE: Record<
  UnoColorKey,
  { name: string; tag: string; hex: string; tint: string }
> = {
  R: { name: "RED", tag: "RD", hex: "#f43f5e", tint: "rgba(244, 63, 94, 0.13)" },
  G: { name: "GRN", tag: "GN", hex: "#4ade80", tint: "rgba(74, 222, 128, 0.12)" },
  B: { name: "BLU", tag: "BL", hex: "#38bdf8", tint: "rgba(56, 189, 248, 0.12)" },
  Y: { name: "YLW", tag: "YL", hex: "#facc15", tint: "rgba(250, 204, 21, 0.13)" },
  W: { name: "WILD", tag: "WD", hex: "#f5f5f5", tint: "rgba(255, 255, 255, 0.08)" },
};

export function PlayingCardView({
  rank,
  suit,
  faceDown = false,
  wild = false,
  selected = false,
  highlighted = false,
  dimmed = false,
  size = "md",
  accentColor,
  animClass = "",
  animDelayMs = 0,
}: {
  rank: string;
  suit: string;
  faceDown?: boolean;
  wild?: boolean;
  selected?: boolean;
  highlighted?: boolean;
  dimmed?: boolean;
  size?: "sm" | "md" | "lg";
  accentColor?: string;
  animClass?: string;
  animDelayMs?: number;
}) {
  const red = isRedSuit(suit);
  const ink = faceDown ? "#858585" : red ? "#fb7185" : "#ededed";
  const borderCol = selected
    ? accentColor ?? "#4ade80"
    : wild
      ? "#facc15"
      : highlighted
        ? accentColor ?? "#f5c451"
        : faceDown
          ? "#2e2e2e"
          : "#303030";

  const sizeCls =
    size === "sm"
      ? "w-[44px] h-[62px] text-[10px]"
      : size === "lg"
        ? "w-[66px] h-[94px] text-xs"
        : "w-[54px] h-[76px] text-[11px]";

  if (faceDown) {
    return (
      <div
        className={`relative select-none border flex flex-col items-center justify-center font-mono transition-transform duration-150 ${sizeCls} ${animClass}`}
        style={{
          borderColor: accentColor ? `${accentColor}77` : borderCol,
          backgroundColor: "#0c0c0c",
          color: accentColor ?? "#999999",
          animationDelay: animDelayMs ? `${animDelayMs}ms` : undefined,
        }}
      >
        <div
          className="w-[82%] h-[82%] border border-dashed flex flex-col items-center justify-center leading-[1.05] text-[9px] tracking-tighter"
          style={{ borderColor: accentColor ? `${accentColor}44` : "#2a2a2a" }}
        >
          <span>░▒▓</span>
          <span className="font-bold">{accentColor ? "✦" : "?"}</span>
          <span>▓▒░</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative select-none border flex flex-col justify-between p-1 font-mono transition-all duration-150 ${sizeCls} ${
        dimmed ? "opacity-35" : ""
      } ${animClass}`}
      style={{
        borderColor: borderCol,
        backgroundColor: selected
          ? `${accentColor ?? "#4ade80"}22`
          : wild
            ? "rgba(250, 204, 21, 0.08)"
            : "#0c0c0c",
        color: ink,
        boxShadow: selected ? `0 6px 16px -8px ${accentColor ?? "#4ade80"}88` : undefined,
        animationDelay: animDelayMs ? `${animDelayMs}ms` : undefined,
      }}
    >
      <div className="flex items-start justify-between leading-none font-bold">
        <span className="flex flex-col items-center">
          <span>{rank}</span>
          <SuitSvg suit={suit} className="w-2.5 h-2.5 opacity-90" />
        </span>
        {wild && <UiIcon kind="star-filled" className="w-2.5 h-2.5 text-[#facc15]" />}
      </div>

      <div className="flex items-center justify-center leading-none font-bold">
        {rank === "K" || rank === "Q" || rank === "J" ? (
          <ChessPieceSvg kind={rank === "K" ? "k" : rank === "Q" ? "q" : "b"} className={size === "lg" ? "w-6 h-6" : size === "sm" ? "w-4 h-4" : "w-5 h-5"} />
        ) : (
          <SuitSvg suit={suit} className={size === "lg" ? "w-6 h-6" : size === "sm" ? "w-3.5 h-3.5" : "w-5 h-5"} />
        )}
      </div>

      <div className="flex items-end justify-end leading-none font-bold opacity-80 rotate-180">
        <span className="flex flex-col items-center">
          <span>{rank}</span>
          <SuitSvg suit={suit} className="w-2.5 h-2.5" />
        </span>
      </div>
    </div>
  );
}

function unoSymbolInfo(kind: UnoKindKey): { corner: string; center: string; badge: string } {
  switch (kind) {
    case "SKIP":
      return { corner: "⊘", center: "⊘", badge: "SKIP" };
    case "REV":
      return { corner: "⇄", center: "⇄", badge: "REV" };
    case "+2":
      return { corner: "+2", center: "+2", badge: "DRAW 2" };
    case "WILD":
      return { corner: "✦", center: "✦", badge: "WILD" };
    case "W+4":
      return { corner: "+4", center: "+4", badge: "WILD +4" };
    default:
      return { corner: kind, center: kind, badge: "" };
  }
}

export function UnoCardView({
  color,
  kind,
  resolvedColor,
  faceDown = false,
  selected = false,
  dimmed = false,
  size = "md",
  animClass = "",
  animDelayMs = 0,
}: {
  color: UnoColorKey;
  kind: UnoKindKey;
  resolvedColor?: Exclude<UnoColorKey, "W">;
  faceDown?: boolean;
  selected?: boolean;
  dimmed?: boolean;
  size?: "sm" | "md" | "lg";
  animClass?: string;
  animDelayMs?: number;
}) {
  const sizeCls =
    size === "sm"
      ? "w-[50px] h-[72px] text-[10px]"
      : size === "lg"
        ? "w-[74px] h-[106px] text-xs"
        : "w-[58px] h-[84px] text-[11px]";

  if (faceDown) {
    return (
      <div
        className={`relative select-none border-2 border-[#f43f5e]/75 bg-[#0a0a0a] flex flex-col items-center justify-center p-1 font-mono ${sizeCls} ${animClass}`}
        style={{ animationDelay: animDelayMs ? `${animDelayMs}ms` : undefined }}
      >
        <div className="w-full h-full border border-[#2e2e2e] bg-[#14070a] flex flex-col items-center justify-center gap-0.5">
          <span className="text-[8px] tracking-widest text-[#facc15]/80">◈ ◈</span>
          <span className="px-1.5 py-0.5 border border-[#f43f5e] bg-[#f43f5e]/20 text-[9px] font-bold tracking-widest text-[#facc15]">
            LAST
          </span>
          <span className="text-[8px] tracking-widest text-[#facc15]/80">◈ ◈</span>
        </div>
      </div>
    );
  }

  const effectiveKey: UnoColorKey = color === "W" && resolvedColor ? resolvedColor : color;
  const meta = UNO_COLOR_STYLE[effectiveKey];
  const sym = unoSymbolInfo(kind);
  const isWild = color === "W";

  return (
    <div
      className={`relative select-none border-2 flex flex-col justify-between p-1 font-mono transition-all duration-150 ${sizeCls} ${
        dimmed ? "opacity-35" : ""
      } ${animClass}`}
      style={{
        borderColor: selected ? "#f5f5f5" : meta.hex,
        backgroundColor: meta.tint,
        color: meta.hex,
        boxShadow: selected
          ? `0 0 0 1px ${meta.hex}, 0 8px 18px -6px ${meta.hex}99`
          : `0 6px 14px -10px ${meta.hex}66`,
        animationDelay: animDelayMs ? `${animDelayMs}ms` : undefined,
      }}
    >
      {/* Top corner + wild quad pips */}
      <div className="flex items-center justify-between leading-none font-bold px-0.5">
        <span>{sym.corner}</span>
        {isWild ? (
          <span className="flex gap-px text-[7px]">
            <span className="text-[#f43f5e]">■</span>
            <span className="text-[#38bdf8]">■</span>
          </span>
        ) : (
          <span className="text-[8px] opacity-80">{meta.tag}</span>
        )}
      </div>

      {/* Central UNO diamond / oval emblem */}
      <div
        className="mx-auto my-auto border px-1.5 py-1 flex flex-col items-center justify-center leading-none bg-[#070707]/85"
        style={{ borderColor: `${meta.hex}99` }}
      >
        <span
          className={`font-bold ${
            size === "lg" ? "text-xl" : size === "sm" ? "text-sm" : "text-base"
          }`}
        >
          {sym.center}
        </span>
        {sym.badge && (
          <span className="text-[7px] sm:text-[8px] tracking-wider opacity-90 mt-0.5">
            {sym.badge}
          </span>
        )}
      </div>

      {/* Bottom corner */}
      <div className="flex items-center justify-between leading-none font-bold px-0.5">
        {isWild ? (
          <span className="flex gap-px text-[7px]">
            <span className="text-[#4ade80]">■</span>
            <span className="text-[#facc15]">■</span>
          </span>
        ) : (
          <span className="text-[8px] opacity-75">{meta.name}</span>
        )}
        <span className="rotate-180">{sym.corner}</span>
      </div>
    </div>
  );
}
