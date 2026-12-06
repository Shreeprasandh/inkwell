"use client";

import { useEffect, useRef } from "react";
import type { GameId, GameMeta, GamePalette } from "@/lib/ai/types";
import { AsciiCanvasField, hash2, INK_GLOW, INK_LIT, INK_SCALE, INK_SHIMMER, type RGB } from "@/lib/ascii/cellEngine";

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
const CARD_SUITS = ["♠", "♥", "♦", "♣"];

export function AmbientAsciiField({
  gameId,
  category,
  palette,
  paused = false,
}: {
  gameId: GameId;
  category: GameMeta["category"];
  palette: GamePalette;
  paused?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    const reduceMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w;
      canvas.height = h;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      field.resize(w, h, 20);
    };
    resize();
    window.addEventListener("resize", resize);

    const walkers: AmbientWalker[] = Array.from({ length: 14 }, (_, i) => {
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      return {
        x: Math.random() * Math.max(40, field.cols),
        y: Math.random() * Math.max(20, field.rows),
        vx: dir * (2 + Math.random() * 3),
        vy: (Math.random() - 0.5) * 1.1,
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
      if (paused) return;
      const col = e.clientX / field.cellW;
      const row = e.clientY / field.cellH;
      const burstColor: RGB = Math.random() < 0.5 ? palette.rgbPrimary : palette.rgbSecondary;
      field.spawnBurst(col, row, burstColor, 10, "*+#·");
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    const onFx = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: string; color?: RGB }>).detail;
      const kind = detail?.kind ?? "capture";
      if (kind === "win") {
        for (let i = 0; i < 6; i++) {
          const cx = field.cols * (0.15 + Math.random() * 0.7);
          const cy = field.rows * (0.15 + Math.random() * 0.65);
          field.spawnBurst(cx, cy, i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary, 18, "*+#◈★", 7);
        }
      } else if (kind === "lose") {
        for (let i = 0; i < 4; i++) {
          const cx = field.cols * (0.15 + Math.random() * 0.7);
          const cy = field.rows * (0.1 + Math.random() * 0.35);
          field.spawnBurst(cx, cy, [244, 63, 94], 16, "✕×·░", 14);
        }
      } else if (kind === "explosion") {
        field.spawnBurst(field.cols * 0.5, field.rows * 0.45, detail?.color ?? palette.rgbSecondary, 20, "*☼+#@", 5);
      } else {
        field.spawnBurst(field.cols * (0.3 + Math.random() * 0.4), field.rows * 0.45, detail?.color ?? palette.rgbPrimary, 14, "*+·");
      }
    };
    window.addEventListener("inkwell-fx", onFx);

    const drawScene = (t: number) => {
      field.render(ctx, palette.bg, "rgba(255,255,255,0.025)", t, (putCell, cols, rows) => {
        if (gameId === "battleship") {
          for (let r = 1; r < rows; r += 3) {
            for (let c = 1; c < cols; c += 5) {
              const wave = Math.sin(c * 0.25 + t * 1.4 + r);
              if (wave > 0.4) {
                putCell(c, r, wave > 0.78 ? "≈" : "~", palette.rgbPrimary, INK_GLOW, 0.28);
              }
            }
          }
          walkers.slice(0, 4).forEach((w, idx) => {
            const fish = w.dir >= 0 ? KOI_R : KOI_L;
            const col = idx % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            for (let i = 0; i < fish.length; i++) {
              putCell(w.x + i, w.y, fish[i], col, i === 2 ? INK_LIT : INK_SHIMMER, 0.42);
            }
          });
        } else if (category === "MIND" || gameId === "twenty-q") {
          const cx = cols / 2;
          const cy = rows / 2;
          for (let ring = 0; ring < 2; ring++) {
            const radius = ((t * 4 + ring * 18) % Math.max(cols, rows)) * 0.68;
            for (let a = 0; a < 24; a++) {
              const ang = (a / 24) * Math.PI * 2;
              putCell(
                cx + Math.cos(ang) * radius,
                cy + Math.sin(ang) * radius * 0.55,
                a % 2 === 0 ? "◈" : "·",
                ring === 0 ? palette.rgbPrimary : palette.rgbSecondary,
                INK_SHIMMER,
                0.28,
              );
            }
          }
        } else if (category === "CARD" || gameId === "liars-dice") {
          walkers.forEach((w, i) => {
            const ch = gameId === "liars-dice" ? ["⚀", "⚂", "⚄", "⚅"][i % 4] : CARD_SUITS[i % 4];
            const rgb = i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            field.depositTrail(w.x, w.y, 0.12, rgb);
            putCell(w.x, w.y, ch, rgb, INK_SHIMMER, 0.36);
          });
        } else if (category === "PAPER") {
          const tick = Math.floor(t * 2);
          for (let r = 2; r < rows; r += 4) {
            for (let c = 2; c < cols; c += 6) {
              const h = hash2(c, r, Math.floor(tick / 4));
              if (h > 0.78) {
                putCell(c, r, h > 0.9 ? "+" : "·", palette.rgbPrimary, INK_GLOW, 0.25);
              }
            }
          }
        } else if (category === "ARCADE") {
          walkers.forEach((w, i) => {
            const ch = gameId === "starfighter" ? (i % 3 === 0 ? "+" : "·") : i % 2 === 0 ? "▪" : "·";
            const rgb = i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            putCell(w.x, w.y, ch, rgb, INK_GLOW, 0.3);
          });
        } else {
          // BOARD & STRATEGY subtle drifting lattice + theme glyphs
          const glyphs =
            gameId === "chess"
              ? ["♔", "♘", "♗", "·"]
              : gameId === "connect4"
                ? ["◉", "◎", "·", "+"]
                : ["◈", "+", "·", "*"];
          walkers.forEach((w, i) => {
            const ch = glyphs[i % glyphs.length];
            const rgb = i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
            field.depositTrail(w.x, w.y, 0.12, rgb);
            putCell(w.x, w.y, ch, rgb, i % 4 === 0 ? INK_SCALE : INK_SHIMMER, 0.34);
          });
        }
      });
    };

    // Draw one initial frame cleanly even if reduced motion or paused
    drawScene(performance.now() / 1000);
    if (reduceMotion || paused) {
      return () => {
        window.removeEventListener("resize", resize);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("inkwell-fx", onFx);
      };
    }

    let raf = 0;
    let last = performance.now();
    let accum = 0;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        last = now;
        return;
      }
      const rawDt = Math.min(0.08, (now - last) / 1000);
      accum += rawDt;
      last = now;
      if (accum < 1 / 28) return; // Cap ambient field to ~28fps for battery/GPU friendliness
      const dt = Math.min(0.08, accum);
      accum = 0;

      field.step(dt, palette.rgbPrimary);
      const t = now / 1000;
      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;

      for (const w of walkers) {
        if (field.pointerActive) {
          const dx = w.x - pc;
          const dy = w.y - pr;
          const d = Math.hypot(dx, dy);
          if (d < 9 && d > 0.1) {
            w.vx += (dx / d) * 14 * dt;
            w.vy += (dy / d) * 8 * dt;
          }
        }
        w.vx += (w.dir * 3.2 - w.vx) * 1.1 * dt;
        w.vy += (Math.sin(t * 1.2 + w.phase) * 0.8 - w.vy) * 1.2 * dt;
        w.x += w.vx * dt;
        w.y += w.vy * dt;
        w.dir = w.vx >= 0 ? 1 : -1;

        if (w.x > field.cols + 8) w.x = -7;
        if (w.x < -8) w.x = field.cols + 7;
        if (w.y > field.rows + 2) w.y = -1;
        if (w.y < -2) w.y = field.rows + 1;
      }

      drawScene(t);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("inkwell-fx", onFx);
    };
  }, [gameId, category, palette, paused]);

  return <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none z-0" />;
}
