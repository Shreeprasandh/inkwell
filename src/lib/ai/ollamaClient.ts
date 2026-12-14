import type { MatchConfig } from "@/lib/ai/types";

export interface OllamaStatus {
  online: boolean;
  models: string[];
}

export type DialogueMood =
  | "move"
  | "capture"
  | "big_play"
  | "setback"
  | "win"
  | "lose"
  | "draw";

const RECENT_LINES: string[] = [];

function pickFresh(pool: string[]): string {
  const candidates = pool.filter((line) => !RECENT_LINES.includes(line));
  const source = candidates.length > 0 ? candidates : pool;
  const chosen = source[Math.floor(Math.random() * source.length)];
  RECENT_LINES.push(chosen);
  if (RECENT_LINES.length > 14) RECENT_LINES.shift();
  return chosen;
}

const MOOD_POOLS: Record<DialogueMood, string[]> = {
  move: [
    "Alright, let's see how you answer this.",
    "Took me a second to spot that — your turn.",
    "Hmm. Okay, I'll go here.",
    "Not bad. Let's keep it moving.",
    "Wait, let me double-check that lane... yeah, this one.",
    "Putting a little pressure on you now.",
    "Interesting choice earlier. Here's mine.",
    "Playing it steady for a moment.",
    "You're making me actually think here.",
    "Let's test this side of the board.",
  ],
  capture: [
    "Ooh, couldn't pass that up.",
    "I'll take that, thank you.",
    "Caught that one! Your move.",
    "Clean hit — sorry not sorry.",
    "Saw that opening a turn ago.",
    "And that piece is mine.",
    "Nice trade? Let's find out.",
  ],
  big_play: [
    "Whoa, did you see that setup coming?",
    "Okay, that felt huge. Back to you.",
    "Boom! That changes the whole board.",
    "Finally lined that one up!",
    "Oh man, things just got real.",
    "Hold on — I might actually pull ahead here.",
  ],
  setback: [
    "Ugh, walked right into that one.",
    "Okay okay, good move. Give me a second.",
    "Ouch. That actually hurt.",
    "Wait, how did I miss that?!",
    "Alright, you got me there. Recovering...",
    "That was sneaky. Respect.",
  ],
  win: [
    "GG! That was a seriously good match.",
    "Yes! Barely pulled that off — rematch?",
    "Check and done. Wanna run it back?",
    "Okay, I'm hyped. Best two out of three?",
    "Clean finish. You had me sweating earlier though.",
  ],
  lose: [
    "GG — you completely outplayed me there.",
    "Fair play, I didn't see the counter in time.",
    "Alright, you win this round. Rematch right now.",
    "Okay, that was clean. I'm taking notes.",
    "You got me! Let's go again.",
  ],
  draw: [
    "Dead even! Nobody gave an inch.",
    "A tie? No way — we have to settle this.",
    "Stalemate. Neither of us blinked.",
  ],
};

const GAME_FLAVOR: Record<string, Partial<Record<DialogueMood, string[]>>> = {
  Chess: {
    move: [
      "Developing slow and steady. Your move.",
      "Keeping the king safe for now.",
      "Watch that diagonal — just saying.",
      "Okay, central tension is rising.",
    ],
    capture: [
      "Snagged that material. Your counter?",
      "One fewer defender on your side.",
    ],
  },
  Battleship: {
    move: [
      "Sending a shot into the dark...",
      "Trying a fresh sector this time.",
      "Waters are quiet... too quiet.",
    ],
    capture: [
      "Direct hit! Wait, which ship is that?",
      "Splash turned into smoke — I'm locking onto that line!",
    ],
  },
  "Liar's Dice": {
    move: [
      "Looking right at my dice... yeah, I'm raising.",
      "Relax, I definitely have those.",
      "Your turn — trust me or call it.",
    ],
    big_play: [
      "Called it! Knew you were bluffing!",
      "Look at those 1s saving the whole bid.",
    ],
  },
  "Snakes & Ladders": {
    big_play: [
      "Ladder! See you at the top!",
      "Haha, straight up the board!",
    ],
    setback: [
      "Noooo, not that snake right near the end!",
      "Sliding all the way back down... brutal.",
    ],
  },
  "Arena Duel": {
    capture: [
      "Clean hit! How's your HP holding up?",
      "Right through the guard!",
    ],
    big_play: [
      "Full Overdrive! Take that!",
      "Heavy cleave landed square!",
    ],
  },
  "Metro Business": {
    move: [
      "Rolling past Payday — watch the Sovereign district.",
      "Every declined deed hits the auction block. Ready to bid?",
      "Keep liquid cash handy before stepping onto an emerald tower.",
    ],
    setback: [
      "Oof — landing on a built district hurts the ledger!",
      "Time to mortgage a corner deed or sell off some houses!",
    ],
  },
  Snooker: {
    move: [
      "Chalking up... lining a thin cut to the corner pocket.",
      "Playing safe up into baulk — let's see your escape.",
      "Eyes on the Black after this Red.",
    ],
    big_play: [
      "Long pot clean into the heart of the pocket!",
      "Century pace building nicely!",
    ],
    setback: [
      "Rattled the jaws! Leaving you an open table...",
      "Ouch, scratch into the middle pocket.",
    ],
  },
};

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

export async function getOpponentComment(
  config: MatchConfig,
  gameName: string,
  context: string,
  mood: DialogueMood = "move",
): Promise<string> {
  if (config.opponent === "friend") {
    return `PASS & PLAY · ${context}`;
  }
  if (config.opponent === "ollama" && config.ollamaModel) {
    const reply = await askOllama(
      config.ollamaModel,
      `You are playing ${gameName} against a friend on ${config.difficulty} difficulty. Speak like a casual, sharp human gamer reacting naturally in the moment (1 short sentence, max 16 words, never repeat yourself, no robotic jargon).`,
      `Event (${mood}): ${context}`,
    );
    if (reply) return reply;
  }

  const flavor = GAME_FLAVOR[gameName]?.[mood];
  if (flavor && Math.random() < 0.55) {
    return pickFresh(flavor);
  }
  return pickFresh(MOOD_POOLS[mood]);
}
