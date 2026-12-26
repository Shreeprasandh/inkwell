import { describe, expect, it } from "vitest";
import {
  computeDuelEloDelta,
  computeMatchGemReward,
  computeSeasonXpFromReceipts,
  formatFramedHandle,
  formatGemDisplay,
  FOUNDER_EXCLUSIVE,
  getCollectorSetProgress,
  getEloTierLabel,
  getUnlockableShopSkus,
  resolveFeltStageStyle,
  resolveFxPalette,
  SEASON_MILESTONES,
  SHOP_CATALOG,
  WEEKLY_BOUNTIES,
} from "@/lib/economy/catalog";
import { buildDailyAsciiCard } from "@/lib/games/receipt";
import { assessBotRisk, sanitizeTelemetry } from "@/lib/security/antiBot";
import { signMatchTicket, verifyMatchTicket } from "@/lib/security/matchTicket";
import { assertSameOriginMutation } from "@/lib/security/requestGuard";

describe("Phase 6: Security Match Tickets & Request Guard", () => {
  it("signs and verifies valid match tickets while blocking tampering, wrong user, and fast-win spam", () => {
    const start = 1_700_000_000_000;
    const { token, payload } = signMatchTicket({
      userId: "user-123",
      gameId: "chess",
      mode: "duel_ai",
      seed: "TEST-SEED",
      issuedAt: start,
    });

    // Immediate finish (< 5s min duration) rejected as MATCH_TOO_SHORT
    const tooFast = verifyMatchTicket(token, "user-123", start + 1500);
    expect(tooFast.ok).toBe(false);
    if (!tooFast.ok) expect(tooFast.code).toBe("MATCH_TOO_SHORT");

    // Valid elapsed match passes
    const valid = verifyMatchTicket(token, "user-123", start + 25_000);
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.payload.matchId).toBe(payload.matchId);
      expect(valid.elapsedSec).toBe(25);
    }

    // Wrong user ID rejected
    const wrongUser = verifyMatchTicket(token, "user-evil", start + 25_000);
    expect(wrongUser.ok).toBe(false);
    if (!wrongUser.ok) expect(wrongUser.code).toBe("TICKET_USER_MISMATCH");

    // Tampered signature rejected
    const tampered = `${token.slice(0, -2)}AA`;
    const badSig = verifyMatchTicket(tampered, "user-123", start + 25_000);
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) expect(badSig.code).toBe("INVALID_SIGNATURE");
  });

  it("enforces same-origin and JSON checks on state mutations", () => {
    const crossSite = new Request("https://playinkwell.vercel.app/api/shop/purchase", {
      method: "POST",
      headers: {
        "sec-fetch-site": "cross-site",
        origin: "https://evil.example",
        "content-type": "application/json",
      },
    });
    expect(assertSameOriginMutation(crossSite)?.status).toBe(403);

    const wrongOrigin = new Request("https://playinkwell.vercel.app/api/shop/purchase", {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        origin: "https://attacker.vercel.app",
        host: "playinkwell.vercel.app",
        "content-type": "application/json",
      },
    });
    expect(assertSameOriginMutation(wrongOrigin)?.status).toBe(403);

    const textPlain = new Request("https://playinkwell.vercel.app/api/shop/purchase", {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        origin: "https://playinkwell.vercel.app",
        host: "playinkwell.vercel.app",
        "content-type": "text/plain",
      },
    });
    expect(assertSameOriginMutation(textPlain)?.status).toBe(415);

    const okReq = new Request("https://playinkwell.vercel.app/api/shop/purchase", {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        origin: "https://playinkwell.vercel.app",
        host: "playinkwell.vercel.app",
        "content-type": "application/json",
      },
    });
    expect(assertSameOriginMutation(okReq)).toBeNull();
  });
});

describe("Phase 6: Shop Catalog, Live Cosmetics & Economy Invariants", () => {
  it("keeps real-money gem packs strictly COMING SOON and separated from gem-buyable cosmetics", () => {
    const packs = SHOP_CATALOG.filter((i) => i.category === "gem_pack");
    expect(packs.length).toBe(3);
    for (const p of packs) {
      expect(p.isComingSoon).toBe(true);
      expect(p.gemPrice).toBeNull();
      expect((p.fiatUsdCents ?? 0) > 0).toBe(true);
    }

    const gemItems = SHOP_CATALOG.filter((i) => i.category !== "gem_pack");
    expect(gemItems.length).toBeGreaterThanOrEqual(12);
    for (const item of gemItems) {
      expect(item.isComingSoon).toBe(false);
      expect((item.gemPrice ?? 0) > 0).toBe(true);
    }
  });

  it("resolves live cosmetics, frames, rewards, ELO tiers, and bounties cleanly", () => {
    expect(resolveFeltStageStyle("crimson_velvet", "#070707").backgroundColor).toBe("#19070b");
    expect(resolveFeltStageStyle("crimson_velvet", "#070707").backgroundImage).toContain("radial-gradient");
    expect(formatFramedHandle("SHREE", "arcade_crt")).toBe("░[ SHREE ]░");
    const partialSets = getCollectorSetProgress(["felt_crimson_velvet", "sound_parlor_wood"]);
    expect(partialSets[0].ownedCount).toBe(2);
    expect(partialSets[0].complete).toBe(false);
    const fullSets = getCollectorSetProgress(["felt_crimson_velvet", "frame_double_gold", "sound_parlor_wood"]);
    expect(fullSets[0].complete).toBe(true);

    // Founder account formatting, exclusive frame, and dynamic future-proof catalog unlock
    expect(formatGemDisplay(60, true)).toBe("∞");
    expect(formatGemDisplay(60, false)).toBe("60");
    expect(formatFramedHandle("KAIZZCER", FOUNDER_EXCLUSIVE.frame)).toBe("❖ KAIZZCER ❖");
    const founderSkus = getUnlockableShopSkus();
    expect(founderSkus.length).toBeGreaterThanOrEqual(17);
    expect(getCollectorSetProgress(founderSkus).every((s) => s.complete)).toBe(true);
    expect(resolveFxPalette("solar_flare")).toBe("solar");
    expect(formatFramedHandle("SHREE", "crown_sigil")).toBe("♛ SHREE ♛");
    expect(getEloTierLabel(1850).label).toBe("OBSIDIAN");
    expect(computeMatchGemReward({ mode: "daily", outcome: "win", score: 500 })).toBe(35);
    expect(computeMatchGemReward({ mode: "duel_online", outcome: "win" })).toBe(20);
    expect(computeMatchGemReward({ mode: "solo", outcome: "loss" })).toBe(0);
    expect(WEEKLY_BOUNTIES.length).toBe(3);
  });

  it("blocks WebDriver, synthetic events, mechanical bot cadence, and implausible score rates", () => {
    expect(
      assessBotRisk({
        gameId: "tetris",
        outcome: "win",
        score: 2000,
        durationSec: 45,
        telemetry: { trustedActions: 12, untrustedActions: 0, pointerMoves: 5, webdriver: true, cadenceStdDevMs: 42 },
      }).code,
    ).toBe("BOT_WEBDRIVER_DETECTED");

    expect(
      assessBotRisk({
        gameId: "chess",
        outcome: "win",
        score: null,
        durationSec: 60,
        telemetry: { trustedActions: 1, untrustedActions: 15, pointerMoves: 0, webdriver: false, cadenceStdDevMs: null },
      }).code,
    ).toBe("BOT_SYNTHETIC_INPUT");

    expect(
      assessBotRisk({
        gameId: "snake",
        outcome: "win",
        score: 100,
        durationSec: 30,
        telemetry: { trustedActions: 14, untrustedActions: 0, pointerMoves: 0, webdriver: false, cadenceStdDevMs: 1.2 },
      }).code,
    ).toBe("BOT_MECHANICAL_CADENCE");

    expect(
      assessBotRisk({
        gameId: "tetris",
        outcome: "win",
        score: 500_000,
        durationSec: 10,
        telemetry: { trustedActions: 18, untrustedActions: 0, pointerMoves: 8, webdriver: false, cadenceStdDevMs: 65 },
      }).code,
    ).toBe("IMPLAUSIBLE_SCORE_RATE");

    expect(
      assessBotRisk({
        gameId: "tetris",
        outcome: "win",
        score: 2400,
        durationSec: 40,
        telemetry: sanitizeTelemetry({ trustedActions: 24, untrustedActions: 0, pointerMoves: 10, webdriver: false, cadenceStdDevMs: 84 }),
      }).ok,
    ).toBe(true);
  });

  it("computes ranked duel ELO deltas and Wordle-style daily ASCII cards cleanly", () => {
    expect(computeDuelEloDelta({ mode: "duel_online", outcome: "win" })).toBe(16);
    expect(computeDuelEloDelta({ mode: "duel_online", outcome: "loss" })).toBe(-12);
    expect(computeDuelEloDelta({ mode: "duel_online", outcome: "draw" })).toBe(2);
    expect(computeDuelEloDelta({ mode: "solo", outcome: "win" })).toBe(0);

    const card = buildDailyAsciiCard({
      dateKey: "2026-12-25",
      gameCode: "28",
      gameTitle: "TETRAD",
      outcome: "win",
      score: 2480,
      streak: 4,
      shieldReady: true,
      playerName: "SHREE",
      playerSignet: "♛",
      eloRating: 1420,
    });
    expect(card).toContain("INKWELL DAILY · 2026-12-25");
    expect(card).toContain("#28 TETRAD · CLEARED · 2480 PTS");
    expect(card).toContain("STREAK 4D · SHIELD READY");
    expect(card).toContain("playinkwell.vercel.app");

    const season = computeSeasonXpFromReceipts([
      { mode: "daily", outcome: "win", score: 1200 },
      { mode: "duel_online", outcome: "win" },
      { mode: "solo", outcome: "loss" },
    ]);
    expect(season.xp).toBe(365);
    expect(season.tier).toBeGreaterThanOrEqual(3);
    expect(SEASON_MILESTONES.length).toBe(4);

    // Zero-emoji invariant across Shop catalog items & ASCII previews
    const emojiPictographs = /[\u{1F300}-\u{1FAFF}\u26A1\u2600\uFE0F]/u;
    for (const item of SHOP_CATALOG) {
      expect(emojiPictographs.test(item.title), `Emoji in ${item.sku}`).toBe(false);
      expect(emojiPictographs.test(item.description), `Emoji desc in ${item.sku}`).toBe(false);
      expect(emojiPictographs.test(item.previewGlyph ?? ""), `Emoji glyph in ${item.sku}`).toBe(false);
    }
  });
});
