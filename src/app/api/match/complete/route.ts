import { computeDuelEloDelta, computeMatchGemReward } from "@/lib/economy/catalog";
import { getDailyGameId, getUtcDateKey } from "@/lib/games/daily";
import { assessBotRisk, sanitizeTelemetry } from "@/lib/security/antiBot";
import { verifyMatchTicket } from "@/lib/security/matchTicket";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

const VALID_OUTCOMES = new Set(["win", "loss", "draw"]);
const MAX_PLAUSIBLE_SCORE = 10_000_000;

export async function POST(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  const supabase = await createServerSupabaseClient();
  const admin = createAdminSupabaseClient();
  if (!supabase || !admin) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Cloud passport is not configured.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Sign in required.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const ticket = typeof raw?.ticket === "string" ? raw.ticket : "";
  const outcome = typeof raw?.outcome === "string" ? raw.outcome : "";
  const rawScore = raw?.score;

  if (!VALID_OUTCOMES.has(outcome)) {
    return apiError(400, "INVALID_OUTCOME", "Outcome must be win, loss, or draw.");
  }

  const verified = verifyMatchTicket(ticket, user.id);
  if (!verified.ok) {
    return apiError(400, verified.code, "Match verification rejected.");
  }

  let cleanScore: number | null = null;
  if (typeof rawScore === "number" && Number.isFinite(rawScore) && rawScore >= 0) {
    cleanScore = Math.min(MAX_PLAUSIBLE_SCORE, Math.round(rawScore));
  }

  const { payload, elapsedSec } = verified;
  const telemetry = sanitizeTelemetry(raw?.telemetry);
  const botCheck = assessBotRisk({
    gameId: payload.gameId,
    outcome: outcome as "win" | "loss" | "draw",
    score: cleanScore,
    durationSec: elapsedSec,
    telemetry,
  });
  if (!botCheck.ok) {
    return apiError(403, botCheck.code ?? "BOT_REJECTED", botCheck.reason ?? "Integrity verification failed.");
  }

  const todayKey = getUtcDateKey();
  const isDailyValid = payload.mode === "daily" && payload.gameId === getDailyGameId(todayKey);

  const rewardMode = payload.mode === "daily" && !isDailyValid ? "solo" : payload.mode;
  const parsedOutcome = outcome as "win" | "loss" | "draw";
  const gemReward = computeMatchGemReward({
    mode: rewardMode,
    outcome: parsedOutcome,
    score: cleanScore,
    gameId: payload.gameId,
  });
  const eloDelta = computeDuelEloDelta({
    mode: rewardMode,
    outcome: parsedOutcome,
  });

  const { data, error } = await admin.rpc("rpc_settle_verified_match", {
    p_match_id: payload.matchId,
    p_user_id: user.id,
    p_game_id: payload.gameId,
    p_mode: rewardMode,
    p_outcome: outcome,
    p_score: cleanScore,
    p_seed: payload.seed || null,
    p_duration_sec: elapsedSec,
    p_gems_reward: gemReward,
    p_elo_delta: eloDelta,
    p_daily_date: rewardMode === "daily" ? todayKey : null,
  });

  if (error) {
    return apiError(400, "SETTLEMENT_FAILED", error.message);
  }

  return apiPrivateJson({ ...(data as Record<string, unknown> | null), eloDelta, ok: true });
}
