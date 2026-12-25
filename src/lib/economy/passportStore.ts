"use client";

import { useSyncExternalStore } from "react";
import type { GameId, MatchEndOutcome } from "@/lib/ai/types";
import type { ExtendedFeltTheme, FxSkinId, ProfileFrameId } from "@/lib/economy/catalog";
import { getBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  getStatsSnapshot,
  setFeltThemePref,
  setFxSkinPref,
  setPlayerName,
  setProfileFramePref,
  setProfileTitlePref,
  setSignetPref,
} from "@/lib/games/stats";

export interface CloudProfile {
  id: string;
  handle: string;
  public_code: string;
  signet: string;
  equipped_felt: ExtendedFeltTheme;
  equipped_fx: FxSkinId;
  equipped_frame: ProfileFrameId;
  equipped_title: string | null;
  gems_balance: number;
  elo_rating: number;
  ranked_wins: number;
  ranked_losses: number;
  ranked_draws: number;
  total_wins: number;
  total_played: number;
  daily_streak: number;
  best_daily_streak: number;
  last_daily_date: string | null;
  last_shield_date: string | null;
  extra_shields: number;
  guest_migrated_at: string | null;
}

export interface GemLedgerRow {
  id: number;
  delta: number;
  balance_after: number;
  reason: string;
  created_at: string;
}

export interface CloudFriend {
  friendId: string;
  handle: string;
  publicCode: string;
  signet: string;
  equippedFrame: string;
  equippedTitle: string | null;
  eloRating: number;
  rankedWins: number;
  dailyStreak: number;
}

export interface CloudPassportState {
  loaded: boolean;
  loading: boolean;
  configured: boolean;
  signedIn: boolean;
  schemaReady: boolean;
  weekKey: string;
  monthKey: string;
  userEmail: string | null;
  profile: CloudProfile | null;
  inventory: string[];
  claimedBounties: string[];
  bountyProgress: Record<string, number>;
  seasonXp: number;
  seasonTier: number;
  claimedSeasonTiers: string[];
  friends: CloudFriend[];
  ledger: GemLedgerRow[];
  lastError: string | null;
}

const INITIAL_STATE: CloudPassportState = {
  loaded: false,
  loading: false,
  configured: false,
  signedIn: false,
  schemaReady: false,
  weekKey: "",
  monthKey: "",
  userEmail: null,
  profile: null,
  inventory: [],
  claimedBounties: [],
  bountyProgress: {},
  seasonXp: 0,
  seasonTier: 1,
  claimedSeasonTiers: [],
  friends: [],
  ledger: [],
  lastError: null,
};

let state: CloudPassportState = INITIAL_STATE;
const listeners = new Set<() => void>();
let initStarted = false;
let mergeAttemptedForUid: string | null = null;

function emit() {
  listeners.forEach((fn) => fn());
}

function setState(patch: Partial<CloudPassportState>) {
  state = { ...state, ...patch };
  emit();
}

function applyCloudLoadoutLocally(profile: CloudProfile | null) {
  if (!profile) return;
  setPlayerName(profile.handle);
  setSignetPref(profile.signet);
  setFeltThemePref(profile.equipped_felt);
  setFxSkinPref(profile.equipped_fx);
  setProfileFramePref(profile.equipped_frame);
  setProfileTitlePref(profile.equipped_title ?? null);
}

export async function refreshCloudPassport(): Promise<CloudPassportState> {
  if (typeof window === "undefined") return state;
  setState({ loading: true, lastError: null });
  try {
    const res = await fetch("/api/passport", { cache: "no-store" });
    if (!res.ok) {
      setState({ loaded: true, loading: false, lastError: `HTTP ${res.status}` });
      return state;
    }
    const data = (await res.json()) as Partial<CloudPassportState>;
    const profile = (data.profile ?? null) as CloudProfile | null;
    setState({
      loaded: true,
      loading: false,
      configured: Boolean(data.configured),
      signedIn: Boolean(data.signedIn),
      schemaReady: Boolean(data.schemaReady),
      weekKey: data.weekKey ?? "",
      monthKey: data.monthKey ?? "",
      userEmail: data.userEmail ?? null,
      profile,
      inventory: Array.isArray(data.inventory) ? data.inventory : [],
      claimedBounties: Array.isArray(data.claimedBounties) ? data.claimedBounties : [],
      bountyProgress: data.bountyProgress ?? {},
      seasonXp: typeof data.seasonXp === "number" ? data.seasonXp : 0,
      seasonTier: typeof data.seasonTier === "number" ? data.seasonTier : 1,
      claimedSeasonTiers: Array.isArray(data.claimedSeasonTiers) ? data.claimedSeasonTiers : [],
      friends: Array.isArray(data.friends) ? data.friends : [],
      ledger: Array.isArray(data.ledger) ? data.ledger : [],
    });

    if (profile) {
      applyCloudLoadoutLocally(profile);
      if (!profile.guest_migrated_at && mergeAttemptedForUid !== profile.id) {
        mergeAttemptedForUid = profile.id;
        const stats = getStatsSnapshot();
        const hasLocalActivity = Object.values(stats).some((s) => (s?.played ?? 0) > 0);
        const mergeRes = await fetch("/api/passport/merge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hasLocalActivity }),
        }).catch(() => null);
        if (mergeRes?.ok) {
          const merged = (await mergeRes.json()) as { gemsBalance?: number };
          if (typeof merged.gemsBalance === "number") {
            setState({
              profile: {
                ...profile,
                gems_balance: merged.gemsBalance,
                guest_migrated_at: new Date().toISOString(),
              },
            });
          }
        }
      }
    }
    return state;
  } catch (err) {
    setState({
      loaded: true,
      loading: false,
      lastError: err instanceof Error ? err.message : "Failed to load Cloud Passport",
    });
    return state;
  }
}

export function ensureCloudPassportInit() {
  if (initStarted || typeof window === "undefined") return;
  initStarted = true;
  void refreshCloudPassport();
  const client = getBrowserSupabaseClient();
  if (client) {
    client.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") {
        void refreshCloudPassport();
      }
    });
  }
}

export function useCloudPassport(): CloudPassportState {
  if (typeof window !== "undefined" && !initStarted) {
    queueMicrotask(() => ensureCloudPassportInit());
  }
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => INITIAL_STATE,
  );
}

export async function signInWithGoogle(): Promise<{ ok: boolean; error?: string }> {
  const client = getBrowserSupabaseClient();
  if (!client) {
    return { ok: false, error: "Supabase Auth is not configured in this build." };
  }
  const redirectTo = `${window.location.origin}/auth/callback`;
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo,
      queryParams: {
        prompt: "select_account",
      },
    },
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function signOutPassport(): Promise<void> {
  const client = getBrowserSupabaseClient();
  if (client) {
    await client.auth.signOut().catch(() => {});
  }
  mergeAttemptedForUid = null;
  setState({
    signedIn: false,
    userEmail: null,
    profile: null,
    inventory: [],
    claimedBounties: [],
    bountyProgress: {},
    ledger: [],
  });
}

export async function purchaseShopItem(
  sku: string,
): Promise<{ ok: boolean; error?: string; gemsBalance?: number }> {
  const idempotencyKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const res = await fetch("/api/shop/purchase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sku, idempotencyKey }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    gemsBalance?: number;
    extraShields?: number;
    error?: { message?: string; code?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Purchase failed." };
  }
  await refreshCloudPassport();
  return { ok: true, gemsBalance: body.gemsBalance };
}

export async function equipPassportLoadout(patch: {
  handle?: string;
  signet?: string;
  felt?: ExtendedFeltTheme;
  fx?: FxSkinId;
  frame?: ProfileFrameId;
  title?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/passport/equip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      handle: patch.handle,
      signet: patch.signet,
      felt: patch.felt,
      fx: patch.fx,
      frame: patch.frame,
      title: patch.title === null ? "" : patch.title,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Failed to update loadout." };
  }
  await refreshCloudPassport();
  return { ok: true };
}

export async function claimWeeklyBounty(
  bountyId: string,
): Promise<{ ok: boolean; gemsAwarded?: number; error?: string }> {
  const res = await fetch("/api/bounties/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bountyId }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    gemsAwarded?: number;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Bounty claim failed." };
  }
  await refreshCloudPassport();
  return { ok: true, gemsAwarded: body.gemsAwarded ?? 0 };
}

export async function claimSeasonMilestone(
  milestoneId: string,
): Promise<{ ok: boolean; gemsAwarded?: number; error?: string }> {
  const res = await fetch("/api/seasons/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ milestoneId }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    gemsAwarded?: number;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Season claim failed." };
  }
  await refreshCloudPassport();
  return { ok: true, gemsAwarded: body.gemsAwarded ?? 0 };
}

export async function addFriendByCode(
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/friends", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Could not add friend." };
  }
  await refreshCloudPassport();
  return { ok: true };
}

export async function removeFriend(friendId: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/friends", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ friendId }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Could not remove friend." };
  }
  await refreshCloudPassport();
  return { ok: true };
}

export async function startVerifiedMatchTicket(params: {
  gameId: GameId;
  mode: "solo" | "daily" | "duel_ai" | "duel_online" | "party_online";
  seed: string;
}): Promise<string | null> {
  if (!state.signedIn || !state.schemaReady) return null;
  try {
    const res = await fetch("/api/match/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ticket?: string | null };
    return data.ticket ?? null;
  } catch {
    return null;
  }
}

export async function completeVerifiedMatchTicket(params: {
  ticket: string;
  outcome: MatchEndOutcome;
  score: number | null;
  telemetry?: {
    trustedActions: number;
    untrustedActions: number;
    pointerMoves: number;
    webdriver: boolean;
    cadenceStdDevMs: number | null;
  };
}): Promise<{ gemsAwarded: number; eloDelta: number } | null> {
  if (!params.ticket || !state.signedIn) return null;
  try {
    const res = await fetch("/api/match/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket: params.ticket,
        outcome: params.outcome === "lose" ? "loss" : params.outcome,
        score: params.score,
        telemetry: params.telemetry,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { gemsAwarded?: number; eloDelta?: number };
    await refreshCloudPassport();
    return { gemsAwarded: data.gemsAwarded ?? 0, eloDelta: data.eloDelta ?? 0 };
  } catch {
    return null;
  }
}

export interface LeaderboardData {
  dateKey: string;
  eloTop: Array<{
    handle: string;
    public_code: string;
    signet: string;
    equipped_frame: string;
    equipped_title: string | null;
    elo_rating: number;
    ranked_wins: number;
    daily_streak: number;
  }>;
  dailyTop: Array<{
    game_id: string;
    handle: string;
    signet: string;
    frame: string;
    best_score: number;
    won: boolean;
  }>;
}

export async function fetchGlobalLeaderboards(gameId?: GameId): Promise<LeaderboardData | null> {
  try {
    const qs = gameId ? `?gameId=${encodeURIComponent(gameId)}` : "";
    const res = await fetch(`/api/leaderboard${qs}`);
    if (!res.ok) return null;
    return (await res.json()) as LeaderboardData;
  } catch {
    return null;
  }
}
