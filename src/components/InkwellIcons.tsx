"use client";

import type { GameId } from "@/lib/ai/types";

export type UiIconKind =
  | "settings"
  | "keys"
  | "star"
  | "star-filled"
  | "duel"
  | "sun"
  | "crown"
  | "flag"
  | "refresh"
  | "sound-on"
  | "sound-off"
  | "expand"
  | "compact"
  | "arrow-ur"
  | "play"
  | "pause"
  | "left"
  | "right"
  | "check"
  | "close"
  | "note"
  | "bolt"
  | "die"
  | "trophy"
  | "gem"
  | "quest";

/**
 * Monochrome geometric SVG UI icon set so no browser substitutes OS color emojis.
 */
export function UiIcon({
  kind,
  className = "w-3.5 h-3.5 inline-block shrink-0",
}: {
  kind: UiIconKind;
  className?: string;
}) {
  switch (kind) {
    case "settings":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="2.4" />
          <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3" />
        </svg>
      );
    case "keys":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="1.5" y="3.5" width="13" height="9" />
          <path d="M4 6.5h1.5M7.2 6.5h1.6M10.5 6.5H12M4.5 9.5h7" />
        </svg>
      );
    case "star":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="8,1.7 9.9,5.7 14.3,6.3 11.1,9.4 11.9,13.8 8,11.7 4.1,13.8 4.9,9.4 1.7,6.3 6.1,5.7" />
        </svg>
      );
    case "star-filled":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <polygon points="8,1.5 10,5.6 14.5,6.2 11.2,9.4 12,13.9 8,11.8 4,13.9 4.8,9.4 1.5,6.2 6,5.6" />
        </svg>
      );
    case "duel":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M3 13L13 3M10 3h3v3M13 13L3 3M3 6V3h3" />
        </svg>
      );
    case "sun":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="2.7" />
          <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
        </svg>
      );
    case "crown":
    case "trophy":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M2 12L3.2 4.5 6.4 8 8 3.5 9.6 8 12.8 4.5 14 12z" />
          <path d="M2.5 13.8h11" />
        </svg>
      );
    case "flag":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M3.5 14.5v-13" />
          <polygon points="3.5,2 13,5 3.5,8.5" fill="currentColor" stroke="none" />
        </svg>
      );
    case "refresh":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.2v2.8h-2.8" />
        </svg>
      );
    case "sound-on":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="2.5,6 5.5,6 9,3 9,13 5.5,10 2.5,10" />
          <path d="M11.2 5.6a3.5 3.5 0 0 1 0 4.8M13 3.8a6 6 0 0 1 0 8.4" />
        </svg>
      );
    case "sound-off":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="2.5,6 5.5,6 9,3 9,13 5.5,10 2.5,10" />
          <path d="M11.2 6l3.3 4M14.5 6l-3.3 4" />
        </svg>
      );
    case "expand":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
        </svg>
      );
    case "compact":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M6 2.5V6H2.5M10 6h3.5V2.5M10 13.5V10h3.5M6 10H2.5v3.5" />
        </svg>
      );
    case "arrow-ur":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
          <path d="M4 12L12 4M6 4h6v6" />
        </svg>
      );
    case "play":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <polygon points="4,2.5 13.5,8 4,13.5" />
        </svg>
      );
    case "pause":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <rect x="3.5" y="3" width="3" height="10" />
          <rect x="9.5" y="3" width="3" height="10" />
        </svg>
      );
    case "left":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" className={className} aria-hidden="true">
          <path d="M10.5 3L5 8l5.5 5" />
        </svg>
      );
    case "right":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" className={className} aria-hidden="true">
          <path d="M5.5 3L11 8l-5.5 5" />
        </svg>
      );
    case "check":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" className={className} aria-hidden="true">
          <path d="M3 8.5l3.3 3.3L13 4.2" />
        </svg>
      );
    case "close":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" className={className} aria-hidden="true">
          <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
        </svg>
      );
    case "note":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M3 13l1-3.5L11.5 2l2.5 2.5L6.5 12z" />
        </svg>
      );
    case "bolt":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <polygon points="9,1.5 3.5,9 7.8,9 6.8,14.5 12.5,7 8.2,7" />
        </svg>
      );
    case "die":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <rect x="2.2" y="2.2" width="11.6" height="11.6" />
          <circle cx="5.5" cy="5.5" r="0.9" fill="currentColor" />
          <circle cx="10.5" cy="5.5" r="0.9" fill="currentColor" />
          <circle cx="8" cy="8" r="0.9" fill="currentColor" />
          <circle cx="5.5" cy="10.5" r="0.9" fill="currentColor" />
          <circle cx="10.5" cy="10.5" r="0.9" fill="currentColor" />
        </svg>
      );
    case "gem":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <polygon points="4.5,2.5 11.5,2.5 14,6 8,13.5 2,6" />
          <path d="M2 6h12M4.5 2.5L6 6l2 7.5L10 6l1.5-3.5" />
        </svg>
      );
    case "quest":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="3" y="2" width="10" height="12" />
          <path d="M5.5 5.5h5M5.5 8.5h5M5.5 11.5h3.2" />
          <circle cx="12" cy="12" r="2.2" fill="#070707" />
          <path d="M11 12l.7.7 1.5-1.5" />
        </svg>
      );
  }
}

/**
 * Crisp geometric SVG Suit pips (never substituted by Apple/Google Color Emoji).
 */
export function SuitSvg({
  suit,
  className = "w-3.5 h-3.5 inline-block shrink-0",
}: {
  suit: string;
  className?: string;
}) {
  if (suit === "H" || suit === "♥") {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
        <path d="M8 14s-5.5-3.6-5.5-7.4A3.1 3.1 0 0 1 8 4.4a3.1 3.1 0 0 1 5.5 2.2C13.5 10.4 8 14 8 14z" />
      </svg>
    );
  }
  if (suit === "D" || suit === "♦") {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
        <polygon points="8,1.5 13.5,8 8,14.5 2.5,8" />
      </svg>
    );
  }
  if (suit === "C" || suit === "♣") {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
        <circle cx="8" cy="4.4" r="2.7" />
        <circle cx="4.7" cy="8.7" r="2.6" />
        <circle cx="11.3" cy="8.7" r="2.6" />
        <polygon points="7.1,9 8.9,9 9.7,14.2 6.3,14.2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <path d="M8 1.5C8 1.5 2.6 6.4 2.6 9.5a2.8 2.8 0 0 0 4.6 2.1L6.3 14.3h3.4l-.9-2.7a2.8 2.8 0 0 0 4.6-2.1C13.4 6.4 8 1.5 8 1.5z" />
    </svg>
  );
}

/**
 * Custom crisp SVG Chess piece silhouettes replacing Unicode chess emojis across platforms.
 */
export function ChessPieceSvg({
  kind,
  className = "w-5 h-5 sm:w-7 sm:h-7",
}: {
  kind: "k" | "q" | "r" | "b" | "n" | "p";
  className?: string;
}) {
  switch (kind) {
    case "k":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <path d="M11 2h2v3h2.5v2H13v2.3l4.5 2.2-1.8 6.5H8.3L6.5 11.5 11 9.3V7H8.5V5H11zM6 19.5h12V22H6z" />
        </svg>
      );
    case "q":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <path d="M4 7l3.5 5L12 5l4.5 7L20 7l-2 11H6zM6 19.5h12V22H6z" />
          <circle cx="4" cy="5.5" r="1.3" />
          <circle cx="12" cy="3.8" r="1.4" />
          <circle cx="20" cy="5.5" r="1.3" />
        </svg>
      );
    case "r":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <path d="M6 4h2.5v2.5h2.2V4h2.6v2.5h2.2V4H18v5l-1.5 1.5V18h1.5v3.5H6V18h1.5v-7.5L6 9z" />
        </svg>
      );
    case "b":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <path d="M12 3l4.5 5.5-2 5.5 2 4H7.5l2-4-2-5.5zm-1.2 4.5l3 2.5M6 19.5h12V22H6z" />
        </svg>
      );
    case "n":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <path d="M16.5 18H7.5l1.8-5.2-3.3.5L8 7.5l3.5-3h3.2l2.3 3.2-1.8 4.2L17 15zM6 19.5h12V22H6z" />
        </svg>
      );
    case "p":
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" stroke="#080808" strokeWidth="1" className={className} aria-hidden="true">
          <circle cx="12" cy="7.5" r="3.4" />
          <path d="M8.5 18L10 11.5h4l1.5 6.5zM6.5 19.5h11V22h-11z" />
        </svg>
      );
  }
}

export type MetroIconKind =
  | "payday"
  | "lockup"
  | "plaza"
  | "warrant"
  | "transit"
  | "power"
  | "water"
  | "tax"
  | "wire"
  | "audit"
  | "house"
  | "tower";

/**
 * Custom architectural vector badges for Metro Business board tiles & center decks.
 */
export function MetroTileIcon({
  kind,
  className = "w-3 h-3 sm:w-3.5 sm:h-3.5 inline-block shrink-0",
}: {
  kind: MetroIconKind;
  className?: string;
}) {
  switch (kind) {
    case "payday":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
          <path d="M3 8h9M9 4l4 4-4 4" />
        </svg>
      );
    case "lockup":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="2.5" width="12" height="11" />
          <path d="M5.5 2.5v11M8 2.5v11M10.5 2.5v11" />
        </svg>
      );
    case "plaza":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="8,2 13.5,8 8,14 2.5,8" />
          <circle cx="8" cy="8" r="1.8" fill="currentColor" />
        </svg>
      );
    case "warrant":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M5.2 5.2l5.6 5.6" />
        </svg>
      );
    case "transit":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="3" y="2.5" width="10" height="9" />
          <path d="M3 7.5h10M4.5 11.5L3 14.2M11.5 11.5L13 14.2" />
          <circle cx="5.5" cy="9.5" r="0.9" fill="currentColor" />
          <circle cx="10.5" cy="9.5" r="0.9" fill="currentColor" />
        </svg>
      );
    case "power":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <polygon points="9,1.5 3.5,9 7.8,9 6.8,14.5 12.5,7 8.2,7" />
        </svg>
      );
    case "water":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M8 2C8 2 3.5 7.4 3.5 10.3a4.5 4.5 0 0 0 9 0C12.5 7.4 8 2 8 2z" />
        </svg>
      );
    case "tax":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M8 2.5v11M11 4.8H6.5a2 2 0 0 0 0 3.2h3a2 2 0 0 1 0 3.2H5" />
        </svg>
      );
    case "wire":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="3.5" width="12" height="9" />
          <path d="M2.5 4.2L8 8.8l5.5-4.6" />
        </svg>
      );
    case "audit":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M8 2v11.5M4.5 13.5h7M3 5h10M4.5 5l-2 4.2h4zM11.5 5l-2 4.2h4z" />
        </svg>
      );
    case "house":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <polygon points="8,2 14,7.2 14,14 2,14 2,7.2" />
        </svg>
      );
    case "tower":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <path d="M4 14V4.5h2V2h4v2.5h2V14H9.2v-3H6.8v3z" />
        </svg>
      );
  }
}

/**
 * Custom crisp SVG game-card emblem rendered in Launcher tiles, GameShell header, and RulesModal.
 */
export function GameGlyph({
  id,
  className = "w-3.5 h-3.5 inline-block shrink-0",
}: {
  id: GameId;
  className?: string;
}) {
  switch (id) {
    case "metro-business":
      return <MetroTileIcon kind="tower" className={className} />;
    case "snooker":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <polygon points="8,2 13.8,12 2.2,12" />
          <circle cx="8" cy="6.8" r="1" fill="currentColor" />
          <circle cx="6.2" cy="9.8" r="1" fill="currentColor" />
          <circle cx="9.8" cy="9.8" r="1" fill="currentColor" />
        </svg>
      );
    case "eight-ball":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <circle cx="8" cy="6.4" r="1.4" />
          <circle cx="8" cy="9.8" r="1.7" />
        </svg>
      );
    case "carrom":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="2" width="12" height="12" />
          <circle cx="8" cy="8" r="2.8" />
          <circle cx="8" cy="8" r="0.9" fill="currentColor" />
        </svg>
      );
    case "darts501":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <circle cx="8" cy="8" r="3" />
          <circle cx="8" cy="8" r="1" fill="currentColor" />
        </svg>
      );
    case "five-dice":
    case "liars-dice":
      return <UiIcon kind="die" className={className} />;
    case "chess":
      return <ChessPieceSvg kind="k" className={className} />;
    case "checkers":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <circle cx="8" cy="8" r="2.6" />
        </svg>
      );
    case "reversi":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 2.5A5.5 5.5 0 0 1 8 13.5z" fill="currentColor" stroke="none" />
        </svg>
      );
    case "ludo":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="2" width="5" height="5" />
          <rect x="9" y="2" width="5" height="5" />
          <rect x="2" y="9" width="5" height="5" />
          <rect x="9" y="9" width="5" height="5" />
        </svg>
      );
    case "snakes-ladders":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M4.5 14V2M11.5 14V2M4.5 5h7M4.5 8.5h7M4.5 12h7" />
        </svg>
      );
    case "connect4":
      return (
        <svg viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
          <circle cx="4" cy="12" r="1.5" />
          <circle cx="7" cy="9" r="1.5" />
          <circle cx="10" cy="6" r="1.5" />
          <circle cx="13" cy="3" r="1.5" />
        </svg>
      );
    case "tictactoe":
    case "ultimate-ttt":
      return <UiIcon kind="close" className={className} />;
    case "gomoku":
    case "mancala":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" />
        </svg>
      );
    case "blackjack":
      return <SuitSvg suit="H" className={className} />;
    case "rummy":
      return <SuitSvg suit="C" className={className} />;
    case "ace":
    case "callbreak":
      return <SuitSvg suit="S" className={className} />;
    case "bluff":
    case "uno":
      return <SuitSvg suit="D" className={className} />;
    case "texas-holdem":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.6" />
          <circle cx="8" cy="8" r="2.5" />
          <path d="M8 2.4v2M8 11.6v2M2.4 8h2M11.6 8h2" />
        </svg>
      );
    case "solitaire":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2.5" y="2.5" width="7" height="9.5" />
          <rect x="6.5" y="4" width="7" height="9.5" fill="currentColor" fillOpacity="0.18" />
        </svg>
      );
    case "bingo":
    case "sudoku":
    case "word-clusters":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="2" width="12" height="12" />
          <path d="M6 2v12M10 2v12M2 6h12M2 10h12" />
        </svg>
      );
    case "dots-boxes":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="4" cy="4" r="1.2" fill="currentColor" />
          <circle cx="12" cy="4" r="1.2" fill="currentColor" />
          <circle cx="4" cy="12" r="1.2" fill="currentColor" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" />
          <path d="M4 4h8v8H4z" />
        </svg>
      );
    case "sos":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M5 5.2H3.2v2.4H5v2.8H2.8M13.5 5.2h-1.8v2.4h1.8v2.8h-2" />
          <circle cx="8" cy="8" r="2" />
        </svg>
      );
    case "wordcrack":
    case "hangman":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <rect x="2" y="3" width="12" height="10" />
          <path d="M5 10.5L8 5l3 5.5M6.1 8.8h3.8" />
        </svg>
      );
    case "battleship":
    case "minesweeper":
      return <UiIcon kind="flag" className={className} />;
    case "striker-hockey":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <rect x="2" y="2.5" width="12" height="11" />
          <path d="M8 2.5v11" />
          <circle cx="8" cy="8" r="2.2" />
        </svg>
      );
    case "slice-arc":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M2.5 13.5C5 8.5 8.5 5 13.5 2.5" />
          <path d="M5.2 6.8a3.2 3.2 0 0 1 4.4-2.2" />
          <path d="M10.8 9.2a3.2 3.2 0 0 1-4.4 2.2" />
        </svg>
      );
    case "prism-cascade":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <polygon points="8,1.8 14,8 8,14.2 2,8" />
          <polygon points="8,4.8 11,8 8,11.2 5,8" fill="currentColor" stroke="none" />
          <path d="M8 1.8v3M8 11.2v3M2 8h3M11 8h3" />
        </svg>
      );
    case "switchline":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M6.2 2.5L2.5 13.5M9.8 2.5L13.5 13.5M8 2.5v11" />
          <path d="M4.2 9.5h7.6M5.2 6.2h5.6" />
        </svg>
      );
    case "curb-control":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.8" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <path d="M2.6 8h3.9M9.5 8h3.9M8 9.5v4.2" />
        </svg>
      );
    case "wingbeat":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="14,8 2.5,3 6,8 2.5,13" />
          <path d="M6 8h8" />
        </svg>
      );
    case "sentinel-maze":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2" y="2" width="12" height="12" />
          <path d="M2 8h4v-3h4v6H6" />
          <circle cx="11.2" cy="5.2" r="1" fill="currentColor" />
        </svg>
      );
    case "orb-cannon":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <circle cx="5.2" cy="5" r="2.2" />
          <circle cx="10.8" cy="5" r="2.2" />
          <circle cx="8" cy="9.6" r="2.2" />
          <path d="M8 11.8v2.5" />
        </svg>
      );
    case "ridge-torque":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M2 11.5L5.5 7.5l3.2 2 3.5-4.5L14 7.5" />
          <circle cx="5.2" cy="12" r="1.8" />
          <circle cx="11.2" cy="12" r="1.8" />
        </svg>
      );
    case "spring-vault":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <path d="M8 2.2v5.8M5.2 4.8L8 2.2l2.8 2.6" />
          <path d="M4.5 9.2h7l-6 2.2h6l-6 2.2h7" />
        </svg>
      );
    case "signal-cross":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M2 4.5h12M2 8h12M2 11.5h12" />
          <rect x="6.2" y="6.2" width="3.6" height="3.6" fill="currentColor" />
        </svg>
      );
    case "rotor-spike":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <circle cx="8" cy="7.2" r="3.4" />
          <path d="M8 1.5v2.3M8 10.6v3.9M2.3 7.2h2.3M11.4 7.2h2.3" />
        </svg>
      );
    case "spire-stack":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M3 12l5 2.3L13 12M4 9l4 1.8L12 9M5 6l3 1.4L11 6" />
          <path d="M5 4l3-1.6L11 4 8 5.6 5 4Z" fill="currentColor" />
        </svg>
      );
    case "ivory-pulse":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2.5" y="2.2" width="2.4" height="7" fill="currentColor" />
          <rect x="6.8" y="5" width="2.4" height="6.5" fill="currentColor" />
          <rect x="11.1" y="2.2" width="2.4" height="7" fill="currentColor" />
          <path d="M1.8 13h12.4" />
        </svg>
      );
    case "ion-drift":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M4 11l3-6 4 2.5-3 4.5-4-1Z" />
          <path d="M2.2 13.5l2-2M12.5 3.5l-1 4" />
        </svg>
      );
    case "siege-sling":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <path d="M4 14V8.5L2.2 4.5M4 8.5L6.2 4.5" />
          <path d="M2.2 4.5Q5 9 8.5 5.2" strokeDasharray="1.8 1.6" />
          <circle cx="11.8" cy="5" r="2.1" fill="currentColor" />
        </svg>
      );
    case "tether-cut":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <circle cx="8" cy="2.6" r="1.3" fill="currentColor" />
          <path d="M8 3.9v4.8" strokeDasharray="2 1.8" />
          <path d="M4 7.5l8 2" />
          <circle cx="8" cy="12.2" r="2.3" />
        </svg>
      );
    case "arena":
      return <UiIcon kind="duel" className={className} />;
    case "tetris":
    case "game2048":
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className} aria-hidden="true">
          <rect x="2.5" y="2.5" width="5" height="5" />
          <rect x="8.5" y="2.5" width="5" height="5" />
          <rect x="2.5" y="8.5" width="5" height="5" />
        </svg>
      );
    case "snake":
    case "breakout":
    case "starfighter":
    case "jumpman":
    case "twenty-q":
    default:
      return (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
          <polygon points="8,2 14,8 8,14 2,8" />
          <circle cx="8" cy="8" r="1.6" fill="currentColor" />
        </svg>
      );
  }
}
