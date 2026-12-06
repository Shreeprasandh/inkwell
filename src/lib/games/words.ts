import { getMatchRng, shuffleInPlace } from "@/lib/games/rng";

export interface HangmanWordEntry {
  word: string;
  hint: string;
}

export const HANGMAN_WORDS: readonly HangmanWordEntry[] = [
  { word: "CIPHER", hint: "Secret encoding" },
  { word: "ECLIPSE", hint: "Celestial alignment" },
  { word: "FALCON", hint: "High-speed raptor" },
  { word: "COMPASS", hint: "Magnetic navigator" },
  { word: "MONOLITH", hint: "Towering dark slab" },
  { word: "QUANTUM", hint: "Discrete energy packet" },
  { word: "LABYRINTH", hint: "Twisting maze" },
  { word: "VORTEX", hint: "Spinning spiral" },
  { word: "PHOENIX", hint: "Reborn from ashes" },
  { word: "CHRONICLE", hint: "Ordered history" },
  { word: "PARADOX", hint: "Self-contradiction" },
  { word: "AURORA", hint: "Polar night ribbon" },
  { word: "ORBITAL", hint: "Around a planet" },
  { word: "NEBULA", hint: "Interstellar dust cloud" },
  { word: "OBSIDIAN", hint: "Volcanic black glass" },
  { word: "SPECTRUM", hint: "Full band of light" },
  { word: "CATAPULT", hint: "Medieval siege launcher" },
  { word: "PENDULUM", hint: "Swinging timekeeper" },
  { word: "GLACIER", hint: "Slow-moving ice river" },
  { word: "VOLCANO", hint: "Magma mountain" },
  { word: "PYRAMID", hint: "Ancient stone tomb" },
  { word: "HORIZON", hint: "Where sky meets ground" },
  { word: "ALCHEMY", hint: "Early metal transmutation" },
  { word: "ANCHOR", hint: "Holds a vessel fast" },
  { word: "BANDIT", hint: "Highway outlaw" },
  { word: "BEACON", hint: "Guiding signal fire" },
  { word: "CANYON", hint: "Deep carved gorge" },
  { word: "COBALT", hint: "Deep blue metallic element" },
  { word: "CRYSTAL", hint: "Geometric mineral lattice" },
  { word: "DESERT", hint: "Arid sea of dunes" },
  { word: "DRAGON", hint: "Mythic winged wyrm" },
  { word: "DYNAMO", hint: "Spinning generator" },
  { word: "EMERALD", hint: "Green precious gem" },
  { word: "FORTRESS", hint: "Heavy walled citadel" },
  { word: "GALAXY", hint: "Spiral island of stars" },
  { word: "HARBOR", hint: "Sheltered coastal port" },
  { word: "ICEBERG", hint: "Drifting frozen peak" },
  { word: "JACKPOT", hint: "Top prize hit" },
  { word: "KEYSTONE", hint: "Central locking arch" },
  { word: "LANTERN", hint: "Portable flame lamp" },
  { word: "MIRAGE", hint: "Desert optical illusion" },
  { word: "MYSTERY", hint: "Unsolved puzzle" },
  { word: "NOMAD", hint: "Wandering traveler" },
  { word: "OCTOPUS", hint: "Eight-armed ocean thinker" },
  { word: "PANTHER", hint: "Silent dark feline" },
  { word: "QUARRY", hint: "Stone excavation pit" },
  { word: "RADAR", hint: "Echo-locating beam" },
  { word: "SAPPHIRE", hint: "Deep azure gemstone" },
  { word: "TEMPEST", hint: "Fierce ocean gale" },
  { word: "TUNDRA", hint: "Frozen treeless plain" },
  { word: "UNIVERSE", hint: "All space and matter" },
  { word: "VELOCITY", hint: "Speed with direction" },
  { word: "WHISPER", hint: "Barely audible speech" },
  { word: "ZENITH", hint: "Highest point overhead" },
];

let recentHangmanPool: HangmanWordEntry[] = [];

/** Non-repeating shuffled draw from the 54-word Hangman deck before reshuffling. */
export function pickNextHangmanWord(): HangmanWordEntry {
  if (recentHangmanPool.length === 0) {
    recentHangmanPool = shuffleInPlace([...HANGMAN_WORDS], getMatchRng("hangman"));
  }
  return recentHangmanPool.pop()!;
}

/** Curated 5-letter target words (uppercased) + expanded valid guess list for Word Crack. */
export const WORD5_TARGETS: readonly string[] = [
  "APPLE", "BRAVE", "CRANE", "DRIFT", "EMBER", "FLAME", "GHOST", "HEART", "IVORY", "JOKER",
  "KNIFE", "LIGHT", "MAGIC", "NIGHT", "OCEAN", "PEARL", "QUEST", "RIVER", "STORM", "TRAIL",
  "UNITY", "VAPOR", "WATCH", "XENON", "YOUTH", "ZEBRA", "AMBER", "BLAZE", "CROWN", "DUSKY",
  "FROST", "GLIDE", "HAVEN", "INDEX", "JUICE", "KARMA", "LUNAR", "MANGO", "NOBLE", "ORBIT",
  "PIXEL", "QUILT", "ROVER", "SOLAR", "TIGER", "ULTRA", "VIVID", "WHALE", "YIELD", "ZESTY",
  "ARENA", "BADGE", "CHESS", "DANCE", "EAGLE", "FAITH", "GRACE", "HOUSE", "INPUT", "JELLY",
  "KOALA", "LEMON", "METAL", "NERVE", "OLIVE", "PRISM", "QUICK", "RADIO", "SCALE", "TOWER",
  "URBAN", "VAULT", "WINGS", "XEROX", "YACHT", "ZONED", "ACORN", "BENCH", "CLOUD", "DELTA",
  "EARTH", "FOCUS", "GLOBE", "HONEY", "IMAGE", "JOINT", "KNIGHT".slice(0, 5), "LAYER", "MOTOR", "NORTH",
  "OPERA", "PLANE", "QUIET", "ROBOT", "SHINE", "TRAIN", "UNDER", "VOICE", "WATER", "YOUNG",
  "STONE", "SPARK", "CLASH", "FLASH", "STEEL", "PULSE", "LASER", "COMET", "BLADE", "FORGE",
  "GUARD", "SPELL", "VENOM", "CROWD", "CHALK", "BOARD", "SCORE", "ROUND", "PRIZE", "SHARK",
];

const EXTRA_VALID_5 = [
  "ABOUT", "ABOVE", "ACTOR", "ACUTE", "ADMIT", "ADOPT", "ADULT", "AFTER", "AGAIN", "AGENT",
  "AGREE", "AHEAD", "ALARM", "ALBUM", "ALERT", "ALIEN", "ALIGN", "ALIKE", "ALIVE", "ALLOW",
  "ALONE", "ALONG", "ALTER", "AMONG", "ANGER", "ANGLE", "ANGRY", "APART", "APPLY", "ARGUE",
  "ARISE", "ARRAY", "ASIDE", "ASSET", "AUDIO", "AUDIT", "AVOID", "AWARD", "AWARE", "BASIC",
  "BEACH", "BEGAN", "BEGIN", "BEING", "BELOW", "BLACK", "BLAME", "BLIND", "BLOCK", "BLOOD",
  "BRAIN", "BRAND", "BREAD", "BREAK", "BREED", "BRIEF", "BRING", "BROAD", "BROKE", "BROWN",
  "BUILD", "BUILT", "BUYER", "CABLE", "CARRY", "CATCH", "CAUSE", "CHAIN", "CHAIR", "CHART",
  "CHASE", "CHEAP", "CHECK", "CHEST", "CHIEF", "CHILD", "CHINA", "CHOSE", "CIVIL", "CLAIM",
  "CLASS", "CLEAN", "CLEAR", "CLICK", "CLOCK", "CLOSE", "COACH", "COAST", "COULD", "COUNT",
  "COURT", "COVER", "CRAFT", "CRASH", "CREAM", "CRIME", "CROSS", "CURVE", "CYCLE", "DAILY",
  "DATED", "DEALT", "DEATH", "DEBUT", "DELAY", "DEPTH", "DOING", "DOUBT", "DOZEN", "DRAFT",
  "DRAMA", "DRAWN", "DREAM", "DRESS", "DRINK", "DRIVE", "DYING", "EAGER", "EARLY", "EIGHT",
  "ELITE", "EMPTY", "ENEMY", "ENJOY", "ENTER", "ENTRY", "EQUAL", "ERROR", "EVENT", "EVERY",
  "EXACT", "EXIST", "EXTRA", "FALSE", "FAULT", "FIBER", "FIELD", "FIFTH", "FIFTY", "FIGHT",
  "FINAL", "FIRST", "FIXED", "FLEET", "FLOOR", "FLUID", "FORCE", "FORTH", "FORTY", "FORUM",
  "FOUND", "FRAME", "FRANK", "FRAUD", "FRESH", "FRONT", "FRUIT", "FULLY", "FUNNY", "GIANT",
  "GIVEN", "GLASS", "GOING", "GRADE", "GRAND", "GRANT", "GRASS", "GREAT", "GREEN", "GROSS",
  "GROUP", "GROWN", "GUESS", "GUEST", "GUIDE", "HAPPY", "HARRY", "HEAVY", "HENCE", "HORSE",
  "HOTEL", "HUMAN", "IDEAL", "INNER", "ISSUE", "JAPAN", "JIMMY", "JONES", "JUDGE", "KNOWN",
  "LABEL", "LARGE", "LATER", "LAUGH", "LEARN", "LEASE", "LEAST", "LEAVE", "LEGAL", "LEVEL",
  "LEWIS", "LIMIT", "LINKS", "LIVES", "LOCAL", "LOGIC", "LOOSE", "LOWER", "LUCKY", "LUNCH",
  "LYING", "MAJOR", "MAKER", "MARCH", "MARIA", "MATCH", "MAYBE", "MAYOR", "MEANT", "MEDIA",
  "MIGHT", "MINOR", "MINUS", "MIXED", "MODEL", "MONEY", "MONTH", "MORAL", "MOUNT", "MOUSE",
  "MOUTH", "MOVIE", "MUSIC", "NEEDS", "NEVER", "NEWLY", "NOISE", "NOTED", "NOVEL", "NURSE",
  "OCCUR", "OCEAN", "OFFER", "OFTEN", "ORDER", "OTHER", "OUGHT", "PAINT", "PANEL", "PAPER",
  "PARTY", "PEACE", "PETER", "PHASE", "PHONE", "PHOTO", "PIECE", "PILOT", "PITCH", "PLACE",
  "PLAIN", "PLANT", "PLATE", "POINT", "POUND", "POWER", "PRESS", "PRICE", "PRIDE", "PRIME",
  "PRINT", "PRIOR", "PROOF", "PROUD", "PROVE", "QUEEN", "RANGE", "RAPID", "RATIO", "REACH",
  "REACT", "READY", "REFER", "RIGHT", "RIVAL", "ROMAN", "ROUGH", "ROUTE", "ROYAL", "RURAL",
  "SCENE", "SCOPE", "SENSE", "SERVE", "SEVEN", "SHALL", "SHAPE", "SHARE", "SHARP", "SHEET",
  "SHELF", "SHELL", "SHIFT", "SHIRT", "SHOCK", "SHOOT", "SHORT", "SHOWN", "SIGHT", "SINCE",
  "SIXTH", "SIXTY", "SIZED", "SKILL", "SLEEP", "SLIDE", "SMALL", "SMART", "SMILE", "SMITH",
  "SMOKE", "SOLID", "SOLVE", "SORRY", "SOUND", "SOUTH", "SPACE", "SPARE", "SPEAK", "SPEED",
  "SPEND", "SPENT", "SPLIT", "SPOKE", "SPORT", "STAFF", "STAGE", "STAKE", "STAND", "START",
  "STATE", "STEAM", "STICK", "STILL", "STOCK", "STOOD", "STORE", "STORY", "STRIP", "STUCK",
  "STUDY", "STUFF", "STYLE", "SUGAR", "SUITE", "SUPER", "SWEET", "TABLE", "TAKEN", "TASTE",
  "TAXES", "TEACH", "TEETH", "TERRY", "TEXAS", "THANK", "THEFT", "THEIR", "THEME", "THERE",
  "THESE", "THICK", "THING", "THINK", "THIRD", "THOSE", "THREE", "THREW", "THROW", "TIGHT",
  "TIMES", "TIRED", "TITLE", "TODAY", "TOPIC", "TOTAL", "TOUCH", "TOUGH", "TRACK", "TRADE",
  "TREAT", "TREND", "TRIAL", "TRIED", "TRIES", "TRUCK", "TRULY", "TRUST", "TRUTH", "TWICE",
  "UNDUE", "UNION", "UNTIL", "UPPER", "UPSET", "USAGE", "USUAL", "VALID", "VALUE", "VIDEO",
  "VIRUS", "VISIT", "VITAL", "WASTE", "WHEEL", "WHERE", "WHICH", "WHILE", "WHITE", "WHOLE",
  "WHOSE", "WOMAN", "WOMEN", "WORLD", "WORRY", "WORSE", "WORST", "WORTH", "WOULD", "WOUND",
  "WRITE", "WRONG", "WROTE", "YIELD", "ZEBRA", "PLUMB", "CRISP", "SHORE", "BRUSH", "CHORD",
  "KNACK", "FJORD", "GLYPH", "SYNTH", "WALTZ", "SQUAD", "FLOCK", "BLINK", "SWARM", "DRONE",
  "SPIKE", "GHOUL", "CHEST", "ARMOR", "SWORN", "CLIMB", "GLINT", "SHADE", "FROWN", "SMASH",
  "CRASH", "PRANK", "CHEAT", "TRUMP", "DEALT", "JOKES", "DICES", "PAWNS", "ROOKS", "KINGS",
];

export const WORD5_VALID_SET: ReadonlySet<string> = new Set([
  ...WORD5_TARGETS,
  ...EXTRA_VALID_5,
]);

let recentWord5Pool: string[] = [];

export function pickNextWord5(): string {
  if (recentWord5Pool.length === 0) {
    recentWord5Pool = shuffleInPlace(
      Array.from(new Set(WORD5_TARGETS)).filter((w) => w.length === 5),
      getMatchRng("word5"),
    );
  }
  return recentWord5Pool.pop()!;
}
