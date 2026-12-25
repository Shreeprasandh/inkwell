/**
 * Inkwell 60fps Supersampled ASCII Cell Engine & Spring Scramble Physics
 *   - Cell grid on obsidian ink with trail diffusion field
 *   - Ink materials: SCALE, SHIMMER, LIT (glowing block), GLOW (bare glyph)
 *   - Codegrid-style AsciiSpringLayer: image/bitmap luminance sampler + continuous
 *     55ms cell scrambling + radial squared-falloff mouse scatter + spring damping
 */

export type RGB = [number, number, number];

export const INK_SCALE = 0;
export const INK_SHIMMER = 1;
export const INK_GLOW = 2;
export const INK_LIT = 3;

const SCALE_RAMP = ".:;+=*%#";
const GLOW_RAMP = ".:+*";
const TRAIL_GLYPHS = " .·:;";
const SCRAMBLE_SET = ".:;+=*%#@◈★";

export interface AsciiCell {
  ch: string;
  r: number;
  g: number;
  b: number;
  kind: number;
  alpha: number;
}

export type BurstShape =
  | "supernova-ring"
  | "diagonal-confetti"
  | "shockwave-grid"
  | "vortex-spiral"
  | "fountain-embers"
  | "glyph-rain";

export type FxPaletteName = "prismatic" | "cyber" | "solar" | "abyssal" | "emerald" | "synthwave";

export const FX_PALETTES: Record<FxPaletteName, readonly RGB[]> = {
  prismatic: [
    [245, 196, 81],
    [56, 189, 248],
    [52, 211, 153],
    [251, 113, 133],
    [192, 132, 252],
  ],
  cyber: [
    [56, 189, 248],
    [34, 211, 238],
    [167, 139, 250],
    [244, 114, 182],
  ],
  solar: [
    [253, 224, 71],
    [251, 146, 60],
    [248, 113, 113],
    [244, 63, 94],
  ],
  abyssal: [
    [45, 212, 191],
    [56, 189, 248],
    [129, 140, 248],
    [167, 243, 208],
  ],
  emerald: [
    [74, 222, 128],
    [52, 211, 153],
    [250, 204, 21],
    [56, 189, 248],
  ],
  synthwave: [
    [244, 114, 182],
    [192, 132, 252],
    [56, 189, 248],
    [253, 224, 71],
  ],
};

const ALL_SHAPES: readonly BurstShape[] = [
  "supernova-ring",
  "diagonal-confetti",
  "shockwave-grid",
  "vortex-spiral",
  "fountain-embers",
  "glyph-rain",
];

const PALETTE_KEYS = Object.keys(FX_PALETTES) as FxPaletteName[];
let lastPaletteIdx = -1;
let lastShapeIdx = -1;

export function pickRandomBurstShape(): BurstShape {
  let idx = Math.floor(Math.random() * ALL_SHAPES.length);
  if (idx === lastShapeIdx) idx = (idx + 1) % ALL_SHAPES.length;
  lastShapeIdx = idx;
  return ALL_SHAPES[idx];
}

export function pickRandomFxPalette(
  primary?: RGB,
  secondary?: RGB,
  prismatic = true,
): readonly RGB[] {
  if (!prismatic && primary) {
    return secondary ? [primary, secondary, [245, 240, 225]] : [primary, [245, 240, 225]];
  }
  let idx = Math.floor(Math.random() * PALETTE_KEYS.length);
  if (idx === lastPaletteIdx) idx = (idx + 1) % PALETTE_KEYS.length;
  lastPaletteIdx = idx;
  const chosen = FX_PALETTES[PALETTE_KEYS[idx]];
  if (primary && secondary) {
    return [primary, secondary, chosen[0], chosen[1], chosen[2]];
  }
  if (primary) {
    return [primary, chosen[0], chosen[1], chosen[2]];
  }
  return chosen;
}

export interface AsciiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
  endR?: number;
  endG?: number;
  endB?: number;
  ch: string;
  kind: number;
  gravity?: number;
  drag?: number;
  spin?: number;
  mode?: BurstShape;
  flutterSeed?: number;
  preserveGlyph?: boolean;
}

export interface SpringCell {
  ox: number;
  oy: number;
  ch: string;
  scrambleCh: string;
  rgb: RGB;
  kind: number;
  alpha: number;
  dx: number;
  dy: number;
  vx: number;
  vy: number;
  scrambleUntil: number;
}

export function hash2(x: number, y: number, t: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(t, 1274126177);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/**
 * Spring-physics scrambling ASCII artwork grid:
 * samples offscreen canvas pixels or lines, runs continuous CRT micro-scramble waves,
 * scatters characters physically away from pointer, and springs cleanly back into shape.
 */
export class AsciiSpringLayer {
  cells: SpringCell[] = [];
  private scrambleTimer = 0;
  private rngState = 1337;

  private fastRand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  sampleFromCanvas(
    cols: number,
    rows: number,
    drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    primaryRgb: RGB,
    secondaryRgb: RGB,
    threshold = 38,
  ) {
    if (typeof document === "undefined" || cols <= 0 || rows <= 0) return;
    const off = document.createElement("canvas");
    off.width = cols;
    off.height = rows;
    const ctx = off.getContext("2d");
    if (!ctx) return;

    drawFn(ctx, cols, rows);
    const data = ctx.getImageData(0, 0, cols, rows).data;
    const next: SpringCell[] = [];
    const ramp = ".:-=+*#%@";

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 4;
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const alpha = data[i + 3];
        if (alpha < 40 || lum < threshold) continue;
        const norm = Math.min(1, lum / 255);
        const ch = ramp[Math.min(ramp.length - 1, Math.floor(norm * (ramp.length - 1)))];
        const useSec = data[i + 2] > data[i] + 25;
        next.push({
          ox: c,
          oy: r,
          ch,
          scrambleCh: ch,
          rgb: useSec ? secondaryRgb : primaryRgb,
          kind: norm > 0.72 ? INK_LIT : norm > 0.45 ? INK_SHIMMER : INK_GLOW,
          alpha: 0.65 + norm * 0.35,
          dx: 0,
          dy: 0,
          vx: 0,
          vy: 0,
          scrambleUntil: 0,
        });
      }
    }
    this.cells = next;
  }

  setFromGrid(items: Array<{ col: number; row: number; ch: string; rgb: RGB; kind: number; alpha: number }>) {
    this.cells = items.map((it) => ({
      ox: it.col,
      oy: it.row,
      ch: it.ch,
      scrambleCh: it.ch,
      rgb: it.rgb,
      kind: it.kind,
      alpha: it.alpha,
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      scrambleUntil: 0,
    }));
  }

  triggerBurst(col: number, row: number, radius = 9, impulse = 22) {
    for (const c of this.cells) {
      const rx = c.ox + c.dx - col;
      const ry = c.oy + c.dy - row;
      const dist = Math.hypot(rx, ry);
      if (dist < radius && dist > 0.05) {
        const falloff = (1 - dist / radius) ** 2;
        c.vx += (rx / dist) * impulse * falloff;
        c.vy += (ry / dist) * impulse * falloff * 0.75;
        c.scrambleUntil = 0.25 + this.fastRand() * 0.25;
        c.scrambleCh = SCRAMBLE_SET[Math.floor(this.fastRand() * SCRAMBLE_SET.length)];
      }
    }
  }

  step(
    dt: number,
    pointerCol: number,
    pointerRow: number,
    pointerActive: boolean,
    opts?: { pushRadius?: number; pushForce?: number; spring?: number; damping?: number; scrambleRate?: number },
  ) {
    const pushRadius = opts?.pushRadius ?? 5.5;
    const pushForce = opts?.pushForce ?? 85;
    const spring = opts?.spring ?? 38;
    const damping = opts?.damping ?? 0.84;
    const scrambleRate = opts?.scrambleRate ?? 0.06;

    this.scrambleTimer += dt;
    const doScramble = this.scrambleTimer >= 0.055;
    if (doScramble) this.scrambleTimer = 0;

    const dampPow = Math.pow(damping, Math.min(4, dt * 60));

    for (const cell of this.cells) {
      if (cell.scrambleUntil > 0) {
        cell.scrambleUntil -= dt;
      }
      if (doScramble && (cell.scrambleUntil > 0 || this.fastRand() < scrambleRate)) {
        cell.scrambleCh =
          cell.scrambleUntil > 0 || this.fastRand() < 0.45
            ? SCRAMBLE_SET[Math.floor(this.fastRand() * SCRAMBLE_SET.length)]
            : cell.ch;
      }

      if (pointerActive) {
        const cx = cell.ox + cell.dx;
        const cy = cell.oy + cell.dy;
        const rx = cx - pointerCol;
        const ry = cy - pointerRow;
        const dist = Math.hypot(rx, ry);
        if (dist < pushRadius && dist > 0.05) {
          const force = (1 - dist / pushRadius) ** 2 * pushForce;
          cell.vx += (rx / dist) * force * dt;
          cell.vy += (ry / dist) * force * dt * 0.72;
          cell.scrambleUntil = 0.28;
        }
      }

      // Spring pull back to rest coordinate
      cell.vx += -cell.dx * spring * dt;
      cell.vy += -cell.dy * spring * dt;
      cell.vx *= dampPow;
      cell.vy *= dampPow;
      cell.dx += cell.vx * dt;
      cell.dy += cell.vy * dt;

      if (
        Math.abs(cell.dx) < 0.004 &&
        Math.abs(cell.dy) < 0.004 &&
        Math.abs(cell.vx) < 0.01 &&
        Math.abs(cell.vy) < 0.01
      ) {
        cell.dx = 0;
        cell.dy = 0;
        cell.vx = 0;
        cell.vy = 0;
      }
    }
  }
}

export class AsciiCanvasField {
  cols = 0;
  rows = 0;
  cellW = 10;
  cellH = 16;
  private trail: Float32Array = new Float32Array(0);
  private trailR: Float32Array = new Float32Array(0);
  private trailG: Float32Array = new Float32Array(0);
  private trailB: Float32Array = new Float32Array(0);
  particles: AsciiParticle[] = [];
  pointerX = -999;
  pointerY = -999;
  pointerActive = false;

  resize(widthPx: number, heightPx: number, cellH = 16) {
    this.cellH = cellH;
    this.cellW = Math.max(7, Math.round(cellH * 0.6));
    const cols = Math.max(1, Math.floor(widthPx / this.cellW));
    const rows = Math.max(1, Math.floor(heightPx / this.cellH));
    if (cols === this.cols && rows === this.rows) return;
    this.cols = cols;
    this.rows = rows;
    const len = cols * rows;
    this.trail = new Float32Array(len);
    this.trailR = new Float32Array(len);
    this.trailG = new Float32Array(len);
    this.trailB = new Float32Array(len);
  }

  depositTrail(col: number, row: number, amount: number, rgb: RGB) {
    const c = Math.round(col);
    const r = Math.round(row);
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return;
    const idx = r * this.cols + c;
    this.trail[idx] = Math.min(1, this.trail[idx] + amount);
    this.trailR[idx] = rgb[0];
    this.trailG[idx] = rgb[1];
    this.trailB[idx] = rgb[2];
  }

  spawnBurst(col: number, row: number, rgb: RGB, count = 16, chars = "*+#·.:", gravity = 0) {
    this.spawnFxBurst(col, row, {
      colors: [rgb],
      shape: "supernova-ring",
      count,
      chars,
      gravityOverride: gravity,
    });
  }

  spawnFxBurst(
    col: number,
    row: number,
    opts?: {
      colors?: readonly RGB[];
      shape?: BurstShape;
      count?: number;
      chars?: string;
      speedScale?: number;
      gravityOverride?: number;
    },
  ) {
    const colors = opts?.colors && opts.colors.length > 0 ? opts.colors : FX_PALETTES.prismatic;
    const shape = opts?.shape ?? pickRandomBurstShape();
    const count = opts?.count ?? 20;
    const scale = opts?.speedScale ?? 1;

    const defaultChars =
      shape === "diagonal-confetti"
        ? "◆◈★❖■▫"
        : shape === "shockwave-grid"
          ? "+┼═║◈✦"
          : shape === "vortex-spiral"
            ? "✧✦*~◈·"
            : shape === "fountain-embers"
              ? "*+·^★"
              : shape === "glyph-rain"
                ? "01+*◈#|"
                : opts?.chars ?? "*+#◈★·";
    const chars = opts?.chars && shape === "supernova-ring" ? opts.chars : defaultChars;

    for (let i = 0; i < count; i++) {
      const c1 = colors[i % colors.length];
      const c2 = colors[(i + 1) % colors.length];
      const ch = chars[Math.floor(Math.random() * chars.length)];
      let x = col;
      let y = row;
      let vx = 0;
      let vy = 0;
      let gravity = opts?.gravityOverride ?? 0;
      let drag = 0.95;
      let spin = 0;
      let maxLife = 0.52 + Math.random() * 0.55;

      if (shape === "diagonal-confetti") {
        const branch = i % 2 === 0 ? -Math.PI * 0.72 : -Math.PI * 0.28;
        const spread = (Math.random() - 0.5) * 0.75;
        const spd = (8 + Math.random() * 14) * scale;
        vx = Math.cos(branch + spread) * spd;
        vy = Math.sin(branch + spread) * spd * 0.85;
        gravity = opts?.gravityOverride ?? 14;
        drag = 0.94;
        maxLife = 0.75 + Math.random() * 0.5;
      } else if (shape === "shockwave-grid") {
        const sector = i % 8;
        const ang = (sector / 8) * Math.PI * 2;
        const spd = (9 + Math.random() * 11) * scale;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd * 0.65;
        drag = 0.92;
        maxLife = 0.42 + Math.random() * 0.35;
      } else if (shape === "vortex-spiral") {
        const ang = (Math.PI * 2 * i) / count;
        const spd = (5 + Math.random() * 9) * scale;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd * 0.68;
        spin = (i % 2 === 0 ? 1 : 0.85) * 4.4;
        drag = 0.965;
        maxLife = 0.65 + Math.random() * 0.5;
      } else if (shape === "fountain-embers") {
        const ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.15;
        const spd = (10 + Math.random() * 13) * scale;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd * 0.85;
        gravity = opts?.gravityOverride ?? 24;
        drag = 0.965;
        maxLife = 0.68 + Math.random() * 0.45;
      } else if (shape === "glyph-rain") {
        x = col + (Math.random() - 0.5) * 12;
        y = row - 2 - Math.random() * 3;
        vx = (Math.random() - 0.5) * 2.2;
        vy = (7 + Math.random() * 9) * scale;
        gravity = opts?.gravityOverride ?? 9;
        drag = 0.985;
        maxLife = 0.55 + Math.random() * 0.48;
      } else {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
        const spd = (5 + Math.random() * 15) * scale;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd * 0.65;
        drag = 0.945;
      }

      this.particles.push({
        x,
        y,
        vx,
        vy,
        life: 0,
        maxLife,
        r: c1[0],
        g: c1[1],
        b: c1[2],
        endR: c2[0],
        endG: c2[1],
        endB: c2[2],
        ch,
        kind: i % 3 === 0 ? INK_LIT : INK_GLOW,
        gravity,
        drag,
        spin,
        mode: shape,
        flutterSeed: i * 1.7 + Math.random() * 6,
        preserveGlyph: shape !== "supernova-ring" || i % 2 === 0,
      });
    }
  }

  step(dt: number, pointerRgb: RGB = [212, 212, 212]) {
    const decay = Math.pow(0.18, dt);
    for (let i = 0; i < this.trail.length; i++) {
      this.trail[i] *= decay;
      if (this.trail[i] < 0.02) this.trail[i] = 0;
    }

    if (this.pointerActive) {
      const pc = Math.floor(this.pointerX / this.cellW);
      const pr = Math.floor(this.pointerY / this.cellH);
      this.depositTrail(pc, pr, 0.35, pointerRgb);
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.gravity) p.vy += p.gravity * dt;
      if (p.spin) {
        const prevVx = p.vx;
        p.vx += -p.vy * p.spin * dt;
        p.vy += prevVx * p.spin * dt;
      }
      if (p.mode === "diagonal-confetti") {
        p.x += Math.sin(p.life * 14 + (p.flutterSeed ?? 0)) * 3.5 * dt;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const damp = Math.pow(p.drag ?? 0.96, dt * 60);
      p.vx *= damp;
      p.vy *= damp;

      const u = p.life / p.maxLife;
      const curR = p.endR !== undefined ? p.r + (p.endR - p.r) * u : p.r;
      const curG = p.endG !== undefined ? p.g + (p.endG - p.g) * u : p.g;
      const curB = p.endB !== undefined ? p.b + (p.endB - p.b) * u : p.b;
      this.depositTrail(p.x, p.y, 0.24 * (1 - u), [curR, curG, curB]);
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    bgHex: string,
    gridRgba: string,
    timeSec: number,
    drawOverlay?: (
      putCell: (c: number, r: number, ch: string, rgb: RGB, kind?: number, alpha?: number) => void,
      cols: number,
      rows: number,
      t: number,
    ) => void,
  ) {
    const { cols, rows, cellW, cellH } = this;
    if (cols === 0 || rows === 0) return;

    const w = ctx.canvas.width || cols * cellW;
    const h = ctx.canvas.height || rows * cellH;
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = gridRgba;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = 0; c <= cols + 1; c += 2) {
      const x = c * cellW + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let r = 0; r <= rows + 1; r += 2) {
      const y = r * cellH + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    ctx.font = `600 ${Math.round(cellH * 0.78)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const val = this.trail[idx];
        if (val <= 0.03) continue;
        const gIdx = Math.min(TRAIL_GLYPHS.length - 1, Math.floor(val * TRAIL_GLYPHS.length));
        const ch = TRAIL_GLYPHS[gIdx];
        if (ch === " ") continue;
        const cr = Math.round(this.trailR[idx]);
        const cg = Math.round(this.trailG[idx]);
        const cb = Math.round(this.trailB[idx]);
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${(val * 0.65).toFixed(2)})`;
        ctx.fillText(ch, c * cellW + cellW / 2, r * cellH + cellH / 2);
      }
    }

    const putCell = (c: number, r: number, ch: string, rgb: RGB, kind = INK_GLOW, alpha = 1) => {
      const ic = Math.round(c);
      const ir = Math.round(r);
      if (ic < -1 || ic > cols || ir < -1 || ir > rows) return;
      const x = c * cellW;
      const y = r * cellH;
      const cx = x + cellW / 2;
      const cy = y + cellH / 2;

      if (kind === INK_LIT || kind === INK_SCALE) {
        const blockAlpha = kind === INK_LIT ? 0.34 * alpha : 0.22 * alpha;
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${blockAlpha.toFixed(2)})`;
        ctx.fillRect(x, y, cellW, cellH);
      }

      let finalCh = ch;
      if (kind === INK_SHIMMER) {
        const shimmer = 0.5 + 0.5 * Math.sin(timeSec * 4.5 + ic * 0.4 + ir * 0.3);
        const sIdx = Math.floor(shimmer * SCALE_RAMP.length) % SCALE_RAMP.length;
        if (ch === "#") finalCh = SCALE_RAMP[sIdx];
        ctx.fillStyle = `rgba(${Math.min(255, rgb[0] + 45)},${Math.min(255, rgb[1] + 45)},${Math.min(255, rgb[2] + 45)},${(alpha * (0.65 + 0.35 * shimmer)).toFixed(2)})`;
      } else if (kind === INK_LIT) {
        const hiR = Math.min(255, Math.round(rgb[0] * 0.45 + 145));
        const hiG = Math.min(255, Math.round(rgb[1] * 0.45 + 145));
        const hiB = Math.min(255, Math.round(rgb[2] * 0.45 + 145));
        ctx.fillStyle = `rgba(${hiR},${hiG},${hiB},${alpha.toFixed(2)})`;
      } else {
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(2)})`;
      }

      ctx.fillText(finalCh, cx, cy);
    };

    if (drawOverlay) {
      drawOverlay(putCell, cols, rows, timeSec);
    }

    for (const p of this.particles) {
      const u = p.life / p.maxLife;
      const fade = 1 - u;
      const gCh =
        p.preserveGlyph || p.kind !== INK_GLOW
          ? p.ch
          : GLOW_RAMP[Math.floor(fade * (GLOW_RAMP.length - 1))];
      const pr = Math.round(p.endR !== undefined ? p.r + (p.endR - p.r) * u : p.r);
      const pg = Math.round(p.endG !== undefined ? p.g + (p.endG - p.g) * u : p.g);
      const pb = Math.round(p.endB !== undefined ? p.b + (p.endB - p.b) * u : p.b);
      putCell(p.x, p.y, gCh, [pr, pg, pb], p.kind, fade);
    }
  }
}
