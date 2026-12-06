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
        if (game.id === "battleship") {
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const wave = Math.sin(c * 0.35 + t * 2.5 * boost + r * 0.8);
              if (wave > 0.62) {
                putCell(c, r, wave > 0.85 ? "≈" : "~", p, INK_GLOW, 0.45);
              }
            }
          }
          const fishX = ((t * 6 * boost) % (cols + 6)) - 3;
          const fishY = Math.floor(rows / 2 + Math.sin(t * 2.2) * 1.2);
          const fish = "><((º>";
          for (let i = 0; i < fish.length; i++) {
            putCell(fishX + i, fishY, fish[i], s, INK_LIT, 0.95);
          }
        } else if (game.id === "chess") {
          const glyphs = ["♔", "♕", "♖", "♗", "♘", "♙"];
          for (let i = 0; i < 6; i++) {
            const c = Math.floor(((i + 0.5) / 6) * cols);
            const r = Math.floor(rows / 2 + Math.sin(t * 2.0 * boost + i * 1.1) * 1.6);
            putCell(c, r, glyphs[i], i % 2 === 0 ? p : s, i === 0 ? INK_LIT : INK_SHIMMER, 0.95);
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
