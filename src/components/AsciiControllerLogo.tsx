"use client";

import { useEffect, useRef } from "react";
import {
  AsciiCanvasField,
  AsciiSpringLayer,
  INK_GLOW,
  INK_LIT,
  INK_SCALE,
  INK_SHIMMER,
  pickRandomBurstShape,
  pickRandomFxPalette,
  type RGB,
} from "@/lib/ascii/cellEngine";
import { getPrefsSnapshot } from "@/lib/games/stats";
import { sfx } from "@/lib/sound/sfx";

// Detailed 38-col x 8-row symmetric arcade controller art + framing glyphs
const HERO_CONTROLLER_ART = [
  "╔════════════════════════════════════╗",
  "║    .------------------------.      ║",
  "║   /     _              (Y)   \\     ║",
  "║  |    _| |_   [=][=] (X) (B)  |    ║",
  "║  |   |_   _|    ::     (A)    |    ║",
  "║  |     |_|   .------.         |    ║",
  "║   \\_________/        \\_______/     ║",
  "╚════════════════════════════════════╝",
];

export function AsciiControllerLogo() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fieldRef = useRef<AsciiCanvasField | null>(null);
  const springRef = useRef<AsciiSpringLayer | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    const spring = new AsciiSpringLayer();
    fieldRef.current = field;
    springRef.current = spring;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = 280;
    const height = 104;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    field.resize(width, height, 10);

    const startR = Math.max(0, Math.floor((field.rows - HERO_CONTROLLER_ART.length) / 2));
    const startC = Math.max(0, Math.floor((field.cols - HERO_CONTROLLER_ART[0].length) / 2));
    const gridCells: Array<{ col: number; row: number; ch: string; rgb: RGB; kind: number; alpha: number }> = [];

    for (let r = 0; r < HERO_CONTROLLER_ART.length; r++) {
      const line = HERO_CONTROLLER_ART[r];
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        if (ch === " ") continue;
        let rgb: RGB = [164, 164, 164];
        let kind = INK_GLOW;
        let alpha = 0.85;

        if (ch === "A") {
          rgb = [52, 211, 153];
          kind = INK_LIT;
          alpha = 1;
        } else if (ch === "B") {
          rgb = [251, 113, 133];
          kind = INK_LIT;
          alpha = 1;
        } else if (ch === "X") {
          rgb = [56, 189, 248];
          kind = INK_LIT;
          alpha = 1;
        } else if (ch === "Y") {
          rgb = [245, 196, 81];
          kind = INK_LIT;
          alpha = 1;
        } else if ("╔╗╚╝═║".includes(ch)) {
          rgb = [245, 196, 81];
          kind = INK_SHIMMER;
          alpha = 0.65;
        } else if ("_|=[]".includes(ch)) {
          rgb = [224, 224, 224];
          kind = INK_SCALE;
          alpha = 0.9;
        }

        gridCells.push({ col: startC + c, row: startR + r, ch, rgb, kind, alpha });
      }
    }
    spring.setFromGrid(gridCells);

    let raf = 0;
    let last = performance.now();

    const onPointerDownRgb = (): RGB => {
      const prefs = getPrefsSnapshot();
      if (prefs.fxColorMode === "theme") return [245, 196, 81];
      const pal = pickRandomFxPalette(undefined, undefined, true);
      return pal[0];
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;

      const trailPalette =
        getPrefsSnapshot().fxColorMode === "prismatic"
          ? [
              [56, 189, 248],
              [245, 196, 81],
              [52, 211, 153],
              [251, 113, 133],
            ][Math.floor(t * 2) % 4] as RGB
          : ([245, 196, 81] as RGB);

      field.step(dt, trailPalette);
      void onPointerDownRgb;
      spring.step(
        dt,
        field.pointerX / field.cellW,
        field.pointerY / field.cellH,
        field.pointerActive,
        { pushRadius: 6.5, pushForce: 110, spring: 42, damping: 0.84, scrambleRate: 0.045 },
      );

      field.render(ctx, "#070707", "rgba(255,255,255,0.024)", t, (putCell) => {
        for (const cell of spring.cells) {
          const isDisplaced = Math.abs(cell.dx) > 0.12 || Math.abs(cell.dy) > 0.12;
          const isBtn = "ABXY".includes(cell.ch);
          const ch = isBtn && !isDisplaced ? cell.ch : cell.scrambleUntil > 0 || !isBtn ? cell.scrambleCh : cell.ch;
          putCell(
            cell.ox + cell.dx,
            cell.oy + cell.dy,
            ch,
            cell.rgb,
            isBtn || isDisplaced ? INK_LIT : cell.kind,
            cell.alpha,
          );
        }
      });
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const field = fieldRef.current;
    if (!field) return;
    const rect = e.currentTarget.getBoundingClientRect();
    field.pointerX = ((e.clientX - rect.left) / rect.width) * 280;
    field.pointerY = ((e.clientY - rect.top) / rect.height) * 104;
    field.pointerActive = true;
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const field = fieldRef.current;
    const spring = springRef.current;
    if (!field || !spring) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 280;
    const y = ((e.clientY - rect.top) / rect.height) * 104;
    const col = x / field.cellW;
    const row = y / field.cellH;
    const prefs = getPrefsSnapshot();
    const isPrismatic = prefs.fxColorMode === "prismatic";
    // Zone-aware bias near ABXY right cluster vs full rainbow rotation
    const zoneHint: RGB | undefined =
      col > 27 && row < 5
        ? [245, 196, 81]
        : col > 29 && row >= 5
          ? [251, 113, 133]
          : col > 24 && col <= 29 && row >= 4
            ? [56, 189, 248]
            : undefined;
    const colors = pickRandomFxPalette(zoneHint, undefined, isPrismatic);
    const shape = pickRandomBurstShape();
    spring.triggerBurst(col, row, 14, 34);
    field.spawnFxBurst(col, row, { colors, shape, count: 22 });
    sfx.coin();
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => {
        if (fieldRef.current) fieldRef.current.pointerActive = false;
      }}
      onClick={handleClick}
      className="w-[260px] sm:w-[280px] h-[96px] sm:h-[104px] shrink-0 cursor-pointer border border-[#2e2e2e] hover:border-[#f5c451] transition-colors bg-[#070707]"
      title="INKWELL — Move cursor to scatter, click to burst!"
    />
  );
}
