export interface MatchReceiptPayload {
  kind: "win" | "lose" | "draw";
  gameCode: string;
  gameTitle: string;
  headline: string;
  playerName: string;
  playerSignet: string;
  playerId?: string;
  score?: number | null;
  streak?: number;
  accentColor: string;
}

export interface DailyShareCardPayload {
  dateKey: string;
  gameCode: string;
  gameTitle: string;
  outcome: "win" | "lose" | "draw";
  score?: number | null;
  streak: number;
  shieldReady?: boolean;
  playerName: string;
  playerSignet: string;
  eloRating?: number;
}

export function buildDailyAsciiCard(p: DailyShareCardPayload): string {
  const verdict = p.outcome === "win" ? "CLEARED" : p.outcome === "draw" ? "TIED" : "ATTEMPTED";
  const filled = p.outcome === "win" ? 10 : Math.min(9, Math.max(3, Math.round(((p.score ?? 0) % 1000) / 100)));
  const meter = `[${"█".repeat(filled)}${"░".repeat(10 - filled)}]`;
  const lines = [
    `INKWELL DAILY · ${p.dateKey}`,
    `#${p.gameCode.padStart(2, "0")} ${p.gameTitle} · ${verdict}${typeof p.score === "number" ? ` · ${p.score} PTS` : ""}`,
    `${meter} ${p.playerSignet} @${p.playerName}${typeof p.eloRating === "number" ? ` · ${p.eloRating} ELO` : ""}`,
    `STREAK ${Math.max(1, p.streak)}D · ${p.shieldReady ? "SHIELD READY" : "SHIELD USED"}`,
    "playinkwell.vercel.app",
  ];
  return lines.join("\n");
}

export function buildAsciiMatchReceipt(p: MatchReceiptPayload): string {
  const verdict = p.kind === "win" ? "MATCH WON" : p.kind === "lose" ? "DEFEATED" : "STALEMATE";
  const lines = [
    "╔══════════════════════════════════════╗",
    `║ INKWELL #${p.gameCode.padEnd(2, "0")} · ${p.gameTitle.slice(0, 23).padEnd(23, " ")} ║`,
    "╠══════════════════════════════════════╣",
    `║ ${verdict.padEnd(36, " ")} ║`,
    `║ ${(p.headline.slice(0, 36)).padEnd(36, " ")} ║`,
    `║ PLAYER: ${(p.playerSignet + " @" + p.playerName).slice(0, 28).padEnd(28, " ")} ║`,
  ];
  if (typeof p.score === "number" && Number.isFinite(p.score)) {
    lines.push(`║ SCORE: ${String(p.score).padEnd(29, " ")} ║`);
  }
  if (typeof p.streak === "number" && p.streak > 1) {
    lines.push(`║ WIN STREAK: ${String(p.streak + "D").padEnd(24, " ")} ║`);
  }
  lines.push("║ playinkwell.vercel.app               ║");
  lines.push("╚══════════════════════════════════════╝");
  return lines.join("\n");
}

export function downloadMatchReceiptPng(p: MatchReceiptPayload): boolean {
  if (typeof document === "undefined") return false;
  const W = 680;
  const H = 390;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  ctx.fillStyle = "#070707";
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = p.accentColor;
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, W - 28, H - 28);

  ctx.strokeStyle = "#262626";
  ctx.lineWidth = 1;
  ctx.strokeRect(22, 22, W - 44, H - 44);

  const mono = "ui-monospace, SFMono-Regular, Menlo, monospace";

  ctx.fillStyle = "#f5c451";
  ctx.font = `bold 15px ${mono}`;
  ctx.fillText(`INKWELL ARCADE · #${p.gameCode} ${p.gameTitle}`, 40, 58);

  ctx.fillStyle = "#666666";
  ctx.font = `12px ${mono}`;
  ctx.fillText(new Date().toISOString().slice(0, 10), W - 125, 58);

  ctx.strokeStyle = "#242424";
  ctx.beginPath();
  ctx.moveTo(40, 74);
  ctx.lineTo(W - 40, 74);
  ctx.stroke();

  const verdict = p.kind === "win" ? "MATCH WON" : p.kind === "lose" ? "MATCH DEFEATED" : "STALEMATE";
  ctx.fillStyle = p.kind === "win" ? p.accentColor : p.kind === "lose" ? "#f43f5e" : "#cbd5e1";
  ctx.font = `bold 30px ${mono}`;
  ctx.fillText(verdict, 40, 130);

  ctx.fillStyle = "#ededed";
  ctx.font = `bold 17px ${mono}`;
  ctx.fillText(p.headline.slice(0, 48), 40, 174);

  ctx.fillStyle = "#a3a3a3";
  ctx.font = `14px ${mono}`;
  ctx.fillText(`PLAYER  ${p.playerSignet} @${p.playerName}${p.playerId ? ` (${p.playerId})` : ""}`, 40, 224);

  if (typeof p.score === "number" && Number.isFinite(p.score)) {
    ctx.fillStyle = "#f5c451";
    ctx.font = `bold 20px ${mono}`;
    ctx.fillText(`SCORE: ${p.score}`, 40, 266);
  }
  if (typeof p.streak === "number" && p.streak > 1) {
    ctx.fillStyle = "#4ade80";
    ctx.font = `bold 15px ${mono}`;
    ctx.fillText(`STREAK: ${p.streak}`, 40, 298);
  }

  ctx.strokeStyle = "#242424";
  ctx.beginPath();
  ctx.moveTo(40, H - 62);
  ctx.lineTo(W - 40, H - 62);
  ctx.stroke();

  ctx.fillStyle = "#737373";
  ctx.font = `12px ${mono}`;
  ctx.fillText("playinkwell.vercel.app  ·  MIT OPEN SOURCE", 40, H - 38);

  const link = document.createElement("a");
  link.download = `inkwell-${p.gameTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-receipt.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  return true;
}
