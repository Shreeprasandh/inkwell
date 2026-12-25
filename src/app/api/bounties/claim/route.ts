import { getUtcWeekKey, WEEKLY_BOUNTIES } from "@/lib/economy/catalog";
import type { GameMeta } from "@/lib/ai/types";
import { GAMES } from "@/lib/games/registry";
import { getUtcWeekStartIso } from "@/app/api/passport/route";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

const BOUNTY_BY_ID = new Map(WEEKLY_BOUNTIES.map((b) => [b.id, b]));
const CATEGORY_BY_GAME = new Map<string, GameMeta["category"]>(GAMES.map((g) => [g.id, g.category]));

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
  const bountyId = typeof raw?.bountyId === "string" ? raw.bountyId.trim() : "";
  const bounty = BOUNTY_BY_ID.get(bountyId);
  if (!bounty) {
    return apiError(400, "UNKNOWN_BOUNTY", "Invalid weekly bounty ID.");
  }

  const weekKey = getUtcWeekKey();
  const weekStartIso = getUtcWeekStartIso();

  // Compute progress strictly on the server from verified match_receipts
  const { data: receipts, error: recErr } = await admin
    .from("match_receipts")
    .select("game_id, mode, outcome, score")
    .eq("user_id", user.id)
    .gte("settled_at", weekStartIso);

  if (recErr) {
    return apiError(500, "PROGRESS_CHECK_FAILED", recErr.message);
  }

  const rows = receipts ?? [];
  let progress = 0;
  if (bounty.kind === "any_wins") {
    progress = rows.filter((r) => r.outcome === "win").length;
  } else if (bounty.kind === "daily_clears") {
    progress = rows.filter((r) => r.mode === "daily" && (r.outcome === "win" || Number(r.score ?? 0) > 0)).length;
  } else if (bounty.kind === "category_wins") {
    progress = rows.filter((r) => {
      if (r.outcome !== "win") return false;
      const cat = CATEGORY_BY_GAME.get(r.game_id);
      return cat === "ARCADE" || cat === "BOARD";
    }).length;
  } else if (bounty.kind === "online_wins") {
    progress = rows.filter(
      (r) => r.outcome === "win" && (r.mode === "duel_online" || r.mode === "party_online"),
    ).length;
  }

  if (progress < bounty.target) {
    return apiError(400, "BOUNTY_INCOMPLETE", `Progress ${progress}/${bounty.target} — keep playing to claim.`);
  }

  const { data, error } = await admin.rpc("rpc_claim_bounty", {
    p_user_id: user.id,
    p_week_key: weekKey,
    p_bounty_id: bounty.id,
    p_gem_reward: bounty.gemReward,
  });

  if (error) {
    return apiError(400, "CLAIM_FAILED", error.message);
  }

  return apiPrivateJson(data ?? { ok: true });
}
