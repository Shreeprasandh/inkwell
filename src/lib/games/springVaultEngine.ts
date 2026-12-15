/**
 * Pure deterministic Endless Vertical Recoil Climber engine for SPRING VAULT.
 * Zero DOM/React dependencies — 60Hz fixed-step & seeded mulberry32 compatible.
 */
import type { Difficulty } from "@/lib/ai/types";

export const VAULT_W = 440;
export const VAULT_H = 640;
export const VAULT_GRAVITY = 1280;
export const VAULT_JUMP_VEL = -610; // max jump apex ≈ 610^2 / (2*1280) ≈ 145px
export const VAULT_SPRING_VEL = -1020;
export const VAULT_MAX_SAFE_GAP = 104; // guaranteed < 145px apex!

export type VaultPlatformKind = "solid" | "moving" | "fragile";

export interface VaultPlatform {
  id: number;
  kind: VaultPlatformKind;
  x: number;
  y: number;
  w: number;
  vx: number;
  hasSpring: boolean;
  springCompressed: number;
  hasJetpack: boolean;
  broken: boolean;
}

export interface VaultParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

export interface VaultEvent {
  type: "bounce" | "spring" | "break" | "jetpack" | "gameover";
  value?: number;
  label?: string;
}

export interface VaultWorld {
  difficulty: Difficulty;
  timeSec: number;
  score: number;
  altitudeM: number;
  maxCamY: number; // decreases (goes negative) as player climbs upward!
  // Jumper kinematics
  px: number;
  py: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  squash: number; // decays back to 0 after landing
  jetpackUntil: number;
  // World entities
  platforms: VaultPlatform[];
  particles: VaultParticle[];
  highestSolidY: number;
  nextId: number;
  over: boolean;
  overReason: string;
}

export function getVaultAltitudeZone(altitudeM: number): {
  name: string;
  skyTop: string;
  skyBot: string;
  accent: string;
} {
  if (altitudeM >= 1400) {
    return { name: "DEEP VOID", skyTop: "#030308", skyBot: "#120a24", accent: "#c084fc" };
  }
  if (altitudeM >= 800) {
    return { name: "ORBITAL", skyTop: "#040814", skyBot: "#0e1d36", accent: "#38bdf8" };
  }
  if (altitudeM >= 350) {
    return { name: "STRATOSPHERE", skyTop: "#060e16", skyBot: "#122a33", accent: "#34d399" };
  }
  return { name: "TROPOSPHERE", skyTop: "#080c14", skyBot: "#1a2232", accent: "#f5c451" };
}

export function createVaultWorld(difficulty: Difficulty, rng: () => number): VaultWorld {
  const startY = VAULT_H - 90;
  const world: VaultWorld = {
    difficulty,
    timeSec: 0,
    score: 0,
    altitudeM: 0,
    maxCamY: 0,
    px: VAULT_W / 2,
    py: startY - 26,
    vx: 0,
    vy: VAULT_JUMP_VEL,
    facing: 1,
    squash: 0.4,
    jetpackUntil: -1,
    platforms: [
      // Wide safe obsidian launchpad at bottom
      {
        id: 1,
        kind: "solid",
        x: VAULT_W / 2 - 75,
        y: startY,
        w: 150,
        vx: 0,
        hasSpring: false,
        springCompressed: 0,
        hasJetpack: false,
        broken: false,
      },
    ],
    particles: [],
    highestSolidY: startY,
    nextId: 2,
    over: false,
    overReason: "",
  };

  generateVaultUpTo(world, -VAULT_H, rng);
  return world;
}

export function generateVaultUpTo(
  world: VaultWorld,
  targetY: number,
  rng: () => number,
): void {
  while (world.highestSolidY > targetY) {
    const alt = Math.max(0, Math.floor((VAULT_H - 90 - world.highestSolidY) / 4));
    const hardRatio = Math.min(1, alt / 1400);
    const diffAdd = world.difficulty === "ruthless" ? 12 : world.difficulty === "casual" ? -10 : 0;

    // Guaranteed reachable vertical step (< VAULT_MAX_SAFE_GAP = 104px, jump apex = 145px)
    const minGap = Math.max(46, 54 + hardRatio * 24 + diffAdd * 0.5);
    const maxGap = Math.min(VAULT_MAX_SAFE_GAP, 76 + hardRatio * 26 + diffAdd * 0.6);
    const dy = minGap + rng() * Math.max(8, maxGap - minGap);
    const nextY = world.highestSolidY - dy;

    const w = Math.max(58, Math.round(82 - hardRatio * 18));
    const x = 18 + rng() * (VAULT_W - w - 36);
    const isMoving = alt > 80 && rng() < 0.14 + hardRatio * 0.28;
    const vx = isMoving ? (rng() < 0.5 ? -1 : 1) * (62 + hardRatio * 68 + rng() * 25) : 0;
    const hasSpring = !isMoving && rng() < 0.14;
    const hasJetpack = !isMoving && !hasSpring && alt > 120 && rng() < 0.045;

    world.platforms.push({
      id: world.nextId++,
      kind: isMoving ? "moving" : "solid",
      x,
      y: nextY,
      w,
      vx,
      hasSpring,
      springCompressed: 0,
      hasJetpack,
      broken: false,
    });

    // Optional bonus Fragile Glass decoy/stepping-stone beside the main path
    if (alt > 40 && rng() < 0.26 + hardRatio * 0.18) {
      const fx = 18 + rng() * (VAULT_W - 72 - 36);
      world.platforms.push({
        id: world.nextId++,
        kind: "fragile",
        x: fx,
        y: nextY + dy * 0.45,
        w: 68,
        vx: 0,
        hasSpring: false,
        springCompressed: 0,
        hasJetpack: false,
        broken: false,
      });
    }

    world.highestSolidY = nextY;
  }
}

export function stepVaultWorld(
  world: VaultWorld,
  steerX: number, // [-1, 1]
  dt: number,
  rng: () => number,
): VaultEvent[] {
  const events: VaultEvent[] = [];
  if (world.over) return events;

  world.timeSec += dt;
  world.squash = Math.max(0, world.squash - dt * 4.5);

  const jetActive = world.timeSec < world.jetpackUntil;

  // Responsive lateral movement + wrap-around edges
  const targetVx = steerX * 335;
  world.vx += (targetVx - world.vx) * (1 - Math.exp(-16 * dt));
  if (Math.abs(steerX) > 0.08) world.facing = steerX > 0 ? 1 : -1;

  const prevPy = world.py;
  world.px += world.vx * dt;
  if (world.px < -16) world.px = VAULT_W + 16;
  else if (world.px > VAULT_W + 16) world.px = -16;

  // Vertical integration (or smooth Plasma Jetpack climb!)
  if (jetActive) {
    world.vy = -780;
    world.py += world.vy * dt;
    // Exhaust plumes
    if (rng() < 0.7) {
      world.particles.push({
        x: world.px + (rng() - 0.5) * 14,
        y: world.py + 18,
        vx: (rng() - 0.5) * 45,
        vy: 140 + rng() * 90,
        size: 3 + rng() * 3,
        color: rng() < 0.5 ? "#fbbf24" : "#38bdf8",
        life: 0,
        maxLife: 0.25,
      });
    }
  } else {
    world.vy = Math.min(780, world.vy + VAULT_GRAVITY * dt);
    world.py += world.vy * dt;
  }

  // Update moving platforms & check one-way downward landing collisions
  const footPrev = prevPy + 18;
  const footNow = world.py + 18;

  for (const plat of world.platforms) {
    if (plat.broken) continue;
    if (plat.springCompressed > 0) {
      plat.springCompressed = Math.max(0, plat.springCompressed - dt * 5);
    }
    if (plat.kind === "moving") {
      plat.x += plat.vx * dt;
      if (plat.x < 10) {
        plat.x = 10;
        plat.vx = Math.abs(plat.vx);
      } else if (plat.x + plat.w > VAULT_W - 10) {
        plat.x = VAULT_W - 10 - plat.w;
        plat.vx = -Math.abs(plat.vx);
      }
    }

    // Jetpack pickup touch (works ascending or descending!)
    if (plat.hasJetpack) {
      const jx = plat.x + plat.w * 0.5;
      const jy = plat.y - 16;
      if (Math.hypot(world.px - jx, world.py - jy) < 28) {
        plat.hasJetpack = false;
        world.jetpackUntil = world.timeSec + 2.5;
        world.score += 200;
        events.push({ type: "jetpack", value: 200, label: "PLASMA THRUSTER +200!" });
      }
    }

    // One-way downward platform landing check (only when falling!)
    if (!jetActive && world.vy > 0) {
      const withinX = world.px + 14 >= plat.x && world.px - 14 <= plat.x + plat.w;
      const crossedTop = footPrev <= plat.y + 8 && footNow >= plat.y - 2;
      if (withinX && crossedTop) {
        world.py = plat.y - 18;
        world.squash = 0.85;

        if (plat.hasSpring) {
          plat.springCompressed = 1.0;
          world.vy = VAULT_SPRING_VEL;
          world.score += 60;
          spawnVaultBurst(world, world.px, plat.y, "#34d399", 10, rng);
          events.push({ type: "spring", value: 60, label: "RECOIL BOOST!" });
        } else if (plat.kind === "fragile") {
          plat.broken = true;
          world.vy = VAULT_JUMP_VEL * 0.94;
          spawnVaultBurst(world, plat.x + plat.w / 2, plat.y, "#fbbf24", 12, rng);
          events.push({ type: "break" });
        } else {
          world.vy = VAULT_JUMP_VEL;
          spawnVaultBurst(world, world.px, plat.y, "#f5d796", 5, rng);
          events.push({ type: "bounce" });
        }
        break;
      }
    }
  }

  // Camera tracks highest climb smoothly
  const desiredCam = world.py - VAULT_H * 0.42;
  if (desiredCam < world.maxCamY) {
    const gained = Math.floor((world.maxCamY - desiredCam) * 0.5);
    world.maxCamY = desiredCam;
    world.score += gained;
    world.altitudeM = Math.max(world.altitudeM, Math.floor(-world.maxCamY / 4));
  }

  // Generate fresh platforms above camera & prune far below
  generateVaultUpTo(world, world.maxCamY - VAULT_H * 0.8, rng);
  world.platforms = world.platforms.filter(
    (p) => !p.broken && p.y < world.maxCamY + VAULT_H + 60,
  );

  // Update particles
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i];
    p.life += dt;
    if (p.life >= p.maxLife) world.particles.splice(i, 1);
    else {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 320 * dt;
    }
  }

  // Fell below viewport bottom -> Game Over
  if (world.py - world.maxCamY > VAULT_H + 34) {
    world.over = true;
    world.overReason = `FELL AT ${world.altitudeM}M ALTITUDE`;
    events.push({ type: "gameover", label: world.overReason });
  }

  return events;
}

function spawnVaultBurst(
  world: VaultWorld,
  x: number,
  y: number,
  color: string,
  count: number,
  rng: () => number,
) {
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const spd = 45 + rng() * 120;
    world.particles.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 40,
      size: 2.5 + rng() * 3,
      color,
      life: 0,
      maxLife: 0.35 + rng() * 0.2,
    });
  }
}
