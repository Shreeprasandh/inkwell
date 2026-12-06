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
      "Roll a 6 to deploy a token from your Yard onto your colored Start square.",
      "Rolling a 6 or capturing an opponent token grants a bonus roll.",
      "Stars (★) are safe zones where no token can be captured; landing on an opponent token elsewhere sends it back to its Yard.",
      "Exact roll is required to enter the final Center Crown.",
    ],
    controls: ["Press Space or click [ ROLL DIE ], then click a highlighted token to move."],
  },
  "snakes-ladders": {
    objective: "Reach tile 100 on the 10x10 board first.",
    rules: [
      "Roll the die and hop forward tile by tile.",
      "Ladders climb you up immediately; Snakes slide you down from head to tail.",
      "Exact roll required to finish on tile 100; rolling a 6 grants a bonus roll.",
    ],
    controls: ["Click [ ROLL DIE ] or press Space on your turn."],
  },
  uno: {
    objective: "Be the first player to empty your hand of all UNO cards.",
    rules: [
      "Match the top discard card by Color, Number, or Action symbol (SKIP, REVERSE, +2).",
      "WILD and WILD +4 can be played anytime to choose the active color.",
      "Press [ ! UNO! ] when playing down to your final card or risk a +2 penalty.",
    ],
    controls: ["Click a highlighted playable card, or click [ DRAW ] if stuck."],
  },
  rummy: {
    objective: "Arrange your 13 cards into valid sequences and sets (minimum 2 sequences including 1 Pure Sequence) and click [ DECLARE SHOW ].",
    rules: [
      "Each turn: draw 1 card from the Closed Deck or Open Discard Pile, then discard 1 card.",
      "First Life (Pure Sequence): 3+ consecutive same-suit cards with NO joker.",
      "Second Life: Pure or Impure Sequence (using Wild Joker).",
      "Remaining cards must form valid Sequences or Sets (3–4 same-rank different-suit cards).",
    ],
    controls: ["Click Deck or Discard to draw, then click a card in your hand and [ DISCARD ]."],
  },
  ace: {
    objective: "Empty your entire hand first — the last player left holding cards is crowned Donkey (Ace).",
    rules: [
      "Player holding A♠ leads the opening trick.",
      "Players must follow the led suit if they have one.",
      "If any player has no card of the led suit, they throw any off-suit card (CUT!), and the player with the highest card of the led suit picks up all cards on the table and leads next.",
      "If everyone follows suit, the pile clears and the highest-card player leads the next trick.",
    ],
    controls: ["Click any highlighted playable card on your turn."],
  },
  bluff: {
    objective: "Empty your hand first by playing cards face-down and surviving Bluff checks.",
    rules: [
      "Play 1 to 4 cards face-down and declare them as the active Rank (truthfully or bluffing!).",
      "Next player either plays cards claiming the same Rank (or passes) OR calls [ ! CALL BLUFF ].",
      "If the previous player lied, they pick up the entire center pile; if they told the truth, the challenger picks up the pile.",
    ],
    controls: ["Select 1–4 cards, choose/confirm the declared rank, and click [ PLAY FACE DOWN ] or [ ! CALL BLUFF ]."],
  },
  starfighter: {
    objective: "Survive infinite waves of ASCII alien formations and Mothership Bosses.",
    rules: [
      "Destroy all invaders in each wave to advance infinitely; every 3rd wave spawns a scaling Mothership Boss.",
      "Defeating a Boss grants +1 extra life and restores your 3 shield bunkers.",
      "In Pass & Play mode, Player 1 and Player 2 alternate runs to compare high scores.",
    ],
    controls: ["Move: ← / → or A / D · Fire: Space or W / ↑ (or on-screen buttons)."],
  },
  jumpman: {
    objective: "Run through endless Worlds (1-1..1-4 → 2-1..∞), uncover hidden secrets, and chase high scores.",
    rules: [
      "Tap Space for low hops, HOLD Space/↑/W for high soaring leaps. Hold Shift to Sprint.",
      "Press ↓ / S atop glowing yellow Warp Pipes to enter Secret Coin Vaults; jump under empty overhead spaces for invisible [★] 1-UP & Starman blocks.",
      "Clearing the Ash Fortress Axe unlocks the next Heroic World (2-1, 3-1, ... ∞) with faster foes and +1 Life.",
    ],
    controls: ["Run: ← / → or A / D · Sprint: Shift · Jump (Tap/Hold): Space, W, or ↑ · Warp Pipe: ↓ or S."],
  },
  snake: {
    objective: "Eat glowing apples to grow your ASCII serpent, build combos, and warp through infinite stages.",
    rules: [
      "Eat 8 apples to clear a Stage (+100 × stage bonus) and unlock faster infinite arenas with new obstacle layouts.",
      "Grab timed Golden Star Fruits (★) before they vanish for +50 bonus points; eat apples rapidly for up to ×5 combo.",
      "Avoid arena borders, red [#] stage barriers, and your own growing tail.",
    ],
    controls: ["Steer: Arrow keys or W / A / S / D (or on-screen directional buttons)."],
  },
  arena: {
    objective: "Reduce your opponent's HP to 0 in turn-based tactical combat.",
    rules: [
      "STRIKE (14–18 DMG, +8 MP), HEAVY (24–30 DMG, -15 MP), GUARD (50% BLK, +15 MP), FOCUS (+12 HP, +12 MP), OVERDRIVE (38 DMG, -35 MP).",
    ],
    controls: ["Click combat buttons or press keys 1–5 on your turn."],
  },
  bingo: {
    objective: "Complete 5 lines (rows, columns, or diagonals) on your 5x5 grid to spell B-I-N-G-O first.",
    rules: [
      "Players alternate calling uncrossed numbers 1–25; numbers cross off on both boards simultaneously.",
      "First player to reach 5 completed lines wins.",
    ],
    controls: ["Click [ ↻ SHUFFLE CARD ] before starting, then click any uncrossed number."],
  },
  "dots-boxes": {
    objective: "Capture more 1x1 boxes than your opponent by drawing the fourth side.",
    rules: [
      "Draw horizontal or vertical edges between dots; completing the 4th side claims the box and grants a bonus turn.",
    ],
    controls: ["Click any faint dashed line (· · · or ┆) between two dots."],
  },
  sos: {
    objective: "Score more S-O-S sequences than your opponent on the 6x6 grid.",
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
    rules: ["Played on a 13x13 intersection board; first to align 5 consecutive stones wins."],
    controls: ["Click any empty intersection (┼)."],
  },
  battleship: {
    objective: "Locate and sink all 5 ships in the opponent's hidden 10x10 fleet.",
    rules: [
      "5 vessels: Carrier (5), Battleship (4), Cruiser (3), Submarine (3), Destroyer (2).",
      "In Pass & Play, review your shot result before passing behind the Privacy Curtain.",
    ],
    controls: ["Before firing, click [ SHUFFLE MY FLEET ] or click a ship to rotate; click Enemy Radar to fire."],
  },
  connect4: {
    objective: "Connect 4 discs horizontally, vertically, or diagonally.",
    rules: ["Drop one disc per turn into any non-full column of the 7x6 grid."],
    controls: ["Click any column or press keys 1–7."],
  },
  "ultimate-ttt": {
    objective: "Win 3 mini-boards in a row on the 3x3 meta-grid.",
    rules: ["Your cell pick routes the opponent to that corresponding mini-board unless already decided."],
    controls: ["Click any open cell inside a glowing active quadrant."],
  },
  "liars-dice": {
    objective: "Out-bluff opponents and protect your 5 dice until others lose all theirs.",
    rules: ["1s are WILD. Raise the bid or call LIAR! Wrong side loses 1 die."],
    controls: ["Adjust QTY and Face, then click [ PLACE BID ] or [ ! CALL LIAR ]."],
  },
  reversi: {
    objective: "Finish with more discs of your color on the 8x8 board.",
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
    rules: ["Answer YES, NO, or MAYBE; in Pass & Play, P1 sets a secret word for P2."],
    controls: ["Click [ YES ], [ NO ], or [ MAYBE ], or press Enter in Pass & Play."],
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
      "Clearing 4 lines at once scores a Back-to-Back Tetris multiplier.",
      "Every 10 cleared lines increases Level and drop speed endlessly.",
    ],
    controls: ["←/→ Move · ↑/X Rotate · ↓ Soft Drop · Space Hard Drop · C Hold · P Pause."],
  },
  minesweeper: {
    objective: "Uncover every safe cell on the grid without detonating a hidden mine.",
    rules: [
      "Your very first click is always guaranteed safe with an empty 3×3 flood reveal.",
      "Click an already revealed number when adjacent flags match its count to chord-reveal neighbors.",
    ],
    controls: ["Click reveals · Right-click or [ ⚑ FLAG MODE ] marks mines · Choose 9×9 or 12×12 before starting."],
  },
  blackjack: {
    objective: "Reach closer to 21 than Dealer Luna without busting, and grow your chip stack.",
    rules: [
      "Natural Blackjack pays 3:2. Double Down doubles your wager for 1 final card; matching cards can Split into two hands.",
      "House stands on hard 17 (Ruthless hits Soft 17). Cash out anytime after a settled hand to bank your high score.",
    ],
    controls: ["Select $10/$25/$50/$100 wager → [ DEAL ], then [ HIT ], [ STAND ], [ DOUBLE ], or [ SPLIT ]."],
  },
  game2048: {
    objective: "Slide and merge matching numbered tiles to forge 2048 — and keep going endlessly!",
    rules: [
      "Every swipe adds a random 2 (90%) or 4 (10%) tile.",
      "Reaching 2048 unlocks Infinite Mode toward 4096, 8192, and beyond until no moves remain.",
    ],
    controls: ["Swipe on the board, use Arrow keys / WASD, or tap on-screen D-pad controls."],
  },
  wordcrack: {
    objective: "Deduce the hidden 5-letter target word within 6 guesses.",
    rules: [
      "Green = exact letter & position; Amber = letter exists elsewhere; Dark = absent (handles duplicate letters strictly).",
      "In Pass & Play, Player 1 enters a secret 5-letter word behind the Privacy Curtain for Player 2 to crack.",
    ],
    controls: ["Type A–Z / Backspace / Enter on your keyboard or tap the on-screen QWERTY keys."],
  },
  sudoku: {
    objective: "Fill every row, column, and 3×3 box with digits 1 through 9 without repeating.",
    rules: [
      "Difficulty controls starting clue density (Casual 42, Tactical 34, Ruthless 27).",
      "Making 3 invalid entries ends the attempt; use Notes mode to pencil candidates safely.",
    ],
    controls: ["Click a cell and press 1–9 (or tap keypad) · Press N for Pencil Notes · Backspace clears."],
  },
  breakout: {
    objective: "Smash every ASCII brick with your energy paddle and survive infinite regenerating walls.",
    rules: [
      "Angle shots off the left/right edges of your paddle to steer around armor bricks.",
      "Catch falling power-ups: [W] Wide Paddle, [M] Multi-Ball, and [L] Laser Cannon (fire with Space).",
    ],
    controls: ["Move with ←/→, A/D, or drag pointer across screen · Launch/Fire with Space · P Pauses."],
  },
};
