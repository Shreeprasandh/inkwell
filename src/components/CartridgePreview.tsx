"use client";

import { useEffect, useRef } from "react";
import type { GameMeta } from "@/lib/ai/types";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SCALE, INK_SHIMMER } from "@/lib/ascii/cellEngine";

interface Props {
  game: GameMeta;
  hovered: boolean;
}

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

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(200, Math.floor(canvas.clientWidth || 300));
      const height = 84;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(width, height, 12);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      field.step(dt);

      const t = now / 1000;
      const p = game.palette.rgbPrimary;
      const s = game.palette.rgbSecondary;
      const boost = hoveredRef.current ? 1.55 : 1;

      field.render(ctx, game.palette.bg, "rgba(255,255,255,0.03)", t, (putCell, cols, rows) => {
        const putText = (
          startX: number,
          y: number,
          text: string,
          rgb: [number, number, number],
          scale: number,
          alpha: number
        ) => {
          for (let i = 0; i < text.length; i++) putCell(startX + i, y, text[i], rgb, scale, alpha);
        };
        if (game.id === "battleship") {
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const wave = Math.sin(c * 0.35 + t * 2.5 * boost + r * 0.8);
              if (wave > 0.62) putCell(c, r, wave > 0.85 ? "≈" : "~", p, INK_GLOW, 0.45);
            }
          }
          const fishX = ((t * 6 * boost) % (cols + 6)) - 3;
          const fishY = Math.floor(rows / 2 + Math.sin(t * 2.2) * 1.2);
          const fish = "><((º>";
          for (let i = 0; i < fish.length; i++) putCell(fishX + i, fishY, fish[i], s, INK_LIT, 0.95);
        } else if (game.id === "chess") {
          const glyphs = ["♔", "♕", "♖", "♗", "♘", "♙"];
          for (let i = 0; i < 6; i++) {
            const c = Math.floor(((i + 0.5) / 6) * cols);
            const r = Math.floor(rows / 2 + Math.sin(t * 2.0 * boost + i * 1.1) * 1.6);
            putCell(c, r, glyphs[i], i % 2 === 0 ? p : s, i === 0 ? INK_LIT : INK_SHIMMER, 0.95);
          }
        } else if (game.id === "bingo") {
          const word = ["B", "I", "N", "G", "O"];
          for (let i = 0; i < 5; i++) {
            const c = Math.floor(((i + 1) / 6) * cols);
            const lit = Math.floor((t * 2.2 * boost) % 6) > i;
            putCell(c, Math.floor(rows / 2), word[i], lit ? p : s, lit ? INK_LIT : INK_GLOW, 0.95);
          }
        } else if (game.id === "dots-boxes") {
          for (let c = 4; c < cols - 4; c += 5) {
            putCell(c, 2, "●", s, INK_GLOW, 0.8);
            putCell(c, 4, "●", s, INK_GLOW, 0.8);
            if (Math.sin(t * 2.4 * boost + c) > 0) {
              putCell(c + 2, 2, "─", p, INK_LIT, 0.9);
              putCell(c, 3, "│", p, INK_LIT, 0.9);
            }
          }
        } else if (game.id === "sos") {
          const seq = ["S", "O", "S"];
          for (let i = 0; i < 9; i++) {
            const c = Math.floor(((i + 0.6) / 10) * cols);
            const ch = seq[i % 3];
            putCell(c, Math.floor(rows / 2 + Math.sin(t * 2 * boost + i) * 1.2), ch, i % 3 === 1 ? s : p, INK_SHIMMER, 0.95);
          }
        } else if (game.id === "hangman") {
          const mid = Math.floor(cols / 2);
          putCell(mid - 3, 1, "+", p, INK_SCALE, 0.9);
          putCell(mid - 2, 1, "-", p, INK_SCALE, 0.9);
          putCell(mid - 1, 1, "+", p, INK_SCALE, 0.9);
          putCell(mid - 1, 2, "O", s, INK_LIT, 0.95);
          putCell(mid - 1, 3, "|", s, INK_LIT, 0.9);
          putCell(mid + 3, 3, "_", p, INK_GLOW, 0.8);
          putCell(mid + 5, 3, "A", p, INK_LIT, 0.95);
        } else if (game.id === "snakes-ladders") {
          for (let i = 0; i < 6; i++) {
            const c = Math.floor(((i + 0.5) / 6) * cols);
            const r = Math.floor(rows / 2 + Math.sin(t * 3 * boost + i) * 1.8);
            putCell(c, r, i % 2 === 0 ? "↑" : "↓", i % 2 === 0 ? p : s, INK_LIT, 0.9);
          }
        } else if (game.id === "gomoku") {
          for (let i = 0; i < 5; i++) {
            const c = Math.floor(cols / 2 - 6 + i * 3);
            const lit = Math.sin(t * 3 * boost - i * 0.5) > -0.2;
            putCell(c, Math.floor(rows / 2), lit ? "●" : "┼", i % 2 === 0 ? p : s, lit ? INK_LIT : INK_GLOW, 0.9);
          }
        } else if (game.id === "connect4") {
          for (let col = 0; col < 7; col++) {
            const cx = Math.floor(((col + 0.8) / 8) * cols);
            const drop = ((t * (1.8 + (col % 3) * 0.5) * boost + col * 0.7) % 1) * (rows - 1);
            putCell(cx, Math.floor(drop), "●", col % 2 === 0 ? p : s, INK_LIT, 0.95);
            putCell(cx, rows - 1, "◎", col % 2 === 0 ? p : s, INK_SCALE, 0.65);
          }
        } else if (game.id === "ultimate-ttt") {
          const marks = ["X", "O", "·"];
          for (let r = 1; r < rows - 1; r += 2) {
            for (let c = 2; c < cols - 2; c += 4) {
              const idx = Math.floor((Math.sin(t * 1.8 * boost + c + r) + 1) * 1.5) % 3;
              putCell(c, r, marks[idx], idx === 0 ? p : s, idx < 2 ? INK_SHIMMER : INK_GLOW, 0.85);
            }
          }
        } else if (game.id === "liars-dice") {
          const faces = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
          for (let i = 0; i < 5; i++) {
            const cx = Math.floor(((i + 0.8) / 6) * cols);
            const cy = Math.floor(rows / 2 + Math.abs(Math.sin(t * 4 * boost + i)) * -2);
            const f = faces[Math.floor(t * 5 + i) % 6];
            putCell(cx, cy, f, i % 2 === 0 ? p : s, INK_LIT, 0.95);
          }
        } else if (game.id === "reversi") {
          const states = ["●", "◐", "○", "◑"];
          for (let c = 3; c < cols - 3; c += 3) {
            const phase = Math.floor((t * 3 * boost + c * 0.3) % 4);
            putCell(c, Math.floor(rows / 2), states[phase], phase < 2 ? p : s, INK_SCALE, 0.9);
          }
        } else if (game.id === "checkers") {
          for (let i = 0; i < 4; i++) {
            const x = ((t * 5 * boost + i * 7) % (cols - 4)) + 2;
            const y = Math.floor(rows / 2 - Math.abs(Math.sin(t * 4 + i)) * 2.2);
            putCell(x, y, i % 2 === 0 ? "⛂" : "⛃", i % 2 === 0 ? p : s, INK_LIT, 0.9);
          }
        } else if (game.id === "mancala") {
          for (let i = 0; i < 8; i++) {
            const ang = t * 2.4 * boost + (i * Math.PI) / 4;
            const cx = cols / 2 + Math.cos(ang) * (cols * 0.34);
            const cy = rows / 2 + Math.sin(ang) * (rows * 0.28);
            putCell(cx, cy, "•", i % 2 === 0 ? p : s, INK_LIT, 0.95);
          }
        } else if (game.id === "arena") {
          const slash = Math.sin(t * 6 * boost) > 0.3;
          const mid = Math.floor(cols / 2);
          const r = Math.floor(rows / 2);
          putCell(mid - 5, r, "o", p, INK_LIT, 1);
          putCell(mid - 4, r, slash ? "/" : "|", p, INK_SCALE, 1);
          putCell(mid + 5, r, "o", s, INK_LIT, 1);
          putCell(mid + 4, r, slash ? "\\" : "|", s, INK_SCALE, 1);
          if (slash) putCell(mid, r, "*", [255, 240, 180], INK_LIT, 1);
        } else if (game.id === "ludo") {
          const midX = Math.floor(cols / 2);
          const midY = Math.floor(rows / 2);
          putText(midX - 4, 1, "[+]", p, INK_SCALE, 0.85);
          putText(midX + 2, 1, "[+]", s, INK_SCALE, 0.85);
          putText(midX - 4, rows - 2, "[+]", [239, 107, 107], INK_SCALE, 0.85);
          putText(midX + 2, rows - 2, "[+]", [82, 226, 152], INK_SCALE, 0.85);
          putText(midX - 1, midY, "★", [245, 200, 95], INK_LIT, 1);
          const step = Math.floor(t * 3 * boost) % 8;
          putCell(midX - 3 + step, midY - 1, "@", p, INK_LIT, 1);
        } else if (game.id === "uno") {
          const pulse = Math.floor(t * 1.5 * boost) % 4;
          const colors: [number, number, number][] = [
            [239, 107, 107],
            [245, 200, 95],
            [82, 226, 152],
            [115, 185, 255],
          ];
          const mid = Math.floor(cols / 2) - 4;
          const r = Math.floor(rows / 2) - 1;
          ["+2", " 7", "Ø ", "↻ "].forEach((lbl, idx) => {
            const lift = idx === pulse ? -1 : 0;
            putText(mid + idx * 3, r + lift, `[${lbl.trim()}]`, colors[idx], INK_LIT, 0.95);
          });
        } else if (game.id === "rummy") {
          const mid = Math.floor(cols / 2) - 6;
          const r = Math.floor(rows / 2);
          putText(mid, r, "[4♠][5♠][6♠]", p, INK_LIT, 0.95);
          putText(mid + 1, r + 1, "PURE SEQ", s, INK_SCALE, 0.75);
        } else if (game.id === "ace") {
          const mid = Math.floor(cols / 2) - 5;
          const r = Math.floor(rows / 2);
          putText(mid, r, "[A♠]", [245, 200, 95], INK_LIT, 1);
          putText(mid + 5, r, "[K♥]", s, INK_SCALE, 0.85);
          putText(mid + 2, r + 1, "THULLA!", [239, 107, 107], INK_LIT, 0.8);
        } else if (game.id === "bluff") {
          const blink = Math.floor(t * 2 * boost) % 2 === 0;
          const mid = Math.floor(cols / 2) - 6;
          const r = Math.floor(rows / 2);
          putText(mid, r, "[?][?][?]", s, INK_LIT, 0.9);
          putText(mid + 1, r + 1, blink ? "BLUFF?!" : "TRUST..", blink ? [239, 107, 107] : p, INK_LIT, 0.85);
        } else if (game.id === "starfighter") {
          const px = Math.floor(cols / 2 + Math.sin(t * 2.5 * boost) * 6);
          const laserY = rows - 2 - (Math.floor(t * 8 * boost) % Math.max(3, rows - 2));
          putCell(Math.floor(cols / 2) - 4, 1, "W", s, INK_LIT, 0.95);
          putCell(Math.floor(cols / 2), 1, "M", s, INK_LIT, 0.95);
          putCell(Math.floor(cols / 2) + 4, 1, "W", s, INK_LIT, 0.95);
          putCell(px, laserY, "|", [245, 200, 95], INK_LIT, 1);
          putText(px - 1, rows - 2, "/A\\", p, INK_LIT, 1);
        } else if (game.id === "jumpman") {
          const ground = rows - 2;
          for (let x = 2; x < cols - 2; x++) {
            putCell(x, ground, "=", s, INK_SCALE, 0.55);
          }
          const jump = Math.max(0, Math.round(Math.sin(t * 4 * boost) * 2));
          putCell(Math.floor(cols / 2) - 3, ground - 1 - jump, "@", p, INK_LIT, 1);
          putCell(Math.floor(cols / 2) + 2, ground - 3, "?", [245, 200, 95], INK_LIT, 1);
          putCell(Math.floor(cols / 2) + 5, ground - 1, "g", [239, 107, 107], INK_LIT, 0.9);
        } else {
          for (let i = 0; i < 9; i++) {
            const c = Math.floor(((i + 0.5) / 9) * cols);
            const r = Math.floor(rows / 2 + Math.sin(t * 2.8 * boost + i * 0.9) * 2);
            putCell(c, r, i % 2 === 0 ? "◈" : "·", i % 2 === 0 ? p : s, INK_SHIMMER, 0.9);
          }
        }
      });

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [game]);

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
      className="w-full h-[84px] block border-b border-[#232734]"
    />
  );
}
