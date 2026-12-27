import {
  computeSeasonXpFromReceipts,
  getUnlockableShopSkus,
  getUtcMonthKey,
  getUtcWeekKey,
  WEEKLY_BOUNTIES,
} from "@/lib/economy/catalog";
import type { GameMeta } from "@/lib/ai/types";
import { GAMES } from "@/lib/games/registry";
import { apiError, apiPrivateJson } from "@/lib/security/requestGuard";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

const CATEGORY_BY_GAME = new Map<string, GameMeta["category"]>(GAMES.map((g) => [g.id, g.category]));

export function getUtcWeekStartIso(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d.toISOString();
}

export function getUtcMonthStartIso(date: Date = new Date()): string {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString();
}

export async function GET() {
  const weekKey = getUtcWeekKey();
  const monthKey = getUtcMonthKey();
  if (!isSupabaseConfigured()) {
    return apiPrivateJson({
      configured: false,
      signedIn: false,
      schemaReady: false,
      isFounder: false,
      weekKey,
      monthKey,
      profile: null,
      inventory: [],
      claimedBounties: [],
      bountyProgress: {},
      seasonXp: 0,
      seasonTier: 1,
      claimedSeasonTiers: [],
      friends: [],
      incomingFriendRequests: [],
      outgoingFriendRequests: [],
      incomingChallenges: [],
      outgoingChallenges: [],
      recentMatches: [],
      ledger: [],
    });
  }

  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return apiError(500, "AUTH_INIT_FAILED", "Could not initialize auth client.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return apiPrivateJson({
      configured: true,
      signedIn: false,
      schemaReady: true,
      isFounder: false,
      weekKey,
      monthKey,
      profile: null,
      inventory: [],
      claimedBounties: [],
      bountyProgress: {},
      seasonXp: 0,
      seasonTier: 1,
      claimedSeasonTiers: [],
      friends: [],
      incomingFriendRequests: [],
      outgoingFriendRequests: [],
      incomingChallenges: [],
      outgoingChallenges: [],
      recentMatches: [],
      ledger: [],
    });
  }

  const admin = createAdminSupabaseClient();
  const db = admin ?? supabase;

  const { data: existingProfile, error: profErr } = await db
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (profErr) {
    // Table may not be migrated yet in Supabase
    return apiPrivateJson({
      configured: true,
      signedIn: true,
      schemaReady: false,
      weekKey,
      userEmail: user.email ?? null,
      profile: null,
      inventory: [],
      claimedBounties: [],
      bountyProgress: {},
      ledger: [],
      schemaError: profErr.message,
    });
  }

  let profile = existingProfile;
  if (!profile && admin) {
    const suffix = user.id.replace(/-/g, "").slice(0, 4).toUpperCase();
    const rawName = String(user.user_metadata?.name ?? user.user_metadata?.full_name ?? "INK-PLAYER")
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 12);
    const cleanHandle = `${rawName.length >= 3 ? rawName : "INK-PLAYER"}-${suffix}`.slice(0, 18);
    const { data: created } = await admin
      .from("profiles")
      .upsert(
        { id: user.id, handle: cleanHandle, public_code: `INK-${suffix}` },
        { onConflict: "id" },
      )
      .select("*")
      .single();
    profile = created ?? null;
  }

  const weekStartIso = getUtcWeekStartIso();
  const monthStartIso = getUtcMonthStartIso();
  const seasonClaimKey = `SEASON-${monthKey}`;
  const [invRes, claimRes, seasonClaimRes, receiptRes, monthReceiptRes, recentMatchesRes, ledgerRes, friendsRes, challengeRes] = await Promise.all([
    db.from("user_inventory").select("sku").eq("user_id", user.id),
    db.from("bounty_claims").select("bounty_id").eq("user_id", user.id).eq("week_key", weekKey),
    db.from("bounty_claims").select("bounty_id").eq("user_id", user.id).eq("week_key", seasonClaimKey),
    db
      .from("match_receipts")
      .select("game_id, mode, outcome, score")
      .eq("user_id", user.id)
      .gte("settled_at", weekStartIso),
    db
      .from("match_receipts")
      .select("mode, outcome, score")
      .eq("user_id", user.id)
      .gte("settled_at", monthStartIso),
    db
      .from("match_receipts")
      .select("match_id, game_id, mode, outcome, score, duration_sec, elo_delta, settled_at")
      .eq("user_id", user.id)
      .order("settled_at", { ascending: false })
      .limit(8),
    db
      .from("gem_ledger")
      .select("id, delta, balance_after, reason, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(12),
    db.rpc("rpc_list_friends", { p_user_id: user.id }),
    db.rpc("rpc_list_challenges", { p_user_id: user.id }),
  ]);

  const season = computeSeasonXpFromReceipts(monthReceiptRes.data ?? []);

  const receipts = receiptRes.data ?? [];
  const bountyProgress: Record<string, number> = {};
  for (const b of WEEKLY_BOUNTIES) {
    if (b.kind === "any_wins") {
      bountyProgress[b.id] = receipts.filter((r) => r.outcome === "win").length;
    } else if (b.kind === "daily_clears") {
      bountyProgress[b.id] = receipts.filter(
        (r) => r.mode === "daily" && (r.outcome === "win" || Number(r.score ?? 0) > 0),
      ).length;
    } else if (b.kind === "category_wins") {
      bountyProgress[b.id] = receipts.filter((r) => {
        if (r.outcome !== "win") return false;
        const cat = CATEGORY_BY_GAME.get(r.game_id);
        return cat === "ARCADE" || cat === "BOARD";
      }).length;
    } else if (b.kind === "online_wins") {
      bountyProgress[b.id] = receipts.filter(
        (r) => r.outcome === "win" && (r.mode === "duel_online" || r.mode === "party_online"),
      ).length;
    }
  }

  const isFounder =
    Boolean((profile as { is_founder?: boolean } | null)?.is_founder) ||
    user.email?.toLowerCase() === "kaizzcer@gmail.com";

  if (isFounder && profile && !(profile as { is_founder?: boolean }).is_founder && admin) {
    await admin.from("profiles").update({ is_founder: true }).eq("id", user.id).then(() => {}, () => {});
  }

  const dbInventory = (invRes.data ?? []).map((r) => r.sku as string);
  const inventory = isFounder
    ? Array.from(new Set([...dbInventory, ...getUnlockableShopSkus()]))
    : dbInventory;

  const rawFriends = friendsRes.error ? null : friendsRes.data;
  const friendList = Array.isArray(rawFriends)
    ? rawFriends
    : Array.isArray((rawFriends as { friends?: unknown } | null)?.friends)
      ? ((rawFriends as { friends: unknown[] }).friends ?? [])
      : [];
  const incomingFriendRequests = Array.isArray((rawFriends as { incomingRequests?: unknown } | null)?.incomingRequests)
    ? ((rawFriends as { incomingRequests: unknown[] }).incomingRequests ?? [])
    : [];
  const outgoingFriendRequests = Array.isArray((rawFriends as { outgoingRequests?: unknown } | null)?.outgoingRequests)
    ? ((rawFriends as { outgoingRequests: unknown[] }).outgoingRequests ?? [])
    : [];
  const rawChallenges = challengeRes.error ? null : (challengeRes.data as { incoming?: unknown[]; outgoing?: unknown[] } | null);
  const incomingChallenges = Array.isArray(rawChallenges?.incoming) ? rawChallenges.incoming : [];
  const outgoingChallenges = Array.isArray(rawChallenges?.outgoing) ? rawChallenges.outgoing : [];
  const recentMatches = (recentMatchesRes.data ?? []).map((r) => ({
    matchId: r.match_id as string,
    gameId: r.game_id as string,
    mode: r.mode as string,
    outcome: r.outcome as string,
    score: r.score !== null && r.score !== undefined ? Number(r.score) : null,
    durationSec: Number(r.duration_sec ?? 0),
    eloDelta: Number(r.elo_delta ?? 0),
    settledAt: r.settled_at as string,
  }));

  return apiPrivateJson({
    configured: true,
    signedIn: true,
    schemaReady: true,
    isFounder,
    weekKey,
    monthKey,
    userEmail: user.email ?? null,
    profile: profile ? { ...profile, is_founder: isFounder } : null,
    inventory,
    claimedBounties: (claimRes.data ?? []).map((r) => r.bounty_id as string),
    bountyProgress,
    seasonXp: season.xp,
    seasonTier: season.tier,
    claimedSeasonTiers: (seasonClaimRes.data ?? []).map((r) => r.bounty_id as string),
    friends: friendList,
    incomingFriendRequests,
    outgoingFriendRequests,
    incomingChallenges,
    outgoingChallenges,
    recentMatches,
    ledger: ledgerRes.data ?? [],
  });
}
