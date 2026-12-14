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
  "Eight-Ball": {
    move: [
      "Banking a clean stripe off the rail...",
      "Setting up shape for the 8-ball next.",
    ],
    big_play: [
      "Called corner pocket — straight down the center!",
      "Clean break, spreading the whole rack open!",
    ],
    setback: [
      "Scratch gives you ball-in-hand... go easy on me!",
      "Left you wide open on that cluster.",
    ],
  },
  Carrom: {
    move: [
      "Sliding the striker cleanly along the baseline...",
      "Carrom rebound lined up for the top corner pocket.",
    ],
    big_play: [
      "Crimson Queen covered cleanly on the follow-up!",
      "Double coin cut straight into the side pocket!",
    ],
    setback: [
      "Striker pocketed — coin returned to the center circle.",
      "Uncovered Queen heads right back to the middle.",
    ],
  },
  "Five Dice": {
    move: [
      "Locking the pair of 6s and fishing for a 4-of-a-Kind.",
      "Going for that Upper +35 bonus right on schedule.",
    ],
    big_play: [
      "FIVE OF A KIND! Putting 50 straight onto the ledger!",
      "Large Straight nailed cleanly on the final roll!",
    ],
    setback: [
      "Had to dump a zero in Ones... hurts the card.",
      "Missed the straight by one pip!",
    ],
  },
  "501 Darts": {
    move: [
      "Lining up cleanly down the middle of the T20 bed.",
      "Setting up Double-16 for the next visit.",
    ],
    big_play: [
      "180 maximum!! Right inside the lipstick!",
      "Pinned Double-Top on the first dart for checkout!",
    ],
    setback: [
      "Bust! Wired the Double and snapped right back.",
      "Drift pulled that third dart clean into Single 1.",
    ],
  },
  Callbreak: {
    move: [
      "Leading strong Spade — forcing trumps early.",
      "Holding Aces to close out the final three tricks.",
    ],
    big_play: [
      "Over-trumped on the fourth seat to hit my exact bid!",
      "Zero bags — exact contract sealed cleanly.",
    ],
    setback: [
      "Over-trumped right at the death — missed bid by 1.",
      "Void in Hearts forced my Spade out early.",
    ],
  },
  "Texas Hold'em": {
    move: [
      "Slow-playing from the button... let's see your bet.",
      "Pot odds look tempting enough for a river call.",
    ],
    big_play: [
      "All-in! Top Full House takes the whole side pot!",
      "Nailed the Nut Flush on the Turn!",
    ],
    setback: [
      "Good fold — saved the rest of my stack for the next blind level.",
      "Board paired and cracked my pocket Kings!",
    ],
  },
  "Striker Hockey": {
    move: [
      "Banking a sharp ricochet off the side rail!",
      "Guarding the crease—let's see your fastbreak.",
    ],
    big_play: [
      "Slapshot past the post—what a goal!",
      "Denied at the crease and countered full speed!",
    ],
    setback: [
      "Clean deflection right past my blocker!",
      "Ricocheted into my own corner!",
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
