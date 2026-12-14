import type { Difficulty } from "@/lib/ai/types";

/**
 * Natural human-like thinking delay (in ms) with jitter so AI opponents
 * read clearly and never snap back at a jarring robotic cadence.
 */
export function humanThinkMs(
  difficulty: Difficulty,
  complexity: "quick" | "normal" | "deep" = "normal",
): number {
  const base =
    complexity === "quick"
      ? 820
      : complexity === "deep"
        ? 1380
        : 1080;

  const spread =
    complexity === "quick"
      ? 550
      : complexity === "deep"
        ? 1100
        : 780;

  const diffOffset =
    difficulty === "casual" ? 140 : difficulty === "ruthless" ? 180 : 40;

  return Math.round(base + diffOffset + Math.random() * spread);
}
