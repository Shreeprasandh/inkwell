"use client";

import { useEffect, useRef } from "react";
import type { GameId, GameMeta } from "@/lib/ai/types";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SCALE, INK_SHIMMER, type RGB } from "@/lib/ascii/cellEngine";

interface Props {
  game: GameMeta;
  hovered: boolean;
}

type PutCellFn = (col: number, row: number, ch: string, rgb: RGB, scale: number, alpha: number) => void;

type PreviewRenderer = (
  putCell: PutCellFn,
  putText: (sx: number, y: number, text: string, rgb: RGB, scale: number, alpha: number) => void,
  cols: number,
  rows: number,
  t: number,
  boost: number,
  p: RGB,
  s: RGB,
) => void;

const PREVIEW_RENDERERS: Record<GameId, PreviewRenderer> = {
  battleship: (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wave = Math.sin(c * 0.35 + t * 2.5 * boost + r * 0.8);
        if (wave > 0.62) putCell(c, r, wave > 0.85 ? "≈" : "~", p, INK_GLOW, 0.45);
      }
    }
    const fishX = ((t * 6 * boost) % (cols + 6)) - 3;
    const fishY = Math.floor(rows / 2 + Math.sin(t * 2.2) * 1);
    const fish = "><((º>";
    for (let i = 0; i < fish.length; i++) putCell(fishX + i, fishY, fish[i], s, INK_LIT, 0.95);
  },
  chess: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const glyphs = ["♔", "♕", "♖", "♗", "♘", "♙"];
    for (let i = 0; i < 6; i++) {
      const c = Math.floor(((i + 0.5) / 6) * cols);
      const r = Math.floor(rows / 2 + Math.sin(t * 2.0 * boost + i * 1.1) * 1.3);
      putCell(c, r, glyphs[i], i % 2 === 0 ? p : s, i === 0 ? INK_LIT : INK_SHIMMER, 0.95);
    }
  },
  bingo: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const word = ["B", "I", "N", "G", "O"];
    for (let i = 0; i < 5; i++) {
      const c = Math.floor(((i + 1) / 6) * cols);
      const lit = Math.floor((t * 2.2 * boost) % 6) > i;
      putCell(c, Math.floor(rows / 2), word[i], lit ? p : s, lit ? INK_LIT : INK_GLOW, 0.95);
    }
  },
  "dots-boxes": (putCell, _putText, cols, _rows, t, boost, p, s) => {
    for (let c = 4; c < cols - 4; c += 5) {
      putCell(c, 1, "●", s, INK_GLOW, 0.8);
      putCell(c, 3, "●", s, INK_GLOW, 0.8);
      if (Math.sin(t * 2.4 * boost + c) > 0) {
        putCell(c + 2, 1, "─", p, INK_LIT, 0.9);
        putCell(c, 2, "│", p, INK_LIT, 0.9);
      }
    }
  },
  sos: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const seq = ["S", "O", "S"];
    for (let i = 0; i < 9; i++) {
      const c = Math.floor(((i + 0.6) / 10) * cols);
      putCell(
        c,
        Math.floor(rows / 2 + Math.sin(t * 2 * boost + i) * 1.1),
        seq[i % 3],
        i % 3 === 1 ? s : p,
        INK_SHIMMER,
        0.95,
      );
    }
  },
  hangman: (putCell, _putText, cols, _rows, _t, _boost, p, s) => {
    const mid = Math.floor(cols / 2);
    putCell(mid - 3, 1, "+", p, INK_SCALE, 0.9);
    putCell(mid - 2, 1, "-", p, INK_SCALE, 0.9);
    putCell(mid - 1, 1, "+", p, INK_SCALE, 0.9);
    putCell(mid - 1, 2, "O", s, INK_LIT, 0.95);
    putCell(mid - 1, 3, "|", s, INK_LIT, 0.9);
    putCell(mid + 3, 3, "_", p, INK_GLOW, 0.8);
    putCell(mid + 5, 3, "A", p, INK_LIT, 0.95);
  },
  "snakes-ladders": (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let i = 0; i < 6; i++) {
      const c = Math.floor(((i + 0.5) / 6) * cols);
      const r = Math.floor(rows / 2 + Math.sin(t * 3 * boost + i) * 1.4);
      putCell(c, r, i % 2 === 0 ? "↑" : "↓", i % 2 === 0 ? p : s, INK_LIT, 0.9);
    }
  },
  gomoku: (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let i = 0; i < 5; i++) {
      const c = Math.floor(cols / 2 - 6 + i * 3);
      const lit = Math.sin(t * 3 * boost - i * 0.5) > -0.2;
      putCell(c, Math.floor(rows / 2), lit ? "●" : "┼", i % 2 === 0 ? p : s, lit ? INK_LIT : INK_GLOW, 0.9);
    }
  },
  connect4: (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let col = 0; col < 7; col++) {
      const cx = Math.floor(((col + 0.8) / 8) * cols);
      const drop = ((t * (1.8 + (col % 3) * 0.5) * boost + col * 0.7) % 1) * (rows - 1);
      putCell(cx, Math.floor(drop), "●", col % 2 === 0 ? p : s, INK_LIT, 0.95);
      putCell(cx, rows - 1, "◎", col % 2 === 0 ? p : s, INK_SCALE, 0.65);
    }
  },
  "ultimate-ttt": (putCell, _putText, cols, rows, t, boost, p, s) => {
    const marks = ["X", "O", "·"];
    for (let r = 1; r < rows - 1; r += 2) {
      for (let c = 2; c < cols - 2; c += 4) {
        const idx = Math.floor((Math.sin(t * 1.8 * boost + c + r) + 1) * 1.5) % 3;
        putCell(c, r, marks[idx], idx === 0 ? p : s, idx < 2 ? INK_SHIMMER : INK_GLOW, 0.85);
      }
    }
  },
  "liars-dice": (putCell, _putText, cols, rows, t, boost, p, s) => {
    const faces = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
    for (let i = 0; i < 5; i++) {
      const cx = Math.floor(((i + 0.8) / 6) * cols);
      const cy = Math.floor(rows / 2 + Math.abs(Math.sin(t * 4 * boost + i)) * -1.4);
      const f = faces[Math.floor(t * 5 + i) % 6];
      putCell(cx, cy, f, i % 2 === 0 ? p : s, INK_LIT, 0.95);
    }
  },
  reversi: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const states = ["●", "◐", "○", "◑"];
    for (let c = 3; c < cols - 3; c += 3) {
      const ph = Math.floor((t * 3 * boost + c * 0.3) % 4);
      putCell(c, Math.floor(rows / 2), states[ph], ph < 2 ? p : s, INK_SCALE, 0.9);
    }
  },
  checkers: (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let i = 0; i < 4; i++) {
      const x = ((t * 5 * boost + i * 7) % (cols - 4)) + 2;
      const y = Math.floor(rows / 2 - Math.abs(Math.sin(t * 4 + i)) * 1.6);
      putCell(x, y, i % 2 === 0 ? "⛂" : "⛃", i % 2 === 0 ? p : s, INK_LIT, 0.9);
    }
  },
  mancala: (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let i = 0; i < 8; i++) {
      const ang = t * 2.4 * boost + (i * Math.PI) / 4;
      const cx = cols / 2 + Math.cos(ang) * (cols * 0.34);
      const cy = rows / 2 + Math.sin(ang) * (rows * 0.28);
      putCell(cx, cy, "•", i % 2 === 0 ? p : s, INK_LIT, 0.95);
    }
  },
  arena: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const slash = Math.sin(t * 6 * boost) > 0.3;
    const mid = Math.floor(cols / 2);
    const r = Math.floor(rows / 2);
    putCell(mid - 5, r, "o", p, INK_LIT, 1);
    putCell(mid - 4, r, slash ? "/" : "|", p, INK_SCALE, 1);
    putCell(mid + 5, r, "o", s, INK_LIT, 1);
    putCell(mid + 4, r, slash ? "\\" : "|", s, INK_SCALE, 1);
    if (slash) putCell(mid, r, "*", [255, 240, 180], INK_LIT, 1);
  },
  ludo: (putCell, putText, cols, rows, t, boost, p, s) => {
    const midX = Math.floor(cols / 2);
    const midY = Math.floor(rows / 2);
    putText(midX - 4, 1, "[+]", p, INK_SCALE, 0.85);
    putText(midX + 2, 1, "[+]", s, INK_SCALE, 0.85);
    putText(midX - 1, midY, "★", [245, 200, 95], INK_LIT, 1);
    const step = Math.floor(t * 3 * boost) % 7;
    putCell(midX - 3 + step, midY - 1, "@", p, INK_LIT, 1);
  },
  uno: (_putCell, putText, cols, rows, t, boost) => {
    const pulse = Math.floor(t * 1.5 * boost) % 4;
    const colors: RGB[] = [
      [239, 107, 107],
      [245, 200, 95],
      [82, 226, 152],
      [115, 185, 255],
    ];
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    ["+2", "7", "Ø", "↻"].forEach((lbl, idx) => {
      const lift = idx === pulse ? -1 : 0;
      putText(mid + idx * 3, r + lift, `[${lbl}]`, colors[idx], INK_LIT, 0.95);
    });
  },
  blackjack: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    const pulse = Math.floor(t * 1.8 * boost) % 2 === 0;
    putText(mid, r, "[A♠]", p, INK_LIT, 0.98);
    putText(mid + 5, r, "[J♣]", s, INK_LIT, 0.98);
    putText(mid + 2, r + 1, pulse ? "★ 21 ★" : "HIT/STAND", [245, 200, 95], INK_SCALE, 0.85);
  },
  rummy: (_putCell, putText, cols, rows, _t, _boost, p, s) => {
    const mid = Math.floor(cols / 2) - 6;
    const r = Math.floor(rows / 2);
    putText(mid, r, "[4♠][5♠][6♠]", p, INK_LIT, 0.95);
    putText(mid + 2, r + 1, "PURE SEQ", s, INK_SCALE, 0.75);
  },
  ace: (_putCell, putText, cols, rows, _t, _boost, _p, s) => {
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    putText(mid, r, "[A♠]", [245, 200, 95], INK_LIT, 1);
    putText(mid + 5, r, "[K♥]", s, INK_SCALE, 0.85);
    putText(mid + 2, r + 1, "CUT!", [239, 107, 107], INK_LIT, 0.85);
  },
  bluff: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const blink = Math.floor(t * 2 * boost) % 2 === 0;
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    putText(mid, r, "[?][?][?]", s, INK_LIT, 0.9);
    putText(mid + 1, r + 1, blink ? "BLUFF?!" : "TRUST..", blink ? [239, 107, 107] : p, INK_LIT, 0.85);
  },
  starfighter: (putCell, putText, cols, rows, t, boost, p, s) => {
    const px = Math.floor(cols / 2 + Math.sin(t * 2.5 * boost) * 6);
    const laserY = Math.max(0, rows - 2 - (Math.floor(t * 8 * boost) % Math.max(3, rows - 1)));
    putCell(Math.floor(cols / 2) - 4, 1, "W", s, INK_LIT, 0.95);
    putCell(Math.floor(cols / 2), 1, "M", s, INK_LIT, 0.95);
    putCell(Math.floor(cols / 2) + 4, 1, "W", s, INK_LIT, 0.95);
    putCell(px, laserY, "|", [245, 200, 95], INK_LIT, 1);
    putText(px - 1, rows - 2, "/A\\", p, INK_LIT, 1);
  },
  jumpman: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const ground = rows - 2;
    for (let x = 2; x < cols - 2; x++) putCell(x, ground, "=", s, INK_SCALE, 0.55);
    const jump = Math.max(0, Math.round(Math.sin(t * 4 * boost) * 1.5));
    putCell(Math.floor(cols / 2) - 3, ground - 1 - jump, "@", p, INK_LIT, 1);
    putCell(Math.floor(cols / 2) + 2, ground - 2, "?", [245, 200, 95], INK_LIT, 1);
    putCell(Math.floor(cols / 2) + 5, ground - 1, "g", [239, 107, 107], INK_LIT, 0.9);
  },
  snake: (putCell, _putText, cols, rows, t, boost, p, s) => {
    const r = Math.floor(rows / 2);
    const headX = Math.floor(cols / 2 + Math.sin(t * 2 * boost) * 4);
    for (let seg = 5; seg >= 1; seg--) {
      putCell(headX - seg, r, seg === 1 ? "▓" : "▒", p, INK_SCALE, 0.85);
    }
    putCell(headX, r, "▸", [134, 239, 172], INK_LIT, 1);
    putCell(Math.floor(cols / 2) + 7, r, "◉", s, INK_LIT, 1);
  },
  tetris: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const mid = Math.floor(cols / 2) - 4;
    const dy = Math.floor(t * 2.5 * boost) % 2;
    putText(mid, 1 + dy, " ██ ", p, INK_LIT, 0.95);
    putText(mid, 2 + dy, "████", s, INK_LIT, 0.95);
    putText(mid - 3, rows - 2, "▓▓░░██▓▓", [148, 163, 184], INK_SCALE, 0.65);
  },
  breakout: (putCell, putText, cols, rows, t, boost, p, s) => {
    for (let c = 3; c < cols - 3; c += 4) putText(c, 1, "[═]", s, INK_SCALE, 0.9);
    const bx = Math.floor(cols / 2 + Math.sin(t * 3.1 * boost) * 6);
    const by = Math.floor(2 + Math.abs(Math.cos(t * 3.1 * boost)) * 2);
    putCell(bx, by, "●", [248, 250, 252], INK_LIT, 1);
    putText(bx - 2, rows - 2, "<═══>", p, INK_LIT, 0.95);
  },
  tictactoe: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const mid = Math.floor(cols / 2) - 4;
    const r = Math.floor(rows / 2);
    const blink = Math.floor(t * 2 * boost) % 2 === 0;
    putText(mid, r - 1, "X│O│X", p, INK_LIT, 0.95);
    putText(mid, r, "─┼─┼─", [75, 85, 99], INK_SCALE, 0.65);
    putText(mid, r + 1, blink ? "O│X│O" : "X│X│O", s, INK_LIT, 0.95);
  },
  minesweeper: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    putText(mid, r, "[1][⚑][·]", Math.floor(t * 2 * boost) % 2 ? p : s, INK_LIT, 0.95);
  },
  game2048: (_putCell, putText, cols, rows, t, boost, p, s) => {
    const mid = Math.floor(cols / 2) - 6;
    const r = Math.floor(rows / 2);
    const big = Math.floor(t * 1.4 * boost) % 2 === 0;
    putText(mid, r, big ? "[1024]+[1024]" : "  [ 2048 ]   ", big ? p : s, INK_LIT, 0.95);
  },
  wordcrack: (_putCell, putText, cols, rows, _t, _boost, p, s) => {
    const mid = Math.floor(cols / 2) - 5;
    const r = Math.floor(rows / 2);
    putText(mid, r, "[S]", s, INK_LIT, 0.95);
    putText(mid + 3, r, "[P][A][R][K]", p, INK_LIT, 0.95);
  },
  sudoku: (_putCell, putText, cols, rows, _t, _boost, p, s) => {
    const mid = Math.floor(cols / 2) - 4;
    const r = Math.floor(rows / 2);
    putText(mid, r - 1, "5 3 │ 6 7", p, INK_LIT, 0.9);
    putText(mid, r + 1, "1 9 │ 3 4", s, INK_LIT, 0.9);
  },
  "twenty-q": (putCell, _putText, cols, rows, t, boost, p, s) => {
    for (let i = 0; i < 9; i++) {
      const c = Math.floor(((i + 0.5) / 9) * cols);
      const r = Math.floor(rows / 2 + Math.sin(t * 2.8 * boost + i * 0.9) * 1.5);
      putCell(c, r, i % 2 === 0 ? "◈" : "·", i % 2 === 0 ? p : s, INK_SHIMMER, 0.9);
    }
  },
};

export function CartridgePreview({ game, hovered }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fieldRef = useRef<AsciiCanvasField | null>(null);
  const hoveredRef = useRef(hovered);

  useEffect(() => {
    hoveredRef.current = hovered;
  }, [hovered]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    fieldRef.current = field;
    const renderer = PREVIEW_RENDERERS[game.id];

    const drawSnapshot = (dt: number, timeSec: number) => {
      field.step(dt, game.palette.rgbPrimary);
      const p = game.palette.rgbPrimary;
      const s = game.palette.rgbSecondary;
      const boost = hoveredRef.current ? 1.65 : 1;

      field.render(ctx, game.palette.bg, "rgba(255,255,255,0.03)", timeSec, (putCell, cols, rows) => {
        const putText = (sx: number, y: number, text: string, rgb: RGB, scale: number, alpha: number) => {
          for (let i = 0; i < text.length; i++) putCell(sx + i, y, text[i], rgb, scale, alpha);
        };
        renderer(putCell, putText, cols, rows, timeSec, boost, p, s);
      });
    };

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(200, Math.floor(canvas.clientWidth || 300));
      const height = 68;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(width, height, 12);
      drawSnapshot(0, 1.2);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    // Zero background RAF load when idle; animate at 28fps only while hovered/focused
    if (!hovered) {
      return () => ro.disconnect();
    }

    let raf = 0;
    let last = performance.now();
    let lastDraw = 0;
    const loop = (now: number) => {
      if (now - lastDraw >= 34) {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        lastDraw = now;
        drawSnapshot(dt, now / 1000);
      }
      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [game, hovered]);

  return (
    <canvas
      ref={canvasRef}
      onPointerMove={(e) => {
        const field = fieldRef.current;
        if (!field) return;
        const rect = e.currentTarget.getBoundingClientRect();
        field.pointerX = e.clientX - rect.left;
        field.pointerY = e.clientY - rect.top;
        field.pointerActive = true;
      }}
      onPointerLeave={() => {
        if (fieldRef.current) fieldRef.current.pointerActive = false;
      }}
      className="w-full h-[68px] block border-b border-[#232734]"
    />
  );
}
