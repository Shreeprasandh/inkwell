import { shuffleInPlace, type RngFn } from "@/lib/games/rng";

export type ClusterTier = 0 | 1 | 2 | 3; // 0 Yellow, 1 Green, 2 Blue, 3 Purple

export interface ClusterGroupSpec {
  tier: ClusterTier;
  theme: string;
  words: [string, string, string, string];
}

export interface ClusterPuzzleSpec {
  id: string;
  title: string;
  groups: [ClusterGroupSpec, ClusterGroupSpec, ClusterGroupSpec, ClusterGroupSpec];
}

export const TIER_COLORS: Record<ClusterTier, { label: string; symbol: string; hex: string; bg: string }> = {
  0: { label: "STRAIGHTFORWARD", symbol: "[1]", hex: "#facc15", bg: "rgba(250, 204, 21, 0.14)" },
  1: { label: "CLEVER", symbol: "[2]", hex: "#4ade80", bg: "rgba(74, 222, 128, 0.14)" },
  2: { label: "TRICKY", symbol: "[3]", hex: "#38bdf8", bg: "rgba(56, 189, 248, 0.14)" },
  3: { label: "WORDPLAY", symbol: "[4]", hex: "#c084fc", bg: "rgba(192, 132, 252, 0.14)" },
};

export const CLUSTER_PUZZLES: readonly ClusterPuzzleSpec[] = [
  {
    id: "arcade-parlor",
    title: "INKWELL NIGHT",
    groups: [
      { tier: 0, theme: "PLAYING CARD SUITS", words: ["SPADE", "HEART", "CLUB", "DIAMOND"] },
      { tier: 1, theme: "BILLIARD SHOT TERMS", words: ["BREAK", "ENGLISH", "CUSHION", "SCRATCH"] },
      { tier: 2, theme: "CHESS TACTICS", words: ["FORK", "PIN", "SKEWER", "CASTLE"] },
      { tier: 3, theme: "___ HOUSE (PHRASES)", words: ["FULL", "POWER", "LIGHT", "OPERA"] },
    ],
  },
  {
    id: "elements-tech",
    title: "BINARY LAB",
    groups: [
      { tier: 0, theme: "WEB BROWSERS", words: ["SAFARI", "CHROME", "FIREFOX", "OPERA"] },
      { tier: 1, theme: "VERSION CONTROL VERBS", words: ["COMMIT", "BRANCH", "MERGE", "REBASE"] },
      { tier: 2, theme: "NOBLE GASES", words: ["NEON", "ARGON", "XENON", "RADON"] },
      { tier: 3, theme: "KEYBOARD KEYS", words: ["SHIFT", "RETURN", "ESCAPE", "SPACE"] },
    ],
  },
  {
    id: "cinema-sound",
    title: "SILVER REEL",
    groups: [
      { tier: 0, theme: "CAMERA MOVEMENTS", words: ["PAN", "TILT", "ZOOM", "DOLLY"] },
      { tier: 1, theme: "PERCUSSION INSTRUMENTS", words: ["SNARE", "CYMBAL", "TIMPANI", "GONG"] },
      { tier: 2, theme: "BLACK-AND-WHITE SHADES", words: ["OBSIDIAN", "CHALK", "CHARCOAL", "IVORY"] },
      { tier: 3, theme: "___ SCREEN", words: ["GREEN", "SPLIT", "SILVER", "TOUCH"] },
    ],
  },
  {
    id: "cosmos-voyage",
    title: "ORBITAL VECTOR",
    groups: [
      { tier: 0, theme: "GAS & ICE GIANTS", words: ["JUPITER", "SATURN", "URANUS", "NEPTUNE"] },
      { tier: 1, theme: "MARINER GEAR", words: ["COMPASS", "SEXTANT", "ANCHOR", "RUDDER"] },
      { tier: 2, theme: "TIMEKEEPING UNITS", words: ["EPOCH", "CENTURY", "SOLSTICE", "ECLIPSE"] },
      { tier: 3, theme: "THINGS WITH RINGS", words: ["BOXER", "ONION", "TREE", "BELL"] },
    ],
  },
  {
    id: "culinary-heat",
    title: "NIGHT KITCHEN",
    groups: [
      { tier: 0, theme: "CHOPPING KNIFE CUTS", words: ["DICE", "MINCE", "JULIENNE", "SLICE"] },
      { tier: 1, theme: "ITALIAN PASTA SHAPES", words: ["PENNE", "FUSILLI", "RIGATONI", "ORZO"] },
      { tier: 2, theme: "SPICES FROM BARK OR SEED", words: ["CUMIN", "CINNAMON", "FENNEL", "CARDAMOM"] },
      { tier: 3, theme: "COLD ___", words: ["CASE", "TURKEY", "SHOULDER", "WAR"] },
    ],
  },
  {
    id: "architecture",
    title: "MONOLITH BLUEPRINT",
    groups: [
      { tier: 0, theme: "BRIDGE STRUCTURES", words: ["ARCH", "TRUSS", "PIER", "SPAN"] },
      { tier: 1, theme: "MEASURING TOOLS", words: ["CALIPER", "LEVEL", "PLUMB", "RULER"] },
      { tier: 2, theme: "CARVING METALS", words: ["BRASS", "PEWTER", "BRONZE", "COBALT"] },
      { tier: 3, theme: "___ LINE", words: ["HEAD", "BASE", "SKETCH", "DEAD"] },
    ],
  },
  {
    id: "sports-arena",
    title: "STADIUM ECHO",
    groups: [
      { tier: 0, theme: "TENNIS SCORING TERMS", words: ["LOVE", "DEUCE", "FAULT", "VOLLEY"] },
      { tier: 1, theme: "OLYMPIC TRACK EVENTS", words: ["SPRINT", "HURDLE", "RELAY", "STEEPLE"] },
      { tier: 2, theme: "CARROM & POOL GOALS", words: ["POCKET", "STRIKER", "BANK", "MASSE"] },
      { tier: 3, theme: "DOUBLE ___", words: ["OUT", "DOWN", "HEADER", "TAKE"] },
    ],
  },
  {
    id: "wild-atlas",
    title: "TERRA ATLAS",
    groups: [
      { tier: 0, theme: "MAJOR WORLD RIVERS", words: ["NILE", "AMAZON", "DANUBE", "MEKONG"] },
      { tier: 1, theme: "MOUNTAIN TERMINOLOGY", words: ["SUMMIT", "RIDGE", "CREVASSE", "SADDLE"] },
      { tier: 2, theme: "WIND PATTERNS", words: ["MONSOON", "TRADE", "SQUALL", "ZEPHYR"] },
      { tier: 3, theme: "ICE ___", words: ["CREAM", "BERG", "SKATE", "BREAKER"] },
    ],
  },
  {
    id: "detective-case",
    title: "NOIR DOSSIER",
    groups: [
      { tier: 0, theme: "MYSTERY VOCABULARY", words: ["ALIBI", "MOTIVE", "CLUE", "SUSPECT"] },
      { tier: 1, theme: "CIPHER ACTIONS", words: ["ENCODE", "DECRYPT", "SCRAMBLE", "HASH"] },
      { tier: 2, theme: "TRIAL COURT ROLES", words: ["BAILIFF", "JUROR", "COUNSEL", "CLERK"] },
      { tier: 3, theme: "RED ___", words: ["HERRING", "CARPET", "QUEEN", "HANDED"] },
    ],
  },
  {
    id: "myth-lore",
    title: "ORACLE ARCHIVE",
    groups: [
      { tier: 0, theme: "GREEK OLYMPIANS", words: ["ATHENA", "APOLLO", "HERMES", "ZEUS"] },
      { tier: 1, theme: "MYTHIC CREATURES", words: ["PHOENIX", "GRIFFIN", "HYDRA", "SPHINX"] },
      { tier: 2, theme: "MEDIEVAL CITADEL PARTS", words: ["MOAT", "PARAPET", "TURRET", "BASTION"] },
      { tier: 3, theme: "GOLDEN ___", words: ["RULE", "RATIO", "HOUR", "FLEECE"] },
    ],
  },
];

export interface ClusterTile {
  word: string;
  tier: ClusterTier;
}

export interface WordClustersSnapshot {
  v: 1;
  puzzleId: string;
  title: string;
  playerCount: 1 | 2;
  turnIdx: 0 | 1;
  mistakesLeft: number; // Max 4 in Solo, shared or life-based in 2P
  solvedGroups: ClusterGroupSpec[];
  remainingTiles: ClusterTile[];
  scores: [number, number];
  guessHistory: ClusterTier[][];
  lastFeedback: string;
  phase: "PLAYING" | "WON" | "LOST";
  winnerIdx: 0 | 1 | "DRAW" | null;
  banner: string;
}

export function createWordClustersState(opts: {
  puzzleIdx?: number;
  playerCount?: 1 | 2;
  rng: RngFn;
}): WordClustersSnapshot {
  const idx = ((opts.puzzleIdx ?? Math.floor(opts.rng() * CLUSTER_PUZZLES.length)) % CLUSTER_PUZZLES.length + CLUSTER_PUZZLES.length) % CLUSTER_PUZZLES.length;
  const spec = CLUSTER_PUZZLES[idx];
  const allTiles: ClusterTile[] = [];
  for (const g of spec.groups) {
    for (const w of g.words) {
      allTiles.push({ word: w, tier: g.tier });
    }
  }
  shuffleInPlace(allTiles, opts.rng);
  const pCount = opts.playerCount ?? 1;
  return {
    v: 1,
    puzzleId: spec.id,
    title: spec.title,
    playerCount: pCount,
    turnIdx: 0,
    mistakesLeft: 4,
    solvedGroups: [],
    remainingTiles: allTiles,
    scores: [0, 0],
    guessHistory: [],
    lastFeedback: "GROUP 4 CONNECTED WORDS",
    phase: "PLAYING",
    winnerIdx: null,
    banner: pCount === 1 ? `PUZZLE: ${spec.title} · 4 MISTAKES ALLOWED` : `2P DUEL: ${spec.title} · YOUR TURN`,
  };
}

export function evaluateClusterSubmission(
  prev: WordClustersSnapshot,
  selectedWords: readonly string[],
  seatLabelFn: (idx: 0 | 1) => string,
): WordClustersSnapshot {
  if (prev.phase !== "PLAYING" || selectedWords.length !== 4) return prev;
  const spec = CLUSTER_PUZZLES.find((p) => p.id === prev.puzzleId) ?? CLUSTER_PUZZLES[0];

  const chosen = selectedWords
    .map((w) => prev.remainingTiles.find((t) => t.word === w))
    .filter((t): t is ClusterTile => Boolean(t));
  if (chosen.length !== 4) return prev;

  const guessTiers = chosen.map((c) => c.tier);
  const guessHistory = [...prev.guessHistory, guessTiers];
  const tierCounts = [0, 0, 0, 0];
  for (const t of chosen) tierCounts[t.tier] += 1;

  const maxMatch = Math.max(...tierCounts);
  const matchedTier = tierCounts.indexOf(maxMatch) as ClusterTier;

  // Exact match!
  if (maxMatch === 4) {
    const group = spec.groups.find((g) => g.tier === matchedTier)!;
    const solvedGroups = [...prev.solvedGroups, group];
    const remainingTiles = prev.remainingTiles.filter((t) => t.tier !== matchedTier);
    const scores: [number, number] = [...prev.scores] as [number, number];
    scores[prev.turnIdx] += 1;

    if (remainingTiles.length === 0) {
      let winnerIdx: 0 | 1 | "DRAW" = 0;
      let winBanner = `SOLVED "${prev.title}" WITH ${prev.mistakesLeft} LIVES LEFT!`;
      if (prev.playerCount === 2) {
        if (scores[0] > scores[1]) {
          winnerIdx = 0;
          winBanner = `${seatLabelFn(0)} WINS CLUSTERS (${scores[0]}–${scores[1]})!`;
        } else if (scores[1] > scores[0]) {
          winnerIdx = 1;
          winBanner = `${seatLabelFn(1)} WINS CLUSTERS (${scores[1]}–${scores[0]})!`;
        } else {
          winnerIdx = "DRAW";
          winBanner = `TIED 2–2 ON "${prev.title}"!`;
        }
      }
      return {
        ...prev,
        solvedGroups,
        remainingTiles,
        scores,
        guessHistory,
        lastFeedback: `SOLVED: ${group.theme}!`,
        phase: "WON",
        winnerIdx,
        banner: winBanner,
      };
    }

    const nextTurn: 0 | 1 = prev.playerCount === 2 ? (prev.turnIdx === 0 ? 1 : 0) : 0;
    return {
      ...prev,
      solvedGroups,
      remainingTiles,
      scores,
      guessHistory,
      turnIdx: nextTurn,
      lastFeedback: `✓ ${group.theme}`,
      banner:
        prev.playerCount === 1
          ? `FOUND: ${group.theme}! (${4 - solvedGroups.length} LEFT)`
          : `${seatLabelFn(prev.turnIdx)} CLAIMED "${group.theme}"! · ${seatLabelFn(nextTurn)} TURN`,
    };
  }

  // Miss!
  const nextMistakes = Math.max(0, prev.mistakesLeft - 1);
  const oneAway = maxMatch === 3;
  const feedback = oneAway ? "ONE AWAY (3/4 MATCH)!" : "NOT A GROUP (-1 LIFE)";

  if (nextMistakes === 0) {
    // Reveal all remaining tiers cleanly on loss
    const remainingTiers = spec.groups.filter((g) => !prev.solvedGroups.some((s) => s.tier === g.tier));
    return {
      ...prev,
      mistakesLeft: 0,
      solvedGroups: [...prev.solvedGroups, ...remainingTiers],
      remainingTiles: [],
      guessHistory,
      lastFeedback: "OUT OF LIVES — ANSWERS REVEALED",
      phase: "LOST",
      winnerIdx: prev.playerCount === 2 ? (prev.turnIdx === 0 ? 1 : 0) : 1,
      banner: "OUT OF MISTAKES — PUZZLE REVEALED",
    };
  }

  const nextTurn: 0 | 1 = prev.playerCount === 2 ? (prev.turnIdx === 0 ? 1 : 0) : 0;
  return {
    ...prev,
    mistakesLeft: nextMistakes,
    guessHistory,
    turnIdx: nextTurn,
    lastFeedback: feedback,
    banner:
      prev.playerCount === 1
        ? `${feedback} · ${nextMistakes} LEFT`
        : `${seatLabelFn(prev.turnIdx)}: ${feedback} · ${seatLabelFn(nextTurn)} TURN`,
  };
}

export function buildClusterShareGrid(snap: WordClustersSnapshot): string {
  const rows = snap.guessHistory.map((row) => row.map((t) => TIER_COLORS[t].symbol).join(" "));
  return `INKWELL · WORD CLUSTERS (${snap.title})\n${rows.join("\n")}`;
}

export function computeWordClustersScore(snap: WordClustersSnapshot): number {
  return snap.scores[0] * 250 + (snap.phase === "WON" ? snap.mistakesLeft * 180 + 300 : 0);
}
