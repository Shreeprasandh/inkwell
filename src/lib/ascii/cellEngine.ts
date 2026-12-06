/**
 * Inkwell 60fps Supersampled ASCII Cell Engine
 * Inspired by ascii-animals ink/cell rasterizer:
 *   - Faint cell grid on obsidian ink
 *   - Trail diffusion field (fading ripples, embers, sonar, wake)
 *   - Ink materials: SCALE, SHIMMER, LIT (glowing block), GLOW (bare glyph)
 *   - Pointer-reactive startle / magnetic field
 */

export type RGB = [number, number, number];

export const INK_SCALE = 0;
export const INK_SHIMMER = 1;
export const INK_GLOW = 2;
export const INK_LIT = 3;

const SCALE_RAMP = ".:;+=*%#";
const GLOW_RAMP = ".:+*";
const TRAIL_GLYPHS = " .·:;";

export interface AsciiCell {
  ch: string;
  r: number;
  g: number;
  b: number;
  kind: number;
  alpha: number;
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
  ch: string;
  kind: number;
  gravity?: number;
}

export function hash2(x: number, y: number, t: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(t, 1274126177);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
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
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 4 + Math.random() * 14;
      this.particles.push({
        x: col,
        y: row,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * 0.65,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.55,
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        ch: chars[Math.floor(Math.random() * chars.length)],
        kind: i % 3 === 0 ? INK_LIT : INK_GLOW,
        gravity,
      });
    }
  }

  step(dt: number, pointerRgb: RGB = [200, 220, 255]) {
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
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
      this.depositTrail(p.x, p.y, 0.25 * (1 - p.life / p.maxLife), [p.r, p.g, p.b]);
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

    // Subtle cell grid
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

    // Draw trail diffusion layer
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
      if (ic < 0 || ic >= cols || ir < 0 || ir >= rows) return;
      const x = ic * cellW;
      const y = ir * cellH;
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
        ctx.fillStyle = `rgba(255,252,240,${alpha.toFixed(2)})`;
      } else {
        ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha.toFixed(2)})`;
      }

      ctx.fillText(finalCh, cx, cy);
    };

    if (drawOverlay) {
      drawOverlay(putCell, cols, rows, timeSec);
    }

    // Draw particles
    for (const p of this.particles) {
      const fade = 1 - p.life / p.maxLife;
      const gCh = p.kind === INK_GLOW ? GLOW_RAMP[Math.floor(fade * (GLOW_RAMP.length - 1))] : p.ch;
      putCell(p.x, p.y, gCh, [p.r, p.g, p.b], p.kind, fade);
    }
  }
}
