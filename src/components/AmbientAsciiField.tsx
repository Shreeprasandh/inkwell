"use client";

import { useEffect, useRef } from "react";
import type { GameId, GamePalette } from "@/lib/ai/types";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SHIMMER } from "@/lib/ascii/cellEngine";

export function AmbientAsciiField({ gameId, palette }: { gameId: GameId; palette: GamePalette }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fieldRef = useRef<AsciiCanvasField | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    fieldRef.current = field;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(w, h, 20);
    };
    resize();
    window.addEventListener("resize", resize);

    const onMove = (e: PointerEvent) => {
      field.pointerX = e.clientX;
      field.pointerY = e.clientY;
      field.pointerActive = true;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      field.step(dt);
      const t = now / 1000;

      field.render(ctx, palette.bg, "rgba(255,255,255,0.024)", t, (putCell, cols, rows) => {
        if (gameId === "battleship") {
          for (let r = 2; r < rows; r += 4) {
            for (let c = 1; c < cols; c += 5) {
              const w = Math.sin(c * 0.25 + t * 1.4 + r);
              if (w > 0.45) putCell(c, r, w > 0.8 ? "≈" : "~", palette.rgbPrimary, INK_GLOW, 0.2);
            }
          }
          const fx = ((t * 3.5) % (cols + 10)) - 5;
          const fy = Math.floor(rows * 0.84 + Math.sin(t * 1.5) * 1.5);
          const fish = "><((º>";
          for (let i = 0; i < fish.length; i++) {
            putCell(fx + i, fy, fish[i], palette.rgbSecondary, INK_GLOW, 0.26);
          }
        } else if (gameId === "twenty-q") {
          const cx = cols / 2;
          const cy = rows / 2;
          const radius = (t * 4.5) % Math.max(cols, rows);
          for (let a = 0; a < 24; a++) {
            const ang = (a / 24) * Math.PI * 2;
            const px = cx + Math.cos(ang) * radius * 0.6;
            const py = cy + Math.sin(ang) * radius * 0.35;
            putCell(px, py, "◈", palette.rgbPrimary, INK_SHIMMER, 0.2);
          }
        } else if (gameId === "arena") {
          for (let i = 0; i < 20; i++) {
            const c = Math.floor(((i * 7.3) % cols));
            const r = rows - 1 - Math.floor((t * (2 + (i % 3)) + i * 3) % rows);
            putCell(c, r, i % 2 === 0 ? "*" : "'", i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary, INK_LIT, 0.24);
          }
        } else {
          for (let i = 0; i < 20; i++) {
            const c = Math.floor(((Math.sin(t * 0.25 + i * 2.1) + 1) * 0.5) * cols);
            const r = Math.floor(((Math.cos(t * 0.2 + i * 1.7) + 1) * 0.5) * rows);
            putCell(
              c,
              r,
              i % 3 === 0 ? "+" : "·",
              i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary,
              i % 4 === 0 ? INK_SHIMMER : INK_GLOW,
              0.24,
            );
          }
        }
      });

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
    };
  }, [gameId, palette]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 w-full h-full pointer-events-none z-0 opacity-85"
    />
  );
}
