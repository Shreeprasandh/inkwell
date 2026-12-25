"use client";

import { useEffect, useState } from "react";
import {
  formatFramedHandle,
  FREE_FELT_THEMES,
  getEloTierLabel,
  SEASON_MAX_TIER,
  SEASON_MILESTONES,
  SEASON_XP_PER_TIER,
  SHOP_CATALOG,
  WEEKLY_BOUNTIES,
  type ExtendedFeltTheme,
  type FxSkinId,
  type ProfileFrameId,
  type ShopCatalogItem,
} from "@/lib/economy/catalog";
import {
  addFriendByCode,
  claimSeasonMilestone,
  claimWeeklyBounty,
  equipPassportLoadout,
  fetchGlobalLeaderboards,
  purchaseShopItem,
  refreshCloudPassport,
  removeFriend,
  signInWithGoogle,
  signOutPassport,
  useCloudPassport,
  type LeaderboardData,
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
  onClose: () => void;
}

export function PassportModal({ initialTab = "PASSPORT", onClose }: PassportModalProps) {
  const passport = useCloudPassport();
  const prefs = useInkwellPrefs();
  const localStats = useGameStats();
  const dailyStats = useDailyStats();
  const badges = computeEarnedBadges(localStats, dailyStats);
  const dailyStreak = getDailyStreakState(dailyStats, getUtcDateKey());

  const [tab, setTab] = useState<PassportTab>(initialTab);
  const [shopFilter, setShopFilter] = useState<"ALL" | "COSMETICS" | "PACKS">("ALL");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [draftHandle, setDraftHandle] = useState<string | null>(null);
  const [friendCodeInput, setFriendCodeInput] = useState("");
  const [lbData, setLbData] = useState<LeaderboardData | null>(null);

  const isDesktop = typeof window !== "undefined" && isDesktopApp();
  const ownedSet = new Set(passport.inventory);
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
    return false;
  };

  const handleEquipItem = async (item: ShopCatalogItem) => {
    sfx.click();
    if (!passport.signedIn) return;
    setBusyKey(`equip:${item.sku}`);
    const patch: Parameters<typeof equipPassportLoadout>[0] = {};
    if (item.category === "felt") patch.felt = item.cosmeticKey as ExtendedFeltTheme;
    if (item.category === "fx") patch.fx = item.cosmeticKey as FxSkinId;
    if (item.category === "frame") patch.frame = item.cosmeticKey as ProfileFrameId;
    if (item.category === "signet") patch.signet = item.cosmeticKey;
    if (item.category === "title") patch.title = item.cosmeticKey ?? null;
    const res = await equipPassportLoadout(patch);
    setBusyKey(null);
    setNotice(
      res.ok
        ? { kind: "ok", text: `Equipped ${item.title} across all 59 games.` }
        : { kind: "err", text: res.error ?? "Equip failed." },
    );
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
  const cosmeticItems = SHOP_CATALOG.filter((i) => !i.isComingSoon && i.category !== "gem_pack");
  const packItems = SHOP_CATALOG.filter((i) => i.category === "gem_pack");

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
            <span className="text-xs font-bold tracking-widest text-[#f5c451]">
              INKWELL PASSPORT
            </span>
            <span className="text-[11px] px-2 py-0.5 border border-[#854d0e] bg-[#422006]/35 text-[#f5c451] font-bold tabular-nums">
              ◈ {profile ? profile.gems_balance : 0} GEMS
            </span>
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
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 pt-2.5 border-b border-[#1f1f1f] flex flex-wrap items-center gap-1.5 bg-[#070707]">
          {(["PASSPORT", "SHOP", "BOUNTIES", "SEASON", "FRIENDS", "LEADERBOARD"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                sfx.click();
                setTab(t);
              }}
              className={`px-2.5 py-1.5 text-[11px] font-bold tracking-wider border-b-2 transition-colors cursor-pointer ${
                tab === t
                  ? "border-[#f5c451] text-[#f5c451]"
                  : "border-transparent text-[#858585] hover:text-[#ededed]"
              }`}
            >
              {t === "SHOP" ? "OBSIDIAN SHOP" : t}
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
          {tab === "PASSPORT" && (
            <>
              {/* Auth Card */}
              <section className="border border-[#242424] bg-[#0d0d0d] p-4 space-y-3">
                {passport.signedIn && profile ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-[10px] tracking-[0.18em] text-[#4ade80] font-bold">
                          ● GOOGLE CLOUD PASSPORT LINKED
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
                          {profile.extra_shields} READY
                        </div>
                      </div>
                      <div className="border border-[#1f1f1f] bg-[#070707] px-2.5 py-2">
                        <div className="text-[10px] text-[#858585]">UNLOCKED ITEMS</div>
                        <div className="text-sm font-bold text-[#ededed] tabular-nums">
                          {passport.inventory.length} ITEMS
                        </div>
                      </div>
                    </div>

                    {passport.ledger.length > 0 && (
                      <div className="pt-2 border-t border-[#1f1f1f] space-y-1">
                        <div className="text-[10px] tracking-[0.16em] text-[#858585] font-bold">
                          RECENT GEM LEDGER (SERVER VERIFIED)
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
                        <div className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                          GUEST MODE · ZERO LOGIN WALL
                        </div>
                        <p className="text-[11px] text-[#a3a3a3] mt-1">
                          Play all 59 games anonymously anytime. Link Google to earn server-verified Gems, unlock Shop cosmetics, claim Weekly Bounties, and rank on Global Leaderboards.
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
                          {busyKey === "google-login" ? "[ REDIRECTING TO GOOGLE... ]" : "[ G · CONTINUE WITH GOOGLE ]"}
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

              {/* Standard Issue Quick Reset */}
              {passport.signedIn && (
                <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2">
                  <div className="text-[10px] tracking-[0.18em] text-[#858585] font-bold">
                    STANDARD ISSUE LOADOUT (FREE DEFAULTS)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FREE_FELT_THEMES.map((ft) => (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={async () => {
                          sfx.click();
                          await equipPassportLoadout({ felt: ft.id });
                        }}
                        className={`px-2.5 py-1 text-[10px] border cursor-pointer ${
                          prefs.feltTheme === ft.id
                            ? "border-[#f5c451] text-[#f5c451] font-bold"
                            : "border-[#2a2a2a] text-[#a3a3a3] hover:text-[#ededed]"
                        }`}
                      >
                        {ft.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={async () => {
                        sfx.click();
                        await equipPassportLoadout({ fx: "default", frame: "default", title: null });
                      }}
                      className="px-2.5 py-1 text-[10px] border border-[#2a2a2a] text-[#858585] hover:text-[#ededed] cursor-pointer"
                    >
                      [ RESET FX / FRAME ]
                    </button>
                  </div>
                </section>
              )}
            </>
          )}

          {tab === "BOUNTIES" && (
            <section className="space-y-3">
              <div className="flex items-center justify-between border border-[#1f1f1f] bg-[#0d0d0d] px-3.5 py-2.5">
                <div>
                  <div className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                    WEEKLY BOUNTIES · {passport.weekKey || "ACTIVE WEEK"}
                  </div>
                  <p className="text-[11px] text-[#858585]">
                    Server-verified objectives across all 59 games. Resets every Monday 00:00 UTC.
                  </p>
                </div>
                <span className="text-[10px] text-[#4ade80] font-bold">ANTI-CHEAT LOCKED</span>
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

          {tab === "SHOP" && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border border-[#1f1f1f] bg-[#0d0d0d] px-3.5 py-2.5">
                <div>
                  <div className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                    OBSIDIAN EXCHANGE · COSMETICS ONLY
                  </div>
                  <p className="text-[11px] text-[#858585]">
                    Zero Pay-to-Win guarantee: Gems unlock live felt themes, FX bursts, frames & shields — never gameplay power.
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  {(["ALL", "COSMETICS", "PACKS"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setShopFilter(f);
                      }}
                      className={`px-2 py-1 text-[10px] border cursor-pointer ${
                        shopFilter === f
                          ? "border-[#f5c451] text-[#f5c451] font-bold"
                          : "border-[#242424] text-[#858585]"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {shopFilter !== "PACKS" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {cosmeticItems.map((item) => {
                    const owned = item.category !== "utility" && ownedSet.has(item.sku);
                    const equipped = owned && isEquipped(item);
                    const canAfford = Boolean(profile && item.gemPrice !== null && profile.gems_balance >= item.gemPrice);
                    return (
                      <div
                        key={item.sku}
                        className="border border-[#242424] bg-[#0d0d0d] p-3 flex flex-col justify-between gap-2.5 hover:border-[#3c3c3c] transition-colors"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#f2f2f2] flex items-center gap-1.5">
                              <span
                                className="inline-block w-2.5 h-2.5 shrink-0"
                                style={{ backgroundColor: item.previewSwatch }}
                              />
                              <span>{item.title}</span>
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 border border-[#242424] text-[#858585] uppercase">
                              {item.category}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#858585] leading-relaxed">{item.description}</p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#181818]">
                          <span className="text-[11px] font-bold text-[#f5c451] tabular-nums">
                            {owned
                              ? item.category === "utility"
                                ? `${item.gemPrice} ◈ EACH`
                                : "OWNED"
                              : `◈ ${item.gemPrice} GEMS`}
                          </span>

                          {owned && item.category !== "utility" ? (
                            <button
                              type="button"
                              disabled={equipped || busyKey === `equip:${item.sku}`}
                              onClick={() => void handleEquipItem(item)}
                              className={`px-2.5 py-1 text-[10px] font-bold border cursor-pointer ${
                                equipped
                                  ? "border-[#14532d] bg-[#052e16]/40 text-[#4ade80] cursor-default"
                                  : "border-[#f5c451]/70 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707]"
                              }`}
                            >
                              {equipped ? "[ ✓ EQUIPPED ]" : "[ EQUIP ]"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey === item.sku}
                              onClick={() => void handleBuyItem(item)}
                              className={`px-2.5 py-1 text-[10px] font-bold border cursor-pointer ${
                                !passport.signedIn || canAfford
                                  ? "border-[#f5c451] bg-[#f5c451]/12 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707]"
                                  : "border-[#2e2e2e] text-[#707070] hover:border-[#7f1d1d]"
                              }`}
                            >
                              {busyKey === item.sku
                                ? "[ BUYING... ]"
                                : item.category === "utility" && profile && profile.extra_shields > 0
                                  ? `[ BUY +1 (${profile.extra_shields} HELD) ]`
                                  : `[ BUY ${item.gemPrice} ◈ ]`}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {shopFilter !== "COSMETICS" && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[10px] tracking-[0.16em] text-[#858585] font-bold">
                    <span>REAL-MONEY GEM PACKS</span>
                    <span className="text-[#707070]">PAYMENTS OPENING SOON</span>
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
                          [ COMING SOON · ${((pack.fiatUsdCents ?? 0) / 100).toFixed(2)} ]
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {tab === "SEASON" && (
            <section className="space-y-3">
              <div className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                    MONTHLY INKWELL PASS · {passport.monthKey || "CURRENT SEASON"}
                  </span>
                  <span className="text-xs font-bold text-[#4ade80] tabular-nums">
                    TIER {passport.seasonTier}/{SEASON_MAX_TIER} · {passport.seasonXp} XP
                  </span>
                </div>
                <p className="text-[11px] text-[#858585]">
                  Free seasonal track earned automatically across all 59 titles (+120 XP Win · +45 XP Play · +80 XP Daily Bonus).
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
                          Requires {m.xpRequired} XP (Current: {passport.seasonXp} XP)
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
                        {claimed ? "[ ✓ CLAIMED ]" : unlocked ? `[ CLAIM +${m.gemReward} ◈ ]` : "[ LOCKED ]"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {tab === "FRIENDS" && (
            <section className="space-y-3">
              <div className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                      FRIENDS &amp; RIVALS ROSTER
                    </div>
                    <p className="text-[11px] text-[#858585]">
                      Add players by their #INK public tag or Cloud handle to track ELO &amp; streaks.
                    </p>
                  </div>
                  {profile && (
                    <button
                      type="button"
                      onClick={async () => {
                        sfx.click();
                        if (await copyTextWithFallback(profile.public_code)) {
                          setNotice({ kind: "ok", text: `Copied your tag ${profile.public_code}.` });
                        }
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451]/60 text-[#f5c451] hover:bg-[#f5c451]/15 cursor-pointer tabular-nums"
                    >
                      MY TAG: {profile.public_code} [ COPY ]
                    </button>
                  )}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    sfx.click();
                    if (!passport.signedIn) {
                      setNotice({ kind: "err", text: "Sign in with Google to track rivals & friends." });
                      setTab("PASSPORT");
                      return;
                    }
                    setBusyKey("add-friend");
                    const res = await addFriendByCode(friendCodeInput);
                    setBusyKey(null);
                    if (res.ok) {
                      setFriendCodeInput("");
                      setNotice({ kind: "ok", text: "Added to your Rivals & Friends roster." });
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
                    placeholder="ENTER #INK-CODE OR HANDLE"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs font-bold text-[#f2f2f2] uppercase focus:outline-none focus:border-[#f5c451]"
                  />
                  <button
                    type="submit"
                    disabled={busyKey === "add-friend"}
                    className="px-3 py-1.5 text-[11px] font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer"
                  >
                    {busyKey === "add-friend" ? "[ ADDING... ]" : "[ + ADD RIVAL ]"}
                  </button>
                </form>
              </div>

              {passport.friends.length === 0 ? (
                <div className="border border-[#1a1a1a] bg-[#080808] py-8 text-center text-[11px] text-[#707070]">
                  No rivals saved yet. Share your {profile?.public_code ?? "#INK tag"} or add a friend above.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {passport.friends.map((fr) => (
                    <div
                      key={fr.friendId}
                      className="border border-[#242424] bg-[#0d0d0d] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-[#f2f2f2] truncate">
                          {fr.signet} {formatFramedHandle(fr.handle, fr.equippedFrame)}
                          <span className="text-[#707070] ml-2 font-normal">{fr.publicCode}</span>
                        </div>
                        <div className="text-[10px] text-[#858585]">
                          {fr.eloRating} ELO · {fr.rankedWins} RANKED WINS · {fr.dailyStreak}D STREAK
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          sfx.click();
                          await removeFriend(fr.friendId);
                        }}
                        className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] hover:border-[#7f1d1d] cursor-pointer"
                      >
                        [ REMOVE ]
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === "LEADERBOARD" && (
            <section className="space-y-4">
              <div className="flex items-center justify-between border border-[#1f1f1f] bg-[#0d0d0d] px-3.5 py-2.5">
                <div>
                  <div className="text-[10px] tracking-[0.18em] text-[#f5c451] font-bold">
                    GLOBAL STANDINGS · EDGE CACHED
                  </div>
                  <p className="text-[11px] text-[#858585]">
                    Only server-verified runs from signed-in Passports appear here.
                  </p>
                </div>
                <UiIcon kind="trophy" className="w-4 h-4 text-[#f5c451]" />
              </div>

              {lbLoading ? (
                <div className="py-10 text-center text-[#858585] tracking-[0.2em]">
                  [ FETCHING STANDINGS... ]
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
                          <div
                            key={`${row.game_id}-${row.handle}-${idx}`}
                            className="flex items-center justify-between text-[11px] border border-[#1a1a1a] bg-[#070707] px-2.5 py-1.5 tabular-nums"
                          >
                            <span className="truncate">
                              <strong className="text-[#f5c451] mr-1.5">#{idx + 1}</strong>
                              {row.signet} {formatFramedHandle(row.handle, row.frame)}
                            </span>
                            <span className="text-[#4ade80] font-bold shrink-0">{row.best_score} PTS</span>
                          </div>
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
                          <div
                            key={`${row.public_code}-${idx}`}
                            className="flex items-center justify-between text-[11px] border border-[#1a1a1a] bg-[#070707] px-2.5 py-1.5 tabular-nums"
                          >
                            <span className="truncate">
                              <strong className="text-[#38bdf8] mr-1.5">#{idx + 1}</strong>
                              {row.signet} {formatFramedHandle(row.handle, row.equipped_frame)}
                            </span>
                            <span className="text-[#f5c451] font-bold shrink-0">{row.elo_rating} ELO</span>
                          </div>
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
