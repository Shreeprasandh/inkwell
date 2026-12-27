"use client";

import { useSyncExternalStore } from "react";
import type { GameId, MatchEndOutcome } from "@/lib/ai/types";
import type { ExtendedFeltTheme, FxSkinId, ProfileFrameId, SoundPackId } from "@/lib/economy/catalog";
import { getBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  getPrefsSnapshot,
  getStatsSnapshot,
  setFeltThemePref,
  setFxSkinPref,
  setPlayerName,
  setProfileFramePref,
  setProfileTitlePref,
  setSignetPref,
  setSoundPackPref,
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
  equipped_sound_pack?: SoundPackId;
  is_founder?: boolean;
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
  totalWins?: number;
  dailyStreak: number;
  isFounder?: boolean;
  gemsBalance?: number;
  createdAt?: string;
}

export interface FriendChallenge {
  challengeId: string;
  friendId: string;
  handle: string;
  publicCode: string;
  signet: string;
  equippedFrame: string;
  isFounder?: boolean;
  eloRating: number;
  roomCode: string;
  gameId: GameId;
  expiresAt: string;
  createdAt: string;
}

export interface MatchHistoryEntry {
  matchId: string;
  gameId: string;
  mode: string;
  outcome: string;
  score: number | null;
  durationSec: number;
  eloDelta: number;
  settledAt: string;
}

export interface PlayerCardData {
  profile: {
    friendId: string;
    handle: string;
    publicCode: string;
    signet: string;
    equippedFrame: string;
    equippedTitle: string | null;
    isFounder: boolean;
    gemsBalance: number;
    eloRating: number;
    rankedWins: number;
    rankedLosses: number;
    rankedDraws: number;
    totalWins: number;
    totalPlayed: number;
    dailyStreak: number;
    bestDailyStreak: number;
  };
  friendshipStatus: "self" | "accepted" | "pending_out" | "pending_in" | "none";
  topGames: Array<{
    gameId: string;
    wins: number;
    losses: number;
    draws: number;
    played: number;
    bestStreak: number;
    bestScore: number | null;
  }>;
  recentMatches: MatchHistoryEntry[];
  headToHead: {
    wins: number;
    losses: number;
    draws: number;
    played: number;
  };
}

export interface CloudPassportState {
  loaded: boolean;
  loading: boolean;
  configured: boolean;
  signedIn: boolean;
  schemaReady: boolean;
  isFounder: boolean;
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
  incomingFriendRequests: CloudFriend[];
  outgoingFriendRequests: CloudFriend[];
  incomingChallenges: FriendChallenge[];
  outgoingChallenges: FriendChallenge[];
  recentMatches: MatchHistoryEntry[];
  ledger: GemLedgerRow[];
  lastError: string | null;
}

const INITIAL_STATE: CloudPassportState = {
  loaded: false,
  loading: false,
  configured: false,
  signedIn: false,
  schemaReady: false,
  isFounder: false,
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
  incomingFriendRequests: [],
  outgoingFriendRequests: [],
  incomingChallenges: [],
  outgoingChallenges: [],
  recentMatches: [],
  ledger: [],
  lastError: null,
};

let state: CloudPassportState = INITIAL_STATE;
const listeners = new Set<() => void>();
let initStarted = false;
let mergeAttemptedForUid: string | null = null;
let lastPassportFetchMs = 0;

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
  if (profile.equipped_sound_pack) {
    setSoundPackPref(profile.equipped_sound_pack);
  }
}

export async function refreshCloudPassport(): Promise<CloudPassportState> {
  if (typeof window === "undefined") return state;
  lastPassportFetchMs = Date.now();
  setState({ loading: true, lastError: null });
  try {
    const res = await fetch("/api/passport", { cache: "no-store" });
    if (!res.ok) {
      setState({ loaded: true, loading: false, lastError: `HTTP ${res.status}` });
      return state;
    }
    const data = (await res.json()) as Partial<CloudPassportState>;
    const profile = (data.profile ?? null) as CloudProfile | null;
    const isFounder = Boolean(data.isFounder) || Boolean(profile?.is_founder);
    setState({
      loaded: true,
      loading: false,
      configured: Boolean(data.configured),
      signedIn: Boolean(data.signedIn),
      schemaReady: Boolean(data.schemaReady),
      isFounder,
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
      incomingFriendRequests: Array.isArray(data.incomingFriendRequests) ? data.incomingFriendRequests : [],
      outgoingFriendRequests: Array.isArray(data.outgoingFriendRequests) ? data.outgoingFriendRequests : [],
      incomingChallenges: Array.isArray(data.incomingChallenges) ? data.incomingChallenges : [],
      outgoingChallenges: Array.isArray(data.outgoingChallenges) ? data.outgoingChallenges : [],
      recentMatches: Array.isArray(data.recentMatches) ? data.recentMatches : [],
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
  window.addEventListener("focus", () => {
    if (state.signedIn && Date.now() - lastPassportFetchMs >= 15_000) {
      void refreshCloudPassport();
    }
  });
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
    isFounder: false,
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
  // Apply updated balance & inventory immediately without blocking on a 7-query reload
  const nextInventory =
    sku === "utility_streak_shield" || state.inventory.includes(sku)
      ? state.inventory
      : [...state.inventory, sku];
  setState({
    inventory: nextInventory,
    profile: state.profile
      ? {
          ...state.profile,
          gems_balance: typeof body.gemsBalance === "number" ? body.gemsBalance : state.profile.gems_balance,
          extra_shields:
            typeof body.extraShields === "number" ? body.extraShields : state.profile.extra_shields,
        }
      : state.profile,
  });
  void refreshCloudPassport();
  return { ok: true, gemsBalance: body.gemsBalance };
}

export async function equipPassportLoadout(patch: {
  handle?: string;
  signet?: string;
  felt?: ExtendedFeltTheme;
  fx?: FxSkinId;
  frame?: ProfileFrameId;
  title?: string | null;
  soundPack?: SoundPackId;
}): Promise<{ ok: boolean; error?: string }> {
  const prevPrefs = getPrefsSnapshot();
  const prevProfile = state.profile;

  // 1. Frame-0 optimistic local & store update (works identically for guests + Instant UI)
  if (patch.handle !== undefined && patch.handle.trim().length >= 3) {
    setPlayerName(patch.handle.trim().toUpperCase().slice(0, 18));
  }
  if (patch.signet !== undefined) setSignetPref(patch.signet);
  if (patch.felt !== undefined) setFeltThemePref(patch.felt);
  if (patch.fx !== undefined) setFxSkinPref(patch.fx);
  if (patch.frame !== undefined) setProfileFramePref(patch.frame);
  if (patch.title !== undefined) setProfileTitlePref(patch.title);
  if (patch.soundPack !== undefined) setSoundPackPref(patch.soundPack);

  if (prevProfile) {
    setState({
      profile: {
        ...prevProfile,
        handle: patch.handle ? patch.handle.trim().toUpperCase().slice(0, 18) : prevProfile.handle,
        signet: patch.signet ?? prevProfile.signet,
        equipped_felt: patch.felt ?? prevProfile.equipped_felt,
        equipped_fx: patch.fx ?? prevProfile.equipped_fx,
        equipped_frame: patch.frame ?? prevProfile.equipped_frame,
        equipped_title: patch.title === undefined ? prevProfile.equipped_title : patch.title,
        equipped_sound_pack: patch.soundPack ?? prevProfile.equipped_sound_pack,
      },
    });
  }

  // Guests update local preferences immediately with zero network wait
  if (!state.signedIn) {
    return { ok: true };
  }

  // 2. Sync to Supabase in a single roundtrip (no redundant 7-query refresh!)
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
      soundPack: patch.soundPack,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    handle?: string;
    signet?: string;
    felt?: ExtendedFeltTheme;
    fx?: FxSkinId;
    frame?: ProfileFrameId;
    title?: string | null;
    soundPack?: SoundPackId;
    error?: { message?: string };
  };

  if (!res.ok) {
    // Automatic rollback on server rejection
    setPlayerName(prevPrefs.playerName);
    setSignetPref(prevPrefs.signet);
    setFeltThemePref(prevPrefs.feltTheme);
    setFxSkinPref(prevPrefs.fxSkin);
    setProfileFramePref(prevPrefs.profileFrame);
    setProfileTitlePref(prevPrefs.profileTitle);
    setSoundPackPref(prevPrefs.soundPack);
    setState({ profile: prevProfile });
    return { ok: false, error: body.error?.message ?? "Failed to update loadout." };
  }

  if (state.profile) {
    const synced: CloudProfile = {
      ...state.profile,
      handle: body.handle ?? state.profile.handle,
      signet: body.signet ?? state.profile.signet,
      equipped_felt: body.felt ?? state.profile.equipped_felt,
      equipped_fx: body.fx ?? state.profile.equipped_fx,
      equipped_frame: body.frame ?? state.profile.equipped_frame,
      equipped_title: body.title === undefined ? state.profile.equipped_title : body.title,
      equipped_sound_pack: body.soundPack ?? patch.soundPack ?? state.profile.equipped_sound_pack,
    };
    setState({ profile: synced });
    applyCloudLoadoutLocally(synced);
  }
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
    gemsBalance?: number;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Bounty claim failed." };
  }
  setState({
    claimedBounties: state.claimedBounties.includes(bountyId)
      ? state.claimedBounties
      : [...state.claimedBounties, bountyId],
    profile: state.profile
      ? {
          ...state.profile,
          gems_balance:
            typeof body.gemsBalance === "number"
              ? body.gemsBalance
              : state.profile.gems_balance + (body.gemsAwarded ?? 0),
        }
      : state.profile,
  });
  void refreshCloudPassport();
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
    gemsBalance?: number;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Season claim failed." };
  }
  setState({
    claimedSeasonTiers: state.claimedSeasonTiers.includes(milestoneId)
      ? state.claimedSeasonTiers
      : [...state.claimedSeasonTiers, milestoneId],
    profile: state.profile
      ? {
          ...state.profile,
          gems_balance:
            typeof body.gemsBalance === "number"
              ? body.gemsBalance
              : state.profile.gems_balance + (body.gemsAwarded ?? 0),
        }
      : state.profile,
  });
  void refreshCloudPassport();
  return { ok: true, gemsAwarded: body.gemsAwarded ?? 0 };
}

export async function addFriendByCode(
  code: string,
): Promise<{ ok: boolean; status?: string; handle?: string; error?: string }> {
  const res = await fetch("/api/friends", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    handle?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Could not send friend request." };
  }
  await refreshCloudPassport();
  return { ok: true, status: body.status ?? "pending", handle: body.handle };
}

export async function respondFriendRequest(
  requesterId: string,
  accept: boolean,
): Promise<{ ok: boolean; status?: string; error?: string }> {
  const prevIncoming = state.incomingFriendRequests;
  setState({
    incomingFriendRequests: prevIncoming.filter((r) => r.friendId !== requesterId),
  });
  const res = await fetch("/api/friends", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ requesterId, accept }),
  });
  const body = (await res.json().catch(() => ({}))) as { status?: string; error?: { message?: string } };
  if (!res.ok) {
    setState({ incomingFriendRequests: prevIncoming });
    return { ok: false, error: body.error?.message ?? "Could not update friend request." };
  }
  await refreshCloudPassport();
  return { ok: true, status: body.status };
}

export async function removeFriend(friendId: string): Promise<{ ok: boolean; error?: string }> {
  const prevFriends = state.friends;
  const prevOutgoing = state.outgoingFriendRequests;
  setState({
    friends: prevFriends.filter((f) => f.friendId !== friendId),
    outgoingFriendRequests: prevOutgoing.filter((f) => f.friendId !== friendId),
  });
  const res = await fetch("/api/friends", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ friendId }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    setState({ friends: prevFriends, outgoingFriendRequests: prevOutgoing });
    return { ok: false, error: body.error?.message ?? "Could not remove friend." };
  }
  return { ok: true };
}

export async function sendFriendChallenge(
  recipientId: string,
  roomCode: string,
  gameId: GameId,
): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/friends/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipientId, roomCode, gameId }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok) {
    return { ok: false, error: body.error?.message ?? "Could not send duel challenge." };
  }
  await refreshCloudPassport();
  return { ok: true };
}

export async function respondFriendChallenge(
  challengeId: string,
  accept: boolean,
): Promise<{ ok: boolean; roomCode?: string; gameId?: GameId; error?: string }> {
  const prevIn = state.incomingChallenges;
  const prevOut = state.outgoingChallenges;
  setState({
    incomingChallenges: prevIn.filter((c) => c.challengeId !== challengeId),
    outgoingChallenges: prevOut.filter((c) => c.challengeId !== challengeId),
  });
  const res = await fetch("/api/friends/challenge", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challengeId, accept }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    roomCode?: string;
    gameId?: GameId;
    error?: { message?: string };
  };
  if (!res.ok) {
    setState({ incomingChallenges: prevIn, outgoingChallenges: prevOut });
    return { ok: false, error: body.error?.message ?? "Challenge expired or unavailable." };
  }
  await refreshCloudPassport();
  return { ok: true, roomCode: body.roomCode, gameId: body.gameId };
}

export async function fetchPlayerCard(code: string): Promise<{ ok: boolean; data?: PlayerCardData; error?: string }> {
  try {
    const res = await fetch(`/api/players/card?code=${encodeURIComponent(code)}`, { cache: "no-store" });
    const body = (await res.json().catch(() => ({}))) as PlayerCardData & { error?: { message?: string } };
    if (!res.ok || !body.profile) {
      return { ok: false, error: body.error?.message ?? "Player card unavailable." };
    }
    return { ok: true, data: body };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Network error." };
  }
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
    total_wins?: number;
    daily_streak: number;
    is_founder?: boolean;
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
