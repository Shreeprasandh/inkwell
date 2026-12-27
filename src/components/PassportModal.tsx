"use client";

import { useEffect, useState } from "react";
import { REMOTE_DUEL_GAMES, type GameId } from "@/lib/ai/types";
import { getGameMeta } from "@/lib/games/registry";
import {
  formatFramedHandle,
  formatGemDisplay,
  FOUNDER_EXCLUSIVE,
  FREE_FELT_THEMES,
  FREE_SOUND_PACKS,
  getCollectorSetProgress,
  getEloTierLabel,
  getUnlockableShopSkus,
  resolveFeltStageStyle,
  SEASON_MAX_TIER,
  SEASON_MILESTONES,
  SEASON_XP_PER_TIER,
  SHOP_CATALOG,
  WEEKLY_BOUNTIES,
  type ExtendedFeltTheme,
  type FxSkinId,
  type ProfileFrameId,
  type ShopCatalogItem,
  type SoundPackId,
} from "@/lib/economy/catalog";
import {
  addFriendByCode,
  claimSeasonMilestone,
  claimWeeklyBounty,
  equipPassportLoadout,
  fetchGlobalLeaderboards,
  fetchPlayerCard,
  purchaseShopItem,
  refreshCloudPassport,
  removeFriend,
  respondFriendChallenge,
  respondFriendRequest,
  sendFriendChallenge,
  signInWithGoogle,
  signOutPassport,
  useCloudPassport,
  type CloudFriend,
  type LeaderboardData,
  type PlayerCardData,
} from "@/lib/economy/passportStore";
import { getDailyStreakState, useDailyStats, useGameStats, useInkwellPrefs } from "@/lib/games/stats";
import { getUtcDateKey } from "@/lib/games/daily";
import { computeEarnedBadges } from "@/lib/games/achievements";
import { copyTextWithFallback, isDesktopApp } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

export type PassportTab = "PASSPORT" | "SHOP" | "BOUNTIES" | "SEASON" | "FRIENDS" | "LEADERBOARD";

interface PassportModalProps {
  initialTab?: PassportTab;
  currentRoomCode?: string | null;
  onChallengeFriend?: (friend: CloudFriend, gameId: GameId) => Promise<string>;
  onJoinChallengeRoom?: (roomCode: string, gameId: GameId) => void;
  onClose: () => void;
  onLaunchDaily?: () => void;
}

type ShopFilter = "ALL" | "FELTS" | "AUDIO" | "FX_FRAMES" | "SETS" | "PACKS";

export function PassportModal({
  initialTab = "PASSPORT",
  onChallengeFriend,
  onJoinChallengeRoom,
  onClose,
  onLaunchDaily,
}: PassportModalProps) {
  const passport = useCloudPassport();
  const prefs = useInkwellPrefs();
  const localStats = useGameStats();
  const dailyStats = useDailyStats();
  const badges = computeEarnedBadges(localStats, dailyStats);
  const dailyStreak = getDailyStreakState(dailyStats, getUtcDateKey());

  const [tab, setTab] = useState<PassportTab>(initialTab);
  const [shopFilter, setShopFilter] = useState<ShopFilter>("ALL");
  const [previewItem, setPreviewItem] = useState<ShopCatalogItem | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [draftHandle, setDraftHandle] = useState<string | null>(null);
  const [friendCodeInput, setFriendCodeInput] = useState("");
  const [challengeGameId, setChallengeGameId] = useState<GameId>("chess");
  const [playerCardState, setPlayerCardState] = useState<{
    loading: boolean;
    code: string;
    data?: PlayerCardData;
    error?: string;
  } | null>(null);
  const [lbData, setLbData] = useState<LeaderboardData | null>(null);

  const isDesktop = typeof window !== "undefined" && isDesktopApp();
  const ownedSet = new Set(
    passport.isFounder ? [...passport.inventory, ...getUnlockableShopSkus()] : passport.inventory,
  );
  const claimedSet = new Set(passport.claimedBounties);
  const profile = passport.profile;
  const handleInput = draftHandle ?? profile?.handle ?? "";
  const lbLoading = tab === "LEADERBOARD" && lbData === null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        sfx.click();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (tab !== "LEADERBOARD") return;
    let active = true;
    fetchGlobalLeaderboards().then((res) => {
      if (!active) return;
      setLbData(res ?? { dateKey: getUtcDateKey(), eloTop: [], dailyTop: [] });
    });
    return () => {
      active = false;
    };
  }, [tab]);

  const handleGoogleSignIn = async () => {
    sfx.click();
    setBusyKey("google-login");
    setNotice(null);
    const res = await signInWithGoogle();
    if (!res.ok) {
      setNotice({ kind: "err", text: res.error ?? "Google sign-in unavailable." });
      setBusyKey(null);
    }
  };

  const handleBuyItem = async (item: ShopCatalogItem) => {
    if (item.isComingSoon) return;
    sfx.click();
    if (!passport.signedIn) {
      setNotice({
        kind: "err",
        text: "Sign in with Google on the PASSPORT tab to unlock & spend Inkwell Gems.",
      });
      setTab("PASSPORT");
      return;
    }
    setBusyKey(item.sku);
    setNotice(null);
    const res = await purchaseShopItem(item.sku);
    setBusyKey(null);
    if (!res.ok) {
      setNotice({ kind: "err", text: res.error ?? "Could not complete purchase." });
      return;
    }
    setNotice({ kind: "ok", text: `Unlocked ${item.title}. Ready to equip!` });
  };

  const isEquipped = (item: ShopCatalogItem): boolean => {
    if (item.category === "felt") return prefs.feltTheme === item.cosmeticKey;
    if (item.category === "fx") return prefs.fxSkin === item.cosmeticKey;
    if (item.category === "frame") return prefs.profileFrame === item.cosmeticKey;
    if (item.category === "signet") return prefs.signet === item.cosmeticKey;
    if (item.category === "title") return prefs.profileTitle === item.cosmeticKey;
    if (item.category === "sound") return prefs.soundPack === item.cosmeticKey;
    return false;
  };

  const handleEquipItem = async (item: ShopCatalogItem) => {
    sfx.click();
    if (!passport.signedIn) return;
    setPreviewItem(null);
    setBusyKey(`equip:${item.sku}`);
    const patch: Parameters<typeof equipPassportLoadout>[0] = {};
    if (item.category === "felt") patch.felt = item.cosmeticKey as ExtendedFeltTheme;
    if (item.category === "fx") patch.fx = item.cosmeticKey as FxSkinId;
    if (item.category === "frame") patch.frame = item.cosmeticKey as ProfileFrameId;
    if (item.category === "signet") patch.signet = item.cosmeticKey;
    if (item.category === "title") patch.title = item.cosmeticKey ?? null;
    if (item.category === "sound") patch.soundPack = item.cosmeticKey as SoundPackId;
    const res = await equipPassportLoadout(patch);
    setBusyKey(null);
    if (res.ok && item.category === "sound") {
      sfx.previewPack(item.cosmeticKey as SoundPackId);
    }
    setNotice(
      res.ok
        ? { kind: "ok", text: `Equipped ${item.title} across all 59 games.` }
        : { kind: "err", text: res.error ?? "Equip failed." },
    );
  };

  const handleEquipStandard = async (
    label: string,
    patch: Parameters<typeof equipPassportLoadout>[0],
    previewAudio?: SoundPackId,
  ) => {
    sfx.click();
    setPreviewItem(null);
    setNotice({ kind: "ok", text: `Applied ${label} across all 59 games.` });
    if (previewAudio) {
      sfx.previewPack(previewAudio);
    }
    const res = await equipPassportLoadout(patch);
    if (!res.ok) {
      setNotice({ kind: "err", text: res.error ?? `Could not sync ${label}.` });
    }
  };

  const handleClaimBounty = async (bountyId: string) => {
    sfx.click();
    if (!passport.signedIn) {
      setNotice({ kind: "err", text: "Sign in with Google to claim weekly Gem bounties." });
      setTab("PASSPORT");
      return;
    }
    setBusyKey(bountyId);
    const res = await claimWeeklyBounty(bountyId);
    setBusyKey(null);
    if (!res.ok) {
      setNotice({ kind: "err", text: res.error ?? "Could not claim bounty yet." });
    } else {
      setNotice({ kind: "ok", text: `Claimed +${res.gemsAwarded ?? 0} ◈ Inkwell Gems!` });
    }
  };

  const eloInfo = getEloTierLabel(profile?.elo_rating ?? 1200);
  const readyBountiesCount = passport.signedIn
    ? WEEKLY_BOUNTIES.filter(
        (b) => !claimedSet.has(b.id) && (passport.bountyProgress[b.id] ?? 0) >= b.target,
      ).length
    : 0;
  const readySeasonCount = passport.signedIn
    ? SEASON_MILESTONES.filter(
        (m) => !passport.claimedSeasonTiers.includes(m.id) && passport.seasonXp >= m.xpRequired,
      ).length
    : 0;
  const incomingRequestsCount = passport.signedIn ? passport.incomingFriendRequests.length : 0;
  const incomingChallengesCount = passport.signedIn ? passport.incomingChallenges.length : 0;
  const friendsBadgeCount = incomingRequestsCount + incomingChallengesCount;

  const openPlayerCard = async (codeOrHandle: string) => {
    sfx.click();
    setPlayerCardState({ loading: true, code: codeOrHandle });
    const res = await fetchPlayerCard(codeOrHandle);
    setPlayerCardState(
      res.ok && res.data
        ? { loading: false, code: codeOrHandle, data: res.data }
        : { loading: false, code: codeOrHandle, error: res.error ?? "Could not load player card." },
    );
  };

  const triggerChallenge = async (friend: CloudFriend, gameId: GameId = challengeGameId) => {
    sfx.click();
    if (!passport.signedIn) {
      setNotice({ kind: "err", text: "Sign in with Google to challenge friends." });
      setTab("PASSPORT");
      return;
    }
    if (!onChallengeFriend) {
      setNotice({ kind: "err", text: "Challenge launch unavailable from this screen." });
      return;
    }
    setBusyKey(`challenge:${friend.friendId}`);
    try {
      const roomCode = await onChallengeFriend(friend, gameId);
      const res = await sendFriendChallenge(friend.friendId, roomCode, gameId);
      if (res.ok) {
        onClose();
      } else {
        setNotice({ kind: "err", text: res.error ?? "Could not send challenge." });
      }
    } finally {
      setBusyKey(null);
    }
  };
  const cosmeticItems = SHOP_CATALOG.filter((i) => !i.isComingSoon && i.category !== "gem_pack");
  const filteredCosmetics = cosmeticItems.filter((item) => {
    if (shopFilter === "FELTS") return item.category === "felt";
    if (shopFilter === "AUDIO") return item.category === "sound";
    if (shopFilter === "FX_FRAMES")
      return item.category === "fx" || item.category === "frame" || item.category === "signet" || item.category === "title" || item.category === "utility";
    return true;
  });
  const packItems = SHOP_CATALOG.filter((i) => i.category === "gem_pack");
  const collectorSets = getCollectorSetProgress(ownedSet);

  const activeHandle = profile?.handle ?? prefs.playerName;
  const previewFelt =
    previewItem?.category === "felt" && previewItem.cosmeticKey
      ? previewItem.cosmeticKey
      : prefs.feltTheme;
  const previewFrame =
    previewItem?.category === "frame" && previewItem.cosmeticKey
      ? previewItem.cosmeticKey
      : prefs.profileFrame;
  const previewSignet =
    previewItem?.category === "signet" && previewItem.cosmeticKey
      ? previewItem.cosmeticKey
      : prefs.signet;
  const previewTitle =
    previewItem?.category === "title" && previewItem.cosmeticKey
      ? previewItem.cosmeticKey
      : prefs.profileTitle;
  const previewSound =
    previewItem?.category === "sound" && previewItem.cosmeticKey
      ? (previewItem.cosmeticKey as SoundPackId)
      : prefs.soundPack;
  const previewStage = resolveFeltStageStyle(previewFelt, "#090909");

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inkwell Passport and Obsidian Shop"
      className="fixed inset-0 z-50 bg-black/84 flex items-center justify-center safe-area-modal sm:p-4"
    >
      <div className="w-full max-w-2xl border border-[#2e2e2e] bg-[#0a0a0a] text-[#ededed] flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] animate-banner-wipe">
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-[#242424] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-xs font-bold tracking-wider text-[#f5c451]">
              Profile
            </span>
            <span className="text-[11px] px-2 py-0.5 border border-[#854d0e]/70 bg-[#141008] text-[#f5c451] font-bold tabular-nums">
              ◈ {passport.signedIn ? formatGemDisplay(profile?.gems_balance, passport.isFounder) : 0}
            </span>
            {passport.isFounder && (
              <span className="text-[10px] px-2 py-0.5 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold inline-flex items-center gap-1">
                <UiIcon kind="crown" className="w-3 h-3" />
                <span>FOUNDER</span>
              </span>
            )}
            {profile && (
              <span
                className="text-[10px] px-2 py-0.5 border tabular-nums font-bold"
                style={{ borderColor: `${eloInfo.color}66`, color: eloInfo.color }}
              >
                {eloInfo.label} · {profile.elo_rating} ELO
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            aria-label="Close"
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            Close
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 pt-2 border-b border-[#1f1f1f] flex flex-wrap items-center gap-1.5 bg-[#070707]">
          {(
            [
              { id: "PASSPORT", label: "Profile", badge: 0 },
              { id: "SHOP", label: "Shop", badge: 0 },
              { id: "BOUNTIES", label: "Quests", badge: readyBountiesCount },
              { id: "SEASON", label: "Season", badge: readySeasonCount },
              { id: "FRIENDS", label: "Friends", badge: friendsBadgeCount },
              { id: "LEADERBOARD", label: "Ranks", badge: 0 },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                sfx.click();
                setPreviewItem(null);
                setPlayerCardState(null);
                setTab(t.id);
              }}
              className={`px-2.5 py-1.5 text-xs font-bold border-b-2 transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                tab === t.id
                  ? "border-[#f5c451] text-[#f5c451]"
                  : "border-transparent text-[#858585] hover:text-[#ededed]"
              }`}
            >
              <span>{t.label}</span>
              {t.badge > 0 && (
                <span className="px-1 text-[9px] bg-[#4ade80] text-[#070707] font-bold tabular-nums">
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {notice && (
          <div
            className={`mx-4 mt-3 px-3 py-2 text-[11px] border flex items-center justify-between gap-2 ${
              notice.kind === "ok"
                ? "border-[#14532d] bg-[#052e16]/45 text-[#4ade80]"
                : "border-[#7f1d1d] bg-[#450a0a]/45 text-[#fda4af]"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-[#a3a3a3] hover:text-white cursor-pointer">
              [×]
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs flex-1">
          {playerCardState ? (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setPlayerCardState(null);
                  }}
                  className="px-2.5 py-1 text-[11px] font-bold border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] hover:border-[#f5c451] cursor-pointer"
                >
                  ← Back
                </button>
                <span className="text-[10px] tracking-wider text-[#858585] uppercase font-bold">
                  Player &amp; Rivalry Card
                </span>
              </div>

              {playerCardState.loading ? (
                <div className="border border-[#242424] bg-[#0d0d0d] py-10 text-center text-[#858585]">
                  Loading player card...
                </div>
              ) : playerCardState.error || !playerCardState.data ? (
                <div className="border border-[#7f1d1d] bg-[#450a0a]/35 p-4 text-center text-[#fda4af]">
                  {playerCardState.error ?? "Player card not found."}
                </div>
              ) : (
                (() => {
                  const card = playerCardState.data;
                  const p = card.profile;
                  const cardElo = getEloTierLabel(p.eloRating);
                  const winPct = p.totalPlayed > 0 ? Math.round((p.totalWins / p.totalPlayed) * 100) : 0;
                  return (
                    <div className="space-y-3">
                      <div
                        className={`border p-4 space-y-3 ${
                          p.isFounder ? "border-[#f5c451]/60 bg-[#141008]" : "border-[#242424] bg-[#0d0d0d]"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1 min-w-0">
                            <div className="text-base font-bold text-[#f5c451] flex flex-wrap items-center gap-2">
                              <span>{p.signet} {formatFramedHandle(p.handle, p.equippedFrame)}</span>
                              {p.isFounder && (
                                <span className="text-[9px] px-1.5 py-0.5 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold inline-flex items-center gap-1">
                                  <UiIcon kind="crown" className="w-2.5 h-2.5" />
                                  <span>FOUNDER</span>
                                </span>
                              )}
                              <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] bg-[#070707] text-[#858585] font-normal">
                                {p.publicCode}
                              </span>
                            </div>
                            {p.equippedTitle && (
                              <div className="text-[10px] tracking-[0.14em] text-[#a3a3a3] uppercase">
                                {p.equippedTitle}
                              </div>
                            )}
                          </div>
                          <span
                            className="text-[10px] px-2 py-0.5 border font-bold tabular-nums shrink-0"
                            style={{ borderColor: `${cardElo.color}66`, color: cardElo.color }}
                          >
                            {cardElo.label} · {p.eloRating} ELO
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
                          <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-1.5">
                            <div className="text-[10px] text-[#858585]">WIN RATE</div>
                            <div className="text-xs font-bold text-[#4ade80]">
                              {p.totalWins}/{p.totalPlayed} ({winPct}%)
                            </div>
                          </div>
                          <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-1.5">
                            <div className="text-[10px] text-[#858585]">DAILY STREAK</div>
                            <div className="text-xs font-bold text-[#f5c451]">
                              {p.dailyStreak}D (BEST {p.bestDailyStreak}D)
                            </div>
                          </div>
                          <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-1.5">
                            <div className="text-[10px] text-[#858585]">GEMS</div>
                            <div className="text-xs font-bold text-[#f5c451]">
                              ◈ {formatGemDisplay(p.gemsBalance, p.isFounder)}
                            </div>
                          </div>
                          <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-1.5">
                            <div className="text-[10px] text-[#858585]">H2H RECORD</div>
                            <div className="text-xs font-bold text-[#ededed]">
                              {card.headToHead.played > 0
                                ? `${card.headToHead.wins}W-${card.headToHead.losses}L-${card.headToHead.draws}D`
                                : "0 DUELS"}
                            </div>
                          </div>
                        </div>

                        {card.friendshipStatus !== "self" && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#1f1f1f]">
                            {card.friendshipStatus === "accepted" ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyKey === `challenge:${p.friendId}`}
                                  onClick={() =>
                                    void triggerChallenge(
                                      {
                                        friendId: p.friendId,
                                        handle: p.handle,
                                        publicCode: p.publicCode,
                                        signet: p.signet,
                                        equippedFrame: p.equippedFrame,
                                        equippedTitle: p.equippedTitle,
                                        eloRating: p.eloRating,
                                        rankedWins: p.rankedWins,
                                        totalWins: p.totalWins,
                                        dailyStreak: p.dailyStreak,
                                        isFounder: p.isFounder,
                                        gemsBalance: p.gemsBalance,
                                      },
                                      challengeGameId,
                                    )
                                  }
                                  className="px-3 py-1.5 text-[10px] font-bold border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer inline-flex items-center gap-1"
                                >
                                  <UiIcon kind="duel" className="w-3 h-3" />
                                  <span>Challenge to {getGameMeta(challengeGameId)?.title ?? challengeGameId}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    sfx.click();
                                    await removeFriend(p.friendId);
                                    void openPlayerCard(p.publicCode);
                                  }}
                                  className="px-2.5 py-1.5 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                                >
                                  Remove Friend
                                </button>
                              </>
                            ) : card.friendshipStatus === "pending_in" ? (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    sfx.click();
                                    await respondFriendRequest(p.friendId, true);
                                    void openPlayerCard(p.publicCode);
                                  }}
                                  className="px-3 py-1.5 text-[10px] font-bold border border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                                >
                                  Accept Request
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    sfx.click();
                                    await respondFriendRequest(p.friendId, false);
                                    void openPlayerCard(p.publicCode);
                                  }}
                                  className="px-2.5 py-1.5 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] cursor-pointer"
                                >
                                  Decline
                                </button>
                              </>
                            ) : card.friendshipStatus === "pending_out" ? (
                              <span className="text-[10px] px-2.5 py-1 border border-[#2e2e2e] text-[#a3a3a3]">
                                Request Sent · Waiting Approval
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={async () => {
                                  sfx.click();
                                  const res = await addFriendByCode(p.publicCode);
                                  if (res.ok) {
                                    setNotice({ kind: "ok", text: `Friend request sent to @${p.handle}.` });
                                    void openPlayerCard(p.publicCode);
                                  }
                                }}
                                className="px-3 py-1.5 text-[10px] font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer"
                              >
                                + Send Friend Request
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {card.topGames.length > 0 && (
                        <div className="border border-[#242424] bg-[#0d0d0d] p-3 space-y-1.5">
                          <div className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                            Top Games
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {card.topGames.map((tg) => (
                              <div
                                key={tg.gameId}
                                className="border border-[#1a1a1a] bg-[#070707] px-2.5 py-1.5 flex items-center justify-between text-[11px] tabular-nums"
                              >
                                <span className="font-bold text-[#ededed] truncate">
                                  {getGameMeta(tg.gameId as GameId)?.title ?? tg.gameId.toUpperCase()}
                                </span>
                                <span className="text-[#4ade80] shrink-0">
                                  {tg.wins}W / {tg.played}P
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="border border-[#242424] bg-[#0d0d0d] p-3 space-y-1.5">
                        <div className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                          Recent Matches
                        </div>
                        {card.recentMatches.length === 0 ? (
                          <div className="text-[11px] text-[#707070] py-2">No verified matches recorded yet.</div>
                        ) : (
                          <div className="space-y-1">
                            {card.recentMatches.map((m) => (
                              <div
                                key={m.matchId}
                                className="border border-[#1a1a1a] bg-[#070707] px-2.5 py-1.5 flex items-center justify-between text-[11px] tabular-nums"
                              >
                                <span className="truncate">
                                  <strong className="text-[#ededed]">
                                    {getGameMeta(m.gameId as GameId)?.title ?? m.gameId.toUpperCase()}
                                  </strong>
                                  <span className="text-[#707070] ml-2 uppercase">{m.mode.replace(/_/g, " ")}</span>
                                </span>
                                <span
                                  className={`font-bold shrink-0 ${
                                    m.outcome === "win"
                                      ? "text-[#4ade80]"
                                      : m.outcome === "draw"
                                        ? "text-[#f5c451]"
                                        : "text-[#a3a3a3]"
                                  }`}
                                >
                                  {m.outcome.toUpperCase()}
                                  {m.score !== null ? ` · ${m.score}` : ""}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()
              )}
            </section>
          ) : tab === "PASSPORT" && (
            <>
              {incomingRequestsCount > 0 && (
                <div className="border border-[#14532d] bg-[#052e16]/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#4ade80]">
                    {incomingRequestsCount} pending friend request{incomingRequestsCount > 1 ? "s" : ""} waiting for your approval
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setTab("FRIENDS");
                    }}
                    className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                  >
                    Review in Friends
                  </button>
                </div>
              )}
              {/* Auth Card */}
              <section className="border border-[#242424] bg-[#0d0d0d] p-4 space-y-3">
                {passport.signedIn && profile ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-[10px] tracking-wider text-[#4ade80] font-bold uppercase">
                          Google Connected
                        </div>
                        <div className="text-base font-bold text-[#f5c451] tracking-wide">
                          {prefs.signet} {formatFramedHandle(profile.handle, profile.equipped_frame)}
                        </div>
                        {profile.equipped_title && (
                          <div className="text-[10px] tracking-[0.16em] text-[#a3a3a3]">
                            TITLE: <span className="text-[#ededed]">{profile.equipped_title}</span>
                          </div>
                        )}
                        <div className="text-[11px] text-[#858585] tabular-nums">
                          {profile.public_code} · {passport.userEmail ?? "Cloud Synced"}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          sfx.click();
                          void signOutPassport();
                        }}
                        className="px-3 py-1.5 border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                      >
                        [ SIGN OUT ]
                      </button>
                    </div>

                    {/* Handle Editor */}
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        sfx.click();
                        setBusyKey("save-handle");
                        const res = await equipPassportLoadout({ handle: handleInput });
                        setBusyKey(null);
                        setNotice(
                          res.ok
                            ? { kind: "ok", text: "Passport handle updated." }
                            : { kind: "err", text: res.error ?? "Handle unavailable." },
                        );
                      }}
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1f1f1f]"
                    >
                      <input
                        type="text"
                        maxLength={18}
                        value={handleInput}
                        onChange={(e) => setDraftHandle(e.target.value)}
                        placeholder="INK-HANDLE"
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs font-bold text-[#f2f2f2] focus:outline-none focus:border-[#f5c451]"
                      />
                      <button
                        type="submit"
                        disabled={busyKey === "save-handle"}
                        className="px-3 py-1.5 border border-[#f5c451]/70 text-[#f5c451] hover:bg-[#f5c451]/15 font-bold cursor-pointer"
                      >
                        {busyKey === "save-handle" ? "[ SAVING... ]" : "[ SAVE HANDLE ]"}
                      </button>
                    </form>

                    {/* Cloud Telemetry Row */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">CLOUD WINS</div>
                        <div className="text-sm font-bold text-[#4ade80] tabular-nums">
                          {profile.total_wins} / {profile.total_played}
                        </div>
                      </div>
                      <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">DAILY STREAK</div>
                        <div className="text-sm font-bold text-[#f5c451] tabular-nums">
                          {profile.daily_streak}D (BEST {profile.best_daily_streak}D)
                        </div>
                      </div>
                      <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">EXTRA SHIELDS</div>
                        <div className="text-sm font-bold text-[#38bdf8] tabular-nums">
                          {passport.isFounder ? "∞" : `${profile.extra_shields} READY`}
                        </div>
                      </div>
                      <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">UNLOCKED ITEMS</div>
                        <div className="text-sm font-bold text-[#ededed] tabular-nums">
                          {passport.isFounder ? `ALL (${ownedSet.size})` : `${ownedSet.size} ITEMS`}
                        </div>
                      </div>
                    </div>

                    {passport.isFounder && (
                      <div className="border border-[#f5c451]/50 bg-[#141008] p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#f5c451]">
                            <UiIcon kind="crown" className="w-3.5 h-3.5" />
                            <span>Founder Access · kaizzcer@gmail.com</span>
                          </div>
                          <span className="text-[10px] text-[#a3a3a3] tabular-nums">
                            Earned Gems: {profile.gems_balance} ◈ · All + Future Items Unlocked
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleEquipStandard("Founder Full Crest", {
                                signet: FOUNDER_EXCLUSIVE.signet,
                                frame: FOUNDER_EXCLUSIVE.frame,
                                title: FOUNDER_EXCLUSIVE.title,
                              })
                            }
                            className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] active:scale-[0.97] cursor-pointer"
                          >
                            Equip Full Founder Crest (♔ ❖ FOUNDER ❖)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleEquipStandard("Founder Frame", { frame: FOUNDER_EXCLUSIVE.frame })
                            }
                            className={`px-2 py-1 text-[10px] border cursor-pointer ${
                              prefs.profileFrame === FOUNDER_EXCLUSIVE.frame
                                ? "border-[#4ade80] text-[#4ade80] font-bold"
                                : "border-[#2e2e2e] text-[#d4d4d4] hover:border-[#f5c451]"
                            }`}
                          >
                            {prefs.profileFrame === FOUNDER_EXCLUSIVE.frame ? "✓ Frame" : "❖ Frame"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleEquipStandard("Founder Title", { title: FOUNDER_EXCLUSIVE.title })
                            }
                            className={`px-2 py-1 text-[10px] border cursor-pointer ${
                              prefs.profileTitle === FOUNDER_EXCLUSIVE.title
                                ? "border-[#4ade80] text-[#4ade80] font-bold"
                                : "border-[#2e2e2e] text-[#d4d4d4] hover:border-[#f5c451]"
                            }`}
                          >
                            {prefs.profileTitle === FOUNDER_EXCLUSIVE.title ? "✓ FOUNDER Title" : "FOUNDER Title"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleEquipStandard("Founder Signet", { signet: FOUNDER_EXCLUSIVE.signet })
                            }
                            className={`px-2 py-1 text-[10px] border cursor-pointer ${
                              prefs.signet === FOUNDER_EXCLUSIVE.signet
                                ? "border-[#4ade80] text-[#4ade80] font-bold"
                                : "border-[#2e2e2e] text-[#d4d4d4] hover:border-[#f5c451]"
                            }`}
                          >
                            {prefs.signet === FOUNDER_EXCLUSIVE.signet ? "✓ ♔ Signet" : "♔ Signet"}
                          </button>
                        </div>
                      </div>
                    )}

                    {passport.recentMatches.length > 0 && (
                      <div className="pt-2 border-t border-[#1f1f1f] space-y-1">
                        <div className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                          Recent Matches
                        </div>
                        <div className="max-h-28 overflow-y-auto space-y-1">
                          {passport.recentMatches.slice(0, 6).map((m) => (
                            <div
                              key={m.matchId}
                              className="flex items-center justify-between text-[11px] bg-[#070707] border border-[#1a1a1a] px-2.5 py-1 tabular-nums"
                            >
                              <span className="text-[#d4d4d4] truncate">
                                {getGameMeta(m.gameId as GameId)?.title ?? m.gameId.toUpperCase()}{" "}
                                <span className="text-[#707070] uppercase">· {m.mode.replace(/_/g, " ")}</span>
                              </span>
                              <span
                                className={`font-bold shrink-0 ${
                                  m.outcome === "win"
                                    ? "text-[#4ade80]"
                                    : m.outcome === "draw"
                                      ? "text-[#f5c451]"
                                      : "text-[#a3a3a3]"
                                }`}
                              >
                                {m.outcome.toUpperCase()}
                                {m.score !== null ? ` (${m.score})` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {passport.ledger.length > 0 && (
                      <div className="pt-2 border-t border-[#1f1f1f] space-y-1">
                        <div className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                          Recent Gems
                        </div>
                        <div className="max-h-28 overflow-y-auto space-y-1">
                          {passport.ledger.slice(0, 6).map((row) => (
                            <div
                              key={row.id}
                              className="flex items-center justify-between text-[11px] bg-[#070707] border border-[#1a1a1a] px-2.5 py-1 tabular-nums"
                            >
                              <span className="text-[#a3a3a3] uppercase">{row.reason.replace(/_/g, " ")}</span>
                              <span className={row.delta >= 0 ? "text-[#4ade80] font-bold" : "text-[#f5c451] font-bold"}>
                                {row.delta >= 0 ? `+${row.delta}` : row.delta} ◈ (BAL {row.balance_after})
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] tracking-wider text-[#f5c451] font-bold uppercase">
                          Guest Mode
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] mt-1">
                          Play all 59 games right away. Sign in with Google to save progress, earn Gems, and climb global leaderboards.
                        </p>
                      </div>
                    </div>

                    {isDesktop ? (
                      <div className="border border-[#854d0e]/60 bg-[#422006]/25 p-2.5 text-[11px] text-[#fde68a]">
                        Desktop standalone detected: Sign in on{" "}
                        <span className="font-bold text-[#f5c451]">playinkwell.vercel.app</span> to sync cloud progress. Direct Desktop OAuth bridge lands next.
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyKey === "google-login" || !passport.configured}
                          onClick={handleGoogleSignIn}
                          className="px-4 py-2 min-h-[38px] text-xs font-bold border border-[#f5c451] bg-[#f5c451]/14 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] transition-colors cursor-pointer active:scale-[0.98]"
                        >
                          {busyKey === "google-login" ? "Connecting to Google..." : "Continue with Google"}
                        </button>
                        {!passport.configured && (
                          <span className="text-[10px] text-[#858585]">
                            (Supabase env keys required for Cloud Auth)
                          </span>
                        )}
                      </div>
                    )}

                    {passport.signedIn && !passport.schemaReady && (
                      <div className="border border-[#7f1d1d] bg-[#450a0a]/30 p-2.5 text-[11px] text-[#fda4af] flex items-center justify-between gap-2">
                        <span>Signed in as {passport.userEmail}, waiting for DB migration in Supabase.</span>
                        <button
                          type="button"
                          onClick={() => void refreshCloudPassport()}
                          className="px-2 py-1 border border-[#fda4af] cursor-pointer"
                        >
                          [ RETRY ]
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#1f1f1f]">
                      <div className="bg-[#070707] border border-[#1a1a1a] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">LOCAL STREAK</div>
                        <div className="text-xs font-bold text-[#f5c451] tabular-nums">
                          {dailyStreak.displayStreak}D
                        </div>
                      </div>
                      <div className="bg-[#070707] border border-[#1a1a1a] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">BADGES</div>
                        <div className="text-xs font-bold text-[#4ade80] tabular-nums">
                          {badges.filter((b) => b.unlocked).length}/{badges.length}
                        </div>
                      </div>
                      <div className="bg-[#070707] border border-[#1a1a1a] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">ACTIVE FELT</div>
                        <div className="text-xs font-bold text-[#ededed] uppercase truncate">
                          {prefs.feltTheme.replace(/_/g, " ")}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Free Themes & Audio */}
              <section className="border border-[#242424] bg-[#0d0d0d] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#ededed] font-bold">
                      Free Themes &amp; Audio
                    </div>
                    <p className="text-[11px] text-[#858585]">
                      Instant preview across all 59 games.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleEquipStandard(
                        "Standard Defaults",
                        {
                          felt: "obsidian",
                          fx: "default",
                          frame: "default",
                          soundPack: "standard",
                          signet: "◈",
                          title: null,
                        },
                        "standard",
                      )
                    }
                    className="px-2.5 py-1 text-[10px] font-bold border border-[#2e2e2e] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] active:scale-[0.97] cursor-pointer"
                  >
                    Reset Defaults
                  </button>
                </div>

                {/* Live Mini Stage Preview */}
                <div
                  className="border p-3 flex flex-wrap items-center justify-between gap-2 transition-colors"
                  style={{
                    backgroundColor: previewStage.backgroundColor,
                    backgroundImage: previewStage.backgroundImage,
                    backgroundSize: "100% 100%, 20px 20px, 20px 20px",
                    borderColor: previewStage.borderTint ?? "#2e2e2e",
                  }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[10px] text-[#a3a3a3]">
                      Table: {previewStage.label}
                    </div>
                    <div className="text-xs font-bold text-[#f5c451] truncate">
                      {previewSignet} {formatFramedHandle(activeHandle, previewFrame)}
                      {previewTitle ? (
                        <span className="ml-2 text-[10px] text-[#d4d4d4] font-normal">
                          · {previewTitle}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span className="px-2 py-0.5 border border-[#2e2e2e] bg-[#070707]/85 text-[#ededed]">
                      ♪ {previewSound.replace(/_/g, " ")}
                    </span>
                    <button
                      type="button"
                      onClick={() => sfx.previewPack(previewSound)}
                      className="px-2 py-0.5 border border-[#f5c451]/60 bg-[#070707]/85 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] active:scale-[0.97] cursor-pointer font-bold"
                    >
                      ▶ Test Sound
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] text-[#858585] font-bold tracking-wider">FREE TABLE FELTS</div>
                  <div className="flex flex-wrap gap-1.5">
                    {FREE_FELT_THEMES.map((ft) => {
                      const active = prefs.feltTheme === ft.id;
                      return (
                        <button
                          key={ft.id}
                          type="button"
                          onClick={() => void handleEquipStandard(ft.label, { felt: ft.id })}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] border active:scale-[0.97] transition-all cursor-pointer ${
                            active
                              ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold"
                              : "border-[#2a2a2a] text-[#a3a3a3] hover:text-[#ededed] hover:border-[#404040]"
                          }`}
                        >
                          <span
                            className="inline-block w-2 h-2 border border-white/20"
                            style={{ backgroundColor: ft.accent }}
                          />
                          <span>{active ? `✓ ${ft.label}` : ft.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] text-[#858585] font-bold tracking-wider">FREE AUDIO PROFILE</div>
                  <div className="flex flex-wrap gap-1.5">
                    {FREE_SOUND_PACKS.map((sp) => {
                      const active = prefs.soundPack === sp.id;
                      return (
                        <button
                          key={sp.id}
                          type="button"
                          onClick={() =>
                            void handleEquipStandard(sp.label, { soundPack: sp.id }, sp.id)
                          }
                          className={`px-2.5 py-1.5 text-[10px] border active:scale-[0.97] transition-all cursor-pointer ${
                            active
                              ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold"
                              : "border-[#2a2a2a] text-[#a3a3a3] hover:text-[#ededed]"
                          }`}
                        >
                          {active ? `✓ ♪ ${sp.label}` : `♪ ${sp.label}`}
                        </button>
                      );
                    })}
                    {(prefs.fxSkin !== "default" ||
                      prefs.profileFrame !== "default" ||
                      prefs.profileTitle !== null) && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleEquipStandard("Default Frame & FX", {
                            fx: "default",
                            frame: "default",
                            title: null,
                          })
                        }
                        className="px-2.5 py-1.5 text-[10px] border border-[#2a2a2a] text-[#a3a3a3] hover:text-[#ededed] active:scale-[0.97] cursor-pointer"
                      >
                        [ CLEAR FRAME / FX ]
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}

          {!playerCardState && tab === "BOUNTIES" && (
            <section className="space-y-3">
              {readySeasonCount > 0 && (
                <div className="border border-[#14532d] bg-[#052e16]/35 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#4ade80] font-bold">
                    {readySeasonCount} Season Pass reward{readySeasonCount > 1 ? "s" : ""} ready to claim!
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setTab("SEASON");
                    }}
                    className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                  >
                    Open Season
                  </button>
                </div>
              )}
              <div className="flex items-center justify-between border border-[#1f1f1f] bg-[#0d0d0d] px-3.5 py-2.5">
                <div>
                  <div className="text-xs text-[#f5c451] font-bold">
                    Weekly Quests · {passport.weekKey || "Active Week"}
                  </div>
                  <p className="text-[11px] text-[#858585]">
                    Play any game to fill weekly goals. Resets every Monday.
                  </p>
                </div>
              </div>

              {WEEKLY_BOUNTIES.map((b) => {
                const progress = Math.min(b.target, passport.bountyProgress[b.id] ?? 0);
                const claimed = claimedSet.has(b.id);
                const ready = !claimed && progress >= b.target;
                const pctWidth = Math.round((progress / b.target) * 100);
                return (
                  <div
                    key={b.id}
                    className="border border-[#242424] bg-[#0d0d0d] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1.5 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#f2f2f2]">{b.title}</span>
                        <span className="text-[10px] px-1.5 py-0.5 border border-[#854d0e] text-[#f5c451] font-bold tabular-nums">
                          +{b.gemReward} ◈
                        </span>
                      </div>
                      <p className="text-[11px] text-[#858585]">{b.description}</p>
                      <div className="w-full h-1.5 bg-[#161616] border border-[#242424] overflow-hidden">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${pctWidth}%`,
                            backgroundColor: claimed ? "#4ade80" : "#f5c451",
                          }}
                        />
                      </div>
                      <div className="text-[10px] text-[#a3a3a3] tabular-nums">
                        PROGRESS: {progress} / {b.target}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={claimed || !ready || busyKey === b.id}
                      onClick={() => void handleClaimBounty(b.id)}
                      className={`px-3 py-2 text-[11px] font-bold border shrink-0 cursor-pointer ${
                        claimed
                          ? "border-[#14532d] text-[#4ade80] bg-[#052e16]/30 cursor-default"
                          : ready
                            ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707]"
                            : "border-[#242424] text-[#707070] cursor-not-allowed"
                      }`}
                    >
                      {claimed
                        ? "[ ✓ CLAIMED ]"
                        : busyKey === b.id
                          ? "[ CLAIMING... ]"
                          : ready
                            ? `[ CLAIM +${b.gemReward} ◈ ]`
                            : "[ IN PROGRESS ]"}
                    </button>
                  </div>
                );
              })}
            </section>
          )}

          {!playerCardState && tab === "SHOP" && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "ALL", label: "All" },
                      { id: "AUDIO", label: "Audio" },
                      { id: "FELTS", label: "Tables" },
                      { id: "FX_FRAMES", label: "FX & Frames" },
                      { id: "SETS", label: `Sets (${collectorSets.filter((s) => s.complete).length}/${collectorSets.length})` },
                      { id: "PACKS", label: "Gem Packs" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setShopFilter(f.id);
                      }}
                      className={`px-2.5 py-1 text-[11px] border active:scale-[0.97] cursor-pointer ${
                        shopFilter === f.id
                          ? "border-[#f5c451] bg-[#f5c451]/12 text-[#f5c451] font-bold"
                          : "border-[#242424] text-[#858585] hover:text-[#ededed]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => sfx.previewPack(previewSound)}
                  className="px-2 py-1 text-[10px] font-bold border border-[#2e2e2e] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
                >
                  ▶ Test {previewSound.replace(/_/g, " ")}
                </button>
              </div>

              {/* Compact Live Preview Strip (Shown cleanly when previewing or subtle status) */}
              {previewItem && (
                <div
                  className="border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors"
                  style={{
                    backgroundColor: previewStage.backgroundColor,
                    backgroundImage: previewStage.backgroundImage,
                    backgroundSize: "100% 100%, 20px 20px, 20px 20px",
                    borderColor: previewStage.borderTint ?? "#2e2e2e",
                  }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[10px] text-[#a3a3a3]">
                      Previewing {previewItem.title}
                    </div>
                    <div className="text-xs font-bold text-[#f5c451] truncate">
                      {previewSignet} {formatFramedHandle(activeHandle, previewFrame)}
                      {previewTitle ? (
                        <span className="ml-2 text-[10px] text-[#d4d4d4] font-normal">
                          · {previewTitle}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setPreviewItem(null);
                    }}
                    className="px-2 py-1 text-[10px] border border-[#2e2e2e] bg-[#070707]/85 text-[#a3a3a3] hover:text-white cursor-pointer"
                  >
                    Clear Preview
                  </button>
                </div>
              )}

              {shopFilter === "SETS" && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {collectorSets.map((setDef) => (
                    <div
                      key={setDef.id}
                      className="border border-[#242424] bg-[#0b0b0b] p-3 space-y-2"
                      style={setDef.complete ? { borderColor: `${setDef.accent}99` } : undefined}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold truncate" style={{ color: setDef.accent }}>
                          {setDef.title}
                        </span>
                        <span className="text-[10px] font-bold tabular-nums text-[#ededed] shrink-0">
                          {setDef.ownedCount}/{setDef.total}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#858585] leading-snug">{setDef.subtitle}</p>
                      <div className="w-full h-1 bg-[#161616] overflow-hidden">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${Math.round((setDef.ownedCount / setDef.total) * 100)}%`,
                            backgroundColor: setDef.complete ? "#4ade80" : setDef.accent,
                          }}
                        />
                      </div>
                      <div className="text-[10px] font-bold text-[#a3a3a3]">
                        {setDef.complete ? `✓ ${setDef.rewardBadge}` : `Unlocks: ${setDef.rewardBadge}`}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {shopFilter !== "PACKS" && shopFilter !== "SETS" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filteredCosmetics.map((item) => {
                    const owned = item.category !== "utility" && ownedSet.has(item.sku);
                    const equipped = owned && isEquipped(item);
                    const isPreviewing = previewItem?.sku === item.sku;
                    const deficit =
                      passport.isFounder || !profile || item.gemPrice === null
                        ? 0
                        : Math.max(0, item.gemPrice - profile.gems_balance);
                    const canAfford = Boolean(
                      passport.isFounder ||
                        (profile && item.gemPrice !== null && profile.gems_balance >= item.gemPrice),
                    );
                    const previewable =
                      item.category === "felt" ||
                      item.category === "frame" ||
                      item.category === "signet" ||
                      item.category === "title" ||
                      item.category === "sound";
                    return (
                      <div
                        key={item.sku}
                        className={`border bg-[#0d0d0d] p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                          equipped
                            ? "border-[#14532d] bg-[#052e16]/15"
                            : isPreviewing
                              ? "border-[#f5c451]"
                              : "border-[#242424] hover:border-[#3c3c3c]"
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#f2f2f2] flex items-center gap-1.5 min-w-0">
                              <span
                                className="inline-block w-2.5 h-2.5 shrink-0"
                                style={{ backgroundColor: item.previewSwatch }}
                              />
                              <span className="truncate">{item.title}</span>
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] text-[#858585] uppercase shrink-0">
                              {item.category}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#858585] leading-relaxed">{item.description}</p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[#181818]">
                          <span className="text-[11px] font-bold text-[#f5c451] tabular-nums">
                            {passport.isFounder && item.category === "utility"
                              ? "∞ UNLIMITED"
                              : owned
                                ? item.category === "utility"
                                  ? `${item.gemPrice} ◈ EACH`
                                  : "OWNED"
                                : passport.isFounder
                                  ? "UNLOCKED"
                                  : `◈ ${item.gemPrice} GEMS`}
                          </span>

                          <div className="flex items-center gap-1">
                            {item.category === "sound" && item.cosmeticKey && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPreviewItem(item);
                                  sfx.previewPack(item.cosmeticKey as SoundPackId);
                                }}
                                className="px-2 py-1 text-[10px] font-bold border border-[#2e2e2e] text-[#38bdf8] hover:border-[#38bdf8] active:scale-[0.97] cursor-pointer"
                              >
                                ▶ Hear
                              </button>
                            )}
                            {previewable && item.category !== "sound" && (
                              <button
                                type="button"
                                onClick={() => {
                                  sfx.click();
                                  setPreviewItem(isPreviewing ? null : item);
                                }}
                                className={`px-2 py-1 text-[10px] border active:scale-[0.97] cursor-pointer ${
                                  isPreviewing
                                    ? "border-[#f5c451] text-[#f5c451] font-bold"
                                    : "border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed]"
                                }`}
                              >
                                {isPreviewing ? "Viewing" : "Preview"}
                              </button>
                            )}

                            {owned && item.category !== "utility" ? (
                              <button
                                type="button"
                                disabled={equipped || busyKey === `equip:${item.sku}`}
                                onClick={() => void handleEquipItem(item)}
                                className={`px-2.5 py-1 text-[10px] font-bold border active:scale-[0.97] cursor-pointer ${
                                  equipped
                                    ? "border-[#14532d] bg-[#052e16]/40 text-[#4ade80] cursor-default"
                                    : "border-[#f5c451]/70 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707]"
                                }`}
                              >
                                {equipped ? "✓ Equipped" : "Equip"}
                              </button>
                            ) : passport.signedIn && !canAfford && deficit > 0 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  sfx.click();
                                  if (onLaunchDaily) {
                                    onLaunchDaily();
                                  } else {
                                    setTab("BOUNTIES");
                                  }
                                }}
                                title="Short on Gems — play Daily (+35 ◈)"
                                className="px-2 py-1 text-[10px] font-bold border border-[#854d0e] bg-[#422006]/25 text-[#fde68a] hover:border-[#f5c451] hover:text-[#f5c451] active:scale-[0.97] cursor-pointer"
                              >
                                {onLaunchDaily ? `Need +${deficit} ◈ · Play Daily` : `Need +${deficit} ◈`}
                              </button>
                            ) : passport.isFounder && item.sku === "utility_streak_shield" ? (
                              <span className="px-2.5 py-1 text-[10px] font-bold border border-[#14532d] bg-[#052e16]/40 text-[#4ade80]">
                                ✓ ∞ Active
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busyKey === item.sku}
                                onClick={() => void handleBuyItem(item)}
                                className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451] bg-[#f5c451]/12 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] active:scale-[0.97] cursor-pointer"
                              >
                                {busyKey === item.sku
                                  ? "Buying..."
                                  : item.category === "utility" && profile && profile.extra_shields > 0
                                    ? `Buy +1 (${profile.extra_shields})`
                                    : `Buy ${item.gemPrice} ◈`}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {(shopFilter === "PACKS" || shopFilter === "ALL") && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-[#858585] font-bold">
                    <span>Gem Packs</span>
                    <span className="text-[10px] text-[#707070]">Opening soon</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {packItems.map((pack) => (
                      <div
                        key={pack.sku}
                        aria-disabled="true"
                        className="border border-[#1f1f1f] bg-[#080808] p-3 flex flex-col justify-between gap-2.5 opacity-60 select-none"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-[#a3a3a3] text-[11px]">{pack.title}</span>
                          </div>
                          <p className="text-[10px] text-[#707070]">{pack.description}</p>
                        </div>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          className="w-full py-1.5 text-[10px] font-bold border border-[#242424] bg-[#121212] text-[#737373] cursor-not-allowed"
                        >
                          Coming Soon · ${((pack.fiatUsdCents ?? 0) / 100).toFixed(2)}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {!playerCardState && tab === "SEASON" && (
            <section className="space-y-3">
              <div className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#f5c451] font-bold">
                    Season Pass · {passport.monthKey || "Active Month"}
                  </span>
                  <span className="text-xs font-bold text-[#4ade80] tabular-nums">
                    Tier {passport.seasonTier}/{SEASON_MAX_TIER} · {passport.seasonXp} XP
                  </span>
                </div>
                <p className="text-[11px] text-[#858585]">
                  Earn XP automatically from every match (+120 Win · +45 Play · +80 Daily).
                </p>
                <div className="w-full h-2 bg-[#161616] border border-[#242424] overflow-hidden">
                  <div
                    className="h-full bg-[#f5c451] transition-all duration-300"
                    style={{
                      width: `${Math.min(100, Math.round((passport.seasonXp / (SEASON_MAX_TIER * SEASON_XP_PER_TIER)) * 100))}%`,
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                {SEASON_MILESTONES.map((m) => {
                  const claimed = passport.claimedSeasonTiers.includes(m.id);
                  const unlocked = passport.seasonXp >= m.xpRequired;
                  return (
                    <div
                      key={m.id}
                      className="border border-[#242424] bg-[#0d0d0d] p-3 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-[#f2f2f2] flex items-center gap-2">
                          <span>{m.title}</span>
                          <span className="text-[10px] px-1.5 py-0.5 border border-[#854d0e] text-[#f5c451] tabular-nums">
                            +{m.gemReward} ◈
                          </span>
                        </div>
                        <div className="text-[10px] text-[#858585] tabular-nums">
                          {m.xpRequired} XP needed · {passport.seasonXp} XP earned
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={claimed || !unlocked || busyKey === m.id}
                        onClick={async () => {
                          sfx.click();
                          if (!passport.signedIn) {
                            setNotice({ kind: "err", text: "Sign in with Google to claim Season rewards." });
                            setTab("PASSPORT");
                            return;
                          }
                          setBusyKey(m.id);
                          const res = await claimSeasonMilestone(m.id);
                          setBusyKey(null);
                          setNotice(
                            res.ok
                              ? { kind: "ok", text: `Claimed +${res.gemsAwarded ?? m.gemReward} ◈ Season reward!` }
                              : { kind: "err", text: res.error ?? "Season claim failed." },
                          );
                        }}
                        className={`px-3 py-1.5 text-[10px] font-bold border shrink-0 cursor-pointer ${
                          claimed
                            ? "border-[#14532d] text-[#4ade80] bg-[#052e16]/30 cursor-default"
                            : unlocked
                              ? "border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707]"
                              : "border-[#242424] text-[#707070] cursor-not-allowed"
                        }`}
                      >
                        {claimed ? "✓ Claimed" : unlocked ? `Claim +${m.gemReward} ◈` : "Locked"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {!playerCardState && tab === "FRIENDS" && (
            <section className="space-y-3">
              <div className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs text-[#f5c451] font-bold">
                      Friends
                    </div>
                    <p className="text-[11px] text-[#858585]">
                      Send mutual friend requests by #INK code or handle. Both players appear once accepted.
                    </p>
                  </div>
                  {profile && (
                    <button
                      type="button"
                      onClick={async () => {
                        sfx.click();
                        if (await copyTextWithFallback(profile.public_code)) {
                          setNotice({ kind: "ok", text: `Copied tag ${profile.public_code}.` });
                        }
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451]/60 text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer tabular-nums"
                    >
                      {profile.public_code} · Copy
                    </button>
                  )}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    sfx.click();
                    if (!passport.signedIn) {
                      setNotice({ kind: "err", text: "Sign in with Google to add friends." });
                      setTab("PASSPORT");
                      return;
                    }
                    setBusyKey("add-friend");
                    const res = await addFriendByCode(friendCodeInput);
                    setBusyKey(null);
                    if (res.ok) {
                      setFriendCodeInput("");
                      const targetLabel = res.handle ? `@${res.handle}` : "player";
                      if (res.status === "accepted") {
                        setNotice({ kind: "ok", text: `You and ${targetLabel} are now mutual friends!` });
                      } else if (res.status === "already_friends") {
                        setNotice({ kind: "ok", text: `Already mutual friends with ${targetLabel}.` });
                      } else if (res.status === "already_pending") {
                        setNotice({ kind: "ok", text: `Friend request already sent to ${targetLabel}.` });
                      } else {
                        setNotice({
                          kind: "ok",
                          text: `Friend request sent to ${targetLabel} — waiting for approval.`,
                        });
                      }
                    } else {
                      setNotice({ kind: "err", text: res.error ?? "Player not found." });
                    }
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    maxLength={24}
                    value={friendCodeInput}
                    onChange={(e) => setFriendCodeInput(e.target.value.toUpperCase())}
                    placeholder="Enter #INK code or handle"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs font-bold text-[#f2f2f2] uppercase focus:outline-none focus:border-[#f5c451]"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === "add-friend"}
                    className="px-3 py-1.5 text-[11px] font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer"
                  >
                    {busyKey === "add-friend" ? "Sending..." : "+ Send Request"}
                  </button>
                </form>
              </div>

              {passport.incomingChallenges.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] tracking-wider text-[#f5c451] font-bold uppercase">
                    Incoming Duel Invites ({passport.incomingChallenges.length})
                  </div>
                  {passport.incomingChallenges.map((ch) => {
                    const gTitle = getGameMeta(ch.gameId)?.title ?? ch.gameId.toUpperCase();
                    return (
                      <div
                        key={ch.challengeId}
                        className="border border-[#f5c451] bg-[#141008] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-bold text-[#f2f2f2] flex flex-wrap items-center gap-1.5">
                            <UiIcon kind="duel" className="w-3 h-3 text-[#f5c451]" />
                            <span>@{ch.handle} invited you to {gTitle}</span>
                            <span className="text-[10px] px-1.5 py-0.5 border border-[#854d0e] text-[#fde047]">
                              {ch.roomCode}
                            </span>
                          </div>
                          <div className="text-[10px] text-[#a3a3a3]">
                            {ch.eloRating} ELO · Online 1v1 Room Ready
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyKey === `chal:${ch.challengeId}`}
                            onClick={async () => {
                              sfx.click();
                              setBusyKey(`chal:${ch.challengeId}`);
                              const res = await respondFriendChallenge(ch.challengeId, true);
                              setBusyKey(null);
                              if (res.ok && res.roomCode && onJoinChallengeRoom) {
                                onJoinChallengeRoom(res.roomCode, ch.gameId);
                              } else if (!res.ok) {
                                setNotice({ kind: "err", text: res.error ?? "Challenge expired." });
                              }
                            }}
                            className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                          >
                            Accept &amp; Join
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `chal:${ch.challengeId}`}
                            onClick={async () => {
                              sfx.click();
                              setBusyKey(`chal:${ch.challengeId}`);
                              await respondFriendChallenge(ch.challengeId, false);
                              setBusyKey(null);
                            }}
                            className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] cursor-pointer"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {passport.incomingFriendRequests.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] tracking-wider text-[#4ade80] font-bold uppercase">
                    Incoming Requests ({passport.incomingFriendRequests.length})
                  </div>
                  {passport.incomingFriendRequests.map((reqItem) => (
                    <div
                      key={reqItem.friendId}
                      className="border border-[#14532d] bg-[#052e16]/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-[#f2f2f2] flex flex-wrap items-center gap-1.5">
                          <span>{reqItem.signet} {formatFramedHandle(reqItem.handle, reqItem.equippedFrame)}</span>
                          {reqItem.isFounder && (
                            <span className="text-[9px] px-1.5 py-0.5 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold">
                              FOUNDER
                            </span>
                          )}
                          <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] bg-[#070707] text-[#858585] font-normal">
                            {reqItem.publicCode}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#858585]">
                          {reqItem.eloRating} ELO · {reqItem.totalWins ?? reqItem.rankedWins} wins · {reqItem.dailyStreak}d streak · ◈{" "}
                          {formatGemDisplay(reqItem.gemsBalance ?? 0, Boolean(reqItem.isFounder))}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyKey === `req:${reqItem.friendId}`}
                          onClick={async () => {
                            sfx.click();
                            setBusyKey(`req:${reqItem.friendId}`);
                            const res = await respondFriendRequest(reqItem.friendId, true);
                            setBusyKey(null);
                            setNotice(
                              res.ok
                                ? { kind: "ok", text: `Accepted @${reqItem.handle} as a mutual friend.` }
                                : { kind: "err", text: res.error ?? "Could not accept request." },
                            );
                          }}
                          className="px-2.5 py-1 text-[10px] font-bold border border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707] cursor-pointer"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `req:${reqItem.friendId}`}
                          onClick={async () => {
                            sfx.click();
                            setBusyKey(`req:${reqItem.friendId}`);
                            const res = await respondFriendRequest(reqItem.friendId, false);
                            setBusyKey(null);
                            setNotice(
                              res.ok
                                ? { kind: "ok", text: `Declined request from @${reqItem.handle}.` }
                                : { kind: "err", text: res.error ?? "Could not decline request." },
                            );
                          }}
                          className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {passport.friends.length === 0 ? (
                <div className="border border-[#1a1a1a] bg-[#080808] py-7 text-center text-[11px] text-[#707070]">
                  No mutual friends yet. Share {profile?.public_code ?? "your #INK code"} above.
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                      Mutual Friends ({passport.friends.length})
                    </span>
                    <div className="inline-flex items-center gap-1.5 text-[10px]">
                      <span className="text-[#707070]">Duel Game:</span>
                      <select
                        aria-label="Challenge game"
                        value={challengeGameId}
                        onChange={(e) => setChallengeGameId(e.target.value as GameId)}
                        className="px-2 py-0.5 bg-[#070707] border border-[#2e2e2e] text-[#f5c451] font-bold focus:outline-none cursor-pointer"
                      >
                        {REMOTE_DUEL_GAMES.map((gid) => (
                          <option key={gid} value={gid}>
                            {getGameMeta(gid)?.title ?? gid.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {passport.friends.map((fr) => (
                    <div
                      key={fr.friendId}
                      className={`border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums ${
                        fr.isFounder
                          ? "border-[#f5c451]/50 bg-[#141008]"
                          : "border-[#242424] bg-[#0d0d0d]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void openPlayerCard(fr.publicCode)}
                        className="space-y-0.5 min-w-0 text-left cursor-pointer group"
                      >
                        <div className="font-bold text-[#f2f2f2] flex flex-wrap items-center gap-1.5">
                          <span className={`group-hover:underline ${fr.isFounder ? "text-[#f5c451]" : ""}`}>
                            {fr.signet} {formatFramedHandle(fr.handle, fr.equippedFrame)}
                          </span>
                          {fr.isFounder && (
                            <span className="text-[9px] px-1.5 py-0.5 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold inline-flex items-center gap-1">
                              <UiIcon kind="crown" className="w-2.5 h-2.5" />
                              <span>FOUNDER</span>
                            </span>
                          )}
                          <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] bg-[#070707] text-[#858585] font-normal">
                            {fr.publicCode}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#858585]">
                          {fr.eloRating} ELO · {fr.totalWins ?? fr.rankedWins} wins · {fr.dailyStreak}d streak · ◈{" "}
                          <span className={fr.isFounder ? "text-[#f5c451] font-bold" : undefined}>
                            {formatGemDisplay(fr.gemsBalance ?? 0, Boolean(fr.isFounder))}
                          </span>
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void openPlayerCard(fr.publicCode)}
                          className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] hover:border-[#525252] cursor-pointer"
                        >
                          Card
                        </button>
                        {onChallengeFriend && (
                          <button
                            type="button"
                            disabled={busyKey === `challenge:${fr.friendId}`}
                            onClick={() => void triggerChallenge(fr, challengeGameId)}
                            className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451]/70 bg-[#f5c451]/10 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer inline-flex items-center gap-1"
                          >
                            <UiIcon kind="duel" className="w-3 h-3" />
                            <span>{busyKey === `challenge:${fr.friendId}` ? "Hosting..." : "Challenge"}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            sfx.click();
                            await removeFriend(fr.friendId);
                          }}
                          className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {passport.outgoingChallenges.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] tracking-wider text-[#f5c451] font-bold uppercase">
                    Sent Duel Invites ({passport.outgoingChallenges.length})
                  </div>
                  {passport.outgoingChallenges.map((oc) => (
                    <div
                      key={oc.challengeId}
                      className="border border-[#242424] bg-[#090909] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums"
                    >
                      <span className="text-[#d4d4d4]">
                        @{oc.handle} · {getGameMeta(oc.gameId)?.title ?? oc.gameId} · Room {oc.roomCode}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          sfx.click();
                          await respondFriendChallenge(oc.challengeId, false);
                        }}
                        className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] cursor-pointer"
                      >
                        Cancel Invite
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {passport.outgoingFriendRequests.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[10px] tracking-wider text-[#858585] font-bold uppercase">
                    Sent · Waiting Approval ({passport.outgoingFriendRequests.length})
                  </div>
                  {passport.outgoingFriendRequests.map((out) => (
                    <div
                      key={out.friendId}
                      className="border border-[#242424] bg-[#090909] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-[#d4d4d4] flex flex-wrap items-center gap-1.5">
                          <span>{out.signet} {formatFramedHandle(out.handle, out.equippedFrame)}</span>
                          {out.isFounder && (
                            <span className="text-[9px] px-1.5 py-0.5 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold">
                              FOUNDER
                            </span>
                          )}
                          <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] bg-[#070707] text-[#858585] font-normal">
                            {out.publicCode}
                          </span>
                        </div>
                        <div className="text-[10px] text-[#707070]">
                          Waiting for approval · {out.eloRating} ELO
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          sfx.click();
                          await removeFriend(out.friendId);
                        }}
                        className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {!playerCardState && tab === "LEADERBOARD" && (
            <section className="space-y-4">
              <div className="flex items-center justify-between border border-[#1f1f1f] bg-[#0d0d0d] px-3.5 py-2.5">
                <div>
                  <div className="text-xs text-[#f5c451] font-bold">
                    Global Leaderboards
                  </div>
                  <p className="text-[11px] text-[#858585]">
                    Daily high scores and ranked online ELO standings.
                  </p>
                </div>
                <UiIcon kind="trophy" className="w-4 h-4 text-[#f5c451]" />
              </div>

              {lbLoading ? (
                <div className="py-10 text-center text-[#858585]">
                  Loading standings...
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="border border-[#242424] bg-[#0d0d0d] p-3 space-y-2">
                    <div className="text-[10px] tracking-[0.16em] text-[#f5c451] font-bold">
                      TODAY&apos;S DAILY TOP ({lbData?.dateKey ?? getUtcDateKey()})
                    </div>
                    {(lbData?.dailyTop?.length ?? 0) === 0 ? (
                      <p className="text-[11px] text-[#707070] py-4 text-center">
                        No verified Daily runs recorded yet today. Claim #1!
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {lbData!.dailyTop.slice(0, 12).map((row, idx) => (
                          <button
                            type="button"
                            key={`${row.game_id}-${row.handle}-${idx}`}
                            onClick={() => void openPlayerCard(row.handle)}
                            className="w-full text-left flex items-center justify-between text-[11px] border border-[#1a1a1a] bg-[#070707] hover:border-[#3c3c3c] px-2.5 py-1.5 tabular-nums cursor-pointer"
                          >
                            <span className="truncate">
                              <strong className="text-[#f5c451] mr-1.5">#{idx + 1}</strong>
                              {row.signet} {formatFramedHandle(row.handle, row.frame)}
                            </span>
                            <span className="text-[#4ade80] font-bold shrink-0">{row.best_score} PTS</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border border-[#242424] bg-[#0d0d0d] p-3 space-y-2">
                    <div className="text-[10px] tracking-[0.16em] text-[#38bdf8] font-bold">
                      RANKED ELO LEADERS
                    </div>
                    {(lbData?.eloTop?.length ?? 0) === 0 ? (
                      <p className="text-[11px] text-[#707070] py-4 text-center">
                        Play verified matches with Google Passport to enter global rankings.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {lbData!.eloTop.slice(0, 12).map((row, idx) => (
                          <button
                            type="button"
                            key={`${row.public_code}-${idx}`}
                            onClick={() => void openPlayerCard(row.public_code)}
                            className="w-full text-left flex items-center justify-between text-[11px] border border-[#1a1a1a] bg-[#070707] hover:border-[#3c3c3c] px-2.5 py-1.5 tabular-nums cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                              <strong className="text-[#38bdf8]">#{idx + 1}</strong>
                              <span className="truncate">{row.signet} {formatFramedHandle(row.handle, row.equipped_frame)}</span>
                              {row.is_founder && (
                                <span className="text-[9px] px-1 border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] font-bold shrink-0">
                                  FOUNDER
                                </span>
                              )}
                            </span>
                            <span className="text-[#f5c451] font-bold shrink-0">{row.elo_rating} ELO</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
