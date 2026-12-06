import type { Difficulty } from "@/lib/ai/types";

/**
 * Natural human-like thinking delay (in ms) with jitter so the opponent
 * doesn't snap back at a robotic constant interval.
 */
export function humanThinkMs(difficulty: Difficulty, complexity: "quick" | "normal" | "deep" = "normal"): number {
  const base =
    complexity === "quick"
      ? 520
      : complexity === "deep"
        ? 1150
        : 780;

  const spread =
    complexity === "quick"
      ? 420
      : complexity === "deep"
        ? 1100
        : 720;

  const diffOffset =
    difficulty === "casual" ? 120 : difficulty === "ruthless" ? 180 : 0;

  return Math.round(base + diffOffset + Math.random() * spread);
}
