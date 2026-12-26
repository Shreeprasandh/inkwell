"use client";

import { useEffect, useRef } from "react";
import {
  AsciiCanvasField,
  INK_GLOW,
  pickRandomBurstShape,
  pickRandomFxPalette,
  type RGB,
} from "@/lib/ascii/cellEngine";
import { getPrefsSnapshot, resolveReducedMotion, subscribePrefs } from "@/lib/games/stats";

interface Swimmer {
  ox: number;
  oy: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  svx: number;
  svy: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  color: RGB;
  ch: string;
  kind: "koi" | "icon";
}

interface DropStreak {
  col: number;
  y: number;
  spd: number;
  len: number;
  tintIdx: number;
}

interface Shockwave {
  col: number;
  row: number;
  radius: number;
  maxRadius: number;
  color: RGB;
}

const ICON_POOL = ["K", "S", "H", "D", "C", "+", "#", "*", "6", "◈", "$"];
const CONTOUR_RAMP = " ·:;+*";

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
    let reduceMotion = resolveReducedMotion();
    const unsubPrefs = subscribePrefs(() => {
      reduceMotion = resolveReducedMotion();
    });

    const syncSize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(w, h, 18);
    };
    syncSize();
    window.addEventListener("resize", syncSize);

    const palette: RGB[] = [
      [245, 196, 81],
      [56, 189, 248],
      [52, 211, 153],
      [251, 113, 133],
      [192, 132, 252],
    ];

    const swimmers: Swimmer[] = Array.from({ length: 24 }, (_, i) => {
      const isKoi = i < 5;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const x = Math.random() * Math.max(40, field.cols);
      const y = Math.random() * Math.max(20, field.rows);
      return {
        ox: x,
        oy: y,
        x,
        y,
        dx: 0,
        dy: 0,
        svx: 0,
        svy: 0,
        vx: dir * (isKoi ? 4.4 + Math.random() * 2.5 : 1.6 + Math.random() * 2.4),
        vy: (Math.random() - 0.5) * 0.9,
        dir,
        color: palette[i % palette.length],
        ch: ICON_POOL[i % ICON_POOL.length],
        kind: isKoi ? "koi" : "icon",
      };
    });

    const streaks: DropStreak[] = Array.from({ length: 18 }, (_, i) => ({
      col: Math.floor(((i + 0.5) / 18) * Math.max(40, field.cols)),
      y: Math.random() * Math.max(20, field.rows),
      spd: 5 + Math.random() * 8,
      len: 4 + (i % 5),
      tintIdx: i % palette.length,
    }));

    const shockwaves: Shockwave[] = [];

    const onMove = (e: PointerEvent) => {
      field.pointerX = e.clientX;
      field.pointerY = e.clientY;
      field.pointerActive = true;
    };

    const onDown = (e: PointerEvent) => {
      const col = e.clientX / field.cellW;
      const row = e.clientY / field.cellH;
      const prefs = getPrefsSnapshot();
      const isPrismatic = prefs.fxColorMode === "prismatic";
      const hc = hoverColorsRef.current;
      const colors = pickRandomFxPalette(hc?.[0], hc?.[1], isPrismatic);
      const shape = isPrismatic ? pickRandomBurstShape() : "supernova-ring";
      field.spawnFxBurst(col, row, { colors, shape, count: 22 });
      shockwaves.push({
        col,
        row,
        radius: 1,
        maxRadius: 20 + Math.floor(Math.random() * 8),
        color: colors[Math.floor(Math.random() * colors.length)],
      });
      if (isPrismatic && colors.length > 1) {
        shockwaves.push({
          col,
          row,
          radius: 0.4,
          maxRadius: 14,
          color: colors[1],
        });
      }
      for (const s of swimmers) {
        const dx = s.x + s.dx - col;
        const dy = s.y + s.dy - row;
        const dist = Math.hypot(dx, dy);
        if (dist < 22 && dist > 0.1) {
          const push = (1 - dist / 22) * 28;
          s.svx += (dx / dist) * push;
          s.svy += (dy / dist) * push * 0.65;
        }
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    const drawFrame = (t: number) => {
      const hc = hoverColorsRef.current;
      const hg = hoverGlyphRef.current;
      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;

      field.render(ctx, "#070707", "rgba(255,255,255,0.024)", t, (putCell, cols, rows) => {
        const waveCol = hc?.[0] ?? [120, 120, 120];
        const secCol = hc?.[1] ?? [168, 168, 168];

        // Layer 1: Subtle ambient halftone contour field (never competes with foreground cards)
        for (let r = 1; r < rows; r += 2) {
          for (let c = 1; c < cols; c += 3) {
            const wave = Math.sin(c * 0.085 + t * 0.65) * Math.cos(r * 0.14 - t * 0.45);
            if (wave > 0.46) {
              let drawC = c;
              let drawR = r;
              let alpha = 0.02 + (wave - 0.46) * 0.045;
              if (field.pointerActive) {
                const d = Math.hypot(c - pc, r - pr);
                if (d < 9 && d > 0.1) {
                  const push = (1 - d / 9) ** 2 * 1.8;
                  drawC += ((c - pc) / d) * push;
                  drawR += ((r - pr) / d) * push * 0.7;
                  alpha = Math.min(0.11, alpha + 0.05);
                }
              }
              const idx = Math.min(CONTOUR_RAMP.length - 1, Math.floor((wave - 0.3) * 6));
              const ch = hg && wave > 0.88 ? hg : CONTOUR_RAMP[idx];
              putCell(drawC, drawR, ch, wave > 0.75 ? secCol : waveCol, INK_GLOW, alpha);
            }
          }
        }

        // Layer 2: Expanding click ripple rings (quiet monochrome pulse)
        for (const sw of shockwaves) {
          const alpha = Math.max(0, 1 - sw.radius / sw.maxRadius) * 0.28;
          const pts = Math.max(12, Math.floor(sw.radius * 2.5));
          for (let a = 0; a < pts; a++) {
            const ang = (a / pts) * Math.PI * 2;
            const rc = sw.col + Math.cos(ang) * sw.radius;
            const rr = sw.row + Math.sin(ang) * sw.radius * 0.55;
            putCell(rc, rr, "·", sw.color, INK_GLOW, alpha);
          }
        }
      });
    };

    drawFrame(performance.now() / 1000);
    if (reduceMotion) {
      return () => {
        unsubPrefs();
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
      const trailTint =
        hc?.[0] ??
        (getPrefsSnapshot().fxColorMode === "prismatic"
          ? palette[Math.floor((now / 900) % palette.length)]
          : [212, 212, 212]);
      field.step(dt, trailTint);

      const t = now / 1000;
      const pc = field.pointerX / field.cellW;
      const pr = field.pointerY / field.cellH;
      const damp = Math.pow(0.84, dt * 60);

      for (const st of streaks) {
        st.y += st.spd * dt;
        if (st.y - st.len > field.rows) {
          st.y = 0;
          st.col = Math.floor(Math.random() * Math.max(40, field.cols));
        }
      }

      for (let i = shockwaves.length - 1; i >= 0; i--) {
        shockwaves[i].radius += 26 * dt;
        if (shockwaves[i].radius >= shockwaves[i].maxRadius) {
          shockwaves.splice(i, 1);
        }
      }

      for (let i = 0; i < swimmers.length; i++) {
        const s = swimmers[i];
        if (field.pointerActive) {
          const rx = s.x + s.dx - pc;
          const ry = s.y + s.dy - pr;
          const d = Math.hypot(rx, ry);
          if (d < 12 && d > 0.1) {
            const push = (1 - d / 12) ** 2 * 95 * dt;
            s.svx += (rx / d) * push;
            s.svy += (ry / d) * push * 0.65;
          }
        }

        // Spring pull back toward swimmer trajectory
        s.svx += -s.dx * 24 * dt;
        s.svy += -s.dy * 24 * dt;
        s.svx *= damp;
        s.svy *= damp;
        s.dx += s.svx * dt;
        s.dy += s.svy * dt;

        const targetSpeed = s.kind === "koi" ? 4.8 : 2.3;
        s.vx += (s.dir * targetSpeed - s.vx) * 1.2 * dt;
        s.vy += (Math.sin(t * 1.1 + s.x * 0.12) * 0.7 - s.vy) * 1.3 * dt;

        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.dir = s.vx >= 0 ? 1 : -1;

        if (s.x > field.cols + 8) s.x = -7;
        if (s.x < -8) s.x = field.cols + 7;
        if (s.y > field.rows + 2) s.y = -1;
        if (s.y < -2) s.y = field.rows + 1;

        if (s.kind === "koi") {
          field.depositTrail(s.x + s.dx, s.y + s.dy, 0.22, hc ? hc[0] : s.color);
        }
      }

      drawFrame(t);
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      unsubPrefs();
      window.removeEventListener("resize", syncSize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return <canvas ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none z-0" />;
}
