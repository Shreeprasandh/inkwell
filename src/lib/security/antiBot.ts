import type { GameId } from "@/lib/ai/types";

export interface MatchInputTelemetry {
  trustedActions: number;
  untrustedActions: number;
  pointerMoves: number;
  webdriver: boolean;
  cadenceStdDevMs: number | null;
}

export interface BotAssessmentResult {
  ok: boolean;
  code?: string;
  reason?: string;
}

const MAX_SCORE_BY_GAME: Partial<Record<GameId, number>> = {
  darts501: 501,
  game2048: 2_000_000,
  blackjack: 250_000,
  "five-dice": 1_575,
  wordcrack: 5_000,
  hangman: 2_500,
  sudoku: 50_000,
  minesweeper: 50_000,
};

const MAX_SPS_BY_GAME: Partial<Record<GameId, number>> = {
  tetris: 420,
  snake: 120,
  breakout: 300,
  starfighter: 500,
  jumpman: 350,
  "slice-arc": 450,
  "prism-cascade": 600,
  wingbeat: 220,
  "spire-stack": 180,
  "ivory-pulse": 350,
};

export function sanitizeTelemetry(raw: unknown): MatchInputTelemetry | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const trustedActions =
    typeof r.trustedActions === "number" && Number.isFinite(r.trustedActions)
      ? Math.max(0, Math.min(50_000, Math.floor(r.trustedActions)))
      : 0;
  const untrustedActions =
    typeof r.untrustedActions === "number" && Number.isFinite(r.untrustedActions)
      ? Math.max(0, Math.min(50_000, Math.floor(r.untrustedActions)))
      : 0;
  const pointerMoves =
    typeof r.pointerMoves === "number" && Number.isFinite(r.pointerMoves)
      ? Math.max(0, Math.min(50_000, Math.floor(r.pointerMoves)))
      : 0;
  const webdriver = r.webdriver === true;
  const cadenceStdDevMs =
    typeof r.cadenceStdDevMs === "number" && Number.isFinite(r.cadenceStdDevMs) && r.cadenceStdDevMs >= 0
      ? Math.min(60_000, r.cadenceStdDevMs)
      : null;

  return { trustedActions, untrustedActions, pointerMoves, webdriver, cadenceStdDevMs };
}

/**
 * Multi-layer anti-bot validation:
 * 1. Blocks headless WebDriver runners (Playwright/Puppeteer/Selenium).
 * 2. Requires browser-trusted (`e.isTrusted === true`) human input actions.
 * 3. Rejects near-zero variance robotic click loops on multi-move matches.
 * 4. Enforces physical score ceiling and score-per-second plausibility per game.
 */
export function assessBotRisk(params: {
  gameId: GameId;
  outcome: "win" | "loss" | "draw";
  score: number | null;
  durationSec: number;
  telemetry: MatchInputTelemetry | null;
}): BotAssessmentResult {
  const { gameId, outcome, score, durationSec, telemetry } = params;

  if (!telemetry) {
    return { ok: false, code: "MISSING_TELEMETRY", reason: "Interactive telemetry missing." };
  }
  if (telemetry.webdriver) {
    return { ok: false, code: "BOT_WEBDRIVER_DETECTED", reason: "Automated browser runtime rejected." };
  }
  if (telemetry.untrustedActions > telemetry.trustedActions) {
    return { ok: false, code: "BOT_SYNTHETIC_INPUT", reason: "Synthetic script input rejected." };
  }
  if (outcome === "win" && telemetry.trustedActions < 2) {
    return { ok: false, code: "BOT_NO_HUMAN_INPUT", reason: "Insufficient real player input actions." };
  }
  if (
    telemetry.trustedActions >= 10 &&
    telemetry.cadenceStdDevMs !== null &&
    telemetry.cadenceStdDevMs < 3.5 &&
    telemetry.pointerMoves === 0
  ) {
    return { ok: false, code: "BOT_MECHANICAL_CADENCE", reason: "Robotic input cadence detected." };
  }

  if (score !== null) {
    const hardCap = MAX_SCORE_BY_GAME[gameId] ?? 2_000_000;
    if (score > hardCap) {
      return { ok: false, code: "IMPLAUSIBLE_SCORE_CAP", reason: "Score exceeds game ceiling." };
    }
    const maxSps = MAX_SPS_BY_GAME[gameId] ?? 1_500;
    const effectiveSecs = Math.max(4, durationSec);
    if (score / effectiveSecs > maxSps) {
      return { ok: false, code: "IMPLAUSIBLE_SCORE_RATE", reason: "Score-per-second rate implausible." };
    }
  }

  return { ok: true };
}

export async function verifyTurnstileIfConfigured(
  token: string | undefined,
  remoteIp: string | null,
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  if (!token || token.length < 10) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (remoteIp) form.set("remoteip", remoteIp);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: form,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
