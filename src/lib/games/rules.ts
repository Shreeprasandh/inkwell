import type { GameId } from "@/lib/ai/types";

export interface GameRuleBook {
  objective: string;
  rules: string[];
  controls: string[];
}

export const GAME_RULES: Record<GameId, GameRuleBook> = {
  chess: {
    objective: "Checkmate the opponent's King so it is under attack with no legal escape.",
    rules: [
      "White moves first. Standard FIDE rules including Castling (O-O / O-O-O), En Passant, and Pawn Promotion.",
      "Game ends on Checkmate, Stalemate, 50-move rule, or Insufficient Material.",
    ],
    controls: ["Click a piece to see legal moves; toggle [ ART: ASCII ] / [ ART: GLYPH ]."],
  },
  ludo: {
    objective: "Bring all 4 of your tokens out of your Home Yard, around the 52-tile track, and into the Center Crown first.",
    rules: [
      "Supports 2P, 3P, and 4P seating locally (select before rolling); Online mode plays 2P diagonal corners.",
      "Roll a 6 to deploy a token from your Yard onto your colored Start square.",
      "Rolling a 6, crowning a token, or capturing an opponent elsewhere grants a bonus roll. Stars (★) are safe zones.",
      "Exact roll is required to enter the final Center Crown.",
    ],
    controls: ["Press Space or click [ ROLL DIE ], then click a highlighted token or TOKEN # button."],
  },
  "snakes-ladders": {
    objective: "Reach tile 100 on the 10×10 board first.",
    rules: [
      "Supports 2P, 3P, and 4P racers locally (select before rolling); Online mode plays 2P.",
      "Ladders climb you up immediately; Snakes slide you down from head to tail.",
      "Exact roll is required to land on tile 100; rolling a 6 grants a bonus roll.",
    ],
    controls: ["Click [ ROLL DIE ] or press Space on your turn."],
  },
  uno: {
    objective: "Be the first player to empty your hand in Last Card.",
    rules: [
      "Supports 2P, 3P, and 4P tables locally (with Privacy Curtains in Pass & Play) or 2P Online.",
      "Match the top discard card by Color, Number, or Action symbol (SKIP, REVERSE, +2). WILD and WILD +4 let you pick the active color.",
      "When down to 2 cards, click [ ! CALL LAST CARD! ] before playing your next-to-last card or risk a +2 penalty.",
    ],
    controls: ["Click a highlighted playable card, or click [ + DRAW CARD ] if unable to play."],
  },
  rummy: {
    objective: "Arrange your 13 cards into valid sequences and sets (minimum 2 sequences including 1 Pure Sequence) and click [ DECLARE SHOW ].",
    rules: [
      "Each turn: draw 1 card from the Closed Deck or Open Discard Pile, then select a card and click [ DISCARD SELECTED ].",
      "First Life (Pure Sequence): 3+ consecutive same-suit cards with NO joker. Second Life: Pure or Impure Sequence (using Wild Joker).",
      "Remaining cards must form valid Sequences or Sets (3–4 same-rank different-suit cards).",
    ],
    controls: ["Click Deck or Discard to draw, use [ SORT SUIT ] / [ SORT RANK ] to organize, then select a card and click [ DISCARD SELECTED ]."],
  },
  ace: {
    objective: "Be the first player to empty your entire hand by shedding cards cleanly.",
    rules: [
      "Supports 2P, 3P, and 4P seats locally (Pass & Play uses Privacy Curtains).",
      "Player holding A♠ leads the opening trick; players must follow the led suit if holding one.",
      "If any player has no card of the led suit, they throw an off-suit card (CUT!), and the highest card of the led suit picks up the pile and leads next.",
      "If everyone follows suit, the pile clears and the highest-card player leads next.",
    ],
    controls: ["Click any highlighted playable card on your turn."],
  },
  bluff: {
    objective: "Empty your hand first by playing cards face-down and surviving Bluff challenges.",
    rules: [
      "Supports 2P, 3P, and 4P seats locally (with Pass & Play Privacy Curtains).",
      "Play 1–4 cards face-down claiming the active Rank, pass, or call [ ! CALL BLUFF ] on the last play (or [ CONCEDE ] if locked).",
      "If the previous player lied, they collect the pile; if truthful, the challenger picks up the pile.",
    ],
    controls: ["Select 1–4 cards, confirm rank, and click [ PLAY FACE DOWN ], [ PASS ], or [ ! CALL BLUFF ]."],
  },
  starfighter: {
    objective: "Survive infinite waves of ASCII alien formations and Mothership Bosses.",
    rules: [
      "Destroy all invaders in each wave to advance; every 3rd wave spawns a Mothership Boss (+1 life and shield restore on clear).",
      "In 2P Pass & Play mode, Player 1 and Player 2 play alternating runs to beat each other's high score.",
    ],
    controls: ["Move: ← / → or A / D · Fire: Space or W / ↑ · Touch: drag/tap canvas or split thumb controls."],
  },
  jumpman: {
    objective: "Dash through endless Sectors (1-1..1-4 → 2-1..∞), uncover secret caches, and chase high scores.",
    rules: [
      "Tap Space for low hops, HOLD Space/↑/W for high leaps; hold Shift to Sprint.",
      "Press ↓ / S atop glowing yellow Conduits to enter Secret Coin Vaults; jump under hidden overhead spots for secret +1 LIFE & Surge Shield caches.",
      "Clearing Sector 1-4 advances into faster infinite loops with +1 Life. 2P Pass & Play compares alternating run scores.",
    ],
    controls: ["Run: ← / → or A / D · Sprint: Shift · Jump: Space/W/↑ · Conduit: ↓/S · Touch: on-screen buttons or tap canvas."],
  },
  snake: {
    objective: "Eat glowing apples to grow your ASCII serpent, build combos, and warp through infinite stages.",
    rules: [
      "Eat 8 apples to clear a Stage and enter faster arenas with [#] barriers; timed Star Fruits (★) grant +50 bonus points.",
      "In 2P Pass & Play mode, Player 1 and Player 2 play alternating runs to compare high scores.",
    ],
    controls: ["Steer: Arrow keys / WASD, instant canvas swipe, or on-screen D-pad."],
  },
  arena: {
    objective: "Reduce your opponent's HP to 0 in turn-based tactical combat.",
    rules: [
      "STRIKE (14–18 DMG, +8 MP), HEAVY (24–30 DMG, -15 MP), GUARD (50% BLK, +15 MP), FOCUS (+12 HP, +12 MP), OVERDRIVE (38 DMG, -35 MP).",
    ],
    controls: ["Click combat buttons or press keys 1–5 on your turn."],
  },
  bingo: {
    objective: "Complete 5 lines (rows, columns, or diagonals) on your 5×5 grid to spell B-I-N-G-O first.",
    rules: [
      "Players alternate calling uncrossed numbers 1–25; numbers cross off on both 5×5 cards simultaneously.",
      "First player to reach 5 completed lines wins.",
    ],
    controls: ["Click [ ↻ SHUFFLE CARD ] before starting, then click any uncrossed number."],
  },
  "dots-boxes": {
    objective: "Capture more 1×1 boxes than your opponent by drawing the fourth side.",
    rules: [
      "Draw horizontal or vertical edges between dots; completing the 4th side claims the box and grants a bonus turn.",
    ],
    controls: ["Click any faint dashed line (· · · or ┆) between two dots."],
  },
  sos: {
    objective: "Score more S-O-S sequences than your opponent on the 6×6 grid.",
    rules: [
      "Place an S or O each turn; forming S-O-S in any line scores +1 and grants an extra turn.",
    ],
    controls: ["Pick [ S ] or [ O ], then click any empty cell."],
  },
  hangman: {
    objective: "Guess the hidden word before all 6 parts of the ASCII figure are drawn.",
    rules: [
      "Solo/Ollama plays curated or generated words; Pass & Play lets Player 1 set a secret word behind the Privacy Curtain.",
    ],
    controls: ["Click letter buttons or type A–Z directly on your keyboard."],
  },
  gomoku: {
    objective: "Place 5 stones of your color in an unbroken horizontal, vertical, or diagonal line.",
    rules: ["Played on a 13×13 intersection board; first to align 5 consecutive stones wins."],
    controls: ["Click any empty intersection (┼)."],
  },
  battleship: {
    objective: "Locate and sink all 5 vessels in the opponent's hidden 10×10 fleet.",
    rules: [
      "5 vessels: Carrier (5), Dreadnought (4), Cruiser (3), Submarine (3), Destroyer (2).",
      "In Pass & Play, review your shot result before passing behind the Privacy Curtain.",
    ],
    controls: ["Before firing, click [ ↻ SHUFFLE MY FLEET ] or tap a ship to rotate; click Enemy Radar to fire."],
  },
  connect4: {
    objective: "Connect 4 discs horizontally, vertically, or diagonally.",
    rules: ["Drop one disc per turn into any non-full column of the 7×6 rack."],
    controls: ["Click any column or press keys 1–7."],
  },
  "ultimate-ttt": {
    objective: "Win 3 mini-boards in a row on the 3×3 meta-grid.",
    rules: ["Your cell pick routes the opponent to that corresponding mini-board unless already decided."],
    controls: ["Click any open cell inside a glowing active quadrant."],
  },
  "liars-dice": {
    objective: "Out-bluff opponents and protect your 5 dice until others lose all theirs.",
    rules: [
      "Supports 2P, 3P, and 4P seats locally (with Privacy Curtains in Pass & Play).",
      "1s are WILD. Raise total QTY or Face value (2–6), or call LIAR! Wrong side loses 1 die.",
    ],
    controls: ["Adjust QTY and Face (2–6), then click [ PLACE BID ] or [ ! CALL LIAR ]."],
  },
  reversi: {
    objective: "Finish with more discs of your color on the 8×8 board.",
    rules: ["Bracket opponent discs in any straight line to flip them."],
    controls: ["Click any square marked (+)."],
  },
  checkers: {
    objective: "Capture all opponent pieces or leave them with no legal move.",
    rules: ["Captures are mandatory, multi-jumps continue until done (crowning ends the chain)."],
    controls: ["Click a highlighted piece, then click a target square [◎]."],
  },
  mancala: {
    objective: "Collect more seeds in your home store than your opponent.",
    rules: ["Sow counter-clockwise; land in Store for extra turn; land in empty own pit to capture opposite seeds."],
    controls: ["Click any non-empty pit on your side."],
  },
  "twenty-q": {
    objective: "Guess the hidden target within 20 questions.",
    rules: ["Answer YES, NO, or MAYBE; in Pass & Play, P1 sets a secret target and answers P2's typed guesses."],
    controls: ["Click [ YES ], [ NO ], or [ MAYBE ], or type guesses + click [ SUBMIT ] in Pass & Play."],
  },
  tictactoe: {
    objective: "Align 3 X or O marks in a row, column, or diagonal.",
    rules: [
      "Toggle between 3×3 Classic and Bolt 3-Mark (oldest 4th mark vanishes so matches never draw!).",
      "Ruthless Luna plays optimal Minimax search.",
    ],
    controls: ["Click any empty square or press keys 1–9."],
  },
  tetris: {
    objective: "Stack falling 7-bag tetrominoes cleanly, clear lines, and chase infinite levels.",
    rules: [
      "Clearing 4 lines at once scores a Back-to-Back Quad multiplier; every 10 lines increases Level endlessly.",
      "In 2P Pass & Play, P1 and P2 play alternating runs to beat each other's score.",
    ],
    controls: ["←/→ Move · ↑/X CW · Z CCW · ↓ Soft Drop · Space Hard Drop · C/Shift Hold · Swipe/Tap canvas or buttons · P Pause."],
  },
  minesweeper: {
    objective: "Uncover every safe cell on the grid without detonating a hidden mine.",
    rules: [
      "First click is always guaranteed safe with an empty 3×3 flood reveal. Click open numbers to chord-reveal when flags match.",
      "Choose 9×9 or 12×12 pre-match. In 2P Pass & Play, fastest clear or highest safe count wins.",
    ],
    controls: ["Tap uncovers · Right-click, Long-press (mobile), or [ FLAG MODE ] marks mines."],
  },
  blackjack: {
    objective: "Reach closer to 21 than Dealer Luna (or P2) without busting, and grow your chip stack.",
    rules: [
      "Natural Blackjack pays 3:2; Double Down and Split supported. House stands on hard 17 (Ruthless hits Soft 17).",
      "Cash out anytime after a settled hand to record your bankroll; in 2P Pass & Play, players alternate hands.",
    ],
    controls: ["Select $10/$25/$50/$100 wager → [ DEAL ], then [ HIT ], [ STAND ], [ DOUBLE ], or [ SPLIT ]."],
  },
  game2048: {
    objective: "Slide and merge matching tiles to forge 2048 — and keep going endlessly or bank early!",
    rules: [
      "Each move adds a 2 (90%) or 4 (10%) tile. Reaching 2048 unlocks [ BANK SCORE & FINISH ] or Endless 4096+ play.",
      "In 2P Pass & Play, P1 and P2 compare alternating run scores.",
    ],
    controls: ["Swipe on the board, use Arrow keys / WASD, or tap the D-pad controls."],
  },
  wordcrack: {
    objective: "Deduce the hidden 5-letter target word within 6 guesses in Lexicon.",
    rules: [
      "Green = exact letter & position; Amber = present elsewhere; Dark = absent.",
      "Difficulty controls word validation (Casual accepts any 5 letters; Tactical & Ruthless enforce the 5-letter dictionary). Pass & Play lets P1 set a secret word.",
    ],
    controls: ["Type A–Z / Backspace / Enter on your keyboard or tap the on-screen QWERTY keys."],
  },
  sudoku: {
    objective: "Fill every row, column, and 3×3 box with digits 1–9 without repeating.",
    rules: [
      "Difficulty sets starting clue density (Casual 42, Tactical 34, Ruthless 27). Making 3 mistakes ends the run.",
      "In 2P Pass & Play, players alternate puzzles to beat each other's completion score.",
    ],
    controls: ["Select a square and tap 1–9 · Press N for Pencil Notes · Backspace/Clear erases."],
  },
  breakout: {
    objective: "Smash every ASCII brick with your energy paddle and survive infinite regenerating walls.",
    rules: [
      "Catch [W] Wide Paddle, [M] Multi-Ball, and [L] Laser Cannon. 2P Pass & Play compares alternating high-score runs.",
    ],
    controls: ["Move with ←/→, A/D, or drag pointer/touch across canvas · Tap canvas / Space launches & fires Laser · P Pauses."],
  },
  "metro-business": {
    objective: "Outlast rivals to become sole Tycoon, or lead in Net Worth after Round 20 in Blitz mode.",
    rules: [
      "Own both streets in a color district (unmortgaged) to double base rent and construct up to 3 Houses and a Tower.",
      "Declining or being unable to afford an unowned deed immediately triggers a live multi-seat Auction starting at 50% value.",
      "Blitz (default) starts with $1,000 + 2 starter deeds for crisp 10-minute games; Classic plays until one player survives.",
    ],
    controls: ["Space or [ ROLL DICE ] moves clockwise · Tap any perimeter tile to inspect its rent schedule · Use DEEDS & TRADE tabs anytime on your turn."],
  },
  snooker: {
    objective: "Outscore your opponent in a 15-Red Classic or 6-Red Quick championship frame.",
    rules: [
      "Pot a Red (1 pt), then nominate and pot any Color (Yellow 2, Green 3, Brown 4, Blue 5, Pink 6, Black 7). Potted colors respot until all Reds are cleared.",
      "Once all Reds are cleared, clear Colors in ascending order (2 → 7). Tied frames after Black trigger Re-Spotted Black sudden death.",
      "Fouls award max(4, ball value) points to the opponent, who may Play or Pass Back. In-off scratches give Ball-in-Hand inside the D.",
    ],
    controls: ["Drag felt (or ←/→ keys) to aim · Drag Cue Strike Bar (or Space) to shoot · Drag Tip Spin for follow/draw/English · Hold Shift or [ FINE AIM ] for micro-aim."],
  },
  "eight-ball": {
    objective: "Clear your claimed group (Solids 1–7 or Stripes 9–15), then call a pocket and sink the 8-Ball legally.",
    rules: [
      "Break from behind the head string; legal break sinks a ball or drives 4+ object balls to rails. Table stays Open until the first legal post-break pot.",
      "Fouls (scratch, wrong group first, or no rail after contact) award Ball-in-Hand anywhere on the table (behind head string if break scratch).",
      "Once your group is cleared, tap any pocket ring (or pocket button) to call your pocket before striking the 8-Ball. Early 8-Ball, wrong pocket, or scratch on 8 loses instantly.",
    ],
    controls: ["Drag felt (or ←/→) to aim · Drag Strike Bar (or Space) to shoot · Tap pocket on 8-Ball · Drag Tip Spin for follow/draw/English."],
  },
  carrom: {
    objective: "Clear all 9 of your team's carrommen (and claim the +3 Red Queen) before rivals, or win on Points in 3P/4P FFA.",
    rules: [
      "White Team (Seats 1 & 3) pockets White carrommen; Black Team (Seats 2 & 4) pockets Black carrommen. In 3P or FFA Points, pot any piece for +1 pt.",
      "Red Queen (+3 bonus): pocket the Queen and immediately cover it with your own piece on that shot or your next continuous turn, else Queen respots at center.",
      "Striker Foul: pocketing the Striker returns 1 pocketed coin to center (or queues a debt until your next pot) and passes turn.",
    ],
    controls: ["Slide Striker slider (or A/D) · Drag board (or ←/→) to aim · Pull Strike Bar (or Space) to flick."],
  },
  "five-dice": {
    objective: "Maximize your 13-category scorecard across Upper Section (+35 bonus at 63+) and Lower Poker-style combinations.",
    rules: [
      "Roll 5 dice up to 3 times per turn. After roll 1 or 2, toggle any dice to lock them before re-rolling.",
      "Score at least 63 across Ones–Sixes to unlock the +35 Upper Bonus. Extra Five-of-a-Kind rolls after scoring 50 grant +100 bonus points & Joker wilds.",
      "Supports 1P Solo / Daily Seed, Pass & Play, 2–4P Bots, and Online P2P Party rooms.",
    ],
    controls: ["Space / R to roll · Keys 1–5 (or click die) to toggle hold · Click any glowing +N category button to score."],
  },
  darts501: {
    objective: "Count down from 501 (or 301) to exact zero before rivals, closing with a Double or Double Bull (50) in Double-Out mode.",
    rules: [
      "Each turn consists of a 3-dart visit. Triple ring = 3×, outer Double ring = 2×, Outer Bull = 25, Inner Double Bull = 50.",
      "Bust Rule: dropping below 0, landing on 1 (in Double-Out), or hitting 0 without a Double resets your score to your start-of-visit total.",
      "Built-in Checkout Chart highlights pro 1–3 dart finishes whenever your score enters checkout range (≤ 170).",
    ],
    controls: ["Aim on the bristle board (or WASD/Arrows) · Tap/Release board or Space to throw · Quick presets jump to T20 / T19 / BULL."],
  },
  callbreak: {
    objective: "Bid accurately and hit your trick quota across 3 or 5 rounds with Spades always acting as master trump.",
    rules: [
      "Callbreak (Solo 4P): bid 1–8 tricks; meet or beat bid for bid + 0.1 per overtrick, or lose -bid if short. Must beat current winner when following or ruffing.",
      "Spades 2v2 toggle: Seats 1 & 3 partner against Seats 2 & 4 with NIL (0-trick +100/-100) bids, sandbagging 10-bag penalty, and team scoring.",
      "Zero-leak seat isolation guarantees remote peers never receive rivals' hidden cards.",
    ],
    controls: ["Tap a bid pill (1–8 / NIL) · Tap any glowing legal card in hand to lead or follow."],
  },
  "texas-holdem": {
    objective: "Win your rivals' chips in No-Limit Texas Hold'em across Preflop, Flop, Turn, River, and Showdown.",
    rules: [
      "Two private hole cards combine with five shared community cards to form your highest 5-card poker hand.",
      "Side Pots resolve multi-way All-Ins accurately, and blinds double smoothly every 4 hands to prevent stalemates.",
      "Every hand publishes a SHA-256 deck commitment pre-deal and reveals the seed proof at Showdown.",
    ],
    controls: ["Fold / Check / Call / Raise with preset pot buttons or the continuous bet slider."],
  },
  "striker-hockey": {
    objective: "Defend your crease and smash the weighted puck past your opponent's goal line to 5, 7, or 9 goals.",
    rules: [
      "Mallets stay strictly in their respective table halves; puck speed inherits a portion of your strike velocity.",
      "In Pass & Play mode, two players can grip opposite sides simultaneously via multi-touch.",
      "Online P2P syncs live mallet motion while flipping Seat 2's rink view for intuitive upward shots.",
    ],
    controls: ["Mouse / touch-drag anywhere in your half (or WASD/Arrow keys)."],
  },
  "word-clusters": {
    objective: "Sort all 16 grid words into four hidden categories of 4 using at most 4 mistakes.",
    rules: [
      "Four tier difficulties progress from Yellow (Straightforward) → Green → Blue → Purple (Wordplay).",
      "Guessing 3 words of a group correctly displays a ONE AWAY hint before costing a life.",
      "Supports 1P Daily Seed with emoji grid sharing as well as 2P Head-to-Head group races.",
    ],
    controls: ["Tap 4 word tiles, then tap [ SUBMIT (4/4) ] · [ SHUFFLE ] rearranges unsorted tiles cleanly."],
  },
  solitaire: {
    objective: "Build all four Suit Foundations cleanly from Ace up to King in Draw-1 or Draw-3 Klondike.",
    rules: [
      "Tableau columns stack downward in alternating colors (Red on Black, King on empty slots).",
      "Once all Stock and face-down Tableau cards are exposed, tap [ ★ AUTO-COMPLETE ] to sweep the board.",
      "In 2P Online P2P, both players race the exact same seeded deal live via the Seeded Sprint meter.",
    ],
    controls: ["Tap card to select then tap destination, or double-click / double-tap a card for instant Auto-Move."],
  },
  "slice-arc": {
    objective: "Slash rising fruit arcs with fluid blade sweeps to chain multi-slice combos while avoiding iron mines.",
    rules: [
      "Classic mode gives 3 lives (dropping unsliced fruit costs a life; slicing a mine ends the run immediately).",
      "60s Blitz mode swaps instant-death mines for -10s penalties and awards Ice Freeze, Frenzy 2x, and multi-slice Dragon bursts.",
      "Slicing 3 or more fruit inside a single sweeping arc awards escalating combo multipliers and bonus points.",
    ],
    controls: ["Drag/swipe across the canvas (supports 2-finger dual blades on touch) · Keys 1–4 or Space quick-slash · P pauses."],
  },
  "prism-cascade": {
    objective: "Progress through evolving architectural stages — shattering Frost, harvesting target colors, dropping Golden Relics, or outscoring rivals in 2P Duel.",
    rules: [
      "Stages mode cycles 6 architectural board cutouts (Twin Pillars, Diamond Chamber, Hourglass Bridge, Cross Sanctum) with 2-layer Frost and Golden Relic drops.",
      "Match 4 in a line for Line Lasers, L/T for 3x3 Radial Bombs, and 5-in-a-row for Chromatic Prism Crystals — swap any two specials for 6 super-combos.",
      "Also play 30-Move Classic, 90s Blitz (+1s on 3x+ cascades), or 2P Shared-Board Duel (vs Luna, Pass & Play, or Live Online) with Match-4+ Bonus Turns.",
    ],
    controls: ["Swipe directly on a gem, tap two adjacent gems, or navigate with WASD/Arrows + Space."],
  },
  switchline: {
    objective: "Sprint endlessly along a crumbling ancient stone causeway above a misty gorge — vaulting chasms & flame logs, sliding under ruin arches, and turning 90° temple corners.",
    rules: [
      "Jump over blazing timber logs and broken bridge chasms; slide beneath moss-draped stone archways; dodge fallen basalt pillars.",
      "Watch for glowing carved stone turn arrows ahead — swipe or press Left/Right in the corner zone to whip into the next Temple Biome (+150 bonus).",
      "Grab Aegis Shields, Relic Magnets, and Sprint Surges (2x score + auto-turn invulnerability); pressing Down mid-air slams straight into a slide.",
    ],
    controls: ["Swipe Up/Down/Left/Right anywhere on the viewport or use WASD/Arrow keys + Space · P pauses."],
  },
  "curb-control": {
    objective: "Master 5 urban driving disciplines: Highway Near-Misses, Fuel Eco, Midnight Speed Run, Drift Alley, and Precision Bay Parking.",
    rules: [
      "Watch AI traffic for blinking amber turn signals — vehicles telegraph lane merges 1.1 seconds ahead.",
      "Weaving closely past cars at speed awards Near-Miss Graze streaks; Fuel Eco burns gas quadratically with speed, rewarding steady cruising.",
      "Precision Bay Park uses true D/R Ackermann steering — shift between Drive and Reverse to align and hold inside all 3 glowing bays.",
    ],
    controls: ["A/D or hold Left/Right halves to steer · W/S or cockpit GAS/BRAKE pedals · Space to Drift · G toggles D/R Gear in Park mode."],
  },
  wingbeat: {
    objective: "Glide an origami ink-swift through endless chamfered obsidian monolith calipers across 4 shifting atmospheric biomes.",
    rules: [
      "Every 10 gates shifts the sky biome (Twilight -> Monsoon Storm -> Aurora -> Solar Eclipse) and introduces gentle oscillating calipers.",
      "Thread golden Slipstream Rings suspended inside gaps for +3 bonus points.",
      "Earn Bronze (10), Silver (25), Gold (45), and Obsidian (75+) flight medals.",
    ],
    controls: ["Tap, click, or press Space / Up / W to beat wings · P pauses."],
  },
  "sentinel-maze": {
    objective: "Harvest every luminous energy node across 4 distinct architectural maze sectors while evading 4 specialized Sentinel Drones.",
    rules: [
      "Each Sentinel Drone uses a distinct hunting role: Pursuer (direct), Interceptor (ahead), Flanker (pincer), and Patrol.",
      "Collecting a pulsing Polarity Node flips all active drones vulnerable for escalating 200 -> 400 -> 800 -> 1600 takedown combos.",
      "Use side warp tunnels to escape tight corners and grab the Bonus Core Relic after clearing 40% of a sector.",
    ],
    controls: ["Swipe or use WASD/Arrow keys — turns buffer automatically ahead of intersections · P pauses."],
  },
  "orb-cannon": {
    objective: "Aim bank-shot glass orbs into the offset hex vault to pop 3+ clusters and drop massive floating avalanches.",
    rules: [
      "Detaching orbs from the top ceiling drops every unsupported orb below for +65 avalanche bonus points each.",
      "Watch for Rainbow Wild Orbs (match any adjacent cluster), Nova Bombs (2-ring radial blast), and Iron Blockers (must be dropped or blasted).",
      "Play Solo Endless Waves (ceiling drops after 5 non-matching shots) or 2P Vault Duel (vs Luna, Pass & Play, or Live Online).",
    ],
    controls: ["Aim & click/tap to fire · Tap the Next-Orb tray, right-click, or press C to swap loaded orbs."],
  },
  "ridge-torque": {
    objective: "Pilot a spring-damper suspension rover across procedural ridges across 4 gravity biomes without rolling over or draining the battery.",
    rules: [
      "Choose from 4 physics biomes: Rust Canyon, Lunar Ridge (low gravity!), Arctic Pass (slick ice), and Solar Dunes.",
      "Hold Gas in mid-air to pitch nose-up for Backflips (+350) or Brake to pitch nose-down for Frontflips (+350).",
      "Collect glowing emerald Battery Cells along the ridge to keep your motors charged.",
    ],
    controls: ["D / Right / Right Pedal: Gas & Pitch Up · A / Left / Left Pedal: Brake/Reverse & Pitch Down · P pauses."],
  },
  "spring-vault": {
    objective: "Vault continuously skyward across 4 altitude zones using obsidian ledges, sliding rails, recoil springs, and plasma thrusters.",
    rules: [
      "Wrap cleanly around left and right screen edges to reach distant platforms.",
      "Cracked amber glass slabs launch you once before shattering; emerald coil springs rocket you 1.85x higher.",
      "Grab Plasma Thrusters for invulnerable high-speed vertical climbs through Troposphere, Stratosphere, Orbital, and Deep Void.",
    ],
    controls: ["A / D, Left / Right arrows, or touch-drag horizontally to steer · P pauses."],
  },
  "signal-cross": {
    objective: "Hop as far forward as possible across city expressways, telegraphed bullet-train rails, and drifting river pontoons.",
    rules: [
      "Rail crossings flash twin red beacons 1.35 seconds before an express train rockets past — pause on safe plazas before crossing.",
      "On river canals, hop cleanly onto drifting timber rafts and ride them laterally before leaping to the next lane.",
      "Keep advancing steadily — the chase camera sweeps up behind idle runners.",
    ],
    controls: ["Tap / Click / Space hops forward · Swipe or WASD/Arrows hops in all 4 directions · P pauses."],
  },
  "rotor-spike": {
    objective: "Drive all queued tungsten pins into the spinning core without striking existing blades or hazard spikes.",
    rules: [
      "Speed profiles shift across stages — watch for steady, pulse, reverse-gear, and erratic boss rotors.",
      "Slice golden bonus nodes along the rim for extra score; every 5th stage locks a rotating Boss Core.",
      "One deflected blade ends the run immediately.",
    ],
    controls: ["Tap / Click / Space / W fires pin · P pauses · 2P alternates full runs."],
  },
  "spire-stack": {
    objective: "Stack oscillating slabs cleanly atop the spire column; any overhang slices away forever.",
    rules: [
      "Drop within strict alignment tolerance for a crisp Perfect lock — no material is lost and combo multiplies.",
      "Five consecutive Perfect drops trigger a harmonic surge that widens the slab back toward full deck span.",
      "Missing the spire base completely topples the tower.",
    ],
    controls: ["Tap / Click / Space / Down / Enter drops active slab · P pauses."],
  },
  "ivory-pulse": {
    objective: "Strike descending notes cleanly inside the 4-lane strike bar to sustain classical synth melodies.",
    rules: [
      "Hit within the Perfect window to build streaks and ignite up to a 4x Fever multiplier.",
      "Finish a public-domain opus without depleting your 3 tempo shields to enter a faster Encore loop.",
      "Pressing an empty lane or letting active keys fall off-screen drains a tempo shield.",
    ],
    controls: ["Tap 4 lanes directly or press D / F / J / K (also 1-4) · P pauses."],
  },
  "ion-drift": {
    objective: "Pilot a thruster rig through an infinite plasma reactor corridor, gathering ion arcs while dodging zappers.",
    rules: [
      "Hold thrust to climb smoothly and release to glide downward between spinning laser nodes.",
      "Right-edge exclamation brackets lock briefly before horizontal warheads fire along the row.",
      "Collect orbiting Aegis Shield orbs to survive one direct hull strike.",
    ],
    controls: ["Hold Space / W / Up / Pointer anywhere to fire ion thruster · P pauses."],
  },
  "siege-sling": {
    objective: "Shatter timber, glass, and stone fortifications with a torsion slingshot to eliminate every crimson sentinel core.",
    rules: [
      "Three ordnance types: Iron smashes heavy stone, Split fires three shards on mid-air tap, Blast detonates a shockwave.",
      "Chain structural collapses crush targets underneath falling debris.",
      "Clearing a fortress with unused shells awards a +500 conservation bonus per shell.",
    ],
    controls: ["Drag back on slingshot to aim trajectory · Click / Space mid-flight triggers Split or Blast · R retries stage."],
  },
  "tether-cut": {
    objective: "Snip suspended pendulum ropes and operate air vents to guide the gilded orb safely into the magnetic vault.",
    rules: [
      "Swipe rapidly across taut ropes or tap directly to cut tethers and release stored momentum.",
      "Click pneumatic air bellows for lateral gusts, ride auto-grab winch anchors, and pop buoyant bubbles on command.",
      "Sweep all 3 brass stars before entering the vault while avoiding spinning saw blades.",
    ],
    controls: ["Swipe or tap ropes to snip · Click bellows & bubbles to activate · R resets chamber · P pauses."],
  },
};
