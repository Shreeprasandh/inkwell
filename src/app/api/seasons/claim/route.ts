import { computeSeasonXpFromReceipts, getUtcMonthKey, SEASON_MILESTONES } from "@/lib/economy/catalog";
import { getUtcMonthStartIso } from "@/app/api/passport/route";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

const MILESTONE_BY_ID = new Map(SEASON_MILESTONES.map((m) => [m.id, m]));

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
  const milestoneId = typeof raw?.milestoneId === "string" ? raw.milestoneId.trim() : "";
  const milestone = MILESTONE_BY_ID.get(milestoneId);
  if (!milestone) {
    return apiError(400, "UNKNOWN_SEASON_MILESTONE", "Invalid season milestone ID.");
  }

  const monthKey = getUtcMonthKey();
  const monthStartIso = getUtcMonthStartIso();

  const { data: receipts, error: recErr } = await admin
    .from("match_receipts")
    .select("mode, outcome, score")
    .eq("user_id", user.id)
    .gte("settled_at", monthStartIso);

  if (recErr) {
    return apiError(500, "SEASON_CHECK_FAILED", recErr.message);
  }

  const season = computeSeasonXpFromReceipts(receipts ?? []);
  if (season.xp < milestone.xpRequired) {
    return apiError(
      400,
      "SEASON_XP_INSUFFICIENT",
      `Need ${milestone.xpRequired} XP (currently ${season.xp} XP).`,
    );
  }

  const { data, error } = await admin.rpc("rpc_claim_bounty", {
    p_user_id: user.id,
    p_week_key: `SEASON-${monthKey}`,
    p_bounty_id: milestone.id,
    p_gem_reward: milestone.gemReward,
  });

  if (error) {
    return apiError(400, "CLAIM_FAILED", error.message);
  }

  return apiPrivateJson(data ?? { ok: true });
}
