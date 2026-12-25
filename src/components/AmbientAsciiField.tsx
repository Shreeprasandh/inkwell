"use client";

import { useEffect, useRef } from "react";
import type { GameId, GameMeta, GamePalette } from "@/lib/ai/types";
import {
  AsciiCanvasField,
  FX_PALETTES,
  INK_GLOW,
  INK_LIT,
  INK_SCALE,
  INK_SHIMMER,
  hash2,
  pickRandomBurstShape,
  pickRandomFxPalette,
  type RGB,
} from "@/lib/ascii/cellEngine";
import type { AsciiFxPayload } from "@/lib/ascii/fx";
import { resolveFxPalette } from "@/lib/economy/catalog";
import { getPrefsSnapshot, resolveReducedMotion } from "@/lib/games/stats";

interface AmbientWalker {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dx: number;
  dy: number;
  svx: number;
  svy: number;
  seed: number;
}

interface BackdropWave {
  col: number;
  row: number;
  life: number;
  maxLife: number;
  rgb: RGB;
}

export interface AmbientAsciiFieldProps {
  gameId: GameId;
  category: GameMeta["category"];
  palette: GamePalette;
  paused?: boolean;
}

const SCRAMBLE_RAMP = ".:-=+*#%@";

function getPerGameGlyphs(gameId: GameId, category: GameMeta["category"]): string[] {
  switch (gameId) {
    case "chess":
      return ["K", "Q", "R", "B", "N", "P", "·"];
    case "checkers":
      return ["O", "o", "@", "#", "·"];
    case "reversi":
      return ["●", "○", "◎", "·"];
    case "gomoku":
      return ["●", "○", "┼", "·"];
    case "mancala":
      return ["o", "◉", "•", "·"];
    case "ludo":
      return ["▲", "◆", "*", "1", "6"];
    case "snakes-ladders":
      return ["~", "≈", "S", "╠", "═", "6"];
    case "liars-dice":
      return ["1", "2", "3", "4", "5", "6"];
    case "minesweeper":
      return ["F", "+", "1", "2", "·"];
    case "game2048":
      return ["2", "4", "8", "◈", "*"];
    case "sudoku":
      return ["1", "3", "7", "9", "┼", "·"];
    case "twenty-q":
      return ["?", "◈", "◇", "*", "·"];
    case "wordcrack":
    case "hangman":
      return ["I", "N", "K", "W", "L", "?"];
    case "bingo":
      return ["B", "I", "N", "G", "O", "◉"];
    case "starfighter":
      return ["✦", "✧", "*", "+", "·"];
    case "jumpman":
      return ["◎", "═", "╠", "*", "·"];
    case "snake":
      return ["▓", "◎", "~", "·"];
    case "tetris":
      return ["█", "▓", "▒", "·"];
    case "breakout":
      return ["▓", "▒", "◉", "═"];
    case "arena":
      return ["<", "◈", ">", "+", "✦"];
    case "metro-business":
      return ["$", "◈", "T", "=", "+", "·"];
    case "snooker":
      return ["●", "○", "◎", "━", "+", "·"];
    case "eight-ball":
      return ["8", "◐", "●", "━", "+", "·"];
    case "carrom":
      return ["◎", "○", "●", "+", "┼", "·"];
    case "five-dice":
      return ["1", "2", "3", "4", "5", "6"];
    case "darts501":
      return ["◎", "◈", "20", "×", "+", "·"];
    case "callbreak":
      return ["S", "H", "D", "C", "K", "A"];
    case "texas-holdem":
      return ["S", "H", "D", "C", "$", "◈"];
    case "striker-hockey":
      return ["◉", "◎", "═", "+", "*", "·"];
    case "word-clusters":
      return ["A", "Z", "▤", "◈", "+", "·"];
    case "solitaire":
      return ["A", "K", "S", "H", "D", "C"];
    case "slice-arc":
      return ["/", "\\", "◎", "●", "+", "·"];
    case "prism-cascade":
      return ["◆", "▲", "■", "●", "◈", "★"];
    case "switchline":
      return ["▲", "|", "/", "\\", "◉", "·"];
    case "curb-control":
      return ["║", "▲", ":", "P", "◎", "·"];
    case "wingbeat":
      return [">", "║", "O", "▀", "▄", "·"];
    case "sentinel-maze":
      return ["O", "·", ">", "◆", "▲", "═"];
    case "orb-cannon":
      return ["●", "◎", "◉", "/", "*", "·"];
    case "ridge-torque":
      return ["/", "\\", "O", "_", "▓", "·"];
    case "spring-vault":
      return ["▲", "═", "^", "/", "\\", "·"];
    case "signal-cross":
      return ["≈", "=", "-", "■", ">", "·"];
    case "rotor-spike":
      return ["*", "|", "^", "(", ")", "O"];
    case "spire-stack":
      return ["=", "[", "]", "/", "\\", "#"];
    case "ivory-pulse":
      return ["#", "|", "D", "F", "J", "K"];
    case "ion-drift":
      return [">", "=", "*", "!", "|", "o"];
    case "siege-sling":
      return ["o", "Y", ".", "#", "|", "_"];
    case "tether-cut":
      return ["/", "\\", "O", "*", "x", "-"];
    default:
      break;
  }

  switch (category) {
    case "CARD":
      return ["S", "H", "D", "C", "◎"];
    case "PAPER":
      return ["#", "✕", "◯", "S", "·"];
    case "STRATEGY":
      return ["┼", "◉", "+", "✕", "·"];
    case "MIND":
      return ["◈", "◇", "○", "·"];
    case "ARCADE":
      return ["✦", "+", "*", "·"];
    default:
      return ["◈", "+", "·", "*"];
  }
}

export function AmbientAsciiField({
  gameId,
  category,
  palette,
  paused = false,
}: AmbientAsciiFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const field = new AsciiCanvasField();
    const reduceMotion = resolveReducedMotion();

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      field.resize(w, h, 18);
    };

    resize();
    window.addEventListener("resize", resize);

    const glyphs = getPerGameGlyphs(gameId, category);
    const walkers: AmbientWalker[] = Array.from({ length: 18 }, (_, i) => {
      const edgeSide = i % 2 === 0;
      const baseX = edgeSide
        ? ((i * 5) % Math.max(8, Math.floor(field.cols * 0.2)))
        : Math.max(10, Math.floor(field.cols * 0.8) + ((i * 3) % Math.max(6, Math.floor(field.cols * 0.18))));
      return {
        x: Math.min(Math.max(1, baseX), Math.max(2, field.cols - 2)),
        y: (i * 4.3) % Math.max(10, field.rows),
        vx: (i % 3 === 0 ? 1 : -1) * (0.4 + (i % 4) * 0.3),
        vy:
          category === "CARD" || gameId === "tetris"
            ? 1.5 + (i % 4) * 0.65
            : ((i % 2 === 0 ? 1 : -1) * (0.55 + (i % 3) * 0.35)),
        dx: 0,
        dy: 0,
        svx: 0,
        svy: 0,
        seed: i * 17 + 3,
      };
    });

    const waves: BackdropWave[] = [];
    let transientBurstTimer = 0;

    const onMove = (e: PointerEvent) => {
      field.pointerX = e.clientX;
      field.pointerY = e.clientY;
      field.pointerActive = true;
    };

    const onDown = (e: PointerEvent) => {
      if (paused) return;
      const c = Math.floor(e.clientX / field.cellW);
      const r = Math.floor(e.clientY / field.cellH);
      const isPrismatic = getPrefsSnapshot().fxColorMode === "prismatic";
      const colors = pickRandomFxPalette(palette.rgbPrimary, palette.rgbSecondary, isPrismatic);
      const shape = isPrismatic ? pickRandomBurstShape() : "supernova-ring";
      field.spawnFxBurst(c, r, { colors, shape, count: 16 });
      waves.push({ col: c, row: r, life: 0, maxLife: 0.9, rgb: colors[0] });
      if (waves.length > 5) waves.shift();
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    let rafId = 0;
    let last = performance.now();
    let elapsed = 0;
    let frameTimer = 0;

    const drawScene = (t: number) => {
      const scrambleStep = Math.floor(t / 0.055);
      const ptrCol = field.pointerActive ? field.pointerX / field.cellW : -999;
      const ptrRow = field.pointerActive ? field.pointerY / field.cellH : -999;

      field.render(ctx, palette.bg, "rgba(255,255,255,0.022)", t, (putCell, cols, rows) => {
        // 1. Peripheral Codegrid baseline scramble dust (keeps center clean for stage)
        const marginCols = Math.max(4, Math.floor(cols * 0.19));
        for (let r = 1; r < rows - 1; r += 2) {
          for (let c = 1; c < cols - 1; c += 3) {
            if (c > marginCols && c < cols - marginCols && r > 4 && r < rows - 4) continue;
            const h = hash2(c, r, scrambleStep);
            if (h > 0.935) {
              const ch = SCRAMBLE_RAMP[Math.floor(h * SCRAMBLE_RAMP.length) % SCRAMBLE_RAMP.length];
              putCell(c, r, ch, palette.rgbPrimary, INK_SCALE, 0.16);
            }
          }
        }

        // 2. Game/category signature peripheral backdrops
        if (gameId === "battleship") {
          // Rotating sonar radar in upper-left & ocean waves at bottom
          const rcx = Math.min(10, Math.floor(cols * 0.11));
          const rcy = 6;
          const beam = t * 1.45;
          for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -7; dx <= 7; dx++) {
              const nx = dx * 0.58;
              const dist = Math.hypot(nx, dy);
              if (Math.abs(dist - 3.6) < 0.45) {
                putCell(rcx + dx, rcy + dy, "·", palette.rgbPrimary, INK_SCALE, 0.34);
              } else if (dist < 3.6) {
                const theta = Math.atan2(dy, nx);
                const delta = ((theta - beam + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
                if (Math.abs(delta) < 0.24) {
                  putCell(rcx + dx, rcy + dy, "/", palette.rgbPrimary, INK_LIT, 0.65);
                }
              }
            }
          }
          for (let r = rows - 4; r < rows - 1; r++) {
            for (let c = 1; c < cols - 1; c += 2) {
              const wave = Math.sin(c * 0.25 + t * 2.1 + r * 0.9);
              if (wave > 0.45) {
                putCell(c, r, wave > 0.78 ? "≈" : "~", palette.rgbPrimary, INK_GLOW, 0.28);
              }
            }
          }
        } else if (category === "MIND") {
          const cx = cols * 0.5;
          const cy = rows * 0.5;
          for (let ring = 0; ring < 3; ring++) {
            const rad = ((t * 4.5 + ring * 8) % 24) + 8;
            for (let a = 0; a < 24; a++) {
              const ang = (a / 24) * Math.PI * 2 + t * 0.16;
              const gx = cx + Math.cos(ang) * rad * 1.6;
              const gy = cy + Math.sin(ang) * rad * 0.68;
              if (gx < marginCols || gx > cols - marginCols || gy < 4 || gy > rows - 4) {
                putCell(
                  gx,
                  gy,
                  ring === 0 ? "◈" : "·",
                  ring === 0 ? palette.rgbPrimary : palette.rgbSecondary,
                  INK_SHIMMER,
                  0.26,
                );
              }
            }
          }
        } else if (category === "PAPER" || category === "STRATEGY") {
          const step = Math.floor(t * 2.2);
          for (let r = 2; r < rows - 2; r += 4) {
            for (let c = 2; c < cols - 2; c += 6) {
              if (c > marginCols && c < cols - marginCols && r > 4 && r < rows - 4) continue;
              const h = hash2(c, r, step);
              if (h > 0.76) {
                putCell(
                  c,
                  r,
                  glyphs[Math.floor(h * 100) % glyphs.length],
                  h > 0.9 ? palette.rgbSecondary : palette.rgbPrimary,
                  INK_GLOW,
                  0.26,
                );
              }
            }
          }
        } else if (category === "ARCADE") {
          // Crisp speedlines & arcade telemetry along side gutters
          for (let r = 2; r < rows - 2; r += 3) {
            const leftX = Math.max(1, Math.floor(marginCols * 0.45));
            const rightX = Math.min(cols - 3, cols - Math.floor(marginCols * 0.45));
            const ch = glyphs[(r + Math.floor(t * 2)) % glyphs.length];
            putCell(leftX, r, ch, palette.rgbPrimary, INK_GLOW, 0.25);
            putCell(rightX, r, ch, palette.rgbSecondary, INK_GLOW, 0.25);
          }
        }

        // 3. Expanding click shockwave ripples
        for (const w of waves) {
          const rad = 2 + (w.life / w.maxLife) * 14;
          const fade = (1 - w.life / w.maxLife) * 0.62;
          for (let i = 0; i < 18; i++) {
            const ang = (i / 18) * Math.PI * 2;
            const wx = w.col + Math.cos(ang) * rad * 1.35;
            const wy = w.row + Math.sin(ang) * rad * 0.72;
            putCell(wx, wy, i % 3 === 0 ? "+" : "·", w.rgb, INK_LIT, fade);
          }
        }

        // 4. Interactive spring-repelled ambient walkers
        walkers.forEach((w, i) => {
          const drawX = w.x + w.dx;
          const drawY = w.y + w.dy;
          const ch = glyphs[i % glyphs.length];
          const rgb = i % 2 === 0 ? palette.rgbPrimary : palette.rgbSecondary;
          const distToPtr = field.pointerActive ? Math.hypot(drawX - ptrCol, drawY - ptrRow) : 99;
          const nearPtr = distToPtr < 5;
          field.depositTrail(drawX, drawY, nearPtr ? 0.28 : 0.14, rgb);
          putCell(
            drawX,
            drawY,
            nearPtr ? SCRAMBLE_RAMP[(scrambleStep + i) % SCRAMBLE_RAMP.length] : ch,
            rgb,
            nearPtr ? INK_LIT : i % 3 === 0 ? INK_GLOW : INK_SHIMMER,
            nearPtr ? 0.78 : 0.36,
          );
        });
      });
    };

    const tickLoop = (now: number) => {
      rafId = 0;
      if (document.hidden) return;
      const dt = Math.min(0.08, (now - last) / 1000);
      last = now;
      frameTimer += dt;

      if (frameTimer >= 0.048) {
        const stepDt = frameTimer;
        frameTimer = 0;
        elapsed += stepDt;

        const ptrCol = field.pointerActive ? field.pointerX / field.cellW : -999;
        const ptrRow = field.pointerActive ? field.pointerY / field.cellH : -999;

        for (const w of walkers) {
          if (!paused) {
            w.x += w.vx * stepDt;
            w.y += w.vy * stepDt;
            if (w.x < 1) w.x = field.cols - 2;
            if (w.x > field.cols - 2) w.x = 1;
            if (w.y < 1) w.y = field.rows - 2;
            if (w.y > field.rows - 2) w.y = 1;
          }

          if (field.pointerActive) {
            const rx = w.x + w.dx - ptrCol;
            const ry = w.y + w.dy - ptrRow;
            const dist = Math.hypot(rx, ry);
            if (dist < 6.5 && dist > 0.08) {
              const push = (1 - dist / 6.5) ** 2 * 52;
              w.svx += (rx / dist) * push * stepDt;
              w.svy += (ry / dist) * push * stepDt * 0.72;
            }
          }

          w.svx += -w.dx * 24 * stepDt;
          w.svy += -w.dy * 24 * stepDt;
          w.svx *= 0.85;
          w.svy *= 0.85;
          w.dx += w.svx * stepDt;
          w.dy += w.svy * stepDt;
        }

        for (let i = waves.length - 1; i >= 0; i--) {
          waves[i].life += stepDt;
          if (waves[i].life >= waves[i].maxLife) {
            waves.splice(i, 1);
          }
        }

        field.step(stepDt, palette.rgbPrimary);
        drawScene(elapsed);

        if (paused) {
          transientBurstTimer = Math.max(0, transientBurstTimer - stepDt);
          if (transientBurstTimer <= 0 && waves.length === 0) {
            return; // Stop burst loop once confetti finishes so realtime canvas stays 100% dedicated
          }
        }
      }

      rafId = window.requestAnimationFrame(tickLoop);
    };

    const ensureLoopRunning = () => {
      if (reduceMotion || document.hidden || rafId) return;
      last = performance.now();
      frameTimer = 0;
      rafId = window.requestAnimationFrame(tickLoop);
    };

    const onFx = (ev: Event) => {
      const detail = (ev as CustomEvent<AsciiFxPayload>).detail;
      const kind = detail?.kind ?? "capture";
      const prefsNow = getPrefsSnapshot();
      const isPrismatic = prefsNow.fxColorMode === "prismatic";
      const customPaletteName = resolveFxPalette(prefsNow.fxSkin);
      const colors =
        detail?.colors ??
        (customPaletteName
          ? FX_PALETTES[customPaletteName]
          : pickRandomFxPalette(
              detail?.color ?? palette.rgbPrimary,
              palette.rgbSecondary,
              isPrismatic,
            ));

      if (kind === "win") {
        for (let i = 0; i < 4; i++) {
          const cx = field.cols * (0.18 + i * 0.21);
          const cy = field.rows * (0.24 + (i % 2) * 0.22);
          field.spawnFxBurst(cx, cy, {
            colors,
            shape: i % 2 === 0 ? "diagonal-confetti" : "fountain-embers",
            count: 24,
          });
        }
        waves.push({
          col: field.cols * 0.5,
          row: field.rows * 0.45,
          life: 0,
          maxLife: 1.0,
          rgb: colors[0],
        });
      } else if (kind === "lose" || kind === "bust") {
        field.spawnFxBurst(field.cols * 0.5, field.rows * 0.32, {
          colors: [[248, 113, 113], [251, 146, 60], ...colors],
          shape: kind === "bust" ? "supernova-ring" : "glyph-rain",
          count: 22,
        });
      } else if (kind === "stage") {
        field.spawnFxBurst(field.cols * 0.5, field.rows * 0.45, {
          colors,
          shape: "shockwave-grid",
          count: 24,
        });
        waves.push({
          col: field.cols * 0.5,
          row: field.rows * 0.45,
          life: 0,
          maxLife: 0.85,
          rgb: colors[0],
        });
      } else if (kind === "powerup" || kind === "combo") {
        field.spawnFxBurst(field.cols * 0.5, field.rows * 0.48, {
          colors,
          shape: kind === "powerup" ? "vortex-spiral" : "fountain-embers",
          count: 22,
        });
      } else if (kind === "draw") {
        field.spawnFxBurst(field.cols * 0.5, field.rows * 0.5, {
          colors: [palette.rgbPrimary, palette.rgbSecondary],
          shape: "shockwave-grid",
          count: 16,
        });
      } else if (kind === "explosion" || kind === "damage") {
        field.spawnFxBurst(field.cols * 0.5, field.rows * 0.45, {
          colors: detail?.color ? [detail.color, [251, 146, 60], [248, 113, 113]] : colors,
          shape: "supernova-ring",
          count: 26,
        });
      } else {
        field.spawnFxBurst(
          field.cols * (0.28 + Math.random() * 0.44),
          field.rows * 0.45,
          {
            colors,
            shape: detail?.shape ?? (isPrismatic ? pickRandomBurstShape() : "supernova-ring"),
            count: 16,
          },
        );
      }

      if (paused) {
        transientBurstTimer = 1.3;
        ensureLoopRunning();
      }
    };
    window.addEventListener("inkwell-fx", onFx);

    // Paint initial static frame immediately
    drawScene(0);

    if (!reduceMotion && !paused) {
      ensureLoopRunning();
    }

    const onVis = () => {
      if (!document.hidden && (!paused || transientBurstTimer > 0)) {
        ensureLoopRunning();
      } else if (document.hidden && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("inkwell-fx", onFx);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [gameId, category, palette, paused]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 w-full h-full z-0"
    />
  );
}
