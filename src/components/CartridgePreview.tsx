"use client";

import { useEffect, useRef, useState } from "react";
import type { GameId, GameMeta } from "@/lib/ai/types";
import {
  AsciiCanvasField,
  INK_GLOW,
  INK_LIT,
  INK_SCALE,
  INK_SHIMMER,
  hash2,
  pickRandomBurstShape,
  pickRandomFxPalette,
  type RGB,
} from "@/lib/ascii/cellEngine";
import { getPrefsSnapshot, resolveReducedMotion } from "@/lib/games/stats";

interface Props {
  game: GameMeta;
  hovered: boolean;
}

type PutFn = (c: number, r: number, ch: string, rgb: RGB, kind?: number, alpha?: number) => void;
type PreviewRenderer = (
  put: PutFn,
  cols: number,
  rows: number,
  t: number,
  rgb1: RGB,
  rgb2: RGB,
  field: AsciiCanvasField,
) => void;

const SCRAMBLE_RAMP = ".:-=+*#%@";

// -----------------------------------------------------------------------------
// Single shared central rAF ticker (~26fps) driving only in-viewport cartridges
// -----------------------------------------------------------------------------
type TickerCallback = (dt: number, timeSec: number) => void;
const activeSubscribers = new Set<TickerCallback>();
let sharedRafId = 0;
let sharedLastMs = 0;
let sharedLastRenderMs = 0;
let sharedTimeSec = 0;

function runSharedTick(nowMs: number) {
  sharedRafId = 0;
  if (activeSubscribers.size === 0) return;
  if (typeof document !== "undefined" && document.hidden) return;

  if (!sharedLastMs) {
    sharedLastMs = nowMs;
    sharedLastRenderMs = nowMs;
  }

  const elapsedRender = nowMs - sharedLastRenderMs;
  if (elapsedRender >= 38) {
    // ~26fps cadence keeps all visible cartridges smooth at minimal CPU/GPU cost
    const dt = Math.min(0.08, Math.max(0.016, (nowMs - sharedLastMs) / 1000));
    sharedLastMs = nowMs;
    sharedLastRenderMs = nowMs;
    sharedTimeSec += dt;
    activeSubscribers.forEach((cb) => cb(dt, sharedTimeSec));
  }

  if (activeSubscribers.size > 0) {
    sharedRafId = window.requestAnimationFrame(runSharedTick);
  }
}

function handleVisibilityResume() {
  if (typeof document !== "undefined" && !document.hidden && activeSubscribers.size > 0 && !sharedRafId) {
    sharedLastMs = performance.now();
    sharedLastRenderMs = sharedLastMs;
    sharedRafId = window.requestAnimationFrame(runSharedTick);
  }
}

let visibilityBound = false;

function subscribePreviewTicker(cb: TickerCallback): () => void {
  if (!visibilityBound && typeof document !== "undefined") {
    visibilityBound = true;
    document.addEventListener("visibilitychange", handleVisibilityResume);
  }
  activeSubscribers.add(cb);
  if (!sharedRafId && typeof window !== "undefined") {
    sharedLastMs = performance.now();
    sharedLastRenderMs = sharedLastMs;
    sharedRafId = window.requestAnimationFrame(runSharedTick);
  }
  return () => {
    activeSubscribers.delete(cb);
    if (activeSubscribers.size === 0 && sharedRafId && typeof window !== "undefined") {
      window.cancelAnimationFrame(sharedRafId);
      sharedRafId = 0;
    }
  };
}

function writeStr(
  put: PutFn,
  startCol: number,
  row: number,
  text: string,
  rgb: RGB,
  kind = INK_SCALE,
  alpha = 0.85,
) {
  for (let i = 0; i < text.length; i++) {
    put(startCol + i, row, text[i], rgb, kind, alpha);
  }
}

function lerpRgb(a: RGB, b: RGB, u: number): RGB {
  const t = Math.max(0, Math.min(1, u));
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

// Wraps putCell to inject Codegrid-inspired radial pointer repulsion + 55ms scramble
function createKineticPut(
  putCell: PutFn,
  field: AsciiCanvasField,
  t: number,
  boosted: boolean,
): PutFn {
  const ptrCol = field.pointerActive ? field.pointerX / field.cellW : -999;
  const ptrRow = field.pointerActive ? field.pointerY / field.cellH : -999;
  const radius = boosted ? 5.2 : 3.6;
  const scrambleStep = Math.floor(t / 0.055); // ~55ms scramble cadence

  return (c, r, ch, rgb, kind = INK_SCALE, alpha = 0.85) => {
    let outC = c;
    let outR = r;
    let outCh = ch;
    let outKind = kind;
    let outAlpha = alpha;

    if (field.pointerActive && ch !== " ") {
      const dx = c - ptrCol;
      const dy = r - ptrRow;
      const dist = Math.hypot(dx, dy);
      if (dist < radius && dist > 0.08) {
        const factor = (1 - dist / radius) ** 2;
        outC += (dx / dist) * factor * (boosted ? 2.1 : 1.35);
        outR += (dy / dist) * factor * (boosted ? 1.2 : 0.8);
        if (factor > 0.24) {
          const idx = Math.floor(hash2(Math.round(c), Math.round(r), scrambleStep) * SCRAMBLE_RAMP.length);
          outCh = SCRAMBLE_RAMP[idx];
          outKind = INK_LIT;
          outAlpha = Math.min(1, alpha + 0.22);
        }
      }
    }

    putCell(outC, outR, outCh, rgb, outKind, outAlpha);
  };
}

function drawSubtleMatrixFloor(
  put: PutFn,
  cols: number,
  rows: number,
  t: number,
  rgb1: RGB,
  rgb2: RGB,
) {
  const step = Math.floor(t / 0.14);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c += 2) {
      const h = hash2(c, r, step);
      if (h > 0.86) {
        const wave = 0.5 + 0.5 * Math.sin(c * 0.22 - t * 2.1 + r * 0.45);
        const rgb = lerpRgb(rgb1, rgb2, wave);
        put(c, r, h > 0.94 ? "·" : ".", rgb, INK_SCALE, 0.14 + wave * 0.08);
      }
    }
  }
}

// =============================================================================
// 32 BESPOKE ANIMATED MINI-SCENES (each 7 rows tall, centered dynamically)
// =============================================================================
const PREVIEW_RENDERERS: Record<GameId, PreviewRenderer> = {
  chess: (put, cols, rows, t, rgb1, rgb2) => {
    const bw = 16;
    const ox = Math.floor((cols - bw) / 2);
    for (let r = 1; r <= rows - 2; r++) {
      for (let x = 0; x < bw; x += 2) {
        const dark = ((Math.floor(x / 2) + r) & 1) === 0;
        put(ox + x, r, dark ? "▓" : "░", rgb1, INK_SCALE, dark ? 0.18 : 0.08);
        put(ox + x + 1, r, dark ? "▓" : "░", rgb1, INK_SCALE, dark ? 0.14 : 0.06);
      }
    }
    const knightStops: [number, number][] = [
      [ox + 2, 5],
      [ox + 6, 3],
      [ox + 10, 4],
      [ox + 12, 2],
    ];
    const seg = t * 1.15;
    const i0 = Math.floor(seg) % knightStops.length;
    const i1 = (i0 + 1) % knightStops.length;
    const u = seg - Math.floor(seg);
    const arc = Math.sin(u * Math.PI);
    const kx = knightStops[i0][0] + (knightStops[i1][0] - knightStops[i0][0]) * u;
    const ky = knightStops[i0][1] + (knightStops[i1][1] - knightStops[i0][1]) * u - arc * 1.1;
    put(knightStops[i0][0], knightStops[i0][1], "·", rgb2, INK_SHIMMER, 0.45);
    put(ox + 14, 1, "Q", rgb2, INK_GLOW, 0.88);
    put(ox + 1, 1, "R", rgb2, INK_SCALE, 0.65);
    put(ox + 4, 5, "P", rgb1, INK_SCALE, 0.72);
    put(kx, ky, "N", [255, 245, 225], INK_LIT, 1);
  },

  checkers: (put, cols, rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 16) / 2);
    for (let r = 1; r <= rows - 2; r++) {
      for (let x = 0; x < 16; x += 2) {
        const dark = ((Math.floor(x / 2) + r) & 1) === 1;
        put(ox + x, r, dark ? "▒" : " ", rgb1, INK_SCALE, dark ? 0.18 : 0);
      }
    }
    const phase = (t * 0.75) % 2;
    const u = Math.min(1, phase);
    const jx = ox + 3 + u * 8;
    const jy = 5 - u * 4 - Math.sin(u * Math.PI) * 1.1;
    if (u < 0.45) {
      put(ox + 7, 3, "o", rgb2, INK_GLOW, 0.9);
    } else if (phase < 0.56) {
      field.spawnBurst(ox + 7, 3, rgb2, 6, "*+·");
    }
    put(ox + 13, 1, "o", rgb2, INK_SCALE, 0.75);
    put(ox + 2, 5, "@", rgb1, INK_SCALE, 0.8);
    put(jx, jy, "K", [255, 245, 210], INK_LIT, 1);
  },

  reversi: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 14) / 2);
    writeStr(put, ox, 0, "┌────────────┐", rgb1, INK_SCALE, 0.45);
    writeStr(put, ox, 6, "└────────────┘", rgb1, INK_SCALE, 0.45);
    const wave = (t * 1.4) % 5;
    for (let r = 1; r <= 5; r++) {
      put(ox, r, "│", rgb1, INK_SCALE, 0.4);
      put(ox + 13, r, "│", rgb1, INK_SCALE, 0.4);
      for (let c = 0; c < 5; c++) {
        const diag = (r - 1 + c) * 0.55;
        const flip = Math.max(-1, Math.min(1, Math.sin(t * 2.2 - diag)));
        const midFlip = Math.abs(flip) < 0.28;
        const ch = midFlip ? "◈" : flip > 0 ? "●" : "○";
        const isDarkSide = c + r === Math.floor(wave) + 2;
        const rgb = midFlip ? [255, 245, 215] as RGB : flip > 0 ? rgb1 : rgb2;
        put(ox + 2 + c * 2, r, ch, rgb, isDarkSide || midFlip ? INK_LIT : INK_GLOW, 0.9);
      }
    }
  },

  gomoku: (put, cols, rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 18) / 2);
    for (let r = 1; r <= rows - 2; r++) {
      for (let x = 0; x < 18; x += 2) {
        put(ox + x, r, "┼", rgb1, INK_SCALE, 0.22);
      }
    }
    const count = Math.floor((t * 2.4) % 7);
    const stones: [number, number, boolean][] = [
      [ox + 4, 4, true],
      [ox + 6, 4, false],
      [ox + 6, 3, true],
      [ox + 10, 2, false],
      [ox + 8, 2, true],
      [ox + 10, 1, true],
    ];
    stones.forEach(([sx, sy, isP1], i) => {
      if (i <= count) {
        const winLine = count >= 5 && isP1;
        put(
          sx,
          sy,
          winLine ? "*" : isP1 ? "●" : "○",
          winLine ? [255, 245, 195] : isP1 ? rgb1 : rgb2,
          winLine ? INK_LIT : INK_GLOW,
          0.95,
        );
      }
    });
  },

  mancala: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 24) / 2);
    writeStr(put, ox, 1, "╭──╮╭─┬─┬─┬─┬─┬─╮╭──╮", rgb1, INK_SCALE, 0.55);
    writeStr(put, ox, 3, "│::│├─┼─┼─┼─┼─┼─┤│::│", rgb1, INK_SCALE, 0.55);
    writeStr(put, ox, 5, "╰──╯╰─┴─┴─┴─┴─┴─╯╰──╯", rgb1, INK_SCALE, 0.55);
    const activePit = Math.floor(t * 4) % 12;
    for (let i = 0; i < 6; i++) {
      const topLit = activePit === 11 - i;
      const botLit = activePit === i;
      put(ox + 5 + i * 2, 2, topLit ? "◉" : "o", topLit ? [255, 240, 200] : rgb2, topLit ? INK_LIT : INK_GLOW, 0.9);
      put(ox + 5 + i * 2, 4, botLit ? "◉" : "o", botLit ? [255, 240, 200] : rgb1, botLit ? INK_LIT : INK_GLOW, 0.9);
    }
    const storePulse = Math.sin(t * 4) > 0;
    put(ox + 1, 2, storePulse ? "✦" : ":", rgb2, INK_GLOW, 0.9);
    put(ox + 21, 4, !storePulse ? "✦" : ":", rgb1, INK_GLOW, 0.9);
  },

  ludo: (put, cols, rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const cy = Math.floor(rows / 2);
    writeStr(put, cx - 8, 1, "[■]  ·│·│·  [■]", rgb1, INK_SCALE, 0.5);
    writeStr(put, cx - 8, 2, "─── ┏━━━┓ ───", rgb1, INK_SCALE, 0.45);
    writeStr(put, cx - 8, 3, "·─· ┃ * ┃ ·─·", rgb2, INK_GLOW, 0.85);
    writeStr(put, cx - 8, 4, "─── ┗━━━┛ ───", rgb1, INK_SCALE, 0.45);
    writeStr(put, cx - 8, 5, "[■]  ·│·│·  [■]", rgb2, INK_SCALE, 0.5);
    const orbit: [number, number][] = [
      [cx - 6, 3],
      [cx - 4, 2],
      [cx - 1, 1],
      [cx + 1, 1],
      [cx + 4, 2],
      [cx + 6, 3],
      [cx + 4, 4],
      [cx + 1, 5],
      [cx - 1, 5],
      [cx - 4, 4],
    ];
    const p1 = orbit[Math.floor(t * 4.5) % orbit.length];
    const p2 = orbit[(Math.floor(t * 4.5) + 5) % orbit.length];
    put(p1[0], p1[1], "▲", [255, 245, 205], INK_LIT, 1);
    put(p2[0], p2[1], "◆", rgb2, INK_LIT, 0.98);
    const dieFaces = ["1", "2", "3", "4", "5", "6"];
    put(cx + 10, cy, dieFaces[Math.floor(t * 2.5) % 6], [255, 245, 220], INK_LIT, 0.92);
  },

  "snakes-ladders": (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 22) / 2);
    writeStr(put, ox, 1, "[98][99][100*]  ╠═╣", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 2, "  ~≈≈S>    ╠═╣    ~≈", rgb2, INK_GLOW, 0.82);
    writeStr(put, ox, 3, "[55]   ╠═╣   ~≈S>", rgb1, INK_SCALE, 0.55);
    writeStr(put, ox, 4, "   ╠═╣    [24] [25]", rgb1, INK_SCALE, 0.55);
    writeStr(put, ox, 5, "[01][02][03]  ~≈S>", rgb2, INK_SCALE, 0.65);
    const climbing = (t * 0.7) % 2 < 1;
    const u = (t * 0.7) % 1;
    if (climbing) {
      put(ox + 17 - u * 4, 5 - u * 4, "◈", [255, 245, 200], INK_LIT, 1);
    } else {
      put(ox + 4 + Math.sin(u * Math.PI * 2) * 1.4, 2 + u * 3, "◈", rgb2, INK_LIT, 1);
    }
  },

  uno: (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const labels = ["+4", "⟲", "7", "⊘", "+2"];
    const lbl = labels[Math.floor(t * 1.1) % labels.length];
    const flipColor = Math.floor(t * 1.1) % 2 === 0;
    const activeRgb = flipColor ? rgb1 : rgb2;
    const cardSlide = Math.sin(t * 2.8) * 1.5;
    writeStr(put, cx - 10, 1, "╭───╮", rgb1, INK_SCALE, 0.55);
    writeStr(put, cx - 10, 2, "│▒U▒│", rgb1, INK_SCALE, 0.55);
    writeStr(put, cx - 10, 3, "╰───╯", rgb1, INK_SCALE, 0.55);
    writeStr(put, cx - 2, 1, "╭────╮", activeRgb, INK_GLOW, 0.95);
    writeStr(put, cx - 2, 2, `│ ${lbl.padEnd(2, " ")} │`, [255, 248, 225], INK_LIT, 1);
    writeStr(put, cx - 2, 3, "│ ◉  │", activeRgb, INK_GLOW, 0.92);
    writeStr(put, cx - 2, 4, "╰────╯", activeRgb, INK_GLOW, 0.95);
    writeStr(put, cx + 6 + cardSlide, 2, "╭───╮", rgb2, INK_SCALE, 0.72);
    writeStr(put, cx + 6 + cardSlide, 3, "│ 9 │", rgb2, INK_SHIMMER, 0.85);
    writeStr(put, cx + 6 + cardSlide, 4, "╰───╯", rgb2, INK_SCALE, 0.72);
  },

  rummy: (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const snap = Math.max(0, Math.sin(t * 2.2) * 2.2);
    writeStr(put, cx - 12, 1, "[AS] [2S] [3S]", rgb1, INK_GLOW, 0.9);
    writeStr(put, cx - 11, 2, "══ MELD RUN ══", [255, 240, 195], INK_SHIMMER, 0.78);
    writeStr(put, cx - 8 - snap, 4, "[7H]", rgb2, INK_LIT, 0.95);
    writeStr(put, cx - 2, 4, "[7D]", rgb2, INK_LIT, 0.95);
    writeStr(put, cx + 4 + snap, 4, "[7C]", rgb2, INK_LIT, 0.95);
    put(cx, 5, Math.sin(t * 3) > 0.5 ? "+" : "·", rgb1, INK_LIT, 0.85);
  },

  ace: (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const clashing = Math.sin(t * 3.1) > 0.65;
    writeStr(put, cx - 10, 1, "╭───╮", rgb1, INK_GLOW, 0.92);
    writeStr(put, cx - 10, 2, "│AS │", [255, 248, 225], INK_LIT, 1);
    writeStr(put, cx - 10, 3, "│ S │", rgb1, INK_GLOW, 0.9);
    writeStr(put, cx - 10, 4, "╰───╯", rgb1, INK_GLOW, 0.92);
    put(cx, 2, clashing ? "+" : "X", [255, 240, 170], INK_LIT, 1);
    put(cx, 3, clashing ? "*" : " ", rgb2, INK_LIT, 0.9);
    writeStr(put, cx + 5, 1, "╭───╮", rgb2, INK_GLOW, 0.92);
    writeStr(put, cx + 5, 2, "│AH │", [255, 235, 235], INK_LIT, 1);
    writeStr(put, cx + 5, 3, "│ H │", rgb2, INK_GLOW, 0.9);
    writeStr(put, cx + 5, 4, "╰───╯", rgb2, INK_GLOW, 0.92);
    const suits = ["S", "H", "D", "C"];
    for (let i = 0; i < 4; i++) {
      const sy = ((Math.floor(t * 3.5) + i * 2) % 5) + 1;
      put(cx - 14 + i * 9, sy, suits[i], i % 2 === 0 ? rgb1 : rgb2, INK_SCALE, 0.35);
    }
  },

  bluff: (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const reveal = Math.floor(t * 0.9) % 2 === 1;
    if (reveal) {
      writeStr(put, cx - 10, 1, "[JC] [KS] [2D]", rgb2, INK_LIT, 0.95);
      writeStr(put, cx - 6, 3, "(!) BLUFF CALLED", [255, 235, 185], INK_LIT, 1);
      writeStr(put, cx - 5, 5, "PILE EXPOSED", rgb2, INK_SHIMMER, 0.85);
    } else {
      writeStr(put, cx - 10, 1, "[?] [?] [?] [?]", rgb1, INK_GLOW, 0.9);
      const scanX = cx - 9 + Math.floor(((t * 7) % 18));
      put(scanX, 3, "◉", [255, 245, 210], INK_LIT, 1);
      writeStr(put, cx - 7, 5, "CLAIM: 4x KINGS", rgb1, INK_SCALE, 0.72);
    }
  },

  blackjack: (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    writeStr(put, cx - 10, 1, "DLR: [KS][?]", rgb2, INK_SCALE, 0.75);
    const hitStage = Math.floor(t * 1.1) % 3;
    if (hitStage === 0) {
      writeStr(put, cx - 10, 3, "YOU: [AH][9D]", rgb1, INK_GLOW, 0.9);
      writeStr(put, cx - 5, 5, "[HIT] [STAND]", rgb1, INK_SHIMMER, 0.72);
    } else {
      writeStr(put, cx - 11, 3, "YOU: [AH][JD] = 21*", [255, 245, 200], INK_LIT, 1);
      writeStr(put, cx - 6, 5, "◎ BLACKJACK! ◎", rgb2, INK_LIT, 0.95);
    }
  },

  "liars-dice": (put, cols, _rows, t, rgb1, rgb2) => {
    const cx = Math.floor(cols / 2);
    const faces = ["1", "2", "3", "4", "5", "6"];
    const rolling = (t * 0.9) % 2 < 0.75;
    for (let i = 0; i < 4; i++) {
      const idx = rolling
        ? Math.floor((t * 14 + i * 2) % 6)
        : (i * 2 + Math.floor(t * 0.45)) % 6;
      const bounce = rolling ? Math.sin(t * 22 + i) * 0.7 : 0;
      put(cx - 8 + i * 5, 2 + bounce, "[", rgb1, INK_SCALE, 0.7);
      put(cx - 7 + i * 5, 2 + bounce, faces[idx], [255, 245, 215], INK_LIT, 1);
      put(cx - 6 + i * 5, 2 + bounce, "]", rgb1, INK_SCALE, 0.7);
    }
    writeStr(put, cx - 7, 5, rolling ? "~ SHAKING CUP ~" : "BID: 5 x [5]  ?", rgb2, INK_GLOW, 0.9);
  },

  bingo: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 15) / 2);
    writeStr(put, ox, 0, " B  I  N  G  O", rgb2, INK_LIT, 0.95);
    const step = Math.floor(t * 2.2) % 6;
    for (let r = 1; r <= 5; r++) {
      for (let c = 0; c < 5; c++) {
        const hit = r - 1 === c && c <= step;
        const ch = hit ? "*" : r === 3 && c === 2 ? "◈" : "·";
        put(ox + 1 + c * 3, r, ch, hit ? [255, 245, 195] : rgb1, hit ? INK_LIT : INK_SCALE, hit ? 1 : 0.45);
      }
    }
    const balls = ["B-12", "I-24", "N-41", "G-56", "O-72", "BINGO"];
    writeStr(put, ox + 17, 3, `(${balls[step]})`, rgb2, INK_LIT, 0.9);
  },

  "dots-boxes": (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 13) / 2);
    const step = Math.floor(t * 2.2) % 8;
    for (let r = 1; r <= 5; r += 2) {
      for (let c = 0; c < 4; c++) {
        put(ox + c * 4, r, "•", rgb1, INK_LIT, 0.9);
        if (c < 3 && (step >= c + r || step > 5)) {
          writeStr(put, ox + c * 4 + 1, r, "───", c % 2 === 0 ? rgb1 : rgb2, INK_GLOW, 0.8);
        }
      }
    }
    if (step >= 3) {
      put(ox, 2, "│", rgb1, INK_GLOW, 0.8);
      put(ox + 4, 2, "│", rgb1, INK_GLOW, 0.8);
      put(ox + 2, 2, "A", [255, 245, 200], INK_LIT, 1);
    }
    if (step >= 6) {
      put(ox + 8, 4, "│", rgb2, INK_GLOW, 0.8);
      put(ox + 12, 4, "│", rgb2, INK_GLOW, 0.8);
      put(ox + 10, 4, "B", rgb2, INK_LIT, 1);
    }
  },

  sos: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 14) / 2);
    const phase = Math.floor(t * 1.8) % 4;
    writeStr(put, ox, 1, "S │ O │ S │ O", rgb1, INK_GLOW, 0.88);
    writeStr(put, ox, 2, "──┼───┼───┼──", rgb1, INK_SCALE, 0.38);
    writeStr(put, ox, 3, "O │ S │ O │ S", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 4, "──┼───┼───┼──", rgb1, INK_SCALE, 0.38);
    writeStr(put, ox, 5, "S │ O │ S │ ·", rgb1, INK_SCALE, 0.7);
    if (phase >= 1) writeStr(put, ox, 1, "S─═─O─═─S", [255, 245, 195], INK_LIT, 1);
    if (phase >= 2) {
      put(ox + 4, 3, "*", rgb2, INK_LIT, 0.98);
      put(ox + 8, 5, "*", rgb2, INK_LIT, 0.98);
    }
  },

  hangman: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 20) / 2);
    const stage = Math.floor(t * 1.5) % 6;
    writeStr(put, ox, 1, "┌───┐", rgb1, INK_SCALE, 0.82);
    writeStr(put, ox, 2, stage >= 1 ? "│   ○" : "│    ", rgb2, INK_GLOW, 0.9);
    writeStr(put, ox, 3, stage >= 3 ? "│  /|\\" : stage >= 2 ? "│   |" : "│    ", rgb2, INK_GLOW, 0.9);
    writeStr(put, ox, 4, stage >= 4 ? "│  / \\" : "│    ", rgb2, INK_GLOW, 0.9);
    writeStr(put, ox, 5, "┴──────", rgb1, INK_SCALE, 0.82);
    const word = ["I", "N", "K", "W", "E", "L", "L"];
    for (let i = 0; i < word.length; i++) {
      const shown = i <= stage + 1;
      put(ox + 9 + i * 2, 3, shown ? word[i] : "_", shown ? [255, 245, 210] : rgb1, shown ? INK_LIT : INK_SCALE, 0.95);
    }
  },

  wordcrack: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 15) / 2);
    const rowWords = ["S T A R E", "C L O U D", "B R I C K", "I N K W L"];
    const activeRows = Math.floor(t * 1.35) % 5;
    for (let r = 0; r < 4; r++) {
      const y = r + 1;
      if (r > activeRows) {
        writeStr(put, ox, y, "[ ][ ][ ][ ][ ]", rgb1, INK_SCALE, 0.28);
      } else {
        const w = rowWords[r].split(" ");
        for (let c = 0; c < 5; c++) {
          const hit = r === 3 || (r === 2 && c === 4);
          const near = !hit && (c === 1 || r === 1);
          const rgb = hit ? [134, 239, 172] as RGB : near ? rgb2 : rgb1;
          writeStr(put, ox + c * 3, y, `[${w[c]}]`, rgb, hit ? INK_LIT : near ? INK_GLOW : INK_SCALE, hit ? 1 : 0.85);
        }
      }
    }
  },

  tictactoe: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 11) / 2);
    const cells = ["X", " ", "O", " ", "X", " ", "O", " ", "X"];
    const shown = Math.floor(t * 1.7) % 7;
    const grid = [
      `${shown >= 1 ? cells[0] : " "} │ ${shown >= 2 ? cells[2] : " "} │  `,
      "──┼───┼──",
      `  │ ${shown >= 3 ? "X" : " "} │ ${shown >= 4 ? "O" : " "}`,
      "──┼───┼──",
      `  │   │ ${shown >= 5 ? "X" : " "}`,
    ];
    grid.forEach((line, i) => {
      for (let x = 0; x < line.length; x++) {
        const ch = line[x];
        const rgb = ch === "X" ? rgb1 : ch === "O" ? rgb2 : rgb1;
        put(ox + x, i + 1, ch, rgb, ch === "X" || ch === "O" ? INK_LIT : INK_SCALE, ch === "X" || ch === "O" ? 0.98 : 0.4);
      }
    });
    if (shown >= 5) {
      put(ox, 1, "✕", [255, 245, 200], INK_LIT, 1);
      put(ox + 4, 3, "✕", [255, 245, 200], INK_LIT, 1);
      put(ox + 8, 5, "✕", [255, 245, 200], INK_LIT, 1);
    }
  },

  connect4: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 15) / 2);
    for (let r = 1; r <= 5; r++) {
      writeStr(put, ox, r, "│· · · · · · ·│", rgb1, INK_SCALE, 0.35);
    }
    writeStr(put, ox, 6, "╰─────────────╯", rgb1, INK_SCALE, 0.55);
    const dropU = (t * 1.6) % 1;
    const dropY = 1 + dropU * 2;
    put(ox + 7, dropY, "●", [255, 245, 195], INK_LIT, 1);
    put(ox + 3, 5, "●", rgb1, INK_GLOW, 0.95);
    put(ox + 5, 5, "○", rgb2, INK_GLOW, 0.95);
    put(ox + 7, 5, "●", rgb1, INK_GLOW, 0.95);
    put(ox + 7, 4, "●", rgb1, INK_GLOW, 0.95);
    put(ox + 9, 5, "○", rgb2, INK_GLOW, 0.95);
    put(ox + 9, 4, "○", rgb2, INK_GLOW, 0.95);
  },

  "ultimate-ttt": (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 17) / 2);
    writeStr(put, ox, 1, "x o │ · x │ o ·", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "────╬─────╬────", rgb1, INK_SCALE, 0.5);
    writeStr(put, ox, 3, " ·  │ [X] │ · o", rgb2, INK_GLOW, 0.85);
    writeStr(put, ox, 4, "────╬─────╬────", rgb1, INK_SCALE, 0.5);
    writeStr(put, ox, 5, "o x │ x · │  O ", rgb2, INK_SCALE, 0.72);
    const sector = Math.floor(t * 2) % 3;
    const hlX = ox + sector * 6 + 1;
    const pulse = Math.sin(t * 6) > 0;
    put(hlX, 1 + sector * 2, pulse ? "◈" : "✕", [255, 245, 200], INK_LIT, 1);
  },

  battleship: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const cx = Math.floor(cols / 2) - 5;
    const cy = 3;
    const angle = t * 2.5;
    for (let r = 0; r < 7; r++) {
      for (let c = cx - 6; c <= cx + 6; c++) {
        const dx = (c - cx) * 0.55;
        const dy = r - cy;
        const dist = Math.hypot(dx, dy);
        if (Math.abs(dist - 2.9) < 0.45) {
          put(c, r, "·", rgb1, INK_SCALE, 0.42);
        }
        if (dist <= 3.1) {
          const theta = Math.atan2(dy, dx);
          const diff = Math.abs(((theta - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff < 0.25) {
            put(c, r, "/", rgb1, INK_LIT, 0.9);
          }
        }
      }
    }
    const hitFlash = Math.sin(t * 4.5) > 0.7;
    if (hitFlash) field.spawnBurst(cx + 9, 2, rgb2, 4, "*✸·");
    writeStr(put, cx + 6, 2, "<=█=>", hitFlash ? [255, 220, 175] : rgb2, hitFlash ? INK_LIT : INK_GLOW, 0.95);
    writeStr(put, cx + 7, 4, hitFlash ? "[HIT!]" : "~~~≈~~", rgb2, INK_SHIMMER, 0.85);
  },

  minesweeper: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 16) / 2);
    const wave = Math.floor(t * 2.4) % 7;
    const board = [
      ["1", "F", "2", "1", "·", "·", "·", "1"],
      ["1", "2", "2", "1", "1", "1", "·", "2"],
      ["·", "·", "·", "1", "F", "1", "·", "F"],
      ["·", "1", "1", "2", "1", "1", "1", "2"],
      ["·", "1", "*", "1", "·", "·", "·", "1"],
    ];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 8; c++) {
        const revealed = c <= wave + 1;
        const ch = revealed ? board[r][c] : "■";
        const isFlag = ch === "F";
        const isMine = ch === "*";
        const rgb = isMine ? [248, 113, 113] as RGB : isFlag ? rgb2 : rgb1;
        put(ox + c * 2, r + 1, ch, rgb, isFlag || isMine ? INK_LIT : revealed ? INK_SHIMMER : INK_SCALE, revealed ? 0.92 : 0.42);
      }
    }
  },

  arena: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const cx = Math.floor(cols / 2);
    const p1y = 2 + Math.round(Math.sin(t * 2.4));
    const p2y = 4 - Math.round(Math.cos(t * 2.1));
    writeStr(put, 2, p1y, "◀◈▶", rgb1, INK_LIT, 1);
    writeStr(put, cols - 6, p2y, "◀◇▶", rgb2, INK_LIT, 1);
    const bx = 6 + ((t * 14) % Math.max(8, cols - 12));
    writeStr(put, bx, p1y, "──▶", [255, 245, 200], INK_LIT, 1);
    const bx2 = cols - 7 - ((t * 13) % Math.max(8, cols - 12));
    writeStr(put, bx2, p2y, "◀──", rgb2, INK_LIT, 1);
    if (Math.abs(bx - bx2) < 2) {
      field.spawnBurst(cx, 3, [255, 230, 175], 5, "✸*+");
      put(cx, 3, "✸", [255, 245, 210], INK_LIT, 1);
    }
  },

  starfighter: (put, cols, rows, t, rgb1, rgb2, field) => {
    for (let i = 0; i < 12; i++) {
      const sy = 1 + (i % (rows - 2));
      const sx = cols - ((Math.floor(t * (5 + (i % 4)) + i * 7)) % Math.max(8, cols - 1));
      put(sx, sy, i % 3 === 0 ? "✦" : "·", rgb1, INK_SCALE, 0.32);
    }
    const shipY = 3 + Math.round(Math.sin(t * 2.7) * 1.4);
    writeStr(put, 2, shipY, "<=◈>", [255, 248, 225], INK_LIT, 1);
    field.depositTrail(2, shipY, 0.28, rgb1);
    const laserX = 7 + ((t * 19) % Math.max(10, cols - 12));
    writeStr(put, laserX, shipY, "═══", rgb1, INK_LIT, 0.98);
    const enemyX = cols - 7;
    const enemyY = 3 + Math.round(Math.cos(t * 2.1));
    writeStr(put, enemyX, enemyY, "<✕>", rgb2, INK_GLOW, 0.95);
    if (Math.abs(laserX - enemyX) < 3 && shipY === enemyY) {
      field.spawnBurst(enemyX, enemyY, rgb2, 6, "*+✸");
    }
  },

  jumpman: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 22) / 2);
    writeStr(put, ox, 2, "═══════  ╠═╣  ══════", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 5, "══════════════════════", rgb1, INK_SCALE, 0.72);
    const jumpCycle = (t * 1.65) % 2;
    const hx = ox + 2 + ((t * 5.2) % 16);
    const hy = jumpCycle < 1 ? 4 - Math.sin(jumpCycle * Math.PI) * 2.2 : 4;
    put(ox + 9, 1, Math.sin(t * 6) > 0 ? "◎" : "○", [255, 225, 110], INK_LIT, 1);
    put(ox + 15, 1, Math.sin(t * 6 + 1) > 0 ? "◎" : "○", [255, 225, 110], INK_LIT, 1);
    const barrelX = ox + 20 - ((t * 6.5) % 18);
    put(barrelX, 4, "●", rgb2, INK_GLOW, 0.95);
    put(hx, hy, "@", [255, 248, 225], INK_LIT, 1);
  },

  snake: (put, cols, rows, t, rgb1, rgb2, field) => {
    const ox = 2;
    const span = Math.max(10, cols - 6);
    const speed = t * 4.2;
    for (let seg = 7; seg >= 0; seg--) {
      const p = speed - seg * 0.42;
      const sx = ox + ((p * 1.8) % span);
      const sy = Math.floor(rows / 2) + Math.sin(p * 0.85) * 1.9;
      const isHead = seg === 0;
      if (isHead) field.depositTrail(sx, sy, 0.25, rgb1);
      put(
        sx,
        sy,
        isHead ? "◎" : seg === 7 ? "·" : "▓",
        isHead ? [255, 245, 200] : rgb1,
        isHead ? INK_LIT : INK_GLOW,
        isHead ? 1 : 0.85 - seg * 0.06,
      );
    }
    const ax = ox + Math.floor(span * 0.78);
    const ay = 2 + (Math.floor(t * 0.5) % 3);
    put(ax, ay, Math.sin(t * 5) > 0 ? "❦" : "◉", rgb2, INK_LIT, 1);
  },

  tetris: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 16) / 2);
    for (let r = 0; r < 6; r++) {
      put(ox, r, "║", rgb1, INK_SCALE, 0.55);
      put(ox + 15, r, "║", rgb1, INK_SCALE, 0.55);
    }
    writeStr(put, ox, 6, "╚══════════════╝", rgb1, INK_SCALE, 0.55);
    const clearFlash = (t * 1.2) % 3 > 2.4;
    writeStr(put, ox + 1, 5, clearFlash ? "██████████████" : "████▒▒▓▓██████", clearFlash ? [255, 248, 215] : rgb2, clearFlash ? INK_LIT : INK_GLOW, 0.92);
    const dropY = Math.floor((t * 3.1) % 4);
    const shapeX = ox + 5;
    writeStr(put, shapeX, dropY, "  ██", rgb1, INK_LIT, 1);
    writeStr(put, shapeX, dropY + 1, "██████", rgb1, INK_LIT, 1);
  },

  breakout: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = 2;
    const w = Math.max(12, cols - 4);
    const hitCol = Math.floor((Math.sin(t * 2.1) * 0.5 + 0.5) * (w - 4));
    for (let c = 0; c < w - 2; c += 3) {
      const broken = Math.abs(c - hitCol) < 2 && Math.sin(t * 3) > 0.3;
      if (!broken) {
        writeStr(put, ox + c, 1, "▓▓", (c / 3) % 2 === 0 ? rgb1 : rgb2, INK_GLOW, 0.9);
      }
    }
    const bx = ox + Math.floor((Math.sin(t * 2.4) * 0.5 + 0.5) * (w - 3));
    const by = 2 + Math.abs(Math.sin(t * 3.2)) * 3.1;
    field.depositTrail(bx, by, 0.35, rgb2);
    put(bx, by, "◉", [255, 248, 210], INK_LIT, 1);
    const paddleX = Math.max(ox, Math.min(cols - 8, Math.round(bx - 3)));
    writeStr(put, paddleX, 6, "═══════", rgb1, INK_LIT, 0.96);
  },

  game2048: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 20) / 2);
    const phase = Math.floor(t * 1.3) % 3;
    writeStr(put, ox, 1, "[  2 ][  4 ][ 16 ]", rgb1, INK_SCALE, 0.75);
    if (phase === 0) {
      writeStr(put, ox, 3, "[ 512][ 512][  8 ]", rgb2, INK_GLOW, 0.92);
    } else if (phase === 1) {
      writeStr(put, ox, 3, " ->[1024*][  8 ]  ", [255, 242, 180], INK_LIT, 1);
    } else {
      writeStr(put, ox, 3, "[1024][  8 ][ 32 ]", rgb2, INK_LIT, 0.96);
    }
    writeStr(put, ox, 5, "[  4 ][ 64 ][ 128]", rgb1, INK_SCALE, 0.75);
  },

  sudoku: (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 19) / 2);
    const solveX = Math.floor(t * 2.2) % 6;
    writeStr(put, ox, 1, "┌─────┬─────┬─────┐", rgb1, INK_SCALE, 0.45);
    writeStr(put, ox, 2, "│9 1 7│4 · 2│8 6 3│", rgb1, INK_SCALE, 0.85);
    writeStr(put, ox, 3, "│3 · 5│9 6 1│2 4 7│", rgb1, INK_SCALE, 0.85);
    writeStr(put, ox, 4, "│6 4 2│3 8 7│1 · 5│", rgb1, INK_SCALE, 0.85);
    writeStr(put, ox, 5, "└─────┴─────┴─────┘", rgb1, INK_SCALE, 0.45);
    const blanks: [number, number, string][] = [
      [ox + 9, 2, "5"],
      [ox + 3, 3, "8"],
      [ox + 15, 4, "9"],
    ];
    blanks.forEach(([bx, by, digit], i) => {
      const filled = solveX >= i * 2;
      put(bx, by, filled ? digit : "·", filled ? [255, 245, 195] : rgb2, filled ? INK_LIT : INK_GLOW, 1);
    });
  },

  "twenty-q": (put, cols, _rows, t, rgb1, rgb2) => {
    const ox = Math.floor((cols - 22) / 2);
    const depth = Math.floor(t * 1.5) % 4;
    writeStr(put, ox, 1, "      ╭──[ALIVE?]", depth >= 1 ? rgb1 : rgb2, INK_GLOW, 0.85);
    writeStr(put, ox, 2, " (◈)──┤", [255, 245, 200], INK_LIT, 1);
    writeStr(put, ox, 3, "      ╰──[FLIES?]", depth >= 2 ? rgb2 : rgb1, INK_GLOW, 0.85);
    writeStr(put, ox + 2, 5, depth >= 3 ? "» ANSWER: OWL *" : "SONAR PROBING...", [255, 240, 180], INK_LIT, 0.95);
  },

  "metro-business": (put, cols, rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 22) / 2);
    drawSubtleMatrixFloor(put, cols, rows, t, rgb1, rgb2);
    writeStr(put, ox, 1, "┌───┬────┬────┬───┐", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "│$$ │INK │PRSS│TWR│", rgb1, INK_GLOW, 0.9);
    writeStr(put, ox, 3, "├───┴────┴────┴───┤", rgb1, INK_SCALE, 0.58);
    const step = Math.floor(t * 2.4) % 4;
    const deeds = ["[$160]", "[$320]", "[4-TWR]", "[+$150]"];
    writeStr(put, ox + 1, 4, `◈ DEED ${deeds[step]}`, step === 2 ? rgb1 : rgb2, INK_LIT, 0.96);
    writeStr(put, ox, 5, "└───┴────┴────┴───┘", rgb1, INK_SCALE, 0.72);
    const tx = ox + 2 + step * 4;
    put(tx, 2, "◆", [255, 248, 210], INK_LIT, 1);
    field.depositTrail(tx, 2, 0.28, rgb2);
  },

  snooker: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 22) / 2);
    writeStr(put, ox, 1, "╔════════════════════╗", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "║ ○       ·····   ●● ║", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 3, "║   ━━━━━╸        ●  ║", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 4, "║              ◉     ║", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 5, "╚════════════════════╝", rgb1, INK_SCALE, 0.72);
    const phase = (t * 1.4) % 1;
    const cueX = ox + 3 + Math.round(phase * 13);
    put(cueX, 2, "●", [255, 248, 232], INK_LIT, 1);
    field.depositTrail(cueX, 2, 0.25, rgb1);
    const redX = ox + 17 + (phase > 0.6 ? Math.round((phase - 0.6) * 6) : 0);
    if (redX < ox + 21) {
      put(redX, 2, "●", [244, 63, 94], INK_LIT, 1);
    }
    put(ox + 15, 4, "●", rgb2, INK_LIT, 0.95);
  },

  "eight-ball": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 22) / 2);
    writeStr(put, ox, 1, "╔════════════════════╗", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "║ ○     ······  ◐ ⑧  ║", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox, 3, "║  ━━━━╸         ●●  ║", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 4, "║             ●  ◐   ║", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 5, "╚════════════════════╝", rgb1, INK_SCALE, 0.72);
    const p = Math.floor(t * 2) % 3;
    const bx = ox + 15 + p;
    put(bx, 2, p === 2 ? "⑧" : "●", [245, 196, 81], INK_LIT, 1);
    field.depositTrail(bx, 2, 0.25, rgb2);
  },

  carrom: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 22) / 2);
    writeStr(put, ox, 1, "╔════════════════════╗", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "║ ○      ○●○       ○ ║", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox, 3, "║        ●◉●         ║", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 4, "║ ○    ═══◎═══     ○ ║", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox, 5, "╚════════════════════╝", rgb1, INK_SCALE, 0.72);
    const pulse = Math.floor(t * 2.2) % 2 === 0;
    put(ox + 10, 3, "◉", rgb2, INK_LIT, pulse ? 1 : 0.7);
    put(ox + 10, 4, "◎", [255, 244, 210], INK_LIT, 1);
    field.depositTrail(ox + 10, 3, 0.22, rgb2);
  },

  "five-dice": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 22) / 2);
    const faces = ["1", "2", "3", "4", "5", "6"];
    const tick = Math.floor(t * 2.5);
    writeStr(put, ox, 1, "┌──┬──┬──┬──┬──┐", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 3, "└──┴──┴──┴──┴──┘", rgb1, INK_SCALE, 0.72);
    for (let i = 0; i < 5; i++) {
      const ch = i < 3 ? "6" : faces[(tick + i) % 6];
      put(ox + 1 + i * 3, 2, ch, i < 3 ? rgb1 : rgb2, INK_LIT, 1);
    }
    writeStr(put, ox + 1, 5, "5-OF-KIND +50 *", rgb1, INK_GLOW, 0.92);
    field.depositTrail(ox + 7, 2, 0.2, rgb1);
  },

  darts501: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "    ╭────────╮    ", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox, 2, "  ╭─┤ 20│  1 ├─╮  ", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 3, "  │ │ ──◉──  │ │  ", rgb2, INK_LIT, 0.92);
    writeStr(put, ox, 4, "  ╰─┤ 19│  3 ├─╯  ", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 5, "    ╰────────╯    ", rgb1, INK_SCALE, 0.68);
    const hitT = Math.floor(t * 2) % 2 === 0;
    put(ox + 8, 3, hitT ? "✦" : "◉", hitT ? [245, 196, 81] : rgb1, INK_LIT, 1);
    field.depositTrail(ox + 8, 3, 0.28, rgb1);
  },

  callbreak: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "┌───┐┌───┐┌───┐┌───┐", rgb1, INK_SCALE, 0.7);
    writeStr(put, ox, 2, "│AS ││KS ││QH ││JC │", rgb1, INK_GLOW, 0.92);
    writeStr(put, ox, 3, "│ S ││ S ││ H ││ C │", rgb2, INK_LIT, 0.9);
    writeStr(put, ox, 4, "└───┘└───┘└───┘└───┘", rgb1, INK_SCALE, 0.7);
    writeStr(put, ox + 2, 5, "TRUMP: S  BID 4/4", rgb2, INK_GLOW, 0.88);
    const s = Math.floor(t * 2) % 4;
    put(ox + 2 + s * 5, 3, ["S", "S", "H", "C"][s], rgb1, INK_LIT, 1);
    field.depositTrail(ox + 2 + s * 5, 3, 0.2, rgb1);
  },

  "texas-holdem": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "┌──┐┌──┐┌──┐┌──┐┌──┐", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox, 2, "│AS││KS││QS││JS││10│", rgb2, INK_LIT, 0.95);
    writeStr(put, ox, 3, "└──┘└──┘└──┘└──┘└──┘", rgb1, INK_SCALE, 0.68);
    writeStr(put, ox + 2, 4, "POT $480 · ALL-IN!", rgb2, INK_GLOW, 0.92);
    writeStr(put, ox + 3, 5, "* ROYAL FLUSH *", rgb1, INK_LIT, 0.96);
    const pulse = Math.floor(t * 3) % 5;
    put(ox + 1 + pulse * 4, 2, "S", [245, 196, 81], INK_LIT, 1);
    field.depositTrail(ox + 1 + pulse * 4, 2, 0.22, rgb2);
  },

  "striker-hockey": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "┌─────═GOAL═──────┐", rgb2, INK_SCALE, 0.78);
    writeStr(put, ox, 2, "│        ◎        │", rgb2, INK_LIT, 0.9);
    writeStr(put, ox, 3, "├─────────────────┤", rgb1, INK_SCALE, 0.55);
    writeStr(put, ox, 4, "│        ◉        │", rgb1, INK_LIT, 0.9);
    writeStr(put, ox, 5, "└─────═GOAL═──────┘", rgb1, INK_SCALE, 0.78);
    const px = ox + 3 + Math.round((Math.sin(t * 3.5) * 0.5 + 0.5) * 12);
    put(px, 3, "●", [245, 196, 81], INK_LIT, 1);
    field.depositTrail(px, 3, 0.28, [245, 196, 81]);
  },

  "word-clusters": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "████ ████ ████ ████", [250, 204, 21], INK_LIT, 0.95);
    writeStr(put, ox, 2, "[FORK][PIN ][BRK ][Q]", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 3, "[CARD][POOL][ACE ][K]", rgb1, INK_SCALE, 0.78);
    writeStr(put, ox, 4, "[DICE][FELT][501 ][J]", rgb2, INK_SCALE, 0.78);
    writeStr(put, ox, 5, "  ONE AWAY · 3/4 *  ", rgb2, INK_LIT, 0.9);
    const idx = Math.floor(t * 2.2) % 4;
    put(ox + idx * 5, 2, "▣", rgb1, INK_LIT, 1);
    field.depositTrail(ox + idx * 5, 2, 0.2, rgb1);
  },

  solitaire: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "[▓▓] [AS] [AH][AD][AC]", rgb1, INK_GLOW, 0.92);
    writeStr(put, ox, 2, "┌──┐┌──┐┌──┐┌──┐┌──┐", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 3, "│KS││QH││JC││10││9H│", rgb2, INK_LIT, 0.94);
    writeStr(put, ox, 4, "│QH││JC││10││9H││8S│", rgb1, INK_GLOW, 0.85);
    writeStr(put, ox, 5, " AUTO-COMPLETE: 52/52", rgb1, INK_LIT, 0.9);
    const s = Math.floor(t * 2) % 4;
    put(ox + 6 + s * 4, 1, ["S", "H", "D", "C"][s], s === 1 || s === 2 ? [251, 113, 133] : rgb2, INK_LIT, 1);
    field.depositTrail(ox + 6 + s * 4, 1, 0.22, rgb1);
  },

  "slice-arc": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "    (●)      [○]    ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 2, "  (◎)    /     (●)  ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 3, "       /   /        ", [245, 196, 81], INK_LIT, 0.95);
    writeStr(put, ox, 4, "     /   (X)  COMBO ", rgb1, INK_SCALE, 0.82);
    writeStr(put, ox, 5, " 3x SLASH · BLITZ!! ", [245, 196, 81], INK_LIT, 0.92);
    const step = Math.floor(t * 9) % 14;
    const sx = ox + 3 + step;
    const sy = Math.max(1, Math.min(4, 4 - Math.floor(step / 4)));
    put(sx, sy, "/", [254, 249, 195], INK_LIT, 1);
    field.depositTrail(sx, sy, 0.3, rgb1);
  },

  "prism-cascade": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "  ◆ ▲ ■ ● ◆ ★ ▲ ■   ", rgb1, INK_GLOW, 0.86);
    writeStr(put, ox, 2, "  ● ═══◈═══ ★ ● ◆   ", rgb2, INK_LIT, 0.98);
    writeStr(put, ox, 3, "  ▲ ■ ◆ ▲ ● ■ ★ ▲   ", rgb1, INK_SCALE, 0.78);
    writeStr(put, ox, 4, "  ★ ● ▲ ◈ ◆ ▲ ■ ●   ", [56, 189, 248], INK_GLOW, 0.88);
    writeStr(put, ox, 5, " 4x CASCADE · BONUS ", rgb2, INK_LIT, 0.92);
    const cx = ox + 4 + (Math.floor(t * 7) % 10);
    put(cx, 2, "◈", [255, 255, 255], INK_LIT, 1);
    field.depositTrail(cx, 2, 0.28, rgb2);
  },

  switchline: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "      / | | \\       ", rgb2, INK_SCALE, 0.68);
    writeStr(put, ox, 2, "    / [▓]| |[▓] \\   ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 3, "   /  | ·◉· |    \\  ", rgb1, INK_LIT, 0.94);
    writeStr(put, ox, 4, "  /   |  ▲  |     \\ ", rgb1, INK_LIT, 0.96);
    writeStr(put, ox, 5, "  3-LANE RAIL DASH  ", [16, 185, 129], INK_GLOW, 0.88);
    const lane = Math.floor(t * 2.4) % 3;
    const rx = ox + 6 + lane * 3;
    put(rx, 4, "▲", rgb1, INK_LIT, 1);
    field.depositTrail(rx, 3, 0.24, rgb2);
  },

  "curb-control": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "  ║  | [▓] |   |  ║ ", rgb2, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "  ║  |  ·  |[▓]|  ║ ", rgb1, INK_GLOW, 0.84);
    writeStr(put, ox, 3, "  ║  | [▲] | · |  ║ ", rgb1, INK_LIT, 0.96);
    writeStr(put, ox, 4, "  ║  |  :  |   |  ║ ", rgb2, INK_SCALE, 0.68);
    writeStr(put, ox, 5, " 168 KM/H · BAY [P] ", rgb2, INK_LIT, 0.92);
    const lane = Math.floor(t * 2.0) % 3;
    const cx = ox + 5 + lane * 4;
    put(cx, 3, "▲", rgb1, INK_LIT, 1);
    field.depositTrail(cx, 4, 0.26, rgb2);
  },

  wingbeat: (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "    ║       ║       ", rgb2, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "  > ║  (O)  ║   ║   ", rgb1, INK_LIT, 0.95);
    writeStr(put, ox, 3, "    ▀       ▀   ║   ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 4, "    ▄       ▄   ▀   ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 5, " ═══╩═══════╩══════ ", rgb1, INK_SCALE, 0.78);
    const by = 2 + Math.round(Math.sin(t * 5.2) * 0.7);
    put(ox + 2, by, ">", rgb1, INK_LIT, 1);
    field.depositTrail(ox + 2, by, 0.28, rgb1);
  },

  "sentinel-maze": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "╔══════════════════╗", rgb1, INK_SCALE, 0.72);
    writeStr(put, ox, 2, "║ O · · ╔══╗ · · ◆ ║", rgb2, INK_LIT, 0.92);
    writeStr(put, ox, 3, "║ · > · ╚══╝ · ▲ · ║", rgb2, INK_GLOW, 0.9);
    writeStr(put, ox, 4, "║ · · · · · · · ·  ║", rgb1, INK_SCALE, 0.75);
    writeStr(put, ox, 5, "╚════ POLARITY ════╝", rgb1, INK_LIT, 0.88);
    const px = ox + 3 + (Math.floor(t * 5) % 12);
    put(px, 3, ">", rgb2, INK_LIT, 1);
    field.depositTrail(px, 3, 0.24, rgb2);
  },

  "orb-cannon": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "  ● ● ◎ ◎ ● ● ◎ ◎   ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 2, "   ◎ ● ● ◎ ◎ ● ●    ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 3, "         /          ", [245, 196, 81], INK_SCALE, 0.72);
    writeStr(put, ox, 4, "        /  AVALANCHE", rgb2, INK_LIT, 0.92);
    writeStr(put, ox, 5, "       [◉]          ", [245, 196, 81], INK_LIT, 0.98);
    const step = Math.floor(t * 6) % 3;
    put(ox + 8 + step, 4 - step, "●", rgb1, INK_LIT, 1);
    field.depositTrail(ox + 8 + step, 4 - step, 0.24, rgb1);
  },

  "ridge-torque": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "        [BAT]   *   ", rgb2, INK_LIT, 0.9);
    writeStr(put, ox, 2, "    _/[O=O]\\_       ", rgb1, INK_LIT, 0.96);
    writeStr(put, ox, 3, "  _/         \\__    ", rgb1, INK_GLOW, 0.86);
    writeStr(put, ox, 4, " /▓▓▓▓▓▓▓▓▓▓▓▓▓▓\\__ ", rgb1, INK_SCALE, 0.65);
    writeStr(put, ox, 5, " FLIP +350 · 4-BIOME", rgb2, INK_LIT, 0.9);
    const cx = ox + 5 + Math.round(Math.sin(t * 3) * 3);
    put(cx, 2, "O", rgb1, INK_LIT, 1);
    field.depositTrail(cx, 3, 0.25, rgb1);
  },

  "spring-vault": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, "          [═══]     ", rgb2, INK_GLOW, 0.88);
    writeStr(put, ox, 2, "    [▲]             ", rgb1, INK_LIT, 0.96);
    writeStr(put, ox, 3, "   [═══]      [───] ", rgb1, INK_GLOW, 0.86);
    writeStr(put, ox, 4, "        /\\/\\        ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 5, "      [══════] 820M ", rgb2, INK_LIT, 0.9);
    const py = 1 + (Math.floor(t * 5) % 3);
    put(ox + 5, py, "▲", rgb1, INK_LIT, 1);
    field.depositTrail(ox + 5, py, 0.24, rgb1);
  },

  "signal-cross": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    writeStr(put, ox, 1, " ≈≈ [════] ≈≈ [═══] ", [56, 189, 248], INK_GLOW, 0.88);
    writeStr(put, ox, 2, " == [TRAIN>>>>>] == ", rgb2, INK_LIT, 0.96);
    writeStr(put, ox, 3, " -- [CAR] -- [VAN]  ", rgb1, INK_SCALE, 0.78);
    writeStr(put, ox, 4, " · · ·  [■]  · · ·  ", [245, 196, 81], INK_LIT, 0.98);
    writeStr(put, ox, 5, "  SIGNAL CROSSING   ", rgb1, INK_LIT, 0.9);
    const cx = ox + 3 + (Math.floor(t * 7) % 13);
    put(cx, 2, ">", rgb2, INK_LIT, 1);
    field.depositTrail(cx, 2, 0.26, rgb2);
  },
  "rotor-spike": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const spin = Math.floor(t * 8) % 4;
    const ch = ["|", "/", "-", "\\"][spin];
    writeStr(put, ox, 1, "     *   ( )   *    ", rgb2, INK_LIT, 0.88);
    writeStr(put, ox, 2, `    --- (${ch}■${ch}) ---  `, rgb1, INK_GLOW, 0.96);
    writeStr(put, ox, 3, "     |   ( )   |    ", rgb2, INK_SCALE, 0.84);
    writeStr(put, ox, 4, "         ^          ", rgb1, INK_LIT, 0.98);
    writeStr(put, ox, 5, "   ORBITAL CORE     ", rgb1, INK_LIT, 0.9);
    field.depositTrail(ox + 9, 4 - (Math.floor(t * 5) % 2), 0.25, rgb1);
  },
  "spire-stack": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const slide = Math.floor(Math.sin(t * 3.5) * 3);
    writeStr(put, ox + Math.max(0, 3 + slide), 1, "[======]", rgb2, INK_GLOW, 0.98);
    writeStr(put, ox, 2, "      [======]      ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 3, "     [========]     ", rgb1, INK_LIT, 0.86);
    writeStr(put, ox, 4, "    [==========]    ", rgb1, INK_SCALE, 0.8);
    writeStr(put, ox, 5, "   ISOMETRIC TOWER  ", rgb1, INK_LIT, 0.9);
    field.depositTrail(ox + 9, 1, 0.22, rgb2);
  },
  "ivory-pulse": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const step = Math.floor(t * 5) % 4;
    writeStr(put, ox, 1, step === 0 ? "  [##]  |   |   |   " : "   |   [##] |   |   ", rgb2, INK_GLOW, 0.96);
    writeStr(put, ox, 2, "   |    |  [##] |   ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 3, "   |    |   |  [##] ", rgb2, INK_LIT, 0.94);
    writeStr(put, ox, 4, " ==D====F===J===K== ", rgb1, INK_GLOW, 0.98);
    writeStr(put, ox, 5, "  IVORY POLYPHONY   ", rgb1, INK_LIT, 0.88);
    field.depositTrail(ox + 3 + step * 4, 4, 0.26, rgb2);
  },
  "ion-drift": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const bob = Math.floor(t * 4) % 2;
    writeStr(put, ox, 1, " ================!  ", rgb2, INK_LIT, 0.88);
    writeStr(put, ox, 2, bob === 0 ? "  [>]   o o   ||    " : "         o o  ||    ", rgb1, INK_GLOW, 0.96);
    writeStr(put, ox, 3, bob === 1 ? "  [>]     *   ||  < " : "          *   ||  < ", rgb1, INK_LIT, 0.94);
    writeStr(put, ox, 4, " ================== ", rgb1, INK_SCALE, 0.82);
    writeStr(put, ox, 5, "   PLASMA THRUST    ", rgb1, INK_LIT, 0.9);
    field.depositTrail(ox + 3, 2 + bob, 0.28, rgb1);
  },
  "siege-sling": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const ax = ox + 4 + (Math.floor(t * 6) % 9);
    writeStr(put, ox, 1, "     .  .  .  [##]  ", rgb2, INK_LIT, 0.92);
    writeStr(put, ox, 2, "   .          |o |  ", rgb1, INK_LIT, 0.88);
    writeStr(put, ox, 3, "  Y           |__|  ", rgb1, INK_GLOW, 0.95);
    writeStr(put, ox, 4, " _|_        _[____] ", rgb2, INK_SCALE, 0.84);
    writeStr(put, ox, 5, "  BALLISTIC SIEGE   ", rgb1, INK_LIT, 0.9);
    put(ax, 1, "o", rgb1, INK_GLOW, 1);
    field.depositTrail(ax, 1, 0.24, rgb1);
  },
  "tether-cut": (put, cols, _rows, t, rgb1, rgb2, field) => {
    const ox = Math.floor((cols - 20) / 2);
    const slashX = ox + 5 + (Math.floor(t * 8) % 9);
    writeStr(put, ox, 1, "      (x)     (x)   ", rgb1, INK_LIT, 0.92);
    writeStr(put, ox, 2, "        \\     /     ", rgb2, INK_LIT, 0.88);
    writeStr(put, ox, 3, "         *(O)*      ", rgb1, INK_GLOW, 0.96);
    writeStr(put, ox, 4, "        [VAULT]     ", rgb2, INK_GLOW, 0.95);
    writeStr(put, ox, 5, "   PENDULUM SHEAR   ", rgb1, INK_LIT, 0.9);
    put(slashX, 2, "/", rgb1, INK_GLOW, 1);
    field.depositTrail(slashX, 2, 0.24, rgb1);
  },
};

export function CartridgePreview({ game, hovered }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fieldRef = useRef<AsciiCanvasField | null>(null);
  const hoveredRef = useRef(hovered);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      const raf = requestAnimationFrame(() => setInView(true));
      return () => cancelAnimationFrame(raf);
    }
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setInView(visible);
      },
      { rootMargin: "220px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    hoveredRef.current = hovered;
    const field = fieldRef.current;
    if (hovered && field) {
      field.spawnBurst(
        Math.floor(field.cols / 2),
        Math.floor(field.rows / 2),
        game.palette.rgbPrimary,
        12,
        "*+✦·",
      );
    }
  }, [hovered, game.palette.rgbPrimary]);

  useEffect(() => {
    if (!inView) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!fieldRef.current) fieldRef.current = new AsciiCanvasField();
    const field = fieldRef.current;
    const renderer = PREVIEW_RENDERERS[game.id];
    const [rgb1, rgb2] = [game.palette.rgbPrimary, game.palette.rgbSecondary];
    const reducedMotion = resolveReducedMotion();

    let phaseOffset = 0;
    for (let i = 0; i < game.id.length; i++) {
      phaseOffset += game.id.charCodeAt(i) * 0.37;
    }

    const drawSnapshot = (t: number, dt: number) => {
      field.step(dt, rgb1);
      field.render(ctx, game.palette.bg, "rgba(255,255,255,0.032)", t, (putCell, cols, rows) => {
        const kineticPut = createKineticPut(putCell, field, t, hoveredRef.current);
        drawSubtleMatrixFloor(kineticPut, cols, rows, t + phaseOffset, rgb1, rgb2);
        renderer(kineticPut, cols, rows, t + phaseOffset, rgb1, rgb2, field);
      });
    };

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(200, Math.floor(canvas.clientWidth || 300));
      const height = 84;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(width, height, 11);
      drawSnapshot(sharedTimeSec, 0.038);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      field.pointerX = e.clientX - rect.left;
      field.pointerY = e.clientY - rect.top;
      field.pointerActive = true;
    };

    const onPointerLeave = () => {
      field.pointerActive = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const col = Math.floor((e.clientX - rect.left) / field.cellW);
      const row = Math.floor((e.clientY - rect.top) / field.cellH);
      const isPrismatic = getPrefsSnapshot().fxColorMode === "prismatic";
      const colors = pickRandomFxPalette(rgb1, rgb2, isPrismatic);
      const shape = isPrismatic ? pickRandomBurstShape() : "supernova-ring";
      field.spawnFxBurst(col, row, { colors, shape, count: 16 });
    };

    canvas.addEventListener("pointermove", onPointerMove, { passive: true });
    canvas.addEventListener("pointerleave", onPointerLeave, { passive: true });
    canvas.addEventListener("pointerdown", onPointerDown, { passive: true });

    const unsubscribe = reducedMotion
      ? null
      : subscribePreviewTicker((dt, t) => {
          const boost = hoveredRef.current ? 1.55 : 1.0;
          drawSnapshot(t * boost, dt);
        });

    return () => {
      ro.disconnect();
      unsubscribe?.();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointerdown", onPointerDown);
    };
  }, [game, inView]);

  return (
    <div
      ref={wrapRef}
      className="relative w-full h-[84px] overflow-hidden border transition-colors duration-200"
      style={{
        backgroundColor: game.palette.bg,
        borderColor: hovered ? `${game.palette.primary}90` : `${game.palette.primary}34`,
      }}
    >
      {inView ? (
        <canvas ref={canvasRef} className="w-full h-full block" />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center text-xs font-bold opacity-20 select-none"
          style={{ color: game.palette.primary }}
          aria-hidden="true"
        >
          {game.glyph}
        </div>
      )}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-5 opacity-75"
        style={{
          background: `linear-gradient(to top, ${game.palette.bg}, transparent)`,
        }}
      />
    </div>
  );
}
