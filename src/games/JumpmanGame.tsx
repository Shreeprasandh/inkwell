"use client";

import { useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

interface Plat {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "ground" | "brick" | "q" | "pipe";
  hit?: boolean;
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
}

function buildLevel(): { plats: Plat[]; coins: Coin[]; enemies: Enemy[]; goalX: number } {
  const plats: Plat[] = [
    { x: 0, y: 340, w: 620, h: 60, kind: "ground" },
    { x: 700, y: 340, w: 540, h: 60, kind: "ground" },
    { x: 1320, y: 340, w: 980, h: 60, kind: "ground" },
    // Floating bricks & mystery ? blocks
    { x: 220, y: 245, w: 96, h: 20, kind: "brick" },
    { x: 316, y: 245, w: 32, h: 20, kind: "q" },
    { x: 348, y: 245, w: 64, h: 20, kind: "brick" },
    { x: 520, y: 280, w: 46, h: 60, kind: "pipe" },
    { x: 635, y: 255, w: 56, h: 18, kind: "brick" },
    { x: 820, y: 235, w: 96, h: 20, kind: "brick" },
    { x: 916, y: 235, w: 32, h: 20, kind: "q" },
    { x: 1090, y: 270, w: 46, h: 70, kind: "pipe" },
    { x: 1450, y: 240, w: 120, h: 20, kind: "brick" },
    { x: 1680, y: 195, w: 32, h: 20, kind: "q" },
    { x: 1712, y: 195, w: 96, h: 20, kind: "brick" },
  ];

  const coins: Coin[] = [
    { x: 250, y: 215, taken: false },
    { x: 285, y: 215, taken: false },
    { x: 662, y: 225, taken: false },
    { x: 850, y: 205, taken: false },
    { x: 885, y: 205, taken: false },
    { x: 1490, y: 210, taken: false },
    { x: 1530, y: 210, taken: false },
    { x: 1750, y: 165, taken: false },
  ];

  const enemies: Enemy[] = [
    { x: 400, y: 324, vx: -60, minX: 280, maxX: 500, alive: true },
    { x: 850, y: 324, vx: 65, minX: 720, maxX: 1060, alive: true },
    { x: 1500, y: 324, vx: -75, minX: 1360, maxX: 1820, alive: true },
    { x: 1740, y: 179, vx: 45, minX: 1690, maxX: 1790, alive: true },
  ];

  return { plats, coins, enemies, goalX: 2120 };
}

export function JumpmanGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const [hud, setHud] = useState({ score: 0, lives: 3, coins: 0 });
  const [outcome, setOutcome] = useState<"playing" | "win" | "lose">("playing");

  useEffect(() => {
    if (outcome === "win") {
      onStatusChange(`FLAGPOLE REACHED! SCORE ${hud.score} — VICTORY!`);
    } else if (outcome === "lose") {
      onStatusChange(`OUT OF LIVES — FINAL SCORE ${hud.score}`);
    } else {
      onStatusChange(`JUMPMAN · SCORE ${hud.score} · COINS ${hud.coins} · LIVES ${hud.lives}`);
    }
  }, [outcome, hud, onStatusChange]);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      keysRef.current[e.code] = true;
      if (["Space", "ArrowLeft", "ArrowRight", "ArrowUp"].includes(e.code)) e.preventDefault();
    };
    const onUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, []);

  useEffect(() => {
    if (outcome !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 680;
    const H = 400;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const lvl = buildLevel();
    let px = 60;
    let py = 300;
    let vx = 0;
    let vy = 0;
    let onGround = false;
    let score = 0;
    let coinsCollected = 0;
    let lives = 3;
    let invulnUntil = 0;

    let raf = 0;
    let last = performance.now();

    const respawn = () => {
      lives--;
      sfx.explosion();
      emitAsciiFx("explosion");
      setHud({ score, lives, coins: coinsCollected });
      if (lives <= 0) {
        setOutcome("lose");
        sfx.lose();
        return false;
      }
      px = Math.max(60, px - 140);
      py = 200;
      vx = 0;
      vy = 0;
      invulnUntil = performance.now() / 1000 + 1.4;
      return true;
    };

    const loop = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const k = keysRef.current;

      // Horizontal movement
      const targetVx = (k.ArrowRight || k.KeyD ? 1 : 0) - (k.ArrowLeft || k.KeyA ? 1 : 0);
      vx += (targetVx * 215 - vx) * Math.min(1, dt * 14);
      if ((k.Space || k.ArrowUp || k.KeyW) && onGround) {
        vy = -440;
        onGround = false;
        sfx.drop();
      }
      vy += 1080 * dt;

      // Move X
      px = Math.max(12, px + vx * dt);
      for (const pl of lvl.plats) {
        if (px + 12 > pl.x && px - 12 < pl.x + pl.w && py + 16 > pl.y + 4 && py - 14 < pl.y + pl.h - 4) {
          if (vx > 0) px = pl.x - 12;
          else if (vx < 0) px = pl.x + pl.w + 12;
        }
      }

      // Move Y
      const prevPy = py;
      py += vy * dt;
      onGround = false;
      for (const pl of lvl.plats) {
        if (px + 10 > pl.x && px - 10 < pl.x + pl.w) {
          // Landing on top
          if (vy >= 0 && prevPy + 16 <= pl.y + 8 && py + 16 >= pl.y) {
            py = pl.y - 16;
            vy = 0;
            onGround = true;
          } else if (vy < 0 && prevPy - 14 >= pl.y + pl.h - 8 && py - 14 <= pl.y + pl.h) {
            // Head bonk
            py = pl.y + pl.h + 14;
            vy = 40;
            if (pl.kind === "q" && !pl.hit) {
              pl.hit = true;
              score += 100;
              coinsCollected++;
              sfx.capture();
              emitAsciiFx("capture");
              onCommentary("Mystery block! +100 PTS!");
              setHud({ score, lives, coins: coinsCollected });
            }
          }
        }
      }

      // Pit fall
      if (py > H + 40) {
        if (!respawn()) return;
      }

      // Coins
      for (const c of lvl.coins) {
        if (!c.taken && Math.hypot(px - c.x, py - c.y) < 22) {
          c.taken = true;
          coinsCollected++;
          score += 50;
          sfx.click();
          setHud({ score, lives, coins: coinsCollected });
        }
      }

      // Enemies
      for (const en of lvl.enemies) {
        if (!en.alive) continue;
        en.x += en.vx * dt;
        if (en.x < en.minX || en.x > en.maxX) en.vx *= -1;
        if (Math.abs(px - en.x) < 18 && Math.abs(py - en.y) < 20) {
          if (vy > 0 && py < en.y - 4) {
            en.alive = false;
            vy = -300;
            score += 150;
            sfx.capture();
            emitAsciiFx("capture");
            setHud({ score, lives, coins: coinsCollected });
          } else if (t > invulnUntil) {
            if (!respawn()) return;
          }
        }
      }

      // Goal flagpole
      if (px >= lvl.goalX) {
        score += 500;
        setHud({ score, lives, coins: coinsCollected });
        setOutcome("win");
        emitAsciiFx("win");
        sfx.win();
        return;
      }

      // Render side-scrolling ASCII world
      const camX = Math.max(0, Math.min(2300 - W, px - W * 0.35));
      ctx.fillStyle = "#08070a";
      ctx.fillRect(0, 0, W, H);
      ctx.font = "bold 13px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Clouds
      ctx.fillStyle = "rgba(148,163,184,0.22)";
      for (let cx = 120; cx < 2300; cx += 280) {
        ctx.fillText("(~~~~)", cx - camX * 0.5, 72 + ((cx % 3) * 18));
      }

      // Platforms
      for (const pl of lvl.plats) {
        const sx = pl.x - camX;
        if (sx + pl.w < -20 || sx > W + 20) continue;
        if (pl.kind === "ground") {
          ctx.fillStyle = "#d97706";
          ctx.strokeStyle = "#78350f";
          ctx.fillRect(sx, pl.y, pl.w, 6);
          ctx.fillStyle = "#b45309";
          for (let tx = sx + 12; tx < sx + pl.w - 8; tx += 24) {
            ctx.fillText("▓▓", tx, pl.y + 18);
          }
        } else if (pl.kind === "pipe") {
          ctx.fillStyle = "#4ade80";
          ctx.strokeStyle = "#22c55e";
          ctx.strokeRect(sx, pl.y, pl.w, pl.h);
          ctx.fillText("║██║", sx + pl.w / 2, pl.y + 14);
        } else if (pl.kind === "q") {
          ctx.fillStyle = pl.hit ? "#52525b" : "#facc15";
          ctx.strokeStyle = pl.hit ? "#3f3f46" : "#facc15";
          ctx.strokeRect(sx, pl.y, pl.w, pl.h);
          ctx.fillText(pl.hit ? "[ ]" : "[?]", sx + pl.w / 2, pl.y + 10);
        } else {
          ctx.fillStyle = "#fb923c";
          ctx.strokeStyle = "#9a3412";
          ctx.strokeRect(sx, pl.y, pl.w, pl.h);
          for (let bx = sx + 16; bx < sx + pl.w - 8; bx += 32) {
            ctx.fillText("══", bx, pl.y + 10);
          }
        }
      }

      // Coins
      for (const c of lvl.coins) {
        if (c.taken) continue;
        ctx.fillStyle = "#facc15";
        ctx.fillText(Math.sin(t * 6) > 0 ? "(¢)" : "(|)", c.x - camX, c.y);
      }

      // Enemies
      for (const en of lvl.enemies) {
        if (!en.alive) continue;
        ctx.fillStyle = "#fb7185";
        ctx.fillText("(oo)", en.x - camX, en.y);
      }

      // Goal Flagpole
      ctx.fillStyle = "#4ade80";
      ctx.fillText("|>", lvl.goalX - camX, 220);
      for (let fy = 236; fy < 340; fy += 16) {
        ctx.fillText("|", lvl.goalX - camX, fy);
      }
      ctx.fillStyle = "#facc15";
      ctx.fillText("[GOAL]", lvl.goalX - camX + 20, 326);

      // Jumpman Hero
      if (t > invulnUntil || Math.floor(t * 14) % 2 === 0) {
        ctx.fillStyle = "#f97316";
        ctx.fillText(" O ", px - camX, py - 8);
        ctx.fillText("/|\\", px - camX, py + 3);
        ctx.fillText(onGround && Math.abs(vx) > 25 && Math.floor(t * 10) % 2 === 0 ? " /\\" : "/ \\", px - camX, py + 13);
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [outcome, config.opponent, onCommentary]);

  return (
    <div className="flex flex-col items-center gap-3">
      <canvas
        ref={canvasRef}
        className="w-full max-w-[680px] aspect-[680/400] border border-[#3a2416] bg-[#08070a]"
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onPointerDown={() => (keysRef.current.ArrowLeft = true)}
          onPointerUp={() => (keysRef.current.ArrowLeft = false)}
          onPointerLeave={() => (keysRef.current.ArrowLeft = false)}
          className="px-5 py-2 text-xs font-bold border border-[#f97316] text-[#f97316] cursor-pointer select-none"
        >
          [ ◀ RUN ]
        </button>
        <button
          type="button"
          onPointerDown={() => (keysRef.current.Space = true)}
          onPointerUp={() => (keysRef.current.Space = false)}
          onPointerLeave={() => (keysRef.current.Space = false)}
          className="px-6 py-2 text-xs font-bold border border-[#facc15] text-[#facc15] cursor-pointer select-none"
        >
          [ JUMP (SPACE) ]
        </button>
        <button
          type="button"
          onPointerDown={() => (keysRef.current.ArrowRight = true)}
          onPointerUp={() => (keysRef.current.ArrowRight = false)}
          onPointerLeave={() => (keysRef.current.ArrowRight = false)}
          className="px-5 py-2 text-xs font-bold border border-[#f97316] text-[#f97316] cursor-pointer select-none"
        >
          [ RUN ▶ ]
        </button>
      </div>
    </div>
  );
}
