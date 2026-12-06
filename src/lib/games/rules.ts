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
      "White moves first. Pieces move according to standard FIDE chess rules.",
      "Castling (O-O / O-O-O) is legal if neither the King nor Rook has moved, squares between are empty, and the King does not start in, pass through, or land in check.",
      "En Passant captures are legal immediately after an opponent pawn advances two squares beside yours.",
      "Pawns reaching the 8th rank promote to Queen, Rook, Bishop, or Knight.",
      "Game ends on Checkmate, Stalemate (no legal moves while not in check), 50-move rule, or Insufficient Material.",
    ],
    controls: [
      "Click any highlighted piece to reveal legal destination squares.",
      "Click a destination square to move; choose promotion piece when prompted.",
    ],
  },
  battleship: {
    objective: "Locate and sink all 5 ships in the opponent's hidden 10x10 fleet.",
    rules: [
      "Each fleet has 5 vessels: Carrier (5), Battleship (4), Cruiser (3), Submarine (3), Destroyer (2).",
      "Ships cannot overlap or extend outside the 10x10 grid.",
      "Players alternate firing torpedoes at coordinates. Hits (✕) mark ship segments; Misses (·) mark empty water.",
      "When every segment of a ship is hit, that vessel is sunk.",
      "In Pass & Play, review your shot result, then pass control behind the Privacy Curtain.",
    ],
    controls: [
      "Before firing, click [ SHUFFLE FLEETS ] or click a ship on your own grid to rotate/relocate it.",
      "Click any unexplored cell on the Enemy Radar to fire.",
    ],
  },
  connect4: {
    objective: "Connect 4 of your discs horizontally, vertically, or diagonally.",
    rules: [
      "Players take turns dropping one disc into any non-full column of the 7x6 grid.",
      "Gravity pulls each disc to the lowest open slot in that column.",
      "First player to align 4 consecutive discs wins. Full board with no line of 4 is a draw.",
    ],
    controls: [
      "Click any column or press keys 1–7 to drop a disc.",
    ],
  },
  "ultimate-ttt": {
    objective: "Win 3 mini-boards in a row on the 3x3 meta-grid.",
    rules: [
      "The grid consists of 9 mini Tic-Tac-Toe boards arranged 3x3 (#1–#9).",
      "The cell you pick inside a mini-board determines which mini-board your opponent must play in next.",
      "If sent to a mini-board that is already won or full, the opponent may play in any open mini-board.",
      "Winning a mini-board claims that quadrant on the meta-grid. First to 3 quadrants in a line wins.",
    ],
    controls: [
      "Click any open cell inside a glowing active quadrant.",
    ],
  },
  "liars-dice": {
    objective: "Out-bluff opponents and protect your 5 dice until others lose all theirs.",
    rules: [
      "Each player rolls 5 hidden dice. 1s (⚀) are WILD and count toward any face value.",
      "On your turn, either raise the bid (higher quantity, or same quantity with higher face) OR call LIAR! on the previous bid.",
      "When LIAR! is called, all dice are revealed. If the actual count of the bid face (+ 1s) meets or exceeds the bid, the caller loses 1 die; otherwise the bidder loses 1 die.",
      "Last player with at least 1 die wins.",
    ],
    controls: [
      "Adjust QTY and Face, then click [ PLACE BID ] or [ ! CALL LIAR ].",
    ],
  },
  reversi: {
    objective: "Finish with more discs of your color on the 8x8 board.",
    rules: [
      "Place a disc so it brackets one or more opponent discs in a straight line (horizontal, vertical, or diagonal).",
      "All bracketed opponent discs flip to your color.",
      "If you have no legal flanking move, your turn passes automatically.",
      "Game ends when neither player can move; highest disc count wins.",
    ],
    controls: [
      "Click any square marked with (+) to place and flip.",
    ],
  },
  checkers: {
    objective: "Capture all opponent pieces or block them from having any legal move.",
    rules: [
      "Pieces move diagonally forward one square onto dark squares.",
      "Captures are MANDATORY: if a diagonal jump over an adjacent enemy piece is available, you must take it.",
      "Multi-jumps: if the landing square offers another capture with the same piece, you must continue jumping (crowning ends the chain).",
      "Reaching the far row crowns a piece as King (♔/♕), allowing diagonal movement and jumps backward as well as forward.",
    ],
    controls: [
      "Click a highlighted piece, then click a target square (◎).",
    ],
  },
  mancala: {
    objective: "Collect more seeds in your home store than your opponent.",
    rules: [
      "Each player controls 6 pits on their side (4 seeds each) and the large Store to their right.",
      "Pick a non-empty pit on your side to sow all its seeds counter-clockwise, one per pit, skipping the opponent's Store.",
      "Extra Turn: If your last seed lands in your own Store, take another turn immediately.",
      "Capture: If your last seed lands in an empty pit on your side and the opposite pit has seeds, capture both into your Store.",
      "When one side's 6 pits are empty, the other player collects their remaining seeds and the highest Store wins.",
    ],
    controls: [
      "Click any non-empty pit on your side to sow seeds.",
    ],
  },
  arena: {
    objective: "Reduce your opponent's HP to 0 in turn-based tactical combat.",
    rules: [
      "Each fighter starts with 100 HP and 40 MP (max 60 MP).",
      "STRIKE deals 14–18 DMG and restores +8 MP.",
      "HEAVY (-15 MP) deals 24–30 DMG.",
      "GUARD halves incoming damage (rounded down) on the next turn and restores +15 MP.",
      "FOCUS heals +12 HP and restores +12 MP.",
      "OVERDRIVE (-35 MP) unleashes 38 DMG (19 if guarded).",
    ],
    controls: [
      "Click any combat action button or press keys 1–5 on your turn.",
    ],
  },
  "twenty-q": {
    objective: "Guess the hidden target within 20 questions.",
    rules: [
      "Solo / Ollama Mode: Think of any concrete noun, animal, or object. Answer YES, NO, or MAYBE as the engine narrows down the possibilities.",
      "Pass & Play Mode: Player 1 enters a secret word and locks it behind the Privacy Curtain. Player 2 has 20 questions/guesses to crack it.",
    ],
    controls: [
      "Click [ YES ], [ NO ], or [ MAYBE ] in solo mode, or submit guesses with Enter in Pass & Play.",
    ],
  },
};
