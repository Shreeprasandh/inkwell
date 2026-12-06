"use client";

import { useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { sfx } from "@/lib/sound/sfx";

interface Alien {
  x: number;
  y: number;
  kind: number;
  hp: number;
  alive: boolean;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fromPlayer: boolean;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  ch: string;
  color: string;
}

interface PowerUp {
  x: number;
  y: number;
  kind: "R" | "T";
}

function spawnWave(wave: number): Alien[] {
  const aliens: Alien[] = [];
  if (wave % 3 === 0) {
    aliens.push({ x: 320, y: 74, kind: 9, hp: 10 + wave * 2, alive: true });
    return aliens;
  }
  const rows = 4;
  const cols = 9;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      aliens.push({
        x: 74 + c * 56,
        y: 52 + r * 34,
        kind: r,
        hp: r === 0 ? 2 : 1,
        alive: true,
      });
    }
  }
  return aliens;
}

export function StarfighterGame({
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
  const [hud, setHud] = useState({ score: 0, lives: 3, wave: 1, p1Score: 0, player: 1 as 1 | 2 });
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.p1Score > hud.score
            ? `P1 WINS STARFIGHTER (${hud.p1Score} vs ${hud.score})!`
            : hud.score > hud.p1Score
              ? `P2 WINS STARFIGHTER (${hud.score} vs ${hud.p1Score})!`
              : `DRAW (${hud.score} PTS)!`,
        );
      } else {
        onStatusChange(
          hud.wave > 3
            ? `GALAXY CLEARED! SCORE: ${hud.score} — VICTORY!`
            : `SHIP DESTROYED — FINAL SCORE: ${hud.score}`,
        );
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(`P${hud.player} · WAVE ${hud.wave} · SCORE ${hud.score} · LIVES ${hud.lives}`);
    }
  }, [phase, hud, config.opponent, onStatusChange]);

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
    if (phase !== "playing") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = 640;
    const H = 420;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let shipX = W / 2;
    let score = 0;
    let lives = 3;
    let wave = 1;
    let dir = 1;
    let rapidUntil = 0;
    let tripleUntil = 0;
    let lastShot = 0;
    let aliens = spawnWave(1);
    const bullets: Bullet[] = [];
    const sparks: Spark[] = [];
    const powerUps: PowerUp[] = [];
    const stars = Array.from({ length: 48 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      spd: 18 + Math.random() * 44,
      ch: Math.random() < 0.3 ? "+" : "·",
    }));

    const burst = (x: number, y: number, color: string, n = 10) => {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 40 + Math.random() * 140;
        sparks.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          life: 0.45,
          ch: ["*", "+", "·", "×"][i % 4],
          color,
        });
      }
    };

    let raf = 0;
    let last = performance.now();
    let enemyFireCooldown = 0.8;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;

      // Ship input
      const k = keysRef.current;
      if (k.ArrowLeft || k.KeyA) shipX -= 270 * dt;
      if (k.ArrowRight || k.KeyD) shipX += 270 * dt;
      shipX = Math.max(26, Math.min(W - 26, shipX));

      const cooldown = t < rapidUntil ? 0.12 : 0.25;
      if ((k.Space || k.ArrowUp || k.KeyW) && t - lastShot >= cooldown) {
        lastShot = t;
        sfx.slash();
        bullets.push({ x: shipX, y: H - 42, vx: 0, vy: -420, fromPlayer: true });
        if (t < tripleUntil) {
          bullets.push({ x: shipX - 8, y: H - 38, vx: -75, vy: -400, fromPlayer: true });
          bullets.push({ x: shipX + 8, y: H - 38, vx: 75, vy: -400, fromPlayer: true });
        }
      }

      // Stars
      for (const s of stars) {
        s.y += s.spd * dt;
        if (s.y > H) {
          s.y = 0;
          s.x = Math.random() * W;
        }
      }

      // Aliens march
      let hitEdge = false;
      const speed = 42 + wave * 12;
      for (const a of aliens) {
        if (!a.alive) continue;
        a.x += dir * speed * dt;
        if (a.x > W - 34 || a.x < 34) hitEdge = true;
      }
      if (hitEdge) {
        dir *= -1;
        for (const a of aliens) {
          if (a.alive) a.y += 14;
        }
      }

      // Enemy shots
      enemyFireCooldown -= dt;
      if (enemyFireCooldown <= 0) {
        const live = aliens.filter((a) => a.alive);
        if (live.length > 0) {
          const shooter = live[Math.floor(Math.random() * live.length)];
          bullets.push({ x: shooter.x, y: shooter.y + 12, vx: 0, vy: 210 + wave * 18, fromPlayer: false });
        }
        enemyFireCooldown = Math.max(0.28, 1.0 - wave * 0.1);
      }

      // Bullets & collisions
      for (let i = bullets.length - 1; i >= 0; i--) {
        const b = bullets[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (b.y < -10 || b.y > H + 10) {
          bullets.splice(i, 1);
          continue;
        }
        if (b.fromPlayer) {
          for (const a of aliens) {
            if (!a.alive) continue;
            const hitRad = a.kind === 9 ? 28 : 16;
            if (Math.abs(b.x - a.x) < hitRad && Math.abs(b.y - a.y) < 14) {
              bullets.splice(i, 1);
              a.hp--;
              burst(a.x, a.y, "#22d3ee", 6);
              if (a.hp <= 0) {
                a.alive = false;
                score += a.kind === 9 ? 500 : 50 + (3 - a.kind) * 20;
                sfx.explosion();
                burst(a.x, a.y, "#f43f5e", 16);
                emitAsciiFx("capture");
                if (Math.random() < 0.14) {
                  powerUps.push({ x: a.x, y: a.y, kind: Math.random() < 0.5 ? "R" : "T" });
                }
              } else {
                sfx.click();
              }
              setHud({ score, lives, wave, p1Score: p1ScoreRef.current, player: playerRef.current });
              break;
            }
          }
        } else if (Math.abs(b.x - shipX) < 16 && Math.abs(b.y - (H - 28)) < 14) {
          bullets.splice(i, 1);
          lives--;
          sfx.explosion();
          burst(shipX, H - 28, "#fb923c", 20);
          emitAsciiFx("explosion");
          setHud({ score, lives, wave, p1Score: p1ScoreRef.current, player: playerRef.current });
          if (lives <= 0) {
            if (config.opponent === "friend" && playerRef.current === 1) {
              p1ScoreRef.current = score;
              setHud({ score, lives, wave, p1Score: score, player: 1 });
              setPhase("p1done");
            } else {
              setPhase("over");
              sfx.lose();
            }
            return;
          }
        }
      }

      // Power-ups
      for (let i = powerUps.length - 1; i >= 0; i--) {
        const p = powerUps[i];
        p.y += 95 * dt;
        if (Math.abs(p.x - shipX) < 20 && Math.abs(p.y - (H - 28)) < 16) {
          if (p.kind === "R") rapidUntil = t + 7;
          else tripleUntil = t + 7;
          sfx.capture();
          onCommentary(`Power-up: ${p.kind === "R" ? "RAPID LASER" : "TRIPLE SPREAD"}!`);
          powerUps.splice(i, 1);
        } else if (p.y > H + 10) {
          powerUps.splice(i, 1);
        }
      }

      // Wave clear check
      if (aliens.every((a) => !a.alive)) {
        wave++;
        if (wave > 4 && config.opponent !== "friend") {
          setHud({ score, lives, wave, p1Score: p1ScoreRef.current, player: playerRef.current });
          setPhase("over");
          emitAsciiFx("win");
          sfx.win();
          return;
        }
        aliens = spawnWave(wave);
        sfx.win();
        onCommentary(`Wave ${wave - 1} cleared!`);
        setHud({ score, lives, wave, p1Score: p1ScoreRef.current, player: playerRef.current });
      }

      // Sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        sparks[i].x += sparks[i].vx * dt;
        sparks[i].y += sparks[i].vy * dt;
        sparks[i].life -= dt;
        if (sparks[i].life <= 0) sparks.splice(i, 1);
      }

      // Render ASCII frame
      ctx.fillStyle = "#05070c";
      ctx.fillRect(0, 0, W, H);
      ctx.font = "bold 14px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Stars
      ctx.fillStyle = "rgba(148,163,184,0.35)";
      for (const s of stars) ctx.fillText(s.ch, s.x, s.y);

      // Aliens
      for (const a of aliens) {
        if (!a.alive) continue;
        if (a.kind === 9) {
          ctx.fillStyle = "#facc15";
          ctx.fillText("<==[ BOSS ]==>", a.x, a.y);
          ctx.fillStyle = "#f43f5e";
          ctx.fillText(`HP:${a.hp}`, a.x, a.y - 16);
        } else {
          ctx.fillStyle = a.kind === 0 ? "#f43f5e" : a.kind === 1 ? "#fb923c" : "#34d399";
          const sprite = a.kind === 0 ? "{-o-}" : a.kind === 1 ? "<M>" : "/V\\";
          ctx.fillText(sprite, a.x, a.y);
        }
      }

      // Power-ups
      for (const p of powerUps) {
        ctx.fillStyle = "#facc15";
        ctx.fillText(`[${p.kind}]`, p.x, p.y);
      }

      // Bullets
      for (const b of bullets) {
        ctx.fillStyle = b.fromPlayer ? "#22d3ee" : "#fb7185";
        ctx.fillText(b.fromPlayer ? "|" : "!", b.x, b.y);
      }

      // Ship
      ctx.fillStyle = "#22d3ee";
      ctx.fillText("/^\\", shipX, H - 34);
      ctx.fillText("<A>", shipX, H - 20);

      // Sparks
      for (const sp of sparks) {
        ctx.fillStyle = sp.color;
        ctx.fillText(sp.ch, sp.x, sp.y);
      }

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, config.opponent, onCommentary]);

  if (phase === "p1done") {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <p className="text-sm font-bold text-[#22d3ee]">
          PLAYER 1 SCORE: {hud.p1Score} PTS
        </p>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            playerRef.current = 2;
            setHud({ score: 0, lives: 3, wave: 1, p1Score: p1ScoreRef.current, player: 2 });
            setPhase("playing");
          }}
          className="px-5 py-2.5 text-xs font-bold border border-[#f43f5e] text-[#f43f5e] cursor-pointer"
        >
          [ START PLAYER 2 RUN → ]
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <canvas
        ref={canvasRef}
        className="w-full max-w-[640px] aspect-[640/420] border border-[#163440] bg-[#05070c]"
      />
      <div className="flex items-center gap-3">
        <button
          type="button"
          onPointerDown={() => (keysRef.current.ArrowLeft = true)}
          onPointerUp={() => (keysRef.current.ArrowLeft = false)}
          onPointerLeave={() => (keysRef.current.ArrowLeft = false)}
          className="px-5 py-2 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] cursor-pointer select-none"
        >
          [ ◀ LEFT ]
        </button>
        <button
          type="button"
          onPointerDown={() => (keysRef.current.Space = true)}
          onPointerUp={() => (keysRef.current.Space = false)}
          onPointerLeave={() => (keysRef.current.Space = false)}
          className="px-6 py-2 text-xs font-bold border border-[#f43f5e] text-[#f43f5e] cursor-pointer select-none"
        >
          [ FIRE (SPACE) ]
        </button>
        <button
          type="button"
          onPointerDown={() => (keysRef.current.ArrowRight = true)}
          onPointerUp={() => (keysRef.current.ArrowRight = false)}
          onPointerLeave={() => (keysRef.current.ArrowRight = false)}
          className="px-5 py-2 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] cursor-pointer select-none"
        >
          [ RIGHT ▶ ]
        </button>
      </div>
    </div>
  );
}
