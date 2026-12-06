"use client";

import { useEffect, useRef } from "react";
import type { GameId, GamePalette } from "@/lib/ai/types";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SHIMMER, type RGB } from "@/lib/ascii/cellEngine";

interface AmbientWalker {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  phase: number;
}

const KOI_R = "><((º>";
const KOI_L = "<º))><";

export function AmbientAsciiField({ gameId, palette }: { gameId: GameId; palette: GamePalette }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(w, h, 18);
    };
    resize();
    window.addEventListener("resize", resize);

    const walkers: AmbientWalker[] = Array.from({ length: 16 }, (_, i) => {
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      return {
        x: Math.random() * Math.max(40, field.cols),
        y: Math.random() * Math.max(20, field.rows),
        vx: dir * (2.5 + Math.random() * 3.5),
        vy: (Math.random() - 0.5) * 1.2,
        dir,
        phase: Math.random() * Math.PI * 2,
      };
    });

    const onMove = (e: PointerEvent) => {
      field.pointerX = e.clientX;
      field.pointerY = e.clientY;
      field.pointerActive = true;
    };

    const onDown = (e: PointerEvent) => {
      const col = e.clientX / field.cellW;
      const row = e.clientY / field.cellH;
      const burstColor: RGB = Math.random() < 0.5 ? palette.rgbPrimary : palette.rgbSecondary;
      field.spawnBurst(col, row, burstColor, 14, "*+#·");
      for (const w of walkers) {
        const dx = w.x - col;
        const dy = w.y - row;
        const d = Math.hypot(dx, dy);
        if (d < 20 && d > 0.1) {
          w.vx = (dx / d) * 14;
          w.vy = (dy / d) * 9;
          w.dir = w.vx >= 0 ? 1 : -1;
        }
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    const onFx = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: string }>).detail;
      const kind = detail?.kind ?? "capture";
      if (kind === "win") {
        for (let i = 0; i < 8; i++) {
          const cx = field.cols * (0.15 + Math.random() * 0.7);
          const cy = field.rows * (0.15 + Math.random() * 0.65);
          field.spawnBurst(cx, cy, i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary, 24, "*+#◈★", 7);
        }
      } else if (kind === "lose") {
        for (let i = 0; i < 6; i++) {
          const cx = field.cols * (0.15 + Math.random() * 0.7);
          const cy = field.rows * (0.1 + Math.random() * 0.35);
          field.spawnBurst(cx, cy, [244, 63, 94], 20, "✕×·░", 14);
        }
      } else if (kind === "explosion") {
        field.spawnBurst(field.cols * 0.5, field.rows * 0.45, palette.rgbSecondary, 28, "*☼+#@", 5);
      } else {
        field.spawnBurst(field.cols * (0.3 + Math.random() * 0.4), field.rows * 0.45, palette.rgbPrimary, 18, "*+·");
      }
    };
    window.addEventListener("inkwell-fx", onFx);

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      field.step(dt);
      const t = now / 1000;

      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;

      for (const w of walkers) {
        if (field.pointerActive) {
          const dx = w.x - pc;
          const dy = w.y - pr;
          const d = Math.hypot(dx, dy);
          if (d < 10 && d > 0.1) {
            w.vx += (dx / d) * 16 * dt;
            w.vy += (dy / d) * 10 * dt;
          }
        }
        w.vx += (w.dir * 3.8 - w.vx) * 1.1 * dt;
        w.vy += (Math.sin(t * 1.4 + w.phase) * 0.9 - w.vy) * 1.3 * dt;
        w.x += w.vx * dt;
        w.y += w.vy * dt;
        w.dir = w.vx >= 0 ? 1 : -1;

        if (w.x > field.cols + 8) w.x = -7;
        if (w.x < -8) w.x = field.cols + 7;
        if (w.y > field.rows + 2) w.y = -1;
        if (w.y < -2) w.y = field.rows + 1;
      }

      field.render(ctx, palette.bg, "rgba(255,255,255,0.032)", t, (putCell, cols, rows) => {
        if (gameId === "battleship") {
          for (let r = 1; r < rows; r += 3) {
            for (let c = 1; c < cols; c += 4) {
              const wave = Math.sin(c * 0.25 + t * 1.6 + r);
              if (wave > 0.35) {
                putCell(c, r, wave > 0.75 ? "≈" : "~", palette.rgbPrimary, INK_GLOW, 0.34);
              }
            }
          }
          walkers.slice(0, 5).forEach((w, idx) => {
            const fish = w.dir >= 0 ? KOI_R : KOI_L;
            const col = idx % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            for (let i = 0; i < fish.length; i++) {
              putCell(w.x + i, w.y, fish[i], col, i === 2 ? INK_LIT : INK_SHIMMER, 0.52);
            }
          });
        } else if (gameId === "twenty-q") {
          const cx = cols / 2;
          const cy = rows / 2;
          for (let ring = 0; ring < 2; ring++) {
            const radius = ((t * 5 + ring * 18) % Math.max(cols, rows)) * 0.7;
            for (let a = 0; a < 28; a++) {
              const ang = (a / 28) * Math.PI * 2;
              putCell(
                cx + Math.cos(ang) * radius,
                cy + Math.sin(ang) * radius * 0.55,
                a % 2 === 0 ? "◈" : "·",
                ring === 0 ? palette.rgbPrimary : palette.rgbSecondary,
                INK_SHIMMER,
                0.36,
              );
            }
          }
        } else {
          const glyphs =
            gameId === "chess"
              ? ["♔", "♘", "♗", "·", "+"]
              : gameId === "liars-dice"
                ? ["⚀", "⚂", "⚄", "⚅", "·"]
                : gameId === "arena"
                  ? ["*", "/", "\\", "+", "·"]
                  : gameId === "connect4"
                    ? ["◉", "◎", "·", "+"]
                    : ["◈", "+", "·", "*"];

          walkers.forEach((w, i) => {
            const ch = glyphs[i % glyphs.length];
            const rgb = i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            field.depositTrail(w.x, w.y, 0.16, rgb);
            putCell(w.x, w.y, ch, rgb, i % 4 === 0 ? INK_LIT : INK_SHIMMER, 0.44);
          });
        }
      });

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("inkwell-fx", onFx);
    };
  }, [gameId, palette]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
}
