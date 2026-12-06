"use client";

import { useEffect, useRef } from "react";
import { AsciiCanvasField, INK_GLOW, INK_LIT, INK_SCALE, INK_SHIMMER } from "@/lib/ascii/cellEngine";
import { sfx } from "@/lib/sound/sfx";

const CONTROLLER_ART = [
  "   .-----------------.   ",
  "  /  _           (Y)  \\  ",
  " | _| |_      (X)   (B)| ",
  " ||_   _|  ===   (A)   | ",
  " |  |_|   [o o]        | ",
  "  \\   .-----------.   /  ",
  "   '-'             '-'   ",
];

export function AsciiControllerLogo() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fieldRef = useRef<AsciiCanvasField | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    fieldRef.current = field;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = 236;
    const height = 98;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    field.resize(width, height, 13);

    let raf = 0;
    let last = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      field.step(dt);

      const t = now / 1000;
      field.render(ctx, "#07080c", "rgba(255,255,255,0.03)", t, (putCell, cols, rows) => {
        const startR = Math.max(0, Math.floor((rows - CONTROLLER_ART.length) / 2));
        const startC = Math.max(0, Math.floor((cols - CONTROLLER_ART[0].length) / 2));

        for (let r = 0; r < CONTROLLER_ART.length; r++) {
          const line = CONTROLLER_ART[r];
          for (let c = 0; c < line.length; c++) {
            const ch = line[c];
            if (ch === " ") continue;
            const cc = startC + c;
            const rr = startR + r;

            // Button highlights
            if (ch === "Y" || ch === "X" || ch === "B" || ch === "A") {
              const pulse = Math.sin(t * 3.2 + c * 0.6) > 0.35;
              const color: [number, number, number] =
                ch === "A"
                  ? [52, 211, 153]
                  : ch === "B"
                    ? [251, 113, 133]
                    : ch === "X"
                      ? [56, 189, 248]
                      : [245, 196, 81];
              putCell(cc, rr, ch, color, pulse ? INK_LIT : INK_SHIMMER, 1);
            } else if (ch === "_" || ch === "|" || ch === "=") {
              putCell(cc, rr, ch, [226, 223, 213], INK_SCALE, 0.85);
            } else {
              putCell(cc, rr, ch, [148, 163, 184], INK_GLOW, 0.8);
            }
          }
        }
      });

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const field = fieldRef.current;
    if (!field) return;
    const rect = e.currentTarget.getBoundingClientRect();
    field.pointerX = e.clientX - rect.left;
    field.pointerY = e.clientY - rect.top;
    field.pointerActive = true;
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const field = fieldRef.current;
    if (!field) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const col = (e.clientX - rect.left) / field.cellW;
    const row = (e.clientY - rect.top) / field.cellH;
    field.spawnBurst(col, row, [245, 196, 81], 14, "*+#·");
    sfx.click();
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => {
        if (fieldRef.current) fieldRef.current.pointerActive = false;
      }}
      onClick={handleClick}
      className="w-[236px] h-[98px] cursor-pointer border border-[#232734] bg-[#07080c]"
      title="INKWELL // Click to spark"
    />
  );
}
