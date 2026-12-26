import type { GameId, GameMeta } from "@/lib/ai/types";
import type { FxPaletteName } from "@/lib/ascii/cellEngine";

type GameCategory = GameMeta["category"];

export type ShopCategory = "felt" | "fx" | "frame" | "signet" | "title" | "sound" | "utility" | "gem_pack";

export type ExtendedFeltTheme =
  | "obsidian"
  | "emerald"
  | "amber"
  | "paper"
  | "crimson_velvet"
  | "midnight_blueprint"
  | "gilded_obsidian"
  | "royal_violet";

export type FxSkinId = "default" | "solar_flare" | "cyber_cascade" | "synth_arc";
export type ProfileFrameId = "default" | "double_gold" | "crown_sigil" | "arcade_crt" | "founder_crest";
export type SoundPackId = "standard" | "mechanical" | "parlor_wood" | "chiptune_8bit";

export const FOUNDER_EXCLUSIVE = {
  title: "FOUNDER",
  frame: "founder_crest" as ProfileFrameId,
  signet: "♔",
} as const;

export function getUnlockableShopSkus(): string[] {
  return SHOP_CATALOG.filter(
    (item) => !item.isComingSoon && item.category !== "gem_pack" && item.category !== "utility",
  ).map((item) => item.sku);
}

export function formatGemDisplay(gemsBalance: number | null | undefined, isFounder: boolean): string {
  if (isFounder) return "∞";
  return String(typeof gemsBalance === "number" ? gemsBalance : 0);
}

export const FREE_SOUND_PACKS: ReadonlyArray<{
  id: SoundPackId;
  label: string;
  description: string;
}> = [
  { id: "standard", label: "STANDARD SYNTH", description: "Classic Inkwell tactile Web Audio synth" },
];

export interface ShopCatalogItem {
  sku: string;
  category: ShopCategory;
  title: string;
  description: string;
  gemPrice: number | null;
  fiatUsdCents: number | null;
  gemGrant: number | null;
  isComingSoon: boolean;
  previewSwatch: string;
  previewGlyph?: string;
  cosmeticKey?: string;
}

export const FREE_FELT_THEMES: ReadonlyArray<{
  id: ExtendedFeltTheme;
  label: string;
  bg: string;
  accent: string;
}> = [
  { id: "obsidian", label: "OBSIDIAN", bg: "#070707", accent: "#f5c451" },
  { id: "emerald", label: "EMERALD FELT", bg: "#06140e", accent: "#34d399" },
  { id: "amber", label: "AMBER CRT", bg: "#120e07", accent: "#fbbf24" },
  { id: "paper", label: "INK LEDGER", bg: "#121210", accent: "#d4d4d4" },
];

export const SHOP_CATALOG: readonly ShopCatalogItem[] = [
  {
    sku: "felt_crimson_velvet",
    category: "felt",
    title: "CRIMSON VELVET",
    description: "Oxblood velvet table & rose trim.",
    gemPrice: 140,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f43f5e",
    cosmeticKey: "crimson_velvet",
  },
  {
    sku: "felt_midnight_blueprint",
    category: "felt",
    title: "MIDNIGHT BLUEPRINT",
    description: "Cobalt drafting grid & cyan trim.",
    gemPrice: 180,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#38bdf8",
    cosmeticKey: "midnight_blueprint",
  },
  {
    sku: "felt_gilded_obsidian",
    category: "felt",
    title: "GILDED OBSIDIAN",
    description: "Tournament gold leaf table felt.",
    gemPrice: 320,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f5c451",
    cosmeticKey: "gilded_obsidian",
  },
  {
    sku: "felt_royal_violet",
    category: "felt",
    title: "VOID AMETHYST",
    description: "Dark amethyst table & violet trim.",
    gemPrice: 240,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#c084fc",
    cosmeticKey: "royal_violet",
  },
  {
    sku: "fx_solar_flare",
    category: "fx",
    title: "SOLAR FLARE FX",
    description: "Amber ember bursts when you win.",
    gemPrice: 160,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#fbbf24",
    previewGlyph: "☼",
    cosmeticKey: "solar_flare",
  },
  {
    sku: "fx_cyber_cascade",
    category: "fx",
    title: "CYBER MATRIX FX",
    description: "Cyan & emerald victory glyph rain.",
    gemPrice: 200,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#22d3ee",
    previewGlyph: "░",
    cosmeticKey: "cyber_cascade",
  },
  {
    sku: "fx_synth_arc",
    category: "fx",
    title: "NEON SYNTH FX",
    description: "Magenta & cyan firework win bursts.",
    gemPrice: 280,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#e879f9",
    previewGlyph: "✶",
    cosmeticKey: "synth_arc",
  },
  {
    sku: "frame_double_gold",
    category: "frame",
    title: "╔══ GOLD CABINET ══╗",
    description: "Double gold border for your name.",
    gemPrice: 120,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f5c451",
    previewGlyph: "╔═╗",
    cosmeticKey: "double_gold",
  },
  {
    sku: "frame_crown_sigil",
    category: "frame",
    title: "♛══ GRANDMASTER ══♛",
    description: "Crowned nameplate on leaderboards.",
    gemPrice: 260,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#fbbf24",
    previewGlyph: "♛═♛",
    cosmeticKey: "crown_sigil",
  },
  {
    sku: "signet_crown",
    category: "signet",
    title: "♛ CROWN SIGNET",
    description: "Crown badge beside your handle.",
    gemPrice: 90,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f5c451",
    previewGlyph: "♛",
    cosmeticKey: "♛",
  },
  {
    sku: "signet_nova",
    category: "signet",
    title: "✦ NOVA SIGNET",
    description: "Four-point star beside your name.",
    gemPrice: 90,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#38bdf8",
    previewGlyph: "✦",
    cosmeticKey: "✦",
  },
  {
    sku: "signet_bolt",
    category: "signet",
    title: "» VOLT SIGNET",
    description: "Fast twin-chevron arcade badge.",
    gemPrice: 90,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#4ade80",
    previewGlyph: "»",
    cosmeticKey: "»",
  },
  {
    sku: "title_parlor_shark",
    category: "title",
    title: "PARLOR SHARK",
    description: "Veteran strategist player title.",
    gemPrice: 110,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#34d399",
    cosmeticKey: "PARLOR SHARK",
  },
  {
    sku: "title_architect",
    category: "title",
    title: "THE ARCHITECT",
    description: "Grand Obsidian player title.",
    gemPrice: 350,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f5c451",
    cosmeticKey: "THE ARCHITECT",
  },
  {
    sku: "utility_streak_shield",
    category: "utility",
    title: "EXTRA STREAK SHIELD",
    description: "Saves your Daily streak if you miss a day.",
    gemPrice: 150,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#38bdf8",
    previewGlyph: "[+]",
  },
  {
    sku: "sound_mechanical",
    category: "sound",
    title: "TACTILE KEYSWITCH SFX",
    description: "Clicky switches & PBT keycap thocks.",
    gemPrice: 130,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#38bdf8",
    previewGlyph: "♪",
    cosmeticKey: "mechanical",
  },
  {
    sku: "sound_parlor_wood",
    category: "sound",
    title: "PARLOR WOOD & IVORY SFX",
    description: "Mahogany knocks & ivory domino clacks.",
    gemPrice: 150,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#f5c451",
    previewGlyph: "♪",
    cosmeticKey: "parlor_wood",
  },
  {
    sku: "sound_chiptune_8bit",
    category: "sound",
    title: "8-BIT FAMICOM CHIP SFX",
    description: "Retro pulse-wave blips & coin arpeggios.",
    gemPrice: 170,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#e879f9",
    previewGlyph: "♪",
    cosmeticKey: "chiptune_8bit",
  },
  {
    sku: "frame_arcade_crt",
    category: "frame",
    title: "░[ PHOSPHOR CRT ]░",
    description: "Retro phosphor bracket nameplate.",
    gemPrice: 140,
    fiatUsdCents: null,
    gemGrant: null,
    isComingSoon: false,
    previewSwatch: "#4ade80",
    previewGlyph: "░[ ]░",
    cosmeticKey: "arcade_crt",
  },
  {
    sku: "pack_pouch_500",
    category: "gem_pack",
    title: "STARTER POUCH · 500 ◈",
    description: "500 Gems pack.",
    gemPrice: null,
    fiatUsdCents: 199,
    gemGrant: 500,
    isComingSoon: true,
    previewSwatch: "#737373",
    previewGlyph: "◈",
  },
  {
    sku: "pack_chest_1400",
    category: "gem_pack",
    title: "PARLOR CHEST · 1,400 ◈",
    description: "1,400 Gems pack.",
    gemPrice: null,
    fiatUsdCents: 499,
    gemGrant: 1400,
    isComingSoon: true,
    previewSwatch: "#737373",
    previewGlyph: "◈",
  },
  {
    sku: "pack_vault_3500",
    category: "gem_pack",
    title: "GRANDMASTER VAULT · 3,500 ◈",
    description: "3,500 Gems pack.",
    gemPrice: null,
    fiatUsdCents: 999,
    gemGrant: 3500,
    isComingSoon: true,
    previewSwatch: "#737373",
    previewGlyph: "◈",
  },
];

export interface WeeklyBountyDef {
  id: string;
  title: string;
  description: string;
  target: number;
  gemReward: number;
  kind: "any_wins" | "daily_clears" | "category_wins" | "online_wins";
  category?: GameCategory;
}

export function getUtcWeekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export const WEEKLY_BOUNTIES: readonly WeeklyBountyDef[] = [
  {
    id: "weekly_triple_spark",
    title: "TRIPLE VICTORY",
    description: "Win 3 matches across any of the 59 Inkwell games this week.",
    target: 3,
    gemReward: 45,
    kind: "any_wins",
  },
  {
    id: "weekly_daily_runner",
    title: "DAILY DEVOTION",
    description: "Complete 2 Daily Challenges this week.",
    target: 2,
    gemReward: 65,
    kind: "daily_clears",
  },
  {
    id: "weekly_arcade_sprint",
    title: "CABINET SPECIALIST",
    description: "Win 3 matches in ARCADE or BOARD games this week.",
    target: 3,
    gemReward: 55,
    kind: "category_wins",
  },
];

export interface FeltStageStyle {
  backgroundColor: string;
  borderTint?: string;
  glowColor: string;
  gridTint: string;
  label: string;
  backgroundImage: string;
}

export function resolveFeltStageStyle(felt: string | undefined, defaultSurfaceBg: string): FeltStageStyle {
  switch (felt) {
    case "emerald":
      return {
        backgroundColor: "#061810",
        borderTint: "#34d399",
        glowColor: "rgba(52, 211, 153, 0.14)",
        gridTint: "rgba(52, 211, 153, 0.05)",
        label: "EMERALD FELT",
        backgroundImage:
          "radial-gradient(circle at 50% 35%, rgba(52, 211, 153, 0.14), transparent 72%), repeating-linear-gradient(0deg, rgba(52, 211, 153, 0.04) 0 1px, transparent 1px 24px)",
      };
    case "amber":
      return {
        backgroundColor: "#140e06",
        borderTint: "#fbbf24",
        glowColor: "rgba(251, 191, 36, 0.14)",
        gridTint: "rgba(251, 191, 36, 0.05)",
        label: "AMBER CRT",
        backgroundImage:
          "radial-gradient(circle at 50% 35%, rgba(251, 191, 36, 0.14), transparent 72%), repeating-linear-gradient(0deg, rgba(251, 191, 36, 0.045) 0 1px, transparent 1px 20px)",
      };
    case "paper":
      return {
        backgroundColor: "#151512",
        borderTint: "#e5e5e0",
        glowColor: "rgba(229, 229, 224, 0.10)",
        gridTint: "rgba(229, 229, 224, 0.045)",
        label: "INK LEDGER",
        backgroundImage:
          "radial-gradient(circle at 50% 35%, rgba(229, 229, 224, 0.10), transparent 72%), linear-gradient(rgba(229, 229, 224, 0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(229, 229, 224, 0.04) 1px, transparent 1px)",
      };
    case "crimson_velvet":
      return {
        backgroundColor: "#19070b",
        borderTint: "#f43f5e",
        glowColor: "rgba(244, 63, 94, 0.18)",
        gridTint: "rgba(244, 63, 94, 0.055)",
        label: "CRIMSON VELVET",
        backgroundImage:
          "radial-gradient(circle at 50% 32%, rgba(244, 63, 94, 0.18), transparent 70%), repeating-linear-gradient(45deg, rgba(244, 63, 94, 0.04) 0 1px, transparent 1px 22px)",
      };
    case "midnight_blueprint":
      return {
        backgroundColor: "#060f1e",
        borderTint: "#38bdf8",
        glowColor: "rgba(56, 189, 248, 0.16)",
        gridTint: "rgba(56, 189, 248, 0.06)",
        label: "MIDNIGHT BLUEPRINT",
        backgroundImage:
          "radial-gradient(circle at 50% 32%, rgba(56, 189, 248, 0.16), transparent 72%), linear-gradient(rgba(56, 189, 248, 0.05) 1px, transparent 1px), linear-gradient(90deg, rgba(56, 189, 248, 0.05) 1px, transparent 1px)",
      };
    case "gilded_obsidian":
      return {
        backgroundColor: "#141005",
        borderTint: "#f5c451",
        glowColor: "rgba(245, 196, 81, 0.18)",
        gridTint: "rgba(245, 196, 81, 0.055)",
        label: "GILDED OBSIDIAN",
        backgroundImage:
          "radial-gradient(circle at 50% 30%, rgba(245, 196, 81, 0.18), transparent 70%), linear-gradient(135deg, rgba(245, 196, 81, 0.05) 1px, transparent 1px)",
      };
    case "royal_violet":
      return {
        backgroundColor: "#11081c",
        borderTint: "#c084fc",
        glowColor: "rgba(192, 132, 252, 0.18)",
        gridTint: "rgba(192, 132, 252, 0.055)",
        label: "VOID AMETHYST",
        backgroundImage:
          "radial-gradient(circle at 50% 32%, rgba(192, 132, 252, 0.18), transparent 72%), repeating-linear-gradient(-45deg, rgba(192, 132, 252, 0.04) 0 1px, transparent 1px 22px)",
      };
    default:
      return {
        backgroundColor: defaultSurfaceBg,
        glowColor: "rgba(255, 255, 255, 0.03)",
        gridTint: "transparent",
        label: "OBSIDIAN",
        backgroundImage: "none",
      };
  }
}

export interface CollectorSetDef {
  id: string;
  title: string;
  subtitle: string;
  rewardBadge: string;
  accent: string;
  skus: readonly [string, string, string];
}

export const COLLECTOR_SETS: readonly CollectorSetDef[] = [
  {
    id: "set_parlor_royale",
    title: "PARLOR ROYALE COLLECTION",
    subtitle: "Complete mahogany sound, velvet parlor table & sovereign frame",
    rewardBadge: "ROYAL PARLOR COLLECTOR",
    accent: "#f5c451",
    skus: ["felt_crimson_velvet", "frame_double_gold", "sound_parlor_wood"],
  },
  {
    id: "set_cyber_synth",
    title: "CYBER TERMINAL COLLECTION",
    subtitle: "Blueprint drafting stage, digital glyph rain & Nova sigil",
    rewardBadge: "NEON ARCHITECT",
    accent: "#38bdf8",
    skus: ["felt_midnight_blueprint", "fx_cyber_cascade", "signet_nova"],
  },
  {
    id: "set_arcade_master",
    title: "ARCADE SOUNDMASTER SET",
    subtitle: "Tournament gilded felt, 8-bit Famicom audio & prism synth FX",
    rewardBadge: "CABINET VIRTUOSO",
    accent: "#e879f9",
    skus: ["felt_gilded_obsidian", "fx_synth_arc", "sound_chiptune_8bit"],
  },
];

export function getCollectorSetProgress(ownedSkus: Iterable<string>): Array<
  CollectorSetDef & {
    ownedCount: number;
    total: number;
    complete: boolean;
  }
> {
  const owned = new Set(ownedSkus);
  return COLLECTOR_SETS.map((setDef) => {
    const ownedCount = setDef.skus.filter((sku) => owned.has(sku)).length;
    return {
      ...setDef,
      ownedCount,
      total: setDef.skus.length,
      complete: ownedCount === setDef.skus.length,
    };
  });
}

export function resolveFxPalette(fx: string | undefined): FxPaletteName | null {
  if (fx === "solar_flare") return "solar";
  if (fx === "cyber_cascade") return "cyber";
  if (fx === "synth_arc") return "synthwave";
  return null;
}

export function formatFramedHandle(handle: string, frame: string | undefined): string {
  if (frame === "double_gold") return `╔ ${handle} ╗`;
  if (frame === "crown_sigil") return `♛ ${handle} ♛`;
  if (frame === "arcade_crt") return `░[ ${handle} ]░`;
  if (frame === "founder_crest") return `❖ ${handle} ❖`;
  return `@${handle}`;
}

export function getEloTierLabel(elo: number): { label: string; color: string } {
  if (elo >= 1800) return { label: "OBSIDIAN", color: "#f5c451" };
  if (elo >= 1550) return { label: "GOLD", color: "#fbbf24" };
  if (elo >= 1350) return { label: "SILVER", color: "#cbd5e1" };
  if (elo >= 1200) return { label: "BRONZE", color: "#e87949" };
  return { label: "UNRANKED", color: "#858585" };
}

export function computeMatchGemReward(params: {
  mode: "solo" | "daily" | "duel_ai" | "duel_online" | "party_online";
  outcome: "win" | "loss" | "draw";
  score?: number | null;
  gameId?: GameId;
}): number {
  if (params.mode === "daily") {
    if (params.outcome === "win" || (typeof params.score === "number" && params.score > 0)) {
      return 35;
    }
    return 0;
  }
  if (params.outcome === "win") {
    if (params.mode === "duel_online" || params.mode === "party_online") return 20;
    return 12;
  }
  if (params.outcome === "draw" && params.mode === "duel_online") return 8;
  return 0;
}

export function computeDuelEloDelta(params: {
  mode: "solo" | "daily" | "duel_ai" | "duel_online" | "party_online";
  outcome: "win" | "loss" | "draw";
}): number {
  if (params.mode !== "duel_online" && params.mode !== "party_online") return 0;
  if (params.outcome === "win") return 16;
  if (params.outcome === "loss") return -12;
  return 2;
}

export interface SeasonMilestone {
  id: string;
  tier: number;
  title: string;
  xpRequired: number;
  gemReward: number;
}

export function getUtcMonthKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 7);
}

export const SEASON_MAX_TIER = 15;
export const SEASON_XP_PER_TIER = 180;

export const SEASON_MILESTONES: readonly SeasonMilestone[] = [
  { id: "tier_3", tier: 3, title: "TIER 3 · INK INITIATE", xpRequired: 360, gemReward: 40 },
  { id: "tier_6", tier: 6, title: "TIER 6 · TABLET ADEPT", xpRequired: 900, gemReward: 60 },
  { id: "tier_10", tier: 10, title: "TIER 10 · OBSIDIAN VETERAN", xpRequired: 1620, gemReward: 90 },
  { id: "tier_15", tier: 15, title: "TIER 15 · GRAND ARCHON", xpRequired: 2520, gemReward: 150 },
];

export function computeSeasonXpFromReceipts(
  receipts: ReadonlyArray<{ mode: string; outcome: string; score?: number | null }>,
): { xp: number; tier: number } {
  let xp = 0;
  for (const r of receipts) {
    xp += r.outcome === "win" ? 120 : 45;
    if (r.mode === "daily" && (r.outcome === "win" || Number(r.score ?? 0) > 0)) {
      xp += 80;
    }
  }
  const tier = Math.min(SEASON_MAX_TIER, 1 + Math.floor(xp / SEASON_XP_PER_TIER));
  return { xp, tier };
}
