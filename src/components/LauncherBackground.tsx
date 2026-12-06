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

export function LauncherBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(w, h, 18);
    };
    syncSize();
    window.addEventListener("resize", syncSize);

    const palette: RGB[] = [
      [245, 196, 81],  // gold
      [56, 189, 248],  // sonar cyan
      [52, 211, 153],  // mint
      [251, 113, 133], // coral
    ];

    const swimmers: Swimmer[] = Array.from({ length: 14 }, (_, i) => {
      const isKoi = i < 5;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      return {
        x: Math.random() * Math.max(40, field.cols),
        y: Math.random() * Math.max(20, field.rows),
        vx: dir * (isKoi ? 4.5 + Math.random() * 3.5 : 2 + Math.random() * 3),
        vy: (Math.random() - 0.5) * 1.4,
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
      field.spawnBurst(col, row, [245, 196, 81], 12, "*+·");
      // Startle nearby swimmers
      for (const s of swimmers) {
        const dx = s.x - col;
        const dy = s.y - row;
        const dist = Math.hypot(dx, dy);
        if (dist < 18 && dist > 0.1) {
          s.vx = (dx / dist) * 14;
          s.vy = (dy / dist) * 8;
          s.dir = s.vx >= 0 ? 1 : -1;
        }
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      field.step(dt);

      const t = now / 1000;
      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;

      for (const s of swimmers) {
        // Gentle pointer avoidance
        if (field.pointerActive) {
          const dx = s.x - pc;
          const dy = s.y - pr;
          const d = Math.hypot(dx, dy);
          if (d < 10 && d > 0.1) {
            s.vx += (dx / d) * 18 * dt;
            s.vy += (dy / d) * 12 * dt;
          }
        }

        // Cruise speed damping
        const targetSpeed = s.kind === "koi" ? 5.5 : 2.8;
        s.vx += (s.dir * targetSpeed - s.vx) * 1.2 * dt;
        s.vy += (Math.sin(t * 1.3 + s.x * 0.15) * 0.8 - s.vy) * 1.4 * dt;

        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.dir = s.vx >= 0 ? 1 : -1;

        if (s.x > field.cols + 8) s.x = -7;
        if (s.x < -8) s.x = field.cols + 7;
        if (s.y > field.rows + 2) s.y = -1;
        if (s.y < -2) s.y = field.rows + 1;

        if (s.kind === "koi") {
          field.depositTrail(s.x, s.y, 0.25, s.color);
        }
      }

      field.render(ctx, "#07080c", "rgba(255,255,255,0.028)", t, (putCell) => {
        for (const s of swimmers) {
          if (s.kind === "koi") {
            const str = s.dir >= 0 ? KOI_RIGHT : KOI_LEFT;
            for (let i = 0; i < str.length; i++) {
              putCell(s.x + i, s.y, str[i], s.color, i === 2 ? INK_LIT : INK_SHIMMER, 0.52);
            }
          } else {
            putCell(s.x, s.y, "◈", s.color, INK_GLOW, 0.38);
          }
        }
      });

      raf = requestAnimationFrame(loop);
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
