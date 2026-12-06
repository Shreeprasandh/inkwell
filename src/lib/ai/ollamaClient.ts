import type { MatchConfig } from "@/lib/ai/types";

export interface OllamaStatus {
  online: boolean;
  models: string[];
}

export async function fetchOllamaStatus(): Promise<OllamaStatus> {
  try {
    const res = await fetch("/api/ollama", { cache: "no-store" });
    if (!res.ok) return { online: false, models: [] };
    return (await res.json()) as OllamaStatus;
  } catch {
    return { online: false, models: [] };
  }
}

export async function askOllama(
  model: string,
  system: string,
  prompt: string,
): Promise<string | null> {
  try {
    const res = await fetch("/api/ollama", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, system, prompt }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok: boolean; text: string };
    return data.ok && data.text ? data.text : null;
  } catch {
    return null;
  }
}

const GAME_QUIPS: Record<string, string[]> = {
  Chess: ["Your move.", "Holding the center.", "Watch the back rank.", "Tempo stays mine."],
  Battleship: ["Sonar sweep complete.", "Holding formation.", "Coordinates locked.", "Waters are quiet."],
  "Connect 4": ["Column secured.", "Watch the stack.", "Your drop.", "Pressure building."],
  "Ultimate Tic-Tac-Toe": ["Board routed.", "Think two quadrants ahead.", "Your turn on the grid."],
  "Liar's Dice": ["Keep a straight face.", "Count the cups.", "Raise or call.", "Dice don't lie—players do."],
  Reversi: ["Corners decide this.", "Flipping the edge.", "Your move."],
  Checkers: ["Watch the jump lane.", "Advancing toward king row.", "Your move."],
  Mancala: ["Seeds distributed.", "Counting the store.", "Your side next."],
  "Arena Duel": ["Stance reset.", "Watch your guard.", "Ready for the next exchange."],
};

const DEFAULT_QUIPS = ["Your move.", "Ready when you are.", "Next turn."];

export async function getOpponentComment(
  config: MatchConfig,
  gameName: string,
  context: string,
): Promise<string> {
  if (config.opponent === "friend") {
    return `PASS & PLAY // ${context}`;
  }
  if (config.opponent === "ollama" && config.ollamaModel) {
    const reply = await askOllama(
      config.ollamaModel,
      `You are ${config.ollamaModel}, an arcade rival playing ${gameName} on ${config.difficulty} difficulty. Reply in ONE crisp sentence (max 14 words).`,
      context,
    );
    if (reply) return reply;
  }
  const pool = GAME_QUIPS[gameName] ?? DEFAULT_QUIPS;
  return pool[Math.floor(Math.random() * pool.length)];
}
