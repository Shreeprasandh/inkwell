import type { CueBody, PhysicsEvent, TableGeometry } from "@/lib/games/cuePhysics";
import { raycastCueAim } from "@/lib/games/cuePhysics";
import { sfx } from "@/lib/sound/sfx";

export const TABLE_PAD = 86;
export const CABINET_PAD = 50;
export const SIX_POCKET_CANVAS_W = 1000 + TABLE_PAD * 2; // 1172
export const SIX_POCKET_CANVAS_H = 500 + TABLE_PAD * 2; // 672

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

  // Outer hardwood cabinet (50px frame centered inside 86px room margin so cue sticks never clip at corners)
  ctx.fillStyle = theme.woodFill;
  ctx.beginPath();
  ctx.roundRect(-CABINET_PAD, -CABINET_PAD, W + CABINET_PAD * 2, H + CABINET_PAD * 2, 18);
  ctx.fill();

  ctx.strokeStyle = theme.woodStroke;
  ctx.lineWidth = 2;
  ctx.strokeRect(-CABINET_PAD + 4, -CABINET_PAD + 4, W + CABINET_PAD * 2 - 8, H + CABINET_PAD * 2 - 8);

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
    spin?: { x: number; y: number };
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

  // Subtle cue-tip English target point on cue ball face
  if (!cueStickColors.hideStick && cueStickColors.spin && (Math.abs(cueStickColors.spin.x) > 0.05 || Math.abs(cueStickColors.spin.y) > 0.05)) {
    ctx.save();
    ctx.fillStyle = "rgba(220, 38, 38, 0.85)";
    ctx.beginPath();
    ctx.arc(
      cue.x + cueStickColors.spin.x * ballRadius * 0.55,
      cue.y - cueStickColors.spin.y * ballRadius * 0.55,
      2.2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();
  }

  // Room boundary in table coordinates along the back-cue ray (-ux, -uy)
  const roomMargin = table.preset === "carrom" ? 48 : TABLE_PAD - 4;
  const minBoundX = -roomMargin;
  const maxBoundX = table.width + roomMargin;
  const minBoundY = -roomMargin;
  const maxBoundY = table.height + roomMargin;
  let tBorder = 360;
  if (Math.abs(ux) > 1e-4) {
    const txBound = -ux < 0 ? (minBoundX - cue.x) / -ux : (maxBoundX - cue.x) / -ux;
    if (txBound > 0) tBorder = Math.min(tBorder, txBound);
  }
  if (Math.abs(uy) > 1e-4) {
    const tyBound = -uy < 0 ? (minBoundY - cue.y) / -uy : (maxBoundY - cue.y) / -uy;
    if (tyBound > 0) tBorder = Math.min(tBorder, tyBound);
  }

  // Pull-back power tension halo & tether ring around cue ball/striker when charging a shot
  if (power01 > 0.01) {
    const cancel = power01 < 0.05;
    const hot = power01 > 0.78;
    const arcColor = cancel ? "rgba(239, 68, 68, 0.9)" : hot ? "rgba(244, 63, 94, 0.92)" : "rgba(245, 196, 81, 0.92)";
    const haloR = ballRadius + 8 + power01 * 12;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(cue.x, cue.y, haloR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = arcColor;
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cue.x, cue.y, haloR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * power01);
    ctx.stroke();

    // Subtle pull-back elastic tether + readout chip (clamped inside canvas so edges/corners never slice it)
    const rawTagDist = ballRadius + 24 + power01 * 34;
    const label = cancel ? "CANCEL" : `${Math.round(power01 * 100)}%`;
    ctx.font = "700 10px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = ctx.measureText(label).width + 10;
    const tagX = Math.max(minBoundX + w / 2 + 4, Math.min(maxBoundX - w / 2 - 4, cue.x - ux * rawTagDist));
    const tagY = Math.max(minBoundY + 12, Math.min(maxBoundY - 12, cue.y - uy * rawTagDist));
    ctx.fillStyle = "rgba(8, 8, 8, 0.88)";
    ctx.fillRect(tagX - w / 2, tagY - 8, w, 16);
    ctx.strokeStyle = arcColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(tagX - w / 2, tagY - 8, w, 16);
    ctx.fillStyle = cancel ? "#fca5a5" : "#fef08a";
    ctx.fillText(label, tagX, tagY + 0.5);
    ctx.restore();
  }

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

  // Carved tapered cue stick — keep tip + shaft always inside visible room bounds even in corners
  const desiredPull = ballRadius * 1.9 + power01 * 78 - strikeRecoil * 14;
  const maxVisiblePull = Math.max(ballRadius * 1.25, tBorder - 34);
  const pullBack = Math.min(desiredPull, maxVisiblePull);
  const buttDist = Math.max(pullBack + 32, Math.min(pullBack + 210, tBorder));
  const midDist = pullBack + (buttDist - pullBack) * 0.67;

  const tipX = cue.x - ux * pullBack;
  const tipY = cue.y - uy * pullBack;
  const buttX = cue.x - ux * buttDist;
  const buttY = cue.y - uy * buttDist;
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
  ctx.lineTo(buttX - px * 4.0, buttY - py * 4.0);
  ctx.lineTo(buttX + px * 4.0, buttY + py * 4.0);
  ctx.closePath();
  ctx.fill();

  const midX = cue.x - ux * midDist;
  const midY = cue.y - uy * midDist;
  ctx.fillStyle = cueStickColors.butt;
  ctx.beginPath();
  ctx.moveTo(midX + px * 3.1, midY + py * 3.1);
  ctx.lineTo(midX - px * 3.1, midY - py * 3.1);
  ctx.lineTo(buttX - px * 4.0, buttY - py * 4.0);
  ctx.lineTo(buttX + px * 4.0, buttY + py * 4.0);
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
