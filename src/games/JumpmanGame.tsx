"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { ArcadeStage } from "@/components/ArcadeStage";
import { ArcadeKeyControls } from "@/components/ArcadeControls";
import { sfx } from "@/lib/sound/sfx";

type PlatKind = "ground" | "brick" | "q" | "pipe" | "hidden" | "moving" | "lava";

interface Plat {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: PlatKind;
  hit?: boolean;
  reward?: "coin" | "1up" | "star";
  warpTo?: "bonus" | "exit";
  moveRangeX?: number;
  moveRangeY?: number;
  moveSpeed?: number;
  originX?: number;
  originY?: number;
  dx?: number;
  dy?: number;
}

interface Coin {
  x: number;
  y: number;
  taken: boolean;
}

interface Enemy {
  x: number;
  y: number;
  vx: number;
  minX: number;
  maxX: number;
  alive: boolean;
  armored?: boolean;
  hp?: number;
}

interface FloatingPopup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

interface StageSpec {
  id: string;
  name: string;
  bg: string;
  groundColor: string;
  groundFill: string;
  ceiling?: boolean;
  plats: Plat[];
  coins: Coin[];
  enemies: Enemy[];
  goalX: number;
  bossFight?: boolean;
  worldWidth: number;
}

function buildStage(stageIdx: number, bonusRoom = false): StageSpec {
  if (bonusRoom) {
    // Secret Underground Coin Vault reached by pressing ↓ / S on Pipe #2
    const coins: Coin[] = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 7; col++) {
        coins.push({ x: 170 + col * 44, y: 175 + row * 48, taken: false });
      }
    }
    return {
      id: "BONUS VAULT",
      name: "SECRET COIN ROOM",
      bg: "#04060d",
      groundColor: "#38bdf8",
      groundFill: "#0c4a6e",
      ceiling: true,
      worldWidth: 680,
      goalX: 9999,
      plats: [
        { x: 0, y: 340, w: 680, h: 60, kind: "ground" },
        { x: 0, y: 20, w: 680, h: 24, kind: "brick" },
        { x: 155, y: 255, w: 300, h: 20, kind: "brick" },
        { x: 560, y: 270, w: 50, h: 70, kind: "pipe", warpTo: "exit" },
      ],
      coins,
      enemies: [],
    };
  }

  if (stageIdx === 0) {
    // SECTOR 1-1 SKYLINE
    return {
      id: "1-1",
      name: "SKYLINE SECTOR",
      bg: "#08070a",
      groundColor: "#d97706",
      groundFill: "#b45309",
      worldWidth: 2360,
      goalX: 2180,
      plats: [
        { x: 0, y: 340, w: 640, h: 60, kind: "ground" },
        { x: 720, y: 340, w: 560, h: 60, kind: "ground" },
        { x: 1360, y: 340, w: 1000, h: 60, kind: "ground" },
        { x: 220, y: 245, w: 96, h: 20, kind: "brick" },
        { x: 316, y: 245, w: 32, h: 20, kind: "q", reward: "coin" },
        { x: 348, y: 245, w: 64, h: 20, kind: "brick" },
        { x: 465, y: 280, w: 48, h: 60, kind: "pipe" },
        // Hidden invisible 1-UP block above first pit approach!
        { x: 655, y: 175, w: 34, h: 22, kind: "hidden", reward: "1up" },
        { x: 645, y: 265, w: 58, h: 18, kind: "brick" },
        { x: 820, y: 235, w: 96, h: 20, kind: "brick" },
        { x: 916, y: 235, w: 32, h: 20, kind: "q", reward: "star" },
        // Secret Warp Pipe #2 -> drops into Bonus Vault!
        { x: 1090, y: 265, w: 50, h: 75, kind: "pipe", warpTo: "bonus" },
        { x: 1460, y: 240, w: 120, h: 20, kind: "brick" },
        { x: 1690, y: 195, w: 32, h: 20, kind: "q", reward: "coin" },
        { x: 1722, y: 195, w: 96, h: 20, kind: "brick" },
        // Hidden bonus coin block high above bricks
        { x: 1860, y: 155, w: 34, h: 22, kind: "hidden", reward: "1up" },
      ],
      coins: [
        { x: 250, y: 215, taken: false },
        { x: 285, y: 215, taken: false },
        { x: 672, y: 235, taken: false },
        { x: 850, y: 205, taken: false },
        { x: 885, y: 205, taken: false },
        { x: 1500, y: 210, taken: false },
        { x: 1540, y: 210, taken: false },
        { x: 1760, y: 165, taken: false },
      ],
      enemies: [
        { x: 400, y: 324, vx: -60, minX: 240, maxX: 455, alive: true },
        { x: 860, y: 324, vx: 68, minX: 735, maxX: 1075, alive: true },
        { x: 1540, y: 324, vx: -78, minX: 1380, maxX: 1920, alive: true },
        { x: 1745, y: 179, vx: 45, minX: 1695, maxX: 1805, alive: true },
      ],
    };
  }

  if (stageIdx === 1) {
    // WORLD 1-2 UNDERGROUND CAVERN
    return {
      id: "1-2",
      name: "SUBTERRANEAN",
      bg: "#05070e",
      groundColor: "#38bdf8",
      groundFill: "#1e3a8a",
      ceiling: true,
      worldWidth: 2420,
      goalX: 2240,
      plats: [
        { x: 0, y: 340, w: 740, h: 60, kind: "ground" },
        { x: 830, y: 340, w: 620, h: 60, kind: "ground" },
        { x: 1540, y: 340, w: 880, h: 60, kind: "ground" },
        // Cavern ceiling bricks with secret roof coin corridor
        { x: 0, y: 24, w: 1680, h: 20, kind: "brick" },
        { x: 240, y: 250, w: 120, h: 20, kind: "brick" },
        { x: 360, y: 250, w: 32, h: 20, kind: "q", reward: "coin" },
        { x: 520, y: 185, w: 110, h: 18, kind: "brick" },
        // Secret hidden block near ceiling ledge
        { x: 675, y: 130, w: 34, h: 22, kind: "hidden", reward: "star" },
        // Moving elevator across chasm 1
        {
          x: 750,
          y: 265,
          w: 64,
          h: 16,
          kind: "moving",
          moveRangeY: 55,
          moveSpeed: 1.8,
          originX: 750,
          originY: 265,
        },
        { x: 930, y: 240, w: 128, h: 20, kind: "brick" },
        { x: 1058, y: 240, w: 32, h: 20, kind: "q", reward: "1up" },
        // Secret bonus pipe down in cavern
        { x: 1290, y: 265, w: 50, h: 75, kind: "pipe", warpTo: "bonus" },
        { x: 1620, y: 220, w: 160, h: 20, kind: "brick" },
        { x: 1860, y: 170, w: 120, h: 20, kind: "brick" },
      ],
      coins: [
        { x: 270, y: 220, taken: false },
        { x: 310, y: 220, taken: false },
        { x: 550, y: 155, taken: false },
        { x: 585, y: 155, taken: false },
        { x: 965, y: 210, taken: false },
        { x: 1005, y: 210, taken: false },
        { x: 1660, y: 190, taken: false },
        { x: 1705, y: 190, taken: false },
        { x: 1900, y: 140, taken: false },
      ],
      enemies: [
        { x: 460, y: 324, vx: -75, minX: 230, maxX: 700, alive: true },
        { x: 980, y: 324, vx: 82, minX: 850, maxX: 1270, alive: true, armored: true },
        { x: 1700, y: 204, vx: -58, minX: 1630, maxX: 1765, alive: true },
        { x: 1760, y: 324, vx: -88, minX: 1560, maxX: 2080, alive: true, armored: true },
      ],
    };
  }

  if (stageIdx === 2) {
    // WORLD 1-3 SKY BRIDGES
    return {
      id: "1-3",
      name: "SKY CITADEL",
      bg: "#070914",
      groundColor: "#a78bfa",
      groundFill: "#4c1d95",
      worldWidth: 2440,
      goalX: 2260,
      plats: [
        { x: 0, y: 340, w: 360, h: 60, kind: "ground" },
        { x: 410, y: 290, w: 140, h: 20, kind: "brick" },
        {
          x: 600,
          y: 240,
          w: 74,
          h: 16,
          kind: "moving",
          moveRangeX: 90,
          moveSpeed: 1.6,
          originX: 600,
          originY: 240,
        },
        { x: 820, y: 265, w: 150, h: 20, kind: "brick" },
        { x: 970, y: 265, w: 32, h: 20, kind: "q", reward: "star" },
        { x: 1085, y: 205, w: 130, h: 20, kind: "brick" },
        { x: 1185, y: 120, w: 34, h: 22, kind: "hidden", reward: "1up" },
        {
          x: 1300,
          y: 255,
          w: 72,
          h: 16,
          kind: "moving",
          moveRangeY: 60,
          moveSpeed: 2.0,
          originX: 1300,
          originY: 255,
        },
        { x: 1460, y: 310, w: 230, h: 90, kind: "ground" },
        { x: 1750, y: 245, w: 150, h: 20, kind: "brick" },
        { x: 1960, y: 200, w: 120, h: 20, kind: "brick" },
        { x: 2120, y: 340, w: 320, h: 60, kind: "ground" },
      ],
      coins: [
        { x: 455, y: 255, taken: false },
        { x: 495, y: 255, taken: false },
        { x: 870, y: 230, taken: false },
        { x: 910, y: 230, taken: false },
        { x: 1125, y: 170, taken: false },
        { x: 1530, y: 270, taken: false },
        { x: 1575, y: 270, taken: false },
        { x: 1800, y: 210, taken: false },
        { x: 2000, y: 165, taken: false },
      ],
      enemies: [
        { x: 460, y: 274, vx: 52, minX: 420, maxX: 535, alive: true },
        { x: 875, y: 249, vx: -62, minX: 830, maxX: 960, alive: true, armored: true },
        { x: 1560, y: 294, vx: 80, minX: 1475, maxX: 1675, alive: true },
        { x: 1800, y: 229, vx: -64, minX: 1760, maxX: 1890, alive: true, armored: true },
      ],
    };
  }

  // SECTOR 1-4 CORE FORTRESS (Final Citadel + Sentinel Core Boss + Gate Lever!)
  return {
    id: "1-4",
    name: "CORE FORTRESS",
    bg: "#0c0507",
    groundColor: "#f43f5e",
    groundFill: "#881337",
    ceiling: true,
    bossFight: true,
    worldWidth: 2380,
    goalX: 2190,
    plats: [
      { x: 0, y: 24, w: 2380, h: 20, kind: "brick" },
      { x: 0, y: 340, w: 500, h: 60, kind: "ground" },
      { x: 500, y: 365, w: 140, h: 35, kind: "lava" },
      { x: 640, y: 340, w: 460, h: 60, kind: "ground" },
      { x: 760, y: 235, w: 120, h: 20, kind: "brick" },
      { x: 880, y: 235, w: 32, h: 20, kind: "q", reward: "star" },
      { x: 1100, y: 365, w: 190, h: 35, kind: "lava" },
      {
        x: 1140,
        y: 260,
        w: 78,
        h: 16,
        kind: "moving",
        moveRangeX: 70,
        moveSpeed: 1.9,
        originX: 1140,
        originY: 260,
      },
      { x: 1290, y: 340, w: 420, h: 60, kind: "ground" },
      { x: 1450, y: 225, w: 34, h: 22, kind: "hidden", reward: "1up" },
      { x: 1710, y: 365, w: 110, h: 35, kind: "lava" },
      // Final Koopa Bridge over Lava + Safe Castle Platform
      { x: 1820, y: 300, w: 330, h: 18, kind: "brick" },
      { x: 1820, y: 365, w: 330, h: 35, kind: "lava" },
      { x: 2150, y: 300, w: 230, h: 100, kind: "ground" },
    ],
    coins: [
      { x: 550, y: 265, taken: false },
      { x: 585, y: 265, taken: false },
      { x: 790, y: 200, taken: false },
      { x: 830, y: 200, taken: false },
      { x: 1380, y: 295, taken: false },
      { x: 1420, y: 295, taken: false },
      { x: 1755, y: 235, taken: false },
    ],
    enemies: [
      { x: 350, y: 324, vx: -78, minX: 210, maxX: 485, alive: true, armored: true },
      { x: 800, y: 324, vx: 85, minX: 655, maxX: 1080, alive: true, armored: true },
      { x: 1460, y: 324, vx: -95, minX: 1305, maxX: 1690, alive: true, armored: true },
    ],
  };
}

interface JumpmanSim {
  stageIdx: number;
  worldLoop: number;
  inBonus: boolean;
  lvl: StageSpec;
  savedMainStage: StageSpec | null;
  savedReturnPos: { x: number; y: number };
  px: number;
  py: number;
  vx: number;
  vy: number;
  onGround: boolean;
  standingPlat: Plat | null;
  coyoteUntil: number;
  jumpBufferUntil: number;
  prevJumpKey: boolean;
  score: number;
  coinsCollected: number;
  lives: number;
  invulnUntil: number;
  starUntil: number;
  stageBanner: string;
  stageBannerUntil: number;
  koopaX: number;
  koopaDir: number;
  koopaAlive: boolean;
  koopaHp: number;
  koopaStompCdUntil: number;
  popups: FloatingPopup[];
  ended: boolean;
}

function stepAndRenderJumpman(
  s: JumpmanSim,
  ctx: CanvasRenderingContext2D,
  dt: number,
  simTime: number,
  phase: "playing" | "p1done" | "over",
  k: Record<string, boolean>,
  deps: {
    onSyncHud: (s: JumpmanSim, sprinting: boolean) => void;
    onFinishRun: (s: JumpmanSim) => void;
    onCommentary: (t: string) => void;
  },
) {
  const W = 680;
  const H = 400;
  const stageLabel = () => (s.inBonus ? "BONUS" : `${s.worldLoop}-${s.stageIdx + 1}`);
  const spawnPopup = (x: number, y: number, text: string, color = "#facc15") => {
    s.popups.push({ x, y, text, color, life: 1.0 });
  };

  const findSafePlatformSpawn = (failX: number): { x: number; y: number } => {
    const target = Math.max(50, failX - 110);
    const solids = s.lvl.plats.filter(
      (pl) =>
        (pl.kind === "ground" || pl.kind === "brick" || pl.kind === "pipe") &&
        pl.w >= 36 &&
        pl.y >= 120 &&
        pl.y <= 350 &&
        pl.x < s.lvl.goalX - 40,
    );
    let best: Plat | null = null;
    let bestDist = Infinity;
    for (const pl of solids) {
      const cx = Math.min(Math.max(target, pl.x + 20), pl.x + pl.w - 20);
      const dist = (cx > failX ? (cx - failX) * 3 : failX - cx) + Math.abs(target - cx);
      if (dist < bestDist) {
        bestDist = dist;
        best = pl;
      }
    }
    if (best) {
      const sx = Math.min(Math.max(target, best.x + 22), best.x + best.w - 22);
      return { x: sx, y: best.y - 24 };
    }
    return { x: 60, y: 260 };
  };

  const respawn = (sprinting: boolean) => {
    if (s.inBonus && s.savedMainStage) {
      s.inBonus = false;
      s.lvl = s.savedMainStage;
      s.savedMainStage = null;
      s.px = s.savedReturnPos.x;
      s.py = s.savedReturnPos.y;
      s.vx = 0;
      s.vy = 0;
      s.standingPlat = null;
      deps.onSyncHud(s, sprinting);
      return true;
    }
    s.lives--;
    sfx.explosion();
    emitAsciiFx("damage", { label: s.lives <= 0 ? "GAME OVER!" : "LIFE LOST!", shake: true });
    deps.onSyncHud(s, sprinting);
    if (s.lives <= 0) {
      deps.onFinishRun(s);
      return false;
    }
    const safe = findSafePlatformSpawn(s.px);
    s.px = safe.x;
    s.py = safe.y;
    s.vx = 0;
    s.vy = 0;
    s.standingPlat = null;
    s.invulnUntil = simTime + 1.6;
    return true;
  };

  if (dt > 0 && phase === "playing" && !s.ended) {
    for (const pl of s.lvl.plats) {
      if (pl.kind === "moving" && pl.originX !== undefined && pl.originY !== undefined) {
        const oldX = pl.x;
        const oldY = pl.y;
        const spd = pl.moveSpeed ?? 1.5;
        if (pl.moveRangeX) pl.x = pl.originX + Math.sin(simTime * spd) * pl.moveRangeX;
        if (pl.moveRangeY) pl.y = pl.originY + Math.sin(simTime * spd) * pl.moveRangeY;
        pl.dx = pl.x - oldX;
        pl.dy = pl.y - oldY;
      }
    }

    if (s.onGround && s.standingPlat) {
      if (s.standingPlat.dx) s.px += s.standingPlat.dx;
      if (s.standingPlat.dy) s.py += s.standingPlat.dy;
    }

    const sprinting = Boolean(k.ShiftLeft || k.ShiftRight || k.VirtualSprint);
    const maxSpeed = sprinting ? 305 : 215;
    const moveInput = (k.ArrowRight || k.KeyD ? 1 : 0) - (k.ArrowLeft || k.KeyA ? 1 : 0);
    s.vx += (moveInput * maxSpeed - s.vx) * Math.min(1, dt * 14);

    const jumpHeld = Boolean(k.Space || k.ArrowUp || k.KeyW);
    if (jumpHeld && !s.prevJumpKey) {
      s.jumpBufferUntil = simTime + 0.12;
    }
    s.prevJumpKey = jumpHeld;

    if (s.onGround) {
      s.coyoteUntil = simTime + 0.1;
    }

    if (simTime <= s.jumpBufferUntil && simTime <= s.coyoteUntil) {
      s.vy = sprinting ? -515 : -485;
      s.onGround = false;
      s.standingPlat = null;
      s.coyoteUntil = 0;
      s.jumpBufferUntil = 0;
      sfx.jump();
    }

    if (s.vy < 0 && !jumpHeld) {
      s.vy *= Math.pow(0.22, dt * 8);
      s.vy += 1750 * dt;
    } else if (s.vy < 0 && jumpHeld) {
      s.vy += 690 * dt;
    } else {
      s.vy += 1280 * dt;
    }

    s.px = Math.max(12, Math.min(s.lvl.worldWidth - 16, s.px + s.vx * dt));
    for (const pl of s.lvl.plats) {
      if (pl.kind === "hidden" && !pl.hit) continue;
      if (pl.kind === "lava") continue;
      if (s.px + 11 > pl.x && s.px - 11 < pl.x + pl.w && s.py + 15 > pl.y + 4 && s.py - 14 < pl.y + pl.h - 4) {
        if (s.vx > 0) s.px = pl.x - 11;
        else if (s.vx < 0) s.px = pl.x + pl.w + 11;
      }
    }

    const prevPy = s.py;
    s.py += s.vy * dt;
    s.onGround = false;
    s.standingPlat = null;
    for (const pl of s.lvl.plats) {
      if (pl.kind === "lava") {
        if (s.px + 8 > pl.x && s.px - 8 < pl.x + pl.w && s.py + 15 >= pl.y) {
          if (!respawn(sprinting)) return;
        }
        continue;
      }

      if (pl.kind === "hidden" && !pl.hit) {
        if (
          s.px + 10 > pl.x &&
          s.px - 10 < pl.x + pl.w &&
          s.vy < 0 &&
          prevPy - 14 >= pl.y + pl.h - 10 &&
          s.py - 14 <= pl.y + pl.h
        ) {
          pl.hit = true;
          s.py = pl.y + pl.h + 14;
          s.vy = 45;
          if (pl.reward === "1up") {
            s.lives++;
            s.score += 250;
            sfx.win();
            emitAsciiFx("capture");
            spawnPopup(pl.x + pl.w / 2, pl.y - 14, "HIDDEN +1 LIFE! ★", "#4ade80");
            deps.onCommentary("Found a hidden +1 LIFE cache!");
          } else if (pl.reward === "star") {
            s.starUntil = simTime + 8;
            s.score += 250;
            sfx.powerup();
            emitAsciiFx("powerup", { label: "★ SURGE SHIELD!" });
            spawnPopup(pl.x + pl.w / 2, pl.y - 14, "SURGE OVERDRIVE!", "#facc15");
            deps.onCommentary("Surge overdrive! Invincible sprint active!");
          } else {
            s.coinsCollected++;
            s.score += 150;
            sfx.coin();
            spawnPopup(pl.x + pl.w / 2, pl.y - 14, "HIDDEN +150", "#facc15");
          }
          deps.onSyncHud(s, sprinting);
        }
        continue;
      }

      if (s.px + 10 > pl.x && s.px - 10 < pl.x + pl.w) {
        if (s.vy >= 0 && prevPy + 16 <= pl.y + 10 && s.py + 16 >= pl.y) {
          s.py = pl.y - 16;
          s.vy = 0;
          s.onGround = true;
          s.standingPlat = pl;

          if (pl.kind === "pipe" && pl.warpTo && (k.ArrowDown || k.KeyS)) {
            if (pl.warpTo === "bonus" && !s.inBonus) {
              pl.warpTo = undefined;
              s.savedMainStage = s.lvl;
              s.savedReturnPos = { x: pl.x + pl.w + 34, y: pl.y - 20 };
              s.inBonus = true;
              s.lvl = buildStage(s.stageIdx, true);
              s.px = 68;
              s.py = 260;
              s.vx = 0;
              s.vy = 0;
              s.standingPlat = null;
              s.stageBanner = "SECRET BONUS ROOM!";
              s.stageBannerUntil = simTime + 1.8;
              sfx.warp();
              emitAsciiFx("stage", { label: "BONUS TELEPORT!" });
              deps.onCommentary("Entered the Secret Data Coin Vault!");
              deps.onSyncHud(s, sprinting);
              break;
            } else if (pl.warpTo === "exit" && s.inBonus && s.savedMainStage) {
              s.inBonus = false;
              s.lvl = s.savedMainStage;
              s.savedMainStage = null;
              s.px = s.savedReturnPos.x;
              s.py = s.savedReturnPos.y;
              s.vx = 0;
              s.vy = 0;
              s.standingPlat = null;
              s.stageBanner = `BACK IN WORLD ${s.lvl.id}`;
              s.stageBannerUntil = simTime + 1.4;
              sfx.warp();
              emitAsciiFx("stage", { label: `WORLD ${s.lvl.id}` });
              deps.onSyncHud(s, sprinting);
              break;
            }
          }
        } else if (s.vy < 0 && prevPy - 14 >= pl.y + pl.h - 8 && s.py - 14 <= pl.y + pl.h) {
          s.py = pl.y + pl.h + 14;
          s.vy = 45;
          if (pl.kind === "q" && !pl.hit) {
            pl.hit = true;
            if (pl.reward === "star") {
              s.starUntil = simTime + 8;
              s.score += 200;
              sfx.powerup();
              emitAsciiFx("powerup", { label: "★ SURGE SHIELD!" });
              spawnPopup(pl.x + pl.w / 2, pl.y - 14, "SURGE INVINCIBLE!", "#facc15");
              deps.onCommentary("Surge shield active! Dash through bots!");
            } else if (pl.reward === "1up") {
              s.lives++;
              s.score += 200;
              sfx.win();
              emitAsciiFx("capture");
              spawnPopup(pl.x + pl.w / 2, pl.y - 14, "+1 LIFE!", "#4ade80");
            } else {
              s.score += 100;
              s.coinsCollected++;
              sfx.coin();
              emitAsciiFx("capture");
              spawnPopup(pl.x + pl.w / 2, pl.y - 14, "+100 ¢", "#facc15");
            }
            deps.onSyncHud(s, sprinting);
          } else {
            sfx.click();
          }
        }
      }
    }

    if (s.py > H + 40) {
      if (!respawn(sprinting)) return;
    }

    for (const c of s.lvl.coins) {
      if (!c.taken && Math.hypot(s.px - c.x, s.py - c.y) < 22) {
        c.taken = true;
        s.coinsCollected++;
        s.score += 50;
        sfx.coin();
        if (s.coinsCollected % 15 === 0) {
          s.lives++;
          spawnPopup(c.x, c.y - 12, "15 TOKENS = +1 LIFE!", "#4ade80");
          sfx.win();
        } else {
          spawnPopup(c.x, c.y - 10, "+50", "#facc15");
        }
        deps.onSyncHud(s, sprinting);
      }
    }

    const enemySpeedScale = 1 + (s.worldLoop - 1) * 0.18;
    const starActive = simTime < s.starUntil;
    for (const en of s.lvl.enemies) {
      if (!en.alive) continue;
      en.x += en.vx * enemySpeedScale * dt;
      if (en.x < en.minX) {
        en.x = en.minX;
        en.vx = Math.abs(en.vx);
      } else if (en.x > en.maxX) {
        en.x = en.maxX;
        en.vx = -Math.abs(en.vx);
      }
      if (Math.abs(s.px - en.x) < 18 && Math.abs(s.py - en.y) < 20) {
        if (starActive || (s.vy > 0 && s.py < en.y - 4)) {
          const curHp = en.hp ?? (en.armored ? 2 : 1);
          if (!starActive && curHp > 1) {
            en.hp = curHp - 1;
            en.armored = false;
            s.vy = jumpHeld ? -360 : -290;
            s.score += 80;
            sfx.capture();
            spawnPopup(en.x, en.y - 16, "ARMOR CRACKED!", "#fbbf24");
          } else {
            en.alive = false;
            if (!starActive) s.vy = jumpHeld ? -360 : -290;
            s.score += 150;
            sfx.capture();
            emitAsciiFx("capture");
            spawnPopup(en.x, en.y - 16, "+150", "#34d399");
          }
          deps.onSyncHud(s, sprinting);
        } else if (simTime > s.invulnUntil) {
          if (!respawn(sprinting)) return;
        }
      }
    }

    if (s.lvl.bossFight && s.koopaAlive) {
      s.koopaX += s.koopaDir * (70 + (s.worldLoop - 1) * 18) * dt;
      if (s.koopaX < 1860) s.koopaDir = 1;
      if (s.koopaX > 2110) s.koopaDir = -1;
      if (Math.abs(s.px - s.koopaX) < 26 && Math.abs(s.py - 282) < 24) {
        if (starActive) {
          s.koopaAlive = false;
          s.score += 600;
          sfx.explosion();
          emitAsciiFx("win");
          spawnPopup(s.koopaX, 250, "KOOPA KNOCKED! +600", "#facc15");
          deps.onSyncHud(s, sprinting);
        } else if (s.vy > 0 && s.py < 276 && simTime > s.koopaStompCdUntil) {
          s.koopaHp--;
          s.koopaStompCdUntil = simTime + 0.35;
          s.vy = -410;
          if (s.koopaHp <= 0) {
            s.koopaAlive = false;
            s.score += 800;
            sfx.explosion();
            emitAsciiFx("win");
            spawnPopup(s.koopaX, 250, "KING KOOPA DOWN! +800", "#facc15");
          } else {
            s.score += 200;
            sfx.capture();
            spawnPopup(s.koopaX, 250, "SHELL HIT! 1 MORE!", "#fb923c");
          }
          deps.onSyncHud(s, sprinting);
        } else if (simTime > s.invulnUntil && simTime > s.koopaStompCdUntil) {
          if (!respawn(sprinting)) return;
        }
      }
    }

    if (s.px >= s.lvl.goalX) {
      const heightBonus = Math.max(100, Math.round((340 - s.py) * 3));
      s.score += 400 + heightBonus;
      if (s.lvl.bossFight && s.koopaAlive) {
        s.koopaAlive = false;
        spawnPopup(s.koopaX, 260, "BRIDGE CUT! +1000", "#f43f5e");
        s.score += 1000;
        s.lives = Math.min(5, s.lives + 1);
      }
      spawnPopup(s.px, s.py - 24, `STAGE CLEAR +${400 + heightBonus}`, "#4ade80");
      sfx.levelUp();
      emitAsciiFx("stage", { label: `WORLD ${stageLabel()} CLEAR!` });

      if (s.stageIdx < 3) {
        s.stageIdx++;
      } else {
        s.stageIdx = 0;
        s.worldLoop++;
      }
      s.inBonus = false;
      s.lvl = buildStage(s.stageIdx, false);
      s.px = 60;
      s.py = 290;
      s.vx = 0;
      s.vy = 0;
      s.standingPlat = null;
      s.koopaAlive = Boolean(s.lvl.bossFight);
      s.koopaHp = 2 + Math.floor((s.worldLoop - 1) / 2);
      s.koopaX = 1990;
      s.stageBanner = `WORLD ${stageLabel()} · ${s.lvl.name}`;
      s.stageBannerUntil = simTime + 2.2;
      deps.onCommentary(`World ${stageLabel()} unlocked!`);
      deps.onSyncHud(s, sprinting);
    }

    for (let i = s.popups.length - 1; i >= 0; i--) {
      s.popups[i].y -= 28 * dt;
      s.popups[i].life -= dt;
      if (s.popups[i].life <= 0) s.popups.splice(i, 1);
    }
  }

  const starActive = simTime < s.starUntil;
  const camX = Math.max(0, Math.min(s.lvl.worldWidth - W, s.px - W * 0.35));
  ctx.fillStyle = s.lvl.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.font = "bold 13px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (!s.lvl.ceiling) {
    ctx.fillStyle = "rgba(148,163,184,0.22)";
    for (let cx = 120; cx < s.lvl.worldWidth; cx += 280) {
      ctx.fillText("(~~~~)", cx - camX * 0.5, 72 + (cx % 3) * 18);
    }
  }

  for (const pl of s.lvl.plats) {
    const sx = pl.x - camX;
    if (sx + pl.w < -20 || sx > W + 20) continue;
    if (pl.kind === "hidden") {
      if (!pl.hit) continue;
      ctx.fillStyle = "#4ade80";
      ctx.strokeStyle = "#22c55e";
      ctx.strokeRect(sx, pl.y, pl.w, pl.h);
      ctx.fillText("[★]", sx + pl.w / 2, pl.y + 11);
    } else if (pl.kind === "ground") {
      ctx.fillStyle = s.lvl.groundColor;
      ctx.fillRect(sx, pl.y, pl.w, 6);
      ctx.fillStyle = s.lvl.groundFill;
      for (let tx = sx + 12; tx < sx + pl.w - 8; tx += 24) {
        ctx.fillText("▓▓", tx, pl.y + 18);
      }
    } else if (pl.kind === "lava") {
      ctx.fillStyle = Math.floor(simTime * 6) % 2 === 0 ? "#ef4444" : "#f97316";
      for (let lx = sx + 10; lx < sx + pl.w - 6; lx += 16) {
        ctx.fillText("^^", lx, pl.y + 8);
      }
    } else if (pl.kind === "pipe") {
      const isWarp = Boolean(pl.warpTo);
      ctx.fillStyle = isWarp ? "#facc15" : "#22d3ee";
      ctx.strokeStyle = isWarp ? "#eab308" : "#0891b2";
      ctx.strokeRect(sx, pl.y, pl.w, pl.h);
      ctx.fillText(isWarp ? "╠▼▼╣" : "╠▓▓╣", sx + pl.w / 2, pl.y + 14);
      if (isWarp) {
        ctx.font = "bold 9px ui-monospace, Menlo, monospace";
        ctx.fillText(pl.warpTo === "bonus" ? "↓ TELEPORT" : "↓ EXIT", sx + pl.w / 2, pl.y - 10);
        ctx.font = "bold 13px ui-monospace, Menlo, monospace";
      }
    } else if (pl.kind === "moving") {
      ctx.fillStyle = "#38bdf8";
      ctx.strokeStyle = "#0284c7";
      ctx.strokeRect(sx, pl.y, pl.w, pl.h);
      ctx.fillText("═══", sx + pl.w / 2, pl.y + 8);
    } else if (pl.kind === "q") {
      ctx.fillStyle = pl.hit ? "#52525b" : "#facc15";
      ctx.strokeStyle = pl.hit ? "#3f3f46" : "#facc15";
      ctx.strokeRect(sx, pl.y, pl.w, pl.h);
      ctx.fillText(pl.hit ? "[ ]" : "[◈]", sx + pl.w / 2, pl.y + 10);
    } else {
      ctx.fillStyle = "#fb923c";
      ctx.strokeStyle = "#9a3412";
      ctx.strokeRect(sx, pl.y, pl.w, pl.h);
      for (let bx = sx + 16; bx < sx + pl.w - 8; bx += 32) {
        ctx.fillText("══", bx, pl.y + 10);
      }
    }
  }

  for (const c of s.lvl.coins) {
    if (c.taken) continue;
    ctx.fillStyle = "#facc15";
    ctx.fillText(Math.sin(simTime * 6) > 0 ? "(¢)" : "(|)", c.x - camX, c.y);
  }

  for (const en of s.lvl.enemies) {
    if (!en.alive) continue;
    ctx.fillStyle = en.armored ? "#f43f5e" : "#fb7185";
    ctx.fillText(en.armored ? "<XX>" : "(oo)", en.x - camX, en.y);
  }

  if (s.lvl.bossFight && s.koopaAlive) {
    ctx.fillStyle = "#f43f5e";
    ctx.fillText(`<==[CORE:${s.koopaHp}]==>`, s.koopaX - camX, 282);
  }

  if (s.lvl.goalX < 9000) {
    if (s.lvl.bossFight) {
      ctx.fillStyle = "#facc15";
      ctx.fillText("[KEY!]", s.lvl.goalX - camX, 275);
    } else {
      ctx.fillStyle = "#4ade80";
      ctx.fillText("|>", s.lvl.goalX - camX, 220);
      for (let fy = 236; fy < 340; fy += 16) {
        ctx.fillText("|", s.lvl.goalX - camX, fy);
      }
      ctx.fillStyle = "#facc15";
      ctx.fillText(
        s.stageIdx === 3 ? `[→ ${s.worldLoop + 1}-1]` : `[→ ${s.worldLoop}-${s.stageIdx + 2}]`,
        s.lvl.goalX - camX + 18,
        326,
      );
    }
  }

  if (simTime > s.invulnUntil || Math.floor(simTime * 14) % 2 === 0) {
    ctx.fillStyle = starActive
      ? ["#facc15", "#4ade80", "#38bdf8", "#f43f5e"][Math.floor(simTime * 16) % 4]
      : "#f97316";
    ctx.fillText(" O ", s.px - camX, s.py - 8);
    ctx.fillText("/|\\", s.px - camX, s.py + 3);
    ctx.fillText(
      s.onGround && Math.abs(s.vx) > 25 && Math.floor(simTime * 10) % 2 === 0 ? " /\\" : "/ \\",
      s.px - camX,
      s.py + 13,
    );
  }

  for (const p of s.popups) {
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x - camX, p.y);
  }

  if (simTime < s.stageBannerUntil) {
    ctx.fillStyle = "#facc15";
    ctx.fillText(`══ ${s.stageBanner} ══`, W / 2, 74);
  }

  if (phase === "playing" && !s.ended) {
    const starRem = Math.max(0, s.starUntil - simTime);
    const activeBuff =
      starRem > 0
        ? { label: "★ STARMAN", remainingSec: starRem, totalSec: 8, urgent: starRem < 2 }
        : null;
    emitHudState({
      intensity: Math.min(1, starRem > 0 ? 0.88 : s.lives === 1 ? 0.85 : s.lvl.bossFight ? 0.78 : 0.48),
      buff: activeBuff,
      urgent: s.lives === 1 || Boolean(activeBuff?.urgent),
    });
  }
}

export function JumpmanGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const stageIdxRef = useRef(0);
  const worldLoopRef = useRef(1);
  const carryScoreRef = useRef(0);
  const carryLivesRef = useRef(3);
  const carryCoinsRef = useRef(0);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    coins: 0,
    stage: "1-1",
    p1Score: 0,
    player: 1 as 1 | 2,
    sprint: false,
  });
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const simRef = useRef<JumpmanSim | null>(null);

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.p1Score > hud.score
            ? `P1 WINS JUMPMAN (${hud.p1Score} vs ${hud.score})!`
            : hud.score > hud.p1Score
              ? `P2 WINS JUMPMAN (${hud.score} vs ${hud.p1Score})!`
              : `DRAW (${hud.score} PTS)!`,
        );
      } else {
        onStatusChange(`OUT OF LIVES (WORLD ${hud.stage}) — FINAL SCORE ${hud.score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(
        `P${hud.player} · WORLD ${hud.stage} (∞) · SCORE ${hud.score} · COINS ${hud.coins} · LIVES ${hud.lives}`,
      );
    }
  }, [phase, hud, config.opponent, onStatusChange]);

  useEffect(() => {
    if (phase !== "playing") return;
    const stageIdx = stageIdxRef.current;
    const worldLoop = worldLoopRef.current;
    const lvl = buildStage(stageIdx, false);
    simRef.current = {
      stageIdx,
      worldLoop,
      inBonus: false,
      lvl,
      savedMainStage: null,
      savedReturnPos: { x: 1110, y: 225 },
      px: 60,
      py: 300,
      vx: 0,
      vy: 0,
      onGround: false,
      standingPlat: null,
      coyoteUntil: 0,
      jumpBufferUntil: 0,
      prevJumpKey: false,
      score: carryScoreRef.current,
      coinsCollected: carryCoinsRef.current,
      lives: carryLivesRef.current,
      invulnUntil: 0,
      starUntil: 0,
      stageBanner: `WORLD ${worldLoop}-${stageIdx + 1} · ${lvl.name}`,
      stageBannerUntil: 2.0,
      koopaX: 1990,
      koopaDir: -1,
      koopaAlive: Boolean(lvl.bossFight),
      koopaHp: 2,
      koopaStompCdUntil: 0,
      popups: [],
      ended: false,
    };
  }, [phase]);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (phase === "playing" && (e.code === "KeyP" || e.code === "Escape")) {
        e.preventDefault();
        setPaused((p) => !p);
        keysRef.current = {};
        return;
      }
      keysRef.current[e.code] = true;
      if (["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "KeyA", "KeyD", "KeyW", "KeyS"].includes(e.code)) {
        e.preventDefault();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    const onBlur = () => {
      keysRef.current = {};
      if (phase === "playing") setPaused(true);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [phase]);

  const onSyncHud = useCallback(
    (s: JumpmanSim, sprinting: boolean) => {
      carryScoreRef.current = s.score;
      carryLivesRef.current = s.lives;
      carryCoinsRef.current = s.coinsCollected;
      stageIdxRef.current = s.stageIdx;
      worldLoopRef.current = s.worldLoop;
      onScoreChange?.(s.score);
      setHud({
        score: s.score,
        lives: s.lives,
        coins: s.coinsCollected,
        stage: s.inBonus ? "BONUS" : `${s.worldLoop}-${s.stageIdx + 1}`,
        p1Score: p1ScoreRef.current,
        player: playerRef.current,
        sprint: sprinting,
      });
    },
    [onScoreChange],
  );

  const onFinishRun = useCallback(
    (s: JumpmanSim) => {
      s.ended = true;
      if (config.opponent === "friend" && playerRef.current === 1) {
        p1ScoreRef.current = s.score;
        carryScoreRef.current = s.score;
        setHud({
          score: s.score,
          lives: s.lives,
          coins: s.coinsCollected,
          stage: s.inBonus ? "BONUS" : `${s.worldLoop}-${s.stageIdx + 1}`,
          p1Score: s.score,
          player: 1,
          sprint: false,
        });
        setPhase("p1done");
      } else {
        setPhase("over");
        const best = config.opponent === "friend" ? Math.max(p1ScoreRef.current, s.score) : s.score;
        onScoreChange?.(best);
        onMatchEnd?.({
          kind:
            config.opponent === "friend"
              ? p1ScoreRef.current === s.score
                ? "draw"
                : "win"
              : "lose",
          score: best,
        });
        sfx.lose();
      }
    },
    [config.opponent, onMatchEnd, onScoreChange],
  );

  const onFrame = useCallback(
    (ctx: CanvasRenderingContext2D, dt: number, simTime: number) => {
      const s = simRef.current;
      if (!s) return;
      stepAndRenderJumpman(s, ctx, dt, simTime, phase, keysRef.current, {
        onSyncHud,
        onFinishRun,
        onCommentary,
      });
    },
    [phase, onSyncHud, onFinishRun, onCommentary],
  );

  useCanvasStage(canvasRef, {
    width: 680,
    height: 400,
    paused: paused || phase !== "playing",
    onFrame,
    keysRef,
  });

  return (
    <ArcadeStage
      accentColor="#f97316"
      paused={paused}
      onTogglePause={() => setPaused((p) => !p)}
      phase={phase}
      p1Score={hud.p1Score}
      onStartP2={() => {
        playerRef.current = 2;
        stageIdxRef.current = 0;
        worldLoopRef.current = 1;
        carryScoreRef.current = 0;
        carryLivesRef.current = 3;
        carryCoinsRef.current = 0;
        setPaused(false);
        setHud({
          score: 0,
          lives: 3,
          coins: 0,
          stage: "1-1",
          p1Score: p1ScoreRef.current,
          player: 2,
          sprint: false,
        });
        setPhase("playing");
      }}
      controls={<ArcadeKeyControls keysRef={keysRef} preset="platformer" primaryColor="#f97316" secondaryColor="#facc15" />}
      hint="TAP vs HOLD Space for jump height · Shift sprints · ↓ on yellow conduits for Secret Vaults · Hit overhead gaps for hidden +1 LIFE caches!"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          if (paused || phase !== "playing") return;
          if (e.pointerType === "touch") {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            keysRef.current.Space = true;
          }
        }}
        onPointerUp={(e) => {
          keysRef.current.Space = false;
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
        }}
        onPointerCancel={() => {
          keysRef.current.Space = false;
        }}
        onLostPointerCapture={() => {
          keysRef.current.Space = false;
        }}
        className="w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*680/400))] aspect-[680/400] border border-[#242424] bg-[#070707] touch-none"
      />
    </ArcadeStage>
  );
}
