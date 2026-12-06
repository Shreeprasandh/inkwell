"use client";

import { useEffect, useRef } from "react";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SHIMMER, type RGB } from "@/lib/ascii/cellEngine";

interface Swimmer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  color: RGB;
  kind: "koi" | "spark";
}

const KOI_RIGHT = "><((º>";
const KOI_LEFT = "<º))><";

export function LauncherBackground({
  hoverColors,
  hoverGlyph,
}: {
  hoverColors?: [RGB, RGB] | null;
  hoverGlyph?: string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverColorsRef = useRef(hoverColors);
  const hoverGlyphRef = useRef(hoverGlyph);

  useEffect(() => {
    hoverColorsRef.current = hoverColors;
    hoverGlyphRef.current = hoverGlyph;
  }, [hoverColors, hoverGlyph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    const reduceMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const syncSize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w;
      canvas.height = h;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      field.resize(w, h, 20);
    };
    syncSize();
    window.addEventListener("resize", syncSize);

    const palette: RGB[] = [
      [245, 196, 81],
      [56, 189, 248],
      [52, 211, 153],
      [251, 113, 133],
    ];

    const swimmers: Swimmer[] = Array.from({ length: 12 }, (_, i) => {
      const isKoi = i < 4;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      return {
        x: Math.random() * Math.max(40, field.cols),
        y: Math.random() * Math.max(20, field.rows),
        vx: dir * (isKoi ? 4.2 + Math.random() * 2.8 : 2 + Math.random() * 2.5),
        vy: (Math.random() - 0.5) * 1.2,
        dir,
        color: palette[i % palette.length],
        kind: isKoi ? "koi" : "spark",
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
      const tint = hoverColorsRef.current?.[0] ?? [245, 196, 81];
      field.spawnBurst(col, row, tint, 10, "*+·");
      for (const s of swimmers) {
        const dx = s.x - col;
        const dy = s.y - row;
        const dist = Math.hypot(dx, dy);
        if (dist < 16 && dist > 0.1) {
          s.vx = (dx / dist) * 12;
          s.vy = (dy / dist) * 7;
          s.dir = s.vx >= 0 ? 1 : -1;
        }
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    const drawFrame = (t: number) => {
      const hc = hoverColorsRef.current;
      const hg = hoverGlyphRef.current;
      field.render(ctx, "#07080c", "rgba(255,255,255,0.025)", t, (putCell) => {
        for (let idx = 0; idx < swimmers.length; idx++) {
          const s = swimmers[idx];
          const col = hc ? (idx % 2 === 0 ? hc[0] : hc[1]) : s.color;
          if (s.kind === "koi") {
            const str = s.dir >= 0 ? KOI_RIGHT : KOI_LEFT;
            for (let i = 0; i < str.length; i++) {
              putCell(s.x + i, s.y, str[i], col, i === 2 ? INK_LIT : INK_SHIMMER, 0.46);
            }
          } else {
            putCell(s.x, s.y, hg || "◈", col, INK_GLOW, 0.34);
          }
        }
      });
    };

    drawFrame(performance.now() / 1000);
    if (reduceMotion) {
      return () => {
        window.removeEventListener("resize", syncSize);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerdown", onDown);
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
      if (accum < 1 / 28) return;
      const dt = Math.min(0.08, accum);
      accum = 0;

      const hc = hoverColorsRef.current;
      field.step(dt, hc?.[0] ?? [200, 220, 255]);

      const t = now / 1000;
      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;

      for (let i = 0; i < swimmers.length; i++) {
        const s = swimmers[i];
        if (field.pointerActive) {
          const dx = s.x - pc;
          const dy = s.y - pr;
          const d = Math.hypot(dx, dy);
          if (d < 9 && d > 0.1) {
            s.vx += (dx / d) * 16 * dt;
            s.vy += (dy / d) * 10 * dt;
          }
        }

        const targetSpeed = s.kind === "koi" ? 4.8 : 2.6;
        s.vx += (s.dir * targetSpeed - s.vx) * 1.2 * dt;
        s.vy += (Math.sin(t * 1.2 + s.x * 0.15) * 0.7 - s.vy) * 1.4 * dt;

        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.dir = s.vx >= 0 ? 1 : -1;

        if (s.x > field.cols + 8) s.x = -7;
        if (s.x < -8) s.x = field.cols + 7;
        if (s.y > field.rows + 2) s.y = -1;
        if (s.y < -2) s.y = field.rows + 1;

        if (s.kind === "koi") {
          field.depositTrail(s.x, s.y, 0.2, hc ? hc[0] : s.color);
        }
      }

      drawFrame(t);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", syncSize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none z-0" />;
}
