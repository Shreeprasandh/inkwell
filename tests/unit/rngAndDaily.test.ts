import { beforeEach, describe, expect, it } from "vitest";
import {
  SOLO_CHALLENGE_GAMES,
  buildDuelShareUrl,
  getDailyGameId,
  getDailySeed,
  getUtcDateKey,
  isSoloChallengeGame,
  parseScoreDuelParams,
} from "@/lib/games/daily";
import {
  generateMatchSeed,
  getActiveMatchSeed,
  getMatchRng,
  hashSeed,
  mulberry32,
  rollDieFace,
  setActiveMatchSeed,
} from "@/lib/games/rng";
import {
  getDailyStatsSnapshot,
  getStatsSnapshot,
  recordDailyAttempt,
  recordMatchResult,
  resetAllStats,
} from "@/lib/games/stats";
import { computeEarnedBadges } from "@/lib/games/achievements";
import { buildAsciiMatchReceipt } from "@/lib/games/receipt";
import {
  clearHostMatchCheckpoint,
  readHostMatchCheckpoint,
  readPersistedRoomSession,
  saveHostMatchCheckpoint,
  writePersistedRoomSession,
} from "@/lib/net/roomPersistence";

describe("PRNG & active match seed priority", () => {
  beforeEach(() => {
    setActiveMatchSeed(null);
    delete window.__INKWELL_TEST__;
    window.history.replaceState({}, "", "/");
  });

  it("produces deterministic streams for identical seeds and salts", () => {
    setActiveMatchSeed("DAILY-2026-12-14");
    expect(getActiveMatchSeed()).toBe("DAILY-2026-12-14");

    const r1 = getMatchRng("tetris-p1");
    const r2 = getMatchRng("tetris-p1");
    const seq1 = [r1(), r1(), r1(), r1()];
    const seq2 = [r2(), r2(), r2(), r2()];
    expect(seq1).toEqual(seq2);

    const otherSalt = getMatchRng("tetris-p2");
    expect([otherSalt(), otherSalt(), otherSalt(), otherSalt()]).not.toEqual(seq1);
  });

  it("prefers activeMatchSeed over URL query ?seed=", () => {
    window.history.replaceState({}, "", "/?seed=URL-SEED");
    setActiveMatchSeed("ACTIVE-SEED");
    const activeRng = getMatchRng("2048");
    const activeVals = Array.from({ length: 4 }, () => activeRng());
    const direct = mulberry32(hashSeed("ACTIVE-SEED:2048"));
    const directVals = Array.from({ length: 4 }, () => direct());
    expect(activeVals).toEqual(directVals);
  });

  it("consumes __INKWELL_TEST__ queues FIFO before falling back", () => {
    window.__INKWELL_TEST__ = { rngQueue: [0.15, 0.85], diceQueue: [6, 1] };
    const rng = getMatchRng("test");
    expect(rng()).toBeCloseTo(0.15);
    expect(rng()).toBeCloseTo(0.85);
    expect(rollDieFace(rng)).toBe(6);
    expect(rollDieFace(rng)).toBe(1);
    expect(generateMatchSeed().length).toBeGreaterThanOrEqual(6);
  });
});

describe("Daily Challenge & Score-Duel links", () => {
  beforeEach(() => {
    resetAllStats();
  });

  it("picks deterministic daily game among the solo challenge games", () => {
    expect(SOLO_CHALLENGE_GAMES.length).toBeGreaterThanOrEqual(17);
    expect(isSoloChallengeGame("tetris")).toBe(true);
    expect(isSoloChallengeGame("five-dice")).toBe(true);
    expect(isSoloChallengeGame("darts501")).toBe(true);
    expect(isSoloChallengeGame("word-clusters")).toBe(true);
    expect(isSoloChallengeGame("solitaire")).toBe(true);
    expect(isSoloChallengeGame("slice-arc")).toBe(true);
    expect(isSoloChallengeGame("prism-cascade")).toBe(true);
    expect(isSoloChallengeGame("switchline")).toBe(true);
    expect(isSoloChallengeGame("curb-control")).toBe(true);
    expect(isSoloChallengeGame("chess")).toBe(false);

    const key = getUtcDateKey(new Date("2026-12-14T18:30:00Z"));
    expect(key).toBe("2026-12-14");
    expect(getDailySeed(key)).toBe("DAILY-2026-12-14");

    const pickA = getDailyGameId(key);
    const pickB = getDailyGameId(key);
    expect(pickA).toBe(pickB);
    expect(isSoloChallengeGame(pickA)).toBe(true);

    // Epoch-pinned rotation: dates >= 2026-12-16 include the expanded 17-game pool deterministically
    const postEpochA = getDailyGameId("2026-12-16");
    const postEpochB = getDailyGameId("2026-12-16");
    expect(postEpochA).toBe(postEpochB);
    expect(isSoloChallengeGame(postEpochA)).toBe(true);
  });

  it("builds and parses valid Score-Duel URLs while rejecting invalid inputs", () => {
    const shareUrl = buildDuelShareUrl({
      baseOrigin: "https://playinkwell.vercel.app",
      gameId: "game2048",
      seed: "DUEL-99A",
      score: 4096,
      challengerName: "INK-FOX-101",
      difficulty: "ruthless",
      dailyDateKey: "2026-12-14",
    });

    const parsed = parseScoreDuelParams(new URL(shareUrl).search);
    expect(parsed).toEqual({
      gameId: "game2048",
      seed: "DUEL-99A",
      targetScore: 4096,
      challengerName: "INK-FOX-101",
      difficulty: "ruthless",
      dailyDateKey: "2026-12-14",
    });

    expect(parseScoreDuelParams("?game=chess&seed=ABC123&target=100")).toBeNull();
    expect(parseScoreDuelParams("?game=tetris&seed=x&target=100")).toBeNull();
    expect(parseScoreDuelParams("?game=tetris&seed=VALID9&target=-5")).toBeNull();
    expect(parseScoreDuelParams("?game=tetris&seed=VALID9&target=abc")).toBeNull();
  });

  it("tracks daily streaks consecutively across UTC calendar days", () => {
    recordDailyAttempt("2026-12-12", "tetris", "DAILY-2026-12-12", "loss", 1200);
    expect(getDailyStatsSnapshot().currentStreak).toBe(1);

    recordDailyAttempt("2026-12-13", "snake", "DAILY-2026-12-13", "loss", 900);
    expect(getDailyStatsSnapshot().currentStreak).toBe(2);
    expect(getDailyStatsSnapshot().bestStreak).toBe(2);

    // Repeating same UTC day updates bestScore without inflating streak
    recordDailyAttempt("2026-12-13", "snake", "DAILY-2026-12-13", "win", 1800);
    expect(getDailyStatsSnapshot().currentStreak).toBe(2);
    expect(getDailyStatsSnapshot().history["2026-12-13:snake"].bestScore).toBe(1800);

    // Skipping 1 day triggers the Weekly Streak Shield once (2 -> 3)
    recordDailyAttempt("2026-12-15", "sudoku", "DAILY-2026-12-15", "win", 500);
    expect(getDailyStatsSnapshot().currentStreak).toBe(3);
    expect(getDailyStatsSnapshot().bestStreak).toBe(3);
    expect(getDailyStatsSnapshot().lastShieldDate).toBe("2026-12-15");

    // Skipping another day while shield is on 7-day cooldown resets currentStreak to 1 while retaining bestStreak
    recordDailyAttempt("2026-12-17", "sudoku", "DAILY-2026-12-17", "win", 600);
    expect(getDailyStatsSnapshot().currentStreak).toBe(1);
    expect(getDailyStatsSnapshot().bestStreak).toBe(3);
  });
});

describe("Per-tab room & host match checkpoint persistence", () => {
  it("isolates persisted room sessions and validates matching checkpoints", () => {
    writePersistedRoomSession({
      roomCode: "LOCAL-AB12",
      role: "host",
      localSeat: 1,
      playerId: "INK-TAB1",
      hostToken: "secret-token-1234",
      maxSeats: 4,
      transportMode: "loopback",
      activeGame: "uno",
      roundIndex: 2,
      updatedAt: Date.now(),
    });
    const saved = readPersistedRoomSession();
    expect(saved?.roomCode).toBe("LOCAL-AB12");
    expect(saved?.activeGame).toBe("uno");

    saveHostMatchCheckpoint({
      roomCode: "LOCAL-AB12",
      gameId: "uno",
      matchEpoch: "epoch-1",
      seq: 7,
      state: { deckCount: 42 },
    });
    expect(readHostMatchCheckpoint("LOCAL-AB12", "uno")?.seq).toBe(7);
    expect(readHostMatchCheckpoint("LOCAL-AB12", "rummy")).toBeNull();
    expect(readHostMatchCheckpoint("OTHER1", "uno")).toBeNull();

    clearHostMatchCheckpoint();
    expect(readHostMatchCheckpoint("LOCAL-AB12", "uno")).toBeNull();
  });

  it("unlocks trophy badges accurately and formats shareable ASCII receipts", () => {
    resetAllStats();
    recordMatchResult("carrom", "win", 29);
    const stats = getStatsSnapshot();
    const badges = computeEarnedBadges(stats, {
      currentStreak: 3,
      bestStreak: 3,
      lastCompletedDate: "2026-12-14",
      history: {},
    });
    expect(badges.find((b) => b.id === "first-win")?.unlocked).toBe(true);
    expect(badges.find((b) => b.id === "daily-devotee")?.unlocked).toBe(true);
    expect(badges.find((b) => b.id === "centurion")?.unlocked).toBe(false);

    const receipt = buildAsciiMatchReceipt({
      kind: "win",
      gameCode: "36",
      gameTitle: "CARROM",
      headline: "WHITE CLEARS BOARD (+11 PTS)!",
      playerName: "SHREE",
      playerSignet: "★",
      score: 11,
      streak: 3,
      accentColor: "#f5c451",
    });
    expect(receipt).toContain("INKWELL #36 · CARROM");
    expect(receipt).toContain("★ @SHREE");
    expect(receipt).toContain("playinkwell.vercel.app");
  });
});
