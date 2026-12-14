import type { CueBody, PhysicsEvent, TableGeometry } from "@/lib/games/cuePhysics";
import { raycastCueAim } from "@/lib/games/cuePhysics";
import { sfx } from "@/lib/sound/sfx";

export const TABLE_PAD = 50;
export const SIX_POCKET_CANVAS_W = 1100;
export const SIX_POCKET_CANVAS_H = 600;

export function drawDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fill();
}

export interface CabinetTheme {
  woodFill: string;
  woodStroke: string;
  feltInner: string;
  feltMid: string;
  feltEdge: string;
  cushionFill: string;
  pocketTrim: string;
  diamondFill: string;
  cornerCut: number;
  sideHalf: number;
}

export function drawSixPocketCabinet(
  ctx: CanvasRenderingContext2D,
  table: TableGeometry,
  theme: CabinetTheme,
  calledPocketId?: number | null,
  highlightPockets = false,
  simTime = 0,
): void {
  const W = table.width;
  const H = table.height;
  const cc = theme.cornerCut;
  const sh = theme.sideHalf;

  // Outer hardwood cabinet
  ctx.fillStyle = theme.woodFill;
  ctx.beginPath();
  ctx.roundRect(-TABLE_PAD, -TABLE_PAD, W + TABLE_PAD * 2, H + TABLE_PAD * 2, 18);
  ctx.fill();

  ctx.strokeStyle = theme.woodStroke;
  ctx.lineWidth = 2;
  ctx.strokeRect(-TABLE_PAD + 4, -TABLE_PAD + 4, W + TABLE_PAD * 2 - 8, H + TABLE_PAD * 2 - 8);

  // Rail diamond sights
  ctx.fillStyle = theme.diamondFill;
  for (const sx of [125, 250, 375, 625, 750, 875]) {
    drawDiamond(ctx, sx, -26, 3.2);
    drawDiamond(ctx, sx, H + 26, 3.2);
  }
  for (const sy of [125, 250, 375]) {
    drawDiamond(ctx, -26, sy, 3.2);
    drawDiamond(ctx, W + 26, sy, 3.2);
  }

  // Baize felt
  const feltGrad = ctx.createRadialGradient(W * 0.5, H * 0.5, 40, W * 0.5, H * 0.5, W * 0.68);
  feltGrad.addColorStop(0, theme.feltInner);
  feltGrad.addColorStop(0.7, theme.feltMid);
  feltGrad.addColorStop(1, theme.feltEdge);
  ctx.fillStyle = feltGrad;
  ctx.fillRect(0, 0, W, H);

  // Sculpted cushion rails
  const halfRailLen = 500 - sh - cc;
  ctx.fillStyle = theme.cushionFill;
  ctx.fillRect(cc, -14, halfRailLen, 14);
  ctx.fillRect(500 + sh, -14, halfRailLen, 14);
  ctx.fillRect(cc, H, halfRailLen, 14);
  ctx.fillRect(500 + sh, H, halfRailLen, 14);
  ctx.fillRect(-14, cc, 14, H - cc * 2);
  ctx.fillRect(W, cc, 14, H - cc * 2);

  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, W, H);

  // 6 Brass-Rimmed Pockets (plus interactive pocket-call halos for 8-Ball)
  const pulse = 0.45 + 0.35 * Math.sin(simTime * 5);
  for (const p of table.pockets) {
    const isCalled = calledPocketId === p.id;
    ctx.fillStyle = isCalled ? "#f5c451" : theme.pocketTrim;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius + (isCalled ? 6 : 4.5), 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#040404";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.drawRadius, 0, Math.PI * 2);
    ctx.fill();

    if (highlightPockets || isCalled) {
      ctx.strokeStyle = isCalled ? "#f5c451" : `rgba(245, 196, 81, ${pulse})`;
      ctx.lineWidth = isCalled ? 3 : 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.drawRadius + 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

export function drawGhostAimAndStick(
  ctx: CanvasRenderingContext2D,
  table: TableGeometry,
  bodies: CueBody[],
  strikerId: number,
  angle: number,
  power01: number,
  strikeRecoil: number,
  ballRadius: number,
  cueStickColors: {
    ferrule: string;
    shaft: string;
    butt: string;
    rayStroke?: string;
    ghostStroke?: string;
    targetStroke?: string;
    deflectStroke?: string;
    hideStick?: boolean;
  } = {
    ferrule: "#e6d2a2",
    shaft: "#e6d2a2",
    butt: "#1c1510",
  },
): void {
  const cue = bodies.find((b) => b.id === strikerId && !b.pocketed);
  if (!cue) return;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const hit = raycastCueAim(bodies, table, strikerId, ux, uy);

  if (hit) {
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = cueStickColors.rayStroke ?? "rgba(247, 243, 233, 0.52)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cue.x, cue.y);
    ctx.lineTo(hit.ghostX, hit.ghostY);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = cueStickColors.ghostStroke ?? "rgba(247, 243, 233, 0.72)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(hit.ghostX, hit.ghostY, ballRadius, 0, Math.PI * 2);
    ctx.stroke();

    if (hit.hitType === "ball" && hit.targetDirX !== undefined && hit.targetDirY !== undefined) {
      const hitObj = bodies.find((b) => b.id === hit.hitBallId);
      if (hitObj) {
        const cutAlpha = 0.35 + (hit.cutCos ?? 0.5) * 0.6;
        const objLen = 40 + (hit.cutCos ?? 0.5) * 85;
        ctx.strokeStyle = cueStickColors.targetStroke ?? `rgba(245, 196, 81, ${cutAlpha})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hitObj.x, hitObj.y);
        ctx.lineTo(hitObj.x + hit.targetDirX * objLen, hitObj.y + hit.targetDirY * objLen);
        ctx.stroke();
      }
      if (hit.cueDeflectX !== undefined && hit.cueDeflectY !== undefined) {
        ctx.strokeStyle = cueStickColors.deflectStroke ?? "rgba(255, 255, 255, 0.42)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(hit.ghostX, hit.ghostY);
        ctx.lineTo(hit.ghostX + hit.cueDeflectX * 48, hit.ghostY + hit.cueDeflectY * 48);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  if (cueStickColors.hideStick) return;

  // Carved tapered cue stick
  const pullBack = ballRadius * 1.9 + power01 * 68 - strikeRecoil * 12;
  const tipX = cue.x - ux * pullBack;
  const tipY = cue.y - uy * pullBack;
  const buttX = cue.x - ux * (pullBack + 210);
  const buttY = cue.y - uy * (pullBack + 210);
  const px = -uy;
  const py = ux;

  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(tipX + 2, tipY + 4);
  ctx.lineTo(buttX + 2, buttY + 4);
  ctx.stroke();

  ctx.fillStyle = cueStickColors.shaft;
  ctx.beginPath();
  ctx.moveTo(tipX + px * 1.6, tipY + py * 1.6);
  ctx.lineTo(tipX - px * 1.6, tipY - py * 1.6);
  ctx.lineTo(buttX - px * 4.2, buttY - py * 4.2);
  ctx.lineTo(buttX + px * 4.2, buttY + py * 4.2);
  ctx.closePath();
  ctx.fill();

  const midX = cue.x - ux * (pullBack + 140);
  const midY = cue.y - uy * (pullBack + 140);
  ctx.fillStyle = cueStickColors.butt;
  ctx.beginPath();
  ctx.moveTo(midX + px * 3.2, midY + py * 3.2);
  ctx.lineTo(midX - px * 3.2, midY - py * 3.2);
  ctx.lineTo(buttX - px * 4.2, buttY - py * 4.2);
  ctx.lineTo(buttX + px * 4.2, buttY + py * 4.2);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#38bdf8";
  ctx.beginPath();
  ctx.arc(tipX, tipY, 2.0, 0, Math.PI * 2);
  ctx.fill();
}

export function dispatchCuePhysicsSfx(events: PhysicsEvent[], tableWidth: number): void {
  let clacks = 0;
  let rails = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const pan = (ev.x / tableWidth) * 2 - 1;
    if (ev.type === "pocket") {
      sfx.pocketDrop(pan);
    } else if (ev.type === "ball-ball" && clacks < 3) {
      sfx.ballClack(ev.speed, pan);
      clacks += 1;
    } else if (ev.type === "rail" && rails < 2) {
      sfx.railThud(ev.speed, pan);
      rails += 1;
    }
  }
}
