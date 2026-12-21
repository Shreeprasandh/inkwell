"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx, emitHudState } from "@/lib/ascii/fx";
import { getMatchRng } from "@/lib/games/rng";
import { useCanvasStage } from "@/lib/ascii/useCanvasStage";
import { ArcadeStage } from "@/components/ArcadeStage";
import { ArcadeKeyControls } from "@/components/ArcadeControls";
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

interface Bunker {
  x: number;
  y: number;
  hp: number;
}

interface StarfighterSim {
  shipX: number;
  score: number;
  lives: number;
  wave: number;
  dir: number;
  invulnUntil: number;
  shakeUntil: number;
  rapidUntil: number;
  tripleUntil: number;
  lastShot: number;
  aliens: Alien[];
  bunkers: Bunker[];
  waveBanner: string;
  waveBannerUntil: number;
  bullets: Bullet[];
  sparks: Spark[];
  powerUps: PowerUp[];
  stars: Array<{ x: number; y: number; spd: number; ch: string }>;
  enemyFireCooldown: number;
  rng: () => number;
  ended: boolean;
}

const W = 640;
const H = 420;

function buildBunkers(): Bunker[] {
  return [130, 320, 510].map((x) => ({ x, y: 344, hp: 10 }));
}

function spawnWave(wave: number): Alien[] {
  const aliens: Alien[] = [];
  if (wave % 3 === 0) {
    aliens.push({ x: 320, y: 74, kind: 9, hp: 12 + wave * 3, alive: true });
    return aliens;
  }
  const rows = 4;
  const cols = 9;
  const style = wave % 4;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (style === 2 && Math.abs(c - 4) + r > 5) continue;
      if (style === 0 && c === 4 && r < 2) continue;
      aliens.push({
        x: 74 + c * 56,
        y: 52 + r * 34,
        kind: r,
        hp: r === 0 ? 2 + Math.floor(wave / 6) : 1,
        alive: true,
      });
    }
  }
  return aliens;
}

function createSim(rng: () => number): StarfighterSim {
  return {
    shipX: W / 2,
    score: 0,
    lives: 3,
    wave: 1,
    dir: 1,
    invulnUntil: 0,
    shakeUntil: 0,
    rapidUntil: 0,
    tripleUntil: 0,
    lastShot: -1,
    aliens: spawnWave(1),
    bunkers: buildBunkers(),
    waveBanner: "WAVE 1",
    waveBannerUntil: 1.4,
    bullets: [],
    sparks: [],
    powerUps: [],
    stars: Array.from({ length: 48 }, () => ({
      x: rng() * W,
      y: rng() * H,
      spd: 18 + rng() * 44,
      ch: rng() < 0.3 ? "+" : "·",
    })),
    enemyFireCooldown: 0.8,
    rng,
    ended: false,
  };
}

function stepAndRenderStarfighter(
  s: StarfighterSim,
  ctx: CanvasRenderingContext2D,
  dt: number,
  simTime: number,
  phase: "playing" | "p1done" | "over",
  keys: Record<string, boolean>,
  deps: {
    onSyncHud: (s: StarfighterSim) => void;
    onGameOver: (s: StarfighterSim) => void;
    onCommentary: (t: string) => void;
  },
) {
  const burst = (x: number, y: number, color: string, n = 10) => {
    for (let i = 0; i < n; i++) {
      const a = s.rng() * Math.PI * 2;
      const sp = 40 + s.rng() * 140;
      s.sparks.push({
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

  if (dt > 0 && phase === "playing" && !s.ended) {
    if (keys.ArrowLeft || keys.KeyA) s.shipX -= 270 * dt;
    if (keys.ArrowRight || keys.KeyD) s.shipX += 270 * dt;
    s.shipX = Math.max(26, Math.min(W - 26, s.shipX));

    const cooldown = simTime < s.rapidUntil ? 0.12 : 0.25;
    if ((keys.Space || keys.ArrowUp || keys.KeyW) && simTime - s.lastShot >= cooldown) {
      s.lastShot = simTime;
      sfx.slash();
      s.bullets.push({ x: s.shipX, y: H - 42, vx: 0, vy: -420, fromPlayer: true });
      if (simTime < s.tripleUntil) {
        s.bullets.push({ x: s.shipX - 8, y: H - 38, vx: -75, vy: -400, fromPlayer: true });
        s.bullets.push({ x: s.shipX + 8, y: H - 38, vx: 75, vy: -400, fromPlayer: true });
      }
    }

    for (const st of s.stars) {
      st.y += st.spd * dt;
      if (st.y > H) {
        st.y = 0;
        st.x = s.rng() * W;
      }
    }

    let hitLeft = false;
    let hitRight = false;
    let maxOverLeft = 0;
    let maxOverRight = 0;
    const speed = 42 + s.wave * 11;
    for (const a of s.aliens) {
      if (!a.alive) continue;
      a.x += s.dir * speed * dt;
      const margin = a.kind === 9 ? 62 : 34;
      if (a.x < margin) {
        hitLeft = true;
        maxOverLeft = Math.max(maxOverLeft, margin - a.x);
      } else if (a.x > W - margin) {
        hitRight = true;
        maxOverRight = Math.max(maxOverRight, a.x - (W - margin));
      }
    }
    if (hitLeft || hitRight) {
      if (hitRight && s.dir > 0) s.dir = -1;
      else if (hitLeft && s.dir < 0) s.dir = 1;
      const shiftX = hitRight ? -maxOverRight : maxOverLeft;
      for (const a of s.aliens) {
        if (a.alive) {
          a.x += shiftX;
          a.y += 12;
        }
      }
    }

    if (s.aliens.some((a) => a.alive && a.y >= H - 52)) {
      s.lives--;
      s.bullets.length = 0;
      s.invulnUntil = simTime + 1.2;
      s.shakeUntil = simTime + 0.36;
      sfx.explosion();
      burst(s.shipX, H - 28, "#fb923c", 22);
      emitAsciiFx("damage", { label: "SECTOR BREACH!", shake: true });
      if (s.lives <= 0) {
        deps.onGameOver(s);
        return;
      }
      let minY = Infinity;
      for (const a of s.aliens) if (a.alive) minY = Math.min(minY, a.y);
      const lift = Math.max(0, minY - 56);
      for (const a of s.aliens) if (a.alive) a.y -= lift;
      s.dir = 1;
      s.waveBanner = `BREACH! WAVE ${s.wave} REPELLED`;
      s.waveBannerUntil = simTime + 1.4;
      deps.onSyncHud(s);
    }

    s.enemyFireCooldown -= dt;
    if (s.enemyFireCooldown <= 0) {
      const live = s.aliens.filter((a) => a.alive);
      if (live.length > 0) {
        const shooter = live[Math.floor(s.rng() * live.length)];
        s.bullets.push({
          x: shooter.x,
          y: shooter.y + 12,
          vx: 0,
          vy: 210 + s.wave * 18,
          fromPlayer: false,
        });
      }
      s.enemyFireCooldown = Math.max(0.28, 1.0 - s.wave * 0.1);
    }

    for (let i = s.bullets.length - 1; i >= 0; i--) {
      const b = s.bullets[i];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.y < -10 || b.y > H + 10) {
        s.bullets.splice(i, 1);
        continue;
      }

      const hitBk = s.bunkers.find(
        (bk) => bk.hp > 0 && Math.abs(b.x - bk.x) < 28 && Math.abs(b.y - bk.y) < 12,
      );
      if (hitBk) {
        hitBk.hp--;
        s.bullets.splice(i, 1);
        burst(hitBk.x, hitBk.y, b.fromPlayer ? "#22d3ee" : "#34d399", 4);
        sfx.click();
        continue;
      }

      if (b.fromPlayer) {
        for (const a of s.aliens) {
          if (!a.alive) continue;
          const hitRad = a.kind === 9 ? 54 : 18;
          if (Math.abs(b.x - a.x) < hitRad && Math.abs(b.y - a.y) < 16) {
            s.bullets.splice(i, 1);
            a.hp--;
            burst(a.x, a.y, "#22d3ee", 6);
            if (a.hp <= 0) {
              a.alive = false;
              s.score += a.kind === 9 ? 500 : 50 + (3 - a.kind) * 20;
              sfx.explosion();
              burst(a.x, a.y, "#f43f5e", 16);
              emitAsciiFx("capture");
              if (s.rng() < 0.14) {
                s.powerUps.push({ x: a.x, y: a.y, kind: s.rng() < 0.5 ? "R" : "T" });
              }
            } else {
              sfx.click();
            }
            deps.onSyncHud(s);
            break;
          }
        }
      } else if (simTime >= s.invulnUntil && Math.abs(b.x - s.shipX) < 16 && Math.abs(b.y - (H - 28)) < 14) {
        s.bullets.splice(i, 1);
        s.lives--;
        s.invulnUntil = simTime + 1.2;
        s.shakeUntil = simTime + 0.34;
        sfx.explosion();
        burst(s.shipX, H - 28, "#fb923c", 20);
        emitAsciiFx("damage", { label: "HULL HIT!", shake: true });
        deps.onSyncHud(s);
        if (s.lives <= 0) {
          deps.onGameOver(s);
          return;
        }
      }
    }

    for (let i = s.powerUps.length - 1; i >= 0; i--) {
      const p = s.powerUps[i];
      p.y += 95 * dt;
      if (Math.abs(p.x - s.shipX) < 20 && Math.abs(p.y - (H - 28)) < 16) {
        if (p.kind === "R") s.rapidUntil = simTime + 7;
        else s.tripleUntil = simTime + 7;
        const pLabel = p.kind === "R" ? "RAPID LASER" : "TRIPLE SPREAD";
        sfx.powerup();
        emitAsciiFx("powerup", { label: pLabel });
        deps.onCommentary(`Power-up: ${pLabel}!`);
        s.powerUps.splice(i, 1);
      } else if (p.y > H + 10) {
        s.powerUps.splice(i, 1);
      }
    }

    if (s.aliens.every((a) => !a.alive)) {
      const beatBoss = s.wave % 3 === 0;
      s.wave++;
      s.bullets.length = 0;
      s.dir = 1;
      if (beatBoss) {
        s.bunkers = buildBunkers();
        s.lives = Math.min(5, s.lives + 1);
        s.waveBanner = `BOSS DOWN! +1 LIFE · SHIELDS RESTORED · WAVE ${s.wave}`;
        deps.onCommentary(`Wave ${s.wave - 1} Mothership destroyed! +1 Life & fresh shields!`);
      } else {
        s.waveBanner = s.wave % 3 === 0 ? `WAVE ${s.wave} — MOTHERSHIP BOSS!` : `WAVE ${s.wave} — INCOMING SWARM`;
        deps.onCommentary(`Wave ${s.wave - 1} cleared! Entering Wave ${s.wave}.`);
      }
      s.aliens = spawnWave(s.wave);
      s.waveBannerUntil = simTime + 1.8;
      sfx.levelUp();
      emitAsciiFx("stage", { label: s.wave % 3 === 0 ? `BOSS WAVE ${s.wave}!` : `WAVE ${s.wave}` });
      deps.onSyncHud(s);
    }

    const rRem = Math.max(0, s.rapidUntil - simTime);
    const tRem = Math.max(0, s.tripleUntil - simTime);
    const activeBuff = rRem > 0
      ? { label: "RAPID LASER", remainingSec: rRem, totalSec: 7, urgent: rRem < 2 }
      : tRem > 0
        ? { label: "TRIPLE SHOT", remainingSec: tRem, totalSec: 7, urgent: tRem < 2 }
        : null;
    const isBossWave = s.wave % 3 === 0;
    emitHudState({
      intensity: Math.min(1, 0.48 + (isBossWave ? 0.28 : 0) + (s.lives === 1 ? 0.25 : 0)),
      buff: activeBuff,
      urgent: s.lives === 1 || isBossWave || Boolean(activeBuff?.urgent),
    });

    for (let i = s.sparks.length - 1; i >= 0; i--) {
      s.sparks[i].x += s.sparks[i].vx * dt;
      s.sparks[i].y += s.sparks[i].vy * dt;
      s.sparks[i].life -= dt;
      if (s.sparks[i].life <= 0) s.sparks.splice(i, 1);
    }
  }

  ctx.fillStyle = "#05070c";
  ctx.fillRect(0, 0, W, H);
  ctx.font = "bold 14px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.fillStyle = "rgba(148,163,184,0.35)";
  for (const st of s.stars) ctx.fillText(st.ch, st.x, st.y);

  for (const a of s.aliens) {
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

  for (const p of s.powerUps) {
    ctx.fillStyle = "#facc15";
    ctx.fillText(`[${p.kind}]`, p.x, p.y);
  }

  for (const b of s.bullets) {
    ctx.fillStyle = b.fromPlayer ? "#22d3ee" : "#fb7185";
    ctx.fillText(b.fromPlayer ? "|" : "!", b.x, b.y);
  }

  for (const bk of s.bunkers) {
    if (bk.hp <= 0) continue;
    ctx.fillStyle = bk.hp > 5 ? "#34d399" : bk.hp > 2 ? "#facc15" : "#fb7185";
    ctx.fillText(bk.hp > 5 ? "[████]" : bk.hp > 2 ? "[▒▒▒▒]" : "[░░░░]", bk.x, bk.y);
  }

  const blinkHide = simTime < s.invulnUntil && Math.floor(simTime * 12) % 2 === 0;
  if (!blinkHide) {
    ctx.save();
    if (simTime < s.shakeUntil) {
      ctx.translate((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 5);
    }
    const triple = simTime < s.tripleUntil;
    const rapid = simTime < s.rapidUntil;
    ctx.fillStyle = simTime < s.invulnUntil ? "#fde047" : triple ? "#f472b6" : rapid ? "#fde047" : "#22d3ee";
    ctx.fillText(triple ? "/^\\" : "/^\\", s.shipX, H - 34);
    ctx.fillText(triple ? "<<A>>" : rapid ? "{A}" : "<A>", s.shipX, H - 20);
    ctx.restore();
  }

  for (const sp of s.sparks) {
    ctx.fillStyle = sp.color;
    ctx.fillText(sp.ch, sp.x, sp.y);
  }

  if (simTime < s.waveBannerUntil) {
    const boss = s.wave % 3 === 0;
    ctx.fillStyle = boss && Math.floor(simTime * 10) % 2 === 0 ? "#fb7185" : "#facc15";
    ctx.fillText(`══ ${s.waveBanner} ══`, W / 2, H / 2 - 20);
  }
}

export function StarfighterGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const keysRef = useRef<Record<string, boolean>>({});
  const simRef = useRef<StarfighterSim | null>(null);
  const playerRef = useRef<1 | 2>(1);
  const p1ScoreRef = useRef(0);

  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState({
    score: 0,
    lives: 3,
    wave: 1,
    p1Score: 0,
    player: 1 as 1 | 2,
  });
  const [phase, setPhase] = useState<"playing" | "p1done" | "over">("playing");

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
        onStatusChange(`SHIP DESTROYED ON WAVE ${hud.wave} — FINAL SCORE: ${hud.score}`);
      }
    } else if (phase === "p1done") {
      onStatusChange(`P1 FINISHED (${hud.p1Score} PTS) — PASS TO PLAYER 2`);
    } else {
      onStatusChange(`P${hud.player} · WAVE ${hud.wave} (∞) · SCORE ${hud.score} · LIVES ${hud.lives}`);
    }
  }, [phase, hud, config.opponent, onStatusChange]);

  useEffect(() => {
    if (phase === "playing") {
      simRef.current = createSim(getMatchRng(`starfighter-p${playerRef.current}`));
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
    (s: StarfighterSim) => {
      onScoreChange?.(s.score);
      setHud({ score: s.score, lives: s.lives, wave: s.wave, p1Score: p1ScoreRef.current, player: playerRef.current });
    },
    [onScoreChange],
  );

  const onGameOver = useCallback(
    (s: StarfighterSim) => {
      s.ended = true;
      if (config.opponent === "friend" && playerRef.current === 1) {
        p1ScoreRef.current = s.score;
        setHud({ score: s.score, lives: 0, wave: s.wave, p1Score: s.score, player: 1 });
        setPhase("p1done");
      } else {
        setHud({ score: s.score, lives: 0, wave: s.wave, p1Score: p1ScoreRef.current, player: playerRef.current });
        setPhase("over");
        const best = Math.max(p1ScoreRef.current, s.score);
        onScoreChange?.(config.opponent === "friend" ? best : s.score);
        onMatchEnd?.({
          kind: config.opponent === "friend" ? (p1ScoreRef.current === s.score ? "draw" : "win") : "lose",
          score: config.opponent === "friend" ? best : s.score,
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
      stepAndRenderStarfighter(s, ctx, dt, simTime, phase, keysRef.current, {
        onSyncHud,
        onGameOver,
        onCommentary,
      });
    },
    [phase, onSyncHud, onGameOver, onCommentary],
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
      controls={<ArcadeKeyControls keysRef={keysRef} preset="lr-fire" primaryColor="#22d3ee" secondaryColor="#f43f5e" />}
      hint="Move: ←/→ or A/D · Fire: Space/↑/W · Pause: P · Bunkers absorb shots from both sides!"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          if (paused || phase !== "playing") return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore
          }
          if (e.pointerType === "touch") {
            const rect = e.currentTarget.getBoundingClientRect();
            if (simRef.current && rect.width > 0) {
              const relX = ((e.clientX - rect.left) / rect.width) * W;
              simRef.current.shipX = Math.max(24, Math.min(W - 24, relX));
            }
          }
          keysRef.current.Space = true;
        }}
        onPointerMove={(e) => {
          if (paused || phase !== "playing" || !simRef.current) return;
          if (e.pointerType === "touch" || e.buttons > 0) {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0) {
              const relX = ((e.clientX - rect.left) / rect.width) * W;
              simRef.current.shipX = Math.max(24, Math.min(W - 24, relX));
            }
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
        className="w-[min(100%,var(--inkwell-arcade-wide-max),calc(var(--inkwell-arcade-wide-dvh)*640/420))] aspect-[640/420] border border-[#242424] bg-[#070707] touch-none"
      />
    </ArcadeStage>
  );
}
