"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { ArcadeStage } from "@/components/ArcadeStage";
import { ArcadeKeyControls } from "@/components/ArcadeControls";
import { sfx } from "@/lib/sound/sfx";

interface Brick {
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  color: string;
}

interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface DropItem {
  x: number;
  y: number;
  kind: "W" | "M" | "L";
}

interface Bolt {
  x: number;
  y: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

interface BreakoutSim {
  paddleX: number;
  paddleW: number;
  wideUntil: number;
  laserUntil: number;
  lastLaser: number;
  balls: Ball[];
  stuckOnPaddle: boolean;
  bricks: Brick[];
  drops: DropItem[];
  bolts: Bolt[];
  sparks: Spark[];
  score: number;
  lives: number;
  wave: number;
  brickCombo: number;
  shakeUntil: number;
  banner: string;
  bannerUntil: number;
  rng: () => number;
  ended: boolean;
}

const W = 620;
const H = 400;

function spawnBricks(wave: number): Brick[] {
  const rows = 5;
  const cols = 10;
  const padX = 28;
  const gap = 4;
  const bw = Math.floor((W - padX * 2 - gap * (cols - 1)) / cols);
  const bh = 18;
  const bricks: Brick[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (wave % 2 === 0 && (r + c) % 4 === 0) continue;
      const armor = r < 1 + Math.floor(wave / 3) ? 2 : 1;
      const color =
        r === 0 ? "#fb7185" : r === 1 ? "#fb923c" : r === 2 ? "#facc15" : r === 3 ? "#4ade80" : "#22d3ee";
      bricks.push({
        x: padX + c * (bw + gap),
        y: 46 + r * (bh + gap),
        w: bw,
        h: bh,
        hp: armor,
        maxHp: armor,
        color,
      });
    }
  }
  return bricks;
}

function createSim(rng: () => number): BreakoutSim {
  return {
    paddleX: W / 2,
    paddleW: 86,
    wideUntil: 0,
    laserUntil: 0,
    lastLaser: -1,
    balls: [{ x: W / 2, y: H - 40, vx: 150, vy: -245 }],
    stuckOnPaddle: true,
    bricks: spawnBricks(1),
    drops: [],
    bolts: [],
    sparks: [],
    score: 0,
    lives: 3,
    wave: 1,
    brickCombo: 0,
    shakeUntil: 0,
    banner: "WAVE 1 · PRESS SPACE TO LAUNCH",
    bannerUntil: 2.2,
    rng,
    ended: false,
  };
}

function stepAndRenderBreakout(
  s: BreakoutSim,
  ctx: CanvasRenderingContext2D,
  dt: number,
  simTime: number,
  phase: "playing" | "p1done" | "over",
  keys: Record<string, boolean>,
  deps: {
    onSyncHud: (s: BreakoutSim) => void;
    onFinishRun: (s: BreakoutSim) => void;
    onCommentary: (t: string) => void;
  },
) {
  const burst = (x: number, y: number, color: string) => {
    for (let i = 0; i < 8; i++) {
      const a = s.rng() * Math.PI * 2;
      const sp = 50 + s.rng() * 110;
      s.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.35, color });
    }
  };

  if (dt > 0 && phase === "playing" && !s.ended) {
    const speedMult = 1 + (s.wave - 1) * 0.08;
    s.paddleW = simTime < s.wideUntil ? 128 : 86;

    if (keys.ArrowLeft || keys.KeyA) s.paddleX -= 420 * dt;
    if (keys.ArrowRight || keys.KeyD) s.paddleX += 420 * dt;
    s.paddleX = Math.max(s.paddleW / 2 + 6, Math.min(W - s.paddleW / 2 - 6, s.paddleX));

    if (s.stuckOnPaddle) {
      s.balls[0].x = s.paddleX;
      s.balls[0].y = H - 36;
      if (keys.Space || keys.ArrowUp || keys.KeyW) {
        s.stuckOnPaddle = false;
        const sign = s.rng() < 0.5 ? -1 : 1;
        s.balls[0].vx = sign * (145 + s.rng() * 55) * speedMult;
        s.balls[0].vy = -255 * speedMult;
        sfx.jump();
      }
    } else if (simTime < s.laserUntil && (keys.Space || keys.ArrowUp || keys.KeyW) && simTime - s.lastLaser >= 0.28) {
      s.lastLaser = simTime;
      s.bolts.push({ x: s.paddleX - s.paddleW / 3, y: H - 34 }, { x: s.paddleX + s.paddleW / 3, y: H - 34 });
      sfx.slash();
    }

    for (let bi = s.bolts.length - 1; bi >= 0; bi--) {
      const bolt = s.bolts[bi];
      bolt.y -= 440 * dt;
      if (bolt.y < 0) {
        s.bolts.splice(bi, 1);
        continue;
      }
      const hit = s.bricks.find(
        (b) => b.hp > 0 && bolt.x >= b.x && bolt.x <= b.x + b.w && bolt.y >= b.y && bolt.y <= b.y + b.h,
      );
      if (hit) {
        s.bolts.splice(bi, 1);
        hit.hp--;
        burst(bolt.x, bolt.y, hit.color);
        if (hit.hp <= 0) {
          s.brickCombo++;
          const bonus = Math.min(4, Math.floor(s.brickCombo / 2));
          s.score += 35 * hit.maxHp + bonus * 5;
          if (s.brickCombo >= 3) {
            sfx.combo(Math.min(5, s.brickCombo - 1));
            emitAsciiFx("combo", { label: `BRICK CHAIN ×${s.brickCombo}!` });
          } else {
            sfx.capture();
            emitAsciiFx("capture");
          }
          deps.onSyncHud(s);
        } else {
          sfx.click();
        }
      }
    }

    for (let di = s.drops.length - 1; di >= 0; di--) {
      const d = s.drops[di];
      d.y += 120 * dt;
      if (d.y >= H - 34 && d.y <= H - 14 && Math.abs(d.x - s.paddleX) <= s.paddleW / 2 + 10) {
        if (d.kind === "W") s.wideUntil = simTime + 10;
        else if (d.kind === "L") s.laserUntil = simTime + 8;
        else if (s.balls.length < 3) {
          const ref = s.balls[0];
          s.balls.push({ x: ref.x, y: ref.y, vx: -ref.vx, vy: ref.vy });
        }
        const label = d.kind === "W" ? "WIDE PADDLE" : d.kind === "L" ? "LASER CANNON" : "MULTI-BALL";
        sfx.powerup();
        emitAsciiFx("powerup", { label });
        deps.onCommentary(`Power-up: ${label}!`);
        s.drops.splice(di, 1);
      } else if (d.y > H + 10) {
        s.drops.splice(di, 1);
      }
    }

    if (!s.stuckOnPaddle) {
      for (let i = s.balls.length - 1; i >= 0; i--) {
        const b = s.balls[i];
        b.x += b.vx * dt;
        b.y += b.vy * dt;

        if (b.x <= 8) {
          b.x = 8;
          b.vx = Math.abs(b.vx);
          sfx.click();
        } else if (b.x >= W - 8) {
          b.x = W - 8;
          b.vx = -Math.abs(b.vx);
          sfx.click();
        }
        if (b.y <= 8) {
          b.y = 8;
          b.vy = Math.abs(b.vy);
          sfx.click();
        }

        if (b.vy > 0 && b.y >= H - 32 && b.y <= H - 18 && Math.abs(b.x - s.paddleX) <= s.paddleW / 2 + 6) {
          const offset = (b.x - s.paddleX) / (s.paddleW / 2);
          const spd = Math.min(430, Math.hypot(b.vx, b.vy) * 1.01);
          b.vx = offset * spd * 0.85;
          b.vy = -Math.max(170, Math.sqrt(Math.max(100, spd * spd - b.vx * b.vx)));
          b.y = H - 33;
          s.brickCombo = 0;
          sfx.drop();
        }

        for (const br of s.bricks) {
          if (br.hp <= 0) continue;
          if (b.x + 5 >= br.x && b.x - 5 <= br.x + br.w && b.y + 5 >= br.y && b.y - 5 <= br.y + br.h) {
            const overlapX = Math.min(b.x + 5 - br.x, br.x + br.w - (b.x - 5));
            const overlapY = Math.min(b.y + 5 - br.y, br.y + br.h - (b.y - 5));
            if (overlapX < overlapY) b.vx = -b.vx;
            else b.vy = -b.vy;

            br.hp--;
            burst(b.x, b.y, br.color);
            if (br.hp <= 0) {
              s.brickCombo++;
              const bonus = Math.min(4, Math.floor(s.brickCombo / 2));
              s.score += 30 * br.maxHp + bonus * 5;
              if (s.brickCombo >= 3) {
                sfx.combo(Math.min(5, s.brickCombo - 1));
                emitAsciiFx("combo", { label: `CHAIN ×${s.brickCombo}!` });
              } else {
                sfx.capture();
                emitAsciiFx("capture");
              }
              if (s.rng() < 0.18) {
                const roll = s.rng();
                s.drops.push({
                  x: br.x + br.w / 2,
                  y: br.y + br.h / 2,
                  kind: roll < 0.35 ? "W" : roll < 0.7 ? "M" : "L",
                });
              }
            } else {
              sfx.click();
            }
            deps.onSyncHud(s);
            break;
          }
        }

        if (b.y > H + 12) {
          s.balls.splice(i, 1);
        }
      }

      if (s.balls.length === 0) {
        s.lives--;
        s.brickCombo = 0;
        s.shakeUntil = simTime + 0.32;
        burst(s.paddleX, H - 18, "#f43f5e");
        sfx.explosion();
        emitAsciiFx("damage", { label: "BALL LOST!", shake: true });
        deps.onSyncHud(s);
        if (s.lives <= 0) {
          deps.onFinishRun(s);
          return;
        }
        s.stuckOnPaddle = true;
        s.balls = [{ x: s.paddleX, y: H - 36, vx: 150, vy: -245 }];
      }
    }

    if (s.bricks.every((b) => b.hp <= 0)) {
      s.wave++;
      s.lives = Math.min(5, s.lives + 1);
      s.score += 200;
      s.bricks = spawnBricks(s.wave);
      s.drops = [];
      s.bolts = [];
      s.stuckOnPaddle = true;
      s.balls = [{ x: s.paddleX, y: H - 36, vx: 150, vy: -245 }];
      s.banner = `WALL CLEARED! WAVE ${s.wave} (+1 LIFE)`;
      s.bannerUntil = simTime + 2.0;
      sfx.levelUp();
      emitAsciiFx("stage", { label: `WAVE ${s.wave} · +1 LIFE!` });
      deps.onCommentary(`Brick wall destroyed! Wave ${s.wave} advancing!`);
      deps.onSyncHud(s);
    }

    const laserRem = Math.max(0, s.laserUntil - simTime);
    const wideRem = Math.max(0, s.wideUntil - simTime);
    const activeBuff = laserRem > 0
      ? { label: "LASER", remainingSec: laserRem, totalSec: 8, urgent: laserRem < 2 }
      : wideRem > 0
        ? { label: "WIDE", remainingSec: wideRem, totalSec: 10, urgent: wideRem < 2 }
        : null;
    emitHudState({
      intensity: Math.min(1, 0.42 + (s.wave - 1) * 0.1 + (s.balls.length > 1 ? 0.15 : 0) + (s.lives === 1 ? 0.25 : 0)),
      combo: s.brickCombo,
      buff: activeBuff,
      urgent: s.lives === 1 || Boolean(activeBuff?.urgent),
    });

    for (let i = s.sparks.length - 1; i >= 0; i--) {
      s.sparks[i].x += s.sparks[i].vx * dt;
      s.sparks[i].y += s.sparks[i].vy * dt;
      s.sparks[i].life -= dt;
      if (s.sparks[i].life <= 0) s.sparks.splice(i, 1);
    }
  }

  ctx.fillStyle = "#06070c";
  ctx.fillRect(0, 0, W, H);
  ctx.font = "bold 12px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  for (const br of s.bricks) {
    if (br.hp <= 0) continue;
    ctx.fillStyle = `${br.color}${br.hp > 1 ? "40" : "22"}`;
    ctx.fillRect(br.x, br.y, br.w, br.h);
    ctx.strokeStyle = br.color;
    ctx.strokeRect(br.x + 0.5, br.y + 0.5, br.w - 1, br.h - 1);
    ctx.fillStyle = br.color;
    ctx.fillText(br.hp > 1 ? "[██]" : "[══]", br.x + br.w / 2, br.y + br.h / 2);
  }

  for (const d of s.drops) {
    ctx.fillStyle = "#facc15";
    ctx.fillText(`[${d.kind}]`, d.x, d.y);
  }

  ctx.fillStyle = "#fb7185";
  for (const bolt of s.bolts) {
    ctx.fillText("│", bolt.x, bolt.y);
  }

  const pColor = simTime < s.laserUntil ? "#fb7185" : simTime < s.wideUntil ? "#4ade80" : "#22d3ee";
  ctx.save();
  if (simTime < s.shakeUntil) {
    ctx.translate((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 5);
  }
  ctx.fillStyle = `${pColor}35`;
  ctx.fillRect(s.paddleX - s.paddleW / 2, H - 28, s.paddleW, 12);
  ctx.strokeStyle = pColor;
  ctx.strokeRect(s.paddleX - s.paddleW / 2, H - 28, s.paddleW, 12);
  ctx.fillStyle = pColor;
  ctx.fillText(simTime < s.wideUntil ? "<════════>" : "<══════>", s.paddleX, H - 22);
  ctx.restore();

  for (const b of s.balls) {
    ctx.fillStyle = "#f2f2f2";
    ctx.fillText("●", b.x, b.y);
  }

  for (const sp of s.sparks) {
    ctx.fillStyle = sp.color;
    ctx.fillText("*", sp.x, sp.y);
  }

  if (simTime < s.bannerUntil) {
    ctx.fillStyle = "#facc15";
    ctx.fillText(`══ ${s.banner} ══`, W / 2, H / 2 + 24);
  }
}

export function BreakoutGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const simRef = useRef<BreakoutSim | null>(null);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    wave: 1,
    p1Score: 0,
    player: 1 as 1 | 2,
  });

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          hud.p1Score > hud.score
            ? `P1 WINS BREAKOUT (${hud.p1Score} vs ${hud.score})!`
            : hud.score > hud.p1Score
              ? `P2 WINS BREAKOUT (${hud.score} vs ${hud.p1Score})!`
              : `DRAW (${hud.score} PTS)!`,
        );
      } else {
        onStatusChange(`PADDLE LOST ON WAVE ${hud.wave} — FINAL SCORE ${hud.score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(`P${hud.player} · WAVE ${hud.wave} (∞) · SCORE ${hud.score} · LIVES ${hud.lives}`);
    }
  }, [phase, hud, config.opponent, onStatusChange]);

  useEffect(() => {
    if (phase === "playing") {
      simRef.current = createSim(getMatchRng(`breakout-p${playerRef.current}`));
    }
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
      if (["Space", "ArrowLeft", "ArrowRight", "ArrowUp", "KeyA", "KeyD", "KeyW"].includes(e.code)) {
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
    (s: BreakoutSim) => {
      onScoreChange?.(s.score);
      setHud({ score: s.score, lives: s.lives, wave: s.wave, p1Score: p1ScoreRef.current, player: playerRef.current });
    },
    [onScoreChange],
  );

  const onFinishRun = useCallback(
    (s: BreakoutSim) => {
      s.ended = true;
      if (config.opponent === "friend" && playerRef.current === 1) {
        p1ScoreRef.current = s.score;
        setHud({ score: s.score, lives: 0, wave: s.wave, p1Score: s.score, player: 1 });
        setPhase("p1done");
      } else {
        setHud({ score: s.score, lives: 0, wave: s.wave, p1Score: p1ScoreRef.current, player: playerRef.current });
        setPhase("over");
        const best = config.opponent === "friend" ? Math.max(p1ScoreRef.current, s.score) : s.score;
        onScoreChange?.(best);
        onMatchEnd?.({
          kind: config.opponent === "friend" ? (p1ScoreRef.current === s.score ? "draw" : "win") : "lose",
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
      stepAndRenderBreakout(s, ctx, dt, simTime, phase, keysRef.current, {
        onSyncHud,
        onFinishRun,
        onCommentary,
      });
    },
    [phase, onSyncHud, onFinishRun, onCommentary],
  );

  useCanvasStage(canvasRef, {
    width: W,
    height: H,
    paused: paused || phase !== "playing",
    onFrame,
    keysRef,
  });

  return (
    <ArcadeStage
      accentColor="#22d3ee"
      paused={paused}
      onTogglePause={() => setPaused((p) => !p)}
      phase={phase}
      p1Score={hud.p1Score}
      onStartP2={() => {
        playerRef.current = 2;
        setPaused(false);
        setHud({ score: 0, lives: 3, wave: 1, p1Score: p1ScoreRef.current, player: 2 });
        setPhase("playing");
      }}
      controls={<ArcadeKeyControls keysRef={keysRef} preset="paddle" primaryColor="#22d3ee" secondaryColor="#facc15" />}
      hint="Move: ←/→, A/D, or drag paddle · Launch / Laser: Space · Pause: P"
    >
      <canvas
        ref={canvasRef}
        onPointerMove={(e) => {
          if (paused || phase !== "playing" || !simRef.current) return;
          if (e.pointerType !== "mouse" && e.buttons === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          simRef.current.paddleX = Math.max(
            simRef.current.paddleW / 2 + 6,
            Math.min(W - simRef.current.paddleW / 2 - 6, relX),
          );
        }}
        onPointerDown={(e) => {
          if (paused || phase !== "playing" || !simRef.current) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0) {
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            simRef.current.paddleX = Math.max(
              simRef.current.paddleW / 2 + 6,
              Math.min(W - simRef.current.paddleW / 2 - 6, relX),
            );
          }
          if (simRef.current.stuckOnPaddle || simRef.current.laserUntil > 0) {
            keysRef.current.Space = true;
            setTimeout(() => {
              keysRef.current.Space = false;
            }, 80);
          }
        }}
        className="w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*620/400))] aspect-[620/400] border border-[#242424] bg-[#070707] touch-none"
      />
    </ArcadeStage>
  );
}
