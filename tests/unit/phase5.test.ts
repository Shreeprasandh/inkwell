import { beforeEach, describe, expect, it } from "vitest";
import { QUICK_REACTION_TAGS } from "@/lib/ai/types";
import {
  getDailyStreakState,
  recordDailyAttempt,
  resetAllStats,
} from "@/lib/games/stats";
import { GameErrorBoundary } from "@/components/GameErrorBoundary";

describe("Phase 5B: Weekly Daily Streak Shield", () => {
  beforeEach(() => {
    resetAllStats();
  });

  it("auto-saves 1 missed UTC day per 7 days and enforces cooldown before saving again", () => {
    // Day 1 & Day 2 consecutive -> streak 2
    recordDailyAttempt("2026-12-01", "tetris", "DAILY-2026-12-01", "win", 500);
    let ds = recordDailyAttempt("2026-12-02", "tetris", "DAILY-2026-12-02", "win", 600);
    expect(ds.currentStreak).toBe(2);

    // Inspect status on Day 4 (gap of 2 days = 1 missed day: 2026-12-03) -> shield can save it!
    const preview = getDailyStreakState(ds, "2026-12-04");
    expect(preview.savedActiveGap).toBe(true);
    expect(preview.displayStreak).toBe(2);
    expect(preview.shieldReady).toBe(true);

    // Complete Day 4 -> auto-consumes shield, streak advances to 3
    ds = recordDailyAttempt("2026-12-04", "tetris", "DAILY-2026-12-04", "win", 700);
    expect(ds.currentStreak).toBe(3);
    expect(ds.lastShieldDate).toBe("2026-12-04");
    expect(ds.lastShieldedMissedDate).toBe("2026-12-03");

    // Miss Day 5 (try Day 6) -> shield still on 7-day cooldown -> resets to 1
    const cooled = getDailyStreakState(ds, "2026-12-06");
    expect(cooled.shieldReady).toBe(false);
    expect(cooled.shieldCooldownDays).toBeGreaterThan(0);
    ds = recordDailyAttempt("2026-12-06", "tetris", "DAILY-2026-12-06", "win", 400);
    expect(ds.currentStreak).toBe(1);

    // Play Day 12 (> 7 days after 2026-12-04) -> shield recharged and saves again!
    const afterWeek = recordDailyAttempt("2026-12-12", "tetris", "DAILY-2026-12-12", "win", 800);
    expect(afterWeek.currentStreak).toBe(1);
    const recharged = getDailyStreakState(afterWeek, "2026-12-14");
    expect(recharged.shieldReady).toBe(true);
    expect(recharged.savedActiveGap).toBe(true);
  });
});

describe("Phase 5A/5B: Quick Reactions & GameErrorBoundary detection", () => {
  it("provides zero-emoji crisp ASCII reaction tags", () => {
    const emojiRe = /[\u{1F300}-\u{1FAFF}\uFE0F]/u;
    expect(QUICK_REACTION_TAGS.length).toBe(4);
    for (const tag of QUICK_REACTION_TAGS) {
      expect(emojiRe.test(tag)).toBe(false);
    }
  });

  it("distinguishes deploy-skew ChunkLoadError from ordinary cartridge faults", () => {
    const chunkErr = new Error("Loading chunk 123 failed.");
    chunkErr.name = "ChunkLoadError";
    expect(GameErrorBoundary.getDerivedStateFromError(chunkErr).isChunkError).toBe(true);

    const normalErr = new Error("Cannot read properties of undefined");
    expect(GameErrorBoundary.getDerivedStateFromError(normalErr).isChunkError).toBe(false);
  });
});
