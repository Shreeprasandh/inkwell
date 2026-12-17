export const TETHER_W = 480;
export const TETHER_H = 600;
export const VAULT_RADIUS = 26;
export const PAYLOAD_RADIUS = 16;

export interface TetherAnchor {
  id: number;
  x: number;
  y: number;
  length: number;
  elastic: boolean;
  /** Optional auto-grab radius when payload passes near */
  autoRadius?: number;
  active: boolean;
  cut: boolean;
}

export interface TetherStar {
  id: number;
  x: number;
  y: number;
  collected: boolean;
}

export interface TetherBellows {
  id: number;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  pulseTimer: number;
}

export interface TetherBubble {
  id: number;
  x: number;
  y: number;
  captured: boolean;
  popped: boolean;
}

export interface TetherHazard {
  x: number;
  y: number;
  r: number;
  orbitR?: number;
  orbitSpeed?: number;
  baseX: number;
  baseY: number;
  phase: number;
}

export interface TetherChamberSpec {
  chamber: number;
  name: string;
  payload: { x: number; y: number };
  vault: { x: number; y: number };
  anchors: Array<{ x: number; y: number; length: number; elastic?: boolean; autoRadius?: number }>;
  stars: Array<{ x: number; y: number }>;
  bellows?: Array<{ x: number; y: number; dirX: number; dirY: number }>;
  bubbles?: Array<{ x: number; y: number }>;
  hazards?: Array<{ x: number; y: number; r: number; orbitR?: number; orbitSpeed?: number }>;
}

export const TETHER_CHAMBERS: TetherChamberSpec[] = [
  {
    chamber: 1,
    name: "PENDULUM DROP",
    payload: { x: 165, y: 185 },
    vault: { x: 240, y: 505 },
    anchors: [
      { x: 240, y: 78, length: 132 },
    ],
    stars: [
      { x: 240, y: 215 },
      { x: 240, y: 315 },
      { x: 240, y: 415 },
    ],
  },
  {
    chamber: 2,
    name: "DOUBLE RIG",
    payload: { x: 136, y: 186 },
    vault: { x: 256, y: 510 },
    anchors: [
      { x: 140, y: 76, length: 112 },
      { x: 274, y: 92, length: 168 },
    ],
    stars: [
      { x: 196, y: 222 },
      { x: 256, y: 266 },
      { x: 256, y: 405 },
    ],
  },
  {
    chamber: 3,
    name: "PNEUMATIC SLING",
    payload: { x: 120, y: 205 },
    vault: { x: 356, y: 500 },
    anchors: [
      { x: 122, y: 92, length: 116 },
      { x: 235, y: 120, length: 148, autoRadius: 155 },
    ],
    bellows: [
      { x: 74, y: 205, dirX: 1, dirY: -0.05 },
    ],
    stars: [
      { x: 195, y: 240 },
      { x: 300, y: 252 },
      { x: 356, y: 392 },
    ],
  },
  {
    chamber: 4,
    name: "BUOYANT RISER",
    payload: { x: 148, y: 265 },
    vault: { x: 342, y: 124 },
    anchors: [
      { x: 148, y: 148, length: 120 },
    ],
    bubbles: [
      { x: 148, y: 358 },
    ],
    bellows: [
      { x: 76, y: 142, dirX: 1, dirY: 0 },
    ],
    stars: [
      { x: 148, y: 205 },
      { x: 238, y: 136 },
      { x: 342, y: 202 },
    ],
    hazards: [
      { x: 244, y: 392, r: 22 },
    ],
  },
  {
    chamber: 5,
    name: "ORBITING SAW",
    payload: { x: 145, y: 185 },
    vault: { x: 334, y: 510 },
    anchors: [
      { x: 146, y: 74, length: 112 },
      { x: 334, y: 88, length: 208 },
    ],
    stars: [
      { x: 235, y: 218 },
      { x: 334, y: 295 },
      { x: 334, y: 412 },
    ],
    hazards: [
      { x: 232, y: 348, r: 20, orbitR: 48, orbitSpeed: 2.1 },
    ],
  },
  {
    chamber: 6,
    name: "CLOCKWORK FINALE",
    payload: { x: 116, y: 170 },
    vault: { x: 354, y: 495 },
    anchors: [
      { x: 118, y: 66, length: 106 },
      { x: 248, y: 84, length: 162, elastic: true },
      { x: 356, y: 104, length: 192, autoRadius: 198 },
    ],
    bellows: [
      { x: 64, y: 230, dirX: 1, dirY: -0.1 },
    ],
    bubbles: [
      { x: 248, y: 342 },
    ],
    stars: [
      { x: 185, y: 224 },
      { x: 248, y: 274 },
      { x: 354, y: 374 },
    ],
    hazards: [
      { x: 158, y: 405, r: 20 },
      { x: 294, y: 402, r: 18 },
    ],
  },
];

export interface TetherParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface TetherCutState {
  chamberIndex: number;
  chamberName: string;
  phase: "playing" | "chamberClear" | "failed" | "victory";
  payloadX: number;
  payloadY: number;
  payloadVx: number;
  payloadVy: number;
  vaultX: number;
  vaultY: number;
  anchors: TetherAnchor[];
  stars: TetherStar[];
  bellows: TetherBellows[];
  bubbles: TetherBubble[];
  hazards: TetherHazard[];
  particles: TetherParticle[];
  starsCollected: number;
  totalStarsEarned: number;
  score: number;
  time: number;
  slashTrail: Array<{ x: number; y: number; life: number }>;
}

export function createTetherChamber(
  chamberIndex: number,
  totalStars = 0,
  cumulativeScore = 0
): TetherCutState {
  const idx = Math.max(0, Math.min(TETHER_CHAMBERS.length - 1, chamberIndex));
  const spec = TETHER_CHAMBERS[idx];
  return {
    chamberIndex: idx,
    chamberName: spec.name,
    phase: "playing",
    payloadX: spec.payload.x,
    payloadY: spec.payload.y,
    payloadVx: 18,
    payloadVy: 0,
    vaultX: spec.vault.x,
    vaultY: spec.vault.y,
    anchors: spec.anchors.map((a, i) => ({
      id: i + 1,
      x: a.x,
      y: a.y,
      length: a.length,
      elastic: Boolean(a.elastic),
      autoRadius: a.autoRadius,
      active: !a.autoRadius,
      cut: false,
    })),
    stars: spec.stars.map((st, i) => ({
      id: i + 1,
      x: st.x,
      y: st.y,
      collected: false,
    })),
    bellows: (spec.bellows ?? []).map((b, i) => ({
      id: i + 1,
      x: b.x,
      y: b.y,
      dirX: b.dirX,
      dirY: b.dirY,
      pulseTimer: 0,
    })),
    bubbles: (spec.bubbles ?? []).map((bb, i) => ({
      id: i + 1,
      x: bb.x,
      y: bb.y,
      captured: false,
      popped: false,
    })),
    hazards: (spec.hazards ?? []).map((h, i) => ({
      x: h.x,
      y: h.y,
      r: h.r,
      orbitR: h.orbitR,
      orbitSpeed: h.orbitSpeed,
      baseX: h.x,
      baseY: h.y,
      phase: i * 1.2,
    })),
    particles: [],
    starsCollected: 0,
    totalStarsEarned: totalStars,
    score: cumulativeScore,
    time: 0,
    slashTrail: [],
  };
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function addParticles(state: TetherCutState, x: number, y: number, color: string, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const sp = 55 + ((i * 41) % 110);
    state.particles.push({
      x,
      y,
      vx: Math.cos(a) * sp,
      vy: Math.sin(a) * sp,
      color,
      life: 0.38,
      maxLife: 0.38,
    });
  }
  if (state.particles.length > 80) state.particles.splice(0, state.particles.length - 80);
}

export function cutTethersBySegment(
  state: TetherCutState,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  if (state.phase !== "playing") return 0;
  state.slashTrail.push({ x: x2, y: y2, life: 0.16 });
  if (state.slashTrail.length > 20) state.slashTrail.shift();

  let cutCount = 0;
  for (const a of state.anchors) {
    if (!a.active || a.cut) continue;
    if (segmentsIntersect(x1, y1, x2, y2, a.x, a.y, state.payloadX, state.payloadY)) {
      a.cut = true;
      a.active = false;
      cutCount += 1;
      addParticles(state, (a.x + state.payloadX) * 0.5, (a.y + state.payloadY) * 0.5, "#f5c451", 7);
    }
  }
  return cutCount;
}

export function triggerTetherClick(
  state: TetherCutState,
  x: number,
  y: number
): "bubblePop" | "bellows" | "cut" | null {
  if (state.phase !== "playing") return null;

  // 1) Pop captured bubble
  for (const bb of state.bubbles) {
    if (bb.captured && !bb.popped && Math.hypot(x - bb.x, y - bb.y) <= 36) {
      bb.captured = false;
      bb.popped = true;
      addParticles(state, bb.x, bb.y, "#7dd3fc", 10);
      return "bubblePop";
    }
  }

  // 2) Fire pneumatic bellows vent
  for (const b of state.bellows) {
    if (Math.hypot(x - b.x, y - b.y) <= 34) {
      b.pulseTimer = 0.25;
      const dist = Math.hypot(state.payloadX - b.x, state.payloadY - b.y);
      if (dist < 260) {
        const power = Math.max(210, 420 - dist * 0.55);
        state.payloadVx += b.dirX * power;
        state.payloadVy += b.dirY * power;
        // Also nudge bubble if carrying
        for (const bb of state.bubbles) {
          if (bb.captured) {
            state.payloadVx += b.dirX * 80;
          }
        }
      }
      addParticles(state, b.x + b.dirX * 22, b.y + b.dirY * 22, "#e2e8f0", 8);
      return "bellows";
    }
  }

  // 3) Tap-near-rope accessibility cut fallback
  for (const a of state.anchors) {
    if (!a.active || a.cut) continue;
    const dx = state.payloadX - a.x;
    const dy = state.payloadY - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1) continue;
    const t = Math.max(0.08, Math.min(0.92, ((x - a.x) * dx + (y - a.y) * dy) / lenSq));
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    if (Math.hypot(x - cx, y - cy) <= 18) {
      a.cut = true;
      a.active = false;
      addParticles(state, cx, cy, "#f5c451", 7);
      return "cut";
    }
  }

  return null;
}

export interface TetherStepEvents {
  tetherSnapped: boolean;
  starCollected: boolean;
  bubbleCaptured: boolean;
  chamberCleared: boolean;
  failed: boolean;
}

export function stepTetherWorld(state: TetherCutState, dt: number): TetherStepEvents {
  const events: TetherStepEvents = {
    tetherSnapped: false,
    starCollected: false,
    bubbleCaptured: false,
    chamberCleared: false,
    failed: false,
  };

  const clampedDt = Math.min(0.035, Math.max(0.001, dt));

  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx * clampedDt;
    p.y += p.vy * clampedDt;
    p.life -= clampedDt;
    if (p.life <= 0) state.particles.splice(i, 1);
  }
  for (let i = state.slashTrail.length - 1; i >= 0; i--) {
    state.slashTrail[i].life -= clampedDt;
    if (state.slashTrail[i].life <= 0) state.slashTrail.splice(i, 1);
  }

  if (state.phase !== "playing") return events;
  state.time += clampedDt;

  for (const b of state.bellows) {
    if (b.pulseTimer > 0) b.pulseTimer = Math.max(0, b.pulseTimer - clampedDt);
  }

  // Orbiting hazards
  for (const h of state.hazards) {
    if (h.orbitR && h.orbitSpeed) {
      h.phase += h.orbitSpeed * clampedDt;
      h.x = h.baseX + Math.cos(h.phase) * h.orbitR;
      h.y = h.baseY + Math.sin(h.phase) * (h.orbitR * 0.45);
    }
  }

  // Check if captured in buoyant anti-gravity bubble
  let inBubble = false;
  for (const bb of state.bubbles) {
    if (bb.popped) continue;
    if (!bb.captured && Math.hypot(state.payloadX - bb.x, state.payloadY - bb.y) <= 28) {
      bb.captured = true;
      events.bubbleCaptured = true;
    }
    if (bb.captured) {
      inBubble = true;
    }
  }

  // Gravity vs buoyancy
  const gravity = inBubble ? -250 : 620;
  state.payloadVy += gravity * clampedDt;
  state.payloadVx *= inBubble ? 0.96 : 0.996;
  state.payloadVy *= inBubble ? 0.95 : 0.998;

  state.payloadX += state.payloadVx * clampedDt;
  state.payloadY += state.payloadVy * clampedDt;

  // Auto-winch hooks
  for (const a of state.anchors) {
    if (a.cut || a.active || !a.autoRadius) continue;
    if (Math.hypot(state.payloadX - a.x, state.payloadY - a.y) <= a.autoRadius) {
      a.active = true;
      events.tetherSnapped = true;
      addParticles(state, a.x, a.y, "#38bdf8", 6);
    }
  }

  // Solve pendulum rope constraints (inelastic radial tension + soft elastic variant)
  for (let pass = 0; pass < 3; pass++) {
    for (const a of state.anchors) {
      if (!a.active || a.cut) continue;
      const dx = state.payloadX - a.x;
      const dy = state.payloadY - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist > a.length && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        if (a.elastic) {
          const stretch = dist - a.length;
          state.payloadVx -= nx * stretch * 14 * clampedDt;
          state.payloadVy -= ny * stretch * 14 * clampedDt;
        } else {
          state.payloadX = a.x + nx * a.length;
          state.payloadY = a.y + ny * a.length;
          const radialVel = state.payloadVx * nx + state.payloadVy * ny;
          if (radialVel > 0) {
            state.payloadVx -= radialVel * nx;
            state.payloadVy -= radialVel * ny;
          }
        }
      }
    }
  }

  // Sync captured bubble position with payload
  for (const bb of state.bubbles) {
    if (bb.captured && !bb.popped) {
      bb.x = state.payloadX;
      bb.y = state.payloadY;
    }
  }

  // Stars collection
  for (const st of state.stars) {
    if (!st.collected && Math.hypot(state.payloadX - st.x, state.payloadY - st.y) <= PAYLOAD_RADIUS + 14) {
      st.collected = true;
      state.starsCollected += 1;
      state.totalStarsEarned += 1;
      state.score += 250;
      events.starCollected = true;
      addParticles(state, st.x, st.y, "#f5c451", 10);
    }
  }

  // Hazard collision
  for (const h of state.hazards) {
    if (Math.hypot(state.payloadX - h.x, state.payloadY - h.y) <= PAYLOAD_RADIUS + h.r - 3) {
      state.phase = "failed";
      events.failed = true;
      addParticles(state, state.payloadX, state.payloadY, "#fb7185", 16);
      return events;
    }
  }

  // Vault reception
  if (Math.hypot(state.payloadX - state.vaultX, state.payloadY - state.vaultY) <= VAULT_RADIUS + 6) {
    state.score += 500 + state.starsCollected * 150;
    state.phase = state.chamberIndex >= TETHER_CHAMBERS.length - 1 ? "victory" : "chamberClear";
    events.chamberCleared = true;
    addParticles(state, state.vaultX, state.vaultY, "#34d399", 18);
    return events;
  }

  // Out-of-bounds reset loss (top, bottom, or far side)
  if (state.payloadY > TETHER_H + 36 || state.payloadY < -44 || state.payloadX < -44 || state.payloadX > TETHER_W + 44) {
    state.phase = "failed";
    events.failed = true;
  }

  return events;
}
