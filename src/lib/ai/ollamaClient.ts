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
let lastRoutineMoveCommentAt = 0;

function pickFresh(pool: string[]): string {
  const candidates = pool.filter((line) => !RECENT_LINES.includes(line));
  const source = candidates.length > 0 ? candidates : pool;
  const chosen = source[Math.floor(Math.random() * source.length)];
  RECENT_LINES.push(chosen);
  if (RECENT_LINES.length > 18) RECENT_LINES.shift();
  return chosen;
}

const MOOD_POOLS: Record<DialogueMood, string[]> = {
  move: [
    "hmm okay, let's see what you do with that",
    "took a second to decide, your turn",
    "alright, keeping it steady here",
    "wait let me try this angle",
    "okay your move, no rush",
    "actually you're making me think here",
    "let's see how this plays out",
    "alright putting a tiny bit of pressure on",
    "fair enough, here's mine",
    "testing this side for a sec",
  ],
  capture: [
    "ooh couldn't leave that sitting there",
    "snagged that one, your go",
    "haha spotted that a turn ago",
    "okay nice trade or did i just blunder?",
    "gotta take that opening",
    "sorry not sorry on that one",
    "and boom, grabbed it",
  ],
  big_play: [
    "wait did you see that setup coming?!",
    "okay that felt massive",
    "oof that shifts the whole board",
    "finally lined that up properly",
    "hold on, things just got spicy",
    "okay now we're playing",
  ],
  setback: [
    "ugh walked right into that",
    "wait how did i miss that line?!",
    "ouch okay that actually stung",
    "alright fair play, give me a sec",
    "yikes you cooked me there",
    "okay that was sneaky, respect",
  ],
  win: [
    "gg! that was way too close lol",
    "barely pulled that off, run it back?",
    "okay i'm hyped, best two out of three?",
    "clean finish, you had me sweating though",
    "gg! seriously good match",
  ],
  lose: [
    "gg, you totally outread me there",
    "alright fair play, rematch right now",
    "okay that was clean, taking notes",
    "didn't see that counter in time, gg!",
    "you got me lol, let's go again",
  ],
  draw: [
    "dead even, nobody gave an inch",
    "a tie?? nah we gotta break that",
    "stalemate lol neither of us blinked",
  ],
};

const GAME_FLAVOR: Record<string, Partial<Record<DialogueMood, string[]>>> = {
  Chess: {
    move: [
      "developing slow for now, your move",
      "keeping the king tucked away",
      "watch that diagonal btw",
      "central tension is getting real",
    ],
    capture: [
      "snagged that piece, what's the counter?",
      "one less defender over there",
    ],
  },
  Checkers: {
    move: [
      "sliding forward, watch the double jump",
      "trying to slip into your back row",
    ],
    capture: [
      "yoink! cleared the lane",
    ],
  },
  Reversi: {
    move: [
      "chasing edges before corners open up",
      "careful giving away a corner square",
    ],
    big_play: [
      "corner locked! whole row flipped",
    ],
  },
  "Connect 4": {
    move: [
      "stacking the middle, your turn",
      "had to block that before it got ugly",
    ],
  },
  "Dots & Boxes": {
    move: [
      "playing carefully around that 3-wall box",
      "don't give up the whole chain now",
    ],
    capture: [
      "closed the box, free bonus turn!",
    ],
  },
  SOS: {
    move: [
      "slipping an S in here, watch out",
      "hmm trying not to hand you a free SOS",
    ],
    capture: [
      "spotted the SOS line, bonus move!",
    ],
  },
  Bingo: {
    move: [
      "crossed that one off, your call next",
      "getting really close to line four...",
    ],
    big_play: [
      "completed a line! racing to five",
    ],
  },
  Battleship: {
    move: [
      "taking a shot in the dark here...",
      "testing a fresh quadrant",
      "waters feel way too quiet",
    ],
    capture: [
      "direct hit! staying right on that line",
      "smoke spotted, locking in nearby",
    ],
  },
  "Liar's Dice": {
    move: [
      "checking my cup... yeah i'm raising",
      "relax, i definitely have at least two of those",
      "your call — trust me or call bluff",
    ],
    big_play: [
      "called it! knew you were bluffing lol",
    ],
  },
  "Snakes & Ladders": {
    big_play: [
      "ladder!! see you at the top",
      "haha straight up the board",
    ],
    setback: [
      "noooo not the snake right near 100",
      "sliding all the way back down is brutal",
    ],
  },
  Ludo: {
    move: [
      "rolling to bring another token out",
      "inching closer to home stretch",
    ],
    capture: [
      "sent your token back to yard! bonus roll!",
    ],
  },
  "Arena Duel": {
    capture: [
      "clean hit! how's your hp looking?",
      "caught you right through the guard",
    ],
    big_play: [
      "full overdrive!! take that",
    ],
  },
  "Metro Business": {
    move: [
      "keeping liquid cash before stepping past payday",
      "careful declining good deeds, auctions get spicy",
      "eyeing a monopoly pair right now",
    ],
    big_play: [
      "district locked and houses going up!",
    ],
    setback: [
      "oof landing on built turf hurts the wallet",
      "gonna have to mortgage a side deed after that",
    ],
  },
  Snooker: {
    move: [
      "chalking up... taking a thin cut here",
      "tucking white safely behind baulk",
      "lining up position for the black next",
    ],
    big_play: [
      "clean long pot straight into the pocket!",
      "break building nicely now",
    ],
    setback: [
      "rattled the jaws! left you an easy starter",
      "scratch into the pocket, rough break",
    ],
  },
  "Eight-Ball": {
    move: [
      "banking this cleanly off the cushion",
      "setting shape for my next ball",
    ],
    big_play: [
      "called corner pocket — dead center!",
      "clean break, wide open rack",
    ],
    setback: [
      "ball in hand for you... go easy on me",
      "left myself hooked behind that cluster",
    ],
  },
  Carrom: {
    move: [
      "sliding along the baseline for a clean cut",
      "lining up a pocket rebound off the frame",
    ],
    big_play: [
      "crimson queen pocketed and covered cleanly!",
      "sweet double coin strike!",
    ],
    setback: [
      "oops pocketed the striker, coin back to center",
      "missed the queen cover by an inch",
    ],
  },
  "Five Dice": {
    move: [
      "holding sixes and fishing for a big hand",
      "chasing that upper +35 bonus",
    ],
    big_play: [
      "five of a kind!! 50 right on the card",
    ],
    setback: [
      "had to scratch a zero there... painful",
    ],
  },
  "501 Darts": {
    move: [
      "aiming high at treble-20 here",
      "setting up double-16 for checkout",
    ],
    big_play: [
      "180!! right in the red bed!",
      "pinned tops for the leg!",
    ],
    setback: [
      "bust! clipped the wire on double",
    ],
  },
  Callbreak: {
    move: [
      "leading high spade to pull trumps out",
      "saving aces for the closing tricks",
    ],
    big_play: [
      "over-trumped on the fourth seat, exact bid!",
    ],
    setback: [
      "got over-trumped right at the end, oof",
    ],
  },
  "Texas Hold'em": {
    move: [
      "slow-playing from the button, your move",
      "pot odds are good enough to peel a card",
    ],
    big_play: [
      "all-in! let's see what you're holding",
      "nailed the flush right on the turn!",
    ],
    setback: [
      "smart fold — saving chips for a better spot",
    ],
  },
  "Striker Hockey": {
    move: [
      "banking a sharp shot off the side wall",
      "guarding the crease, bring it",
    ],
    big_play: [
      "top corner!! what a shot",
    ],
    setback: [
      "deflected right past my paddle, nice one",
    ],
  },
  "Last Card": {
    move: [
      "dropping a card and watching your hand size",
      "holding onto my wild just in case",
    ],
    big_play: [
      "hit you with a draw stack, sorry lol",
    ],
  },
  "Prism Cascade": {
    move: [
      "setting up a vertical cascade on the right",
      "clearing that amber pocket before you grab the bonus turn",
      "eyeballing a 4-match line laser here",
    ],
    big_play: [
      "chain cascade AND a bonus turn?! let's go!",
      "detonated that prism crystal right across the board",
      "supernova combo cleared half the vault!",
    ],
    setback: [
      "oof left a clean 5-match sitting right there for you",
      "okay that bonus-turn chain just stole the lead",
    ],
  },
  "Orb Cannon": {
    move: [
      "banking this off the left rail to clip the top anchor",
      "holding this color for a bigger drop next turn",
    ],
    big_play: [
      "boom — dropped the whole hanging cluster!",
      "clean wall ricochet right into the ceiling anchor!",
    ],
    setback: [
      "oh no you cut the anchor right out from under me",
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

  // Throttle routine move chatter so Luna sounds like a human friend instead of nagging every turn
  const now = Date.now();
  if (mood === "move") {
    if (now - lastRoutineMoveCommentAt < 3800) {
      return "";
    }
    lastRoutineMoveCommentAt = now;
  }

  if (config.opponent === "ollama" && config.ollamaModel) {
    const reply = await askOllama(
      config.ollamaModel,
      `You are playing ${gameName} casually with a friend (${config.difficulty} mode). Text back naturally like a real gamer in 1 short casual line (max 14 words, no emojis, no robotic phrases).`,
      `Event (${mood}): ${context}`,
    );
    if (reply) return reply;
  }

  const flavor = GAME_FLAVOR[gameName]?.[mood];
  if (flavor && Math.random() < 0.6) {
    return pickFresh(flavor);
  }
  return pickFresh(MOOD_POOLS[mood]);
}
