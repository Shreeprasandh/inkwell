"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
const SUITS = ["♠", "♥", "♦", "♣"] as const;

interface RCard {
  id: number;
  rank: (typeof RANKS)[number];
  suit: (typeof SUITS)[number];
}

function rankVal(r: (typeof RANKS)[number]): number {
  return RANKS.indexOf(r);
}

function createRummyDeal() {
  const deck: RCard[] = [];
  let id = 1;
  for (let d = 0; d < 2; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({ id: id++, rank, suit });
      }
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const wildCard = deck.pop()!;
  const p1 = deck.splice(0, 13);
  const p2 = deck.splice(0, 13);
  const discard = [deck.pop()!];
  return { deck, p1, p2, discard, wildRank: wildCard.rank };
}

function isValidRummyHand(cards: RCard[], wildRank: (typeof RANKS)[number]): {
  hasPure: boolean;
  hasSecondLife: boolean;
  validShow: boolean;
} {
  // Check pure sequence of length >= 3
  let hasPure = false;
  let usedPureIds = new Set<number>();

  for (const suit of SUITS) {
    const suited = cards
      .filter((c) => c.suit === suit)
      .sort((a, b) => rankVal(a.rank) - rankVal(b.rank));
    for (let i = 0; i < suited.length; i++) {
      const seq = [suited[i]];
      for (let j = i + 1; j < suited.length; j++) {
        if (rankVal(suited[j].rank) === rankVal(seq[seq.length - 1].rank) + 1) {
          seq.push(suited[j]);
        }
      }
      if (seq.length >= 3) {
        hasPure = true;
        usedPureIds = new Set(seq.slice(0, 3).map((c) => c.id));
        break;
      }
    }
    if (hasPure) break;
  }

  if (!hasPure) return { hasPure: false, hasSecondLife: false, validShow: false };

  // Greedy meld solver on remaining 10 cards with wilds
  const rest = cards.filter((c) => !usedPureIds.has(c.id));
  const wilds = rest.filter((c) => c.rank === wildRank);
  const nonWilds = rest.filter((c) => c.rank !== wildRank);

  // Check if at least one more sequence exists (pure or with wilds)
  let seqCount = 0;
  const used = new Set<number>();
  let wildLeft = wilds.length;

  for (const suit of SUITS) {
    const suited = nonWilds
      .filter((c) => c.suit === suit && !used.has(c.id))
      .sort((a, b) => rankVal(a.rank) - rankVal(b.rank));
    for (let i = 0; i < suited.length; i++) {
      if (used.has(suited[i].id)) continue;
      const run = [suited[i]];
      let gapNeed = 0;
      for (let j = i + 1; j < suited.length; j++) {
        const diff = rankVal(suited[j].rank) - rankVal(run[run.length - 1].rank);
        if (diff === 1) run.push(suited[j]);
        else if (diff === 2 && wildLeft > gapNeed) {
          gapNeed++;
          run.push(suited[j]);
        }
      }
      if (run.length + (wildLeft - gapNeed) >= 3 && run.length >= 2) {
        const takeWild = Math.max(gapNeed, 3 - run.length);
        if (takeWild <= wildLeft) {
          wildLeft -= takeWild;
          run.forEach((c) => used.add(c.id));
          seqCount++;
        }
      }
    }
  }

  // Remaining nonWilds grouped into sets of 3-4
  const rem = nonWilds.filter((c) => !used.has(c.id));
  const byRank = new Map<string, RCard[]>();
  rem.forEach((c) => byRank.set(c.rank, [...(byRank.get(c.rank) ?? []), c]));

  let deadwood = 0;
  byRank.forEach((group) => {
    const uniqueSuits = new Set(group.map((c) => c.suit)).size;
    if (uniqueSuits >= 3) {
      // Valid set
    } else if (uniqueSuits + wildLeft >= 3 && uniqueSuits === group.length) {
      wildLeft -= 3 - uniqueSuits;
    } else {
      deadwood += group.length;
    }
  });

  const hasSecondLife = seqCount >= 1;
  return { hasPure, hasSecondLife, validShow: hasPure && hasSecondLife && deadwood === 0 };
}

export function RummyGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [init] = useState(() => createRummyDeal());
  const [deck, setDeck] = useState<RCard[]>(init.deck);
  const [discard, setDiscard] = useState<RCard[]>(init.discard);
  const [p1Hand, setP1Hand] = useState<RCard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<RCard[]>(init.p2);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [phase, setPhase] = useState<"draw" | "discard">("draw");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [winner, setWinner] = useState<1 | 2 | null>(null);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;
  const activeHand = turn === 1 || config.opponent !== "friend" ? p1Hand : p2Hand;
  const handEval = useMemo(() => isValidRummyHand(activeHand, init.wildRank), [activeHand, init.wildRank]);

  useEffect(() => {
    if (winner === 1) onStatusChange("RUMMY SHOW! PLAYER 1 WINS!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "RUMMY SHOW! PLAYER 2 WINS!" : "LUNA DECLARED RUMMY SHOW!");
    else
      onStatusChange(
        turn === 1
          ? `P1 TURN (${phase.toUpperCase()}) · WILD: ${init.wildRank}`
          : config.opponent === "friend"
            ? `P2 TURN (${phase.toUpperCase()}) · WILD: ${init.wildRank}`
            : "LUNA SORTING MELDS...",
      );
  }, [winner, turn, phase, init.wildRank, config.opponent, onStatusChange]);

  const drawCard = useCallback(
    (source: "deck" | "discard") => {
      if (winner || phase !== "draw") return;
      let drawn: RCard | undefined;
      if (source === "discard" && discard.length > 0) {
        const nextD = [...discard];
        drawn = nextD.pop();
        setDiscard(nextD);
      } else {
        const nextDeck = deck.length > 0 ? [...deck] : createRummyDeal().deck;
        drawn = nextDeck.pop();
        setDeck(nextDeck);
      }
      if (!drawn) return;
      sfx.drop();
      if (turn === 1) setP1Hand((h) => [...h, drawn]);
      else setP2Hand((h) => [...h, drawn]);
      setPhase("discard");
    },
    [winner, phase, discard, deck, turn],
  );

  const discardCard = useCallback(
    (cardId: number) => {
      if (winner || phase !== "discard") return;
      const cur = turn === 1 ? p1Hand : p2Hand;
      const card = cur.find((c) => c.id === cardId);
      if (!card) return;
      const nextHand = cur.filter((c) => c.id !== cardId);
      if (turn === 1) setP1Hand(nextHand);
      else setP2Hand(nextHand);

      setDiscard((d) => [...d, card]);
      setSelectedId(null);
      setPhase("draw");
      sfx.click();

      setTurn(turn === 1 ? 2 : 1);
      if (config.opponent === "friend") setCurtainOpen(false);
    },
    [winner, phase, turn, p1Hand, p2Hand, config.opponent],
  );

  const declareShow = useCallback(() => {
    if (winner || phase !== "discard" || !selectedId) return;
    const rem = activeHand.filter((c) => c.id !== selectedId);
    const check = isValidRummyHand(rem, init.wildRank);
    if (!check.validShow) {
      onCommentary("Invalid Show! Need Pure Sequence + 2nd Sequence + valid sets.");
      sfx.explosion();
      return;
    }
    setWinner(turn);
    emitAsciiFx("win");
    if (turn === 1 || config.opponent === "friend") sfx.win();
    else sfx.lose();
  }, [winner, phase, selectedId, activeHand, init.wildRank, turn, config.opponent, onCommentary]);

  useEffect(() => {
    if (!isAiTurn) return;
    if (phase === "draw") {
      const t = setTimeout(() => {
        const top = discard[discard.length - 1];
        const takeOpen =
          top && (top.rank === init.wildRank || p2Hand.some((c) => c.suit === top.suit && Math.abs(rankVal(c.rank) - rankVal(top.rank)) === 1));
        drawCard(takeOpen ? "discard" : "deck");
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    } else {
      const t = setTimeout(() => {
        // Check if AI can declare Show
        for (const cand of p2Hand) {
          const rem = p2Hand.filter((c) => c.id !== cand.id);
          if (isValidRummyHand(rem, init.wildRank).validShow) {
            setWinner(2);
            emitAsciiFx("win");
            sfx.lose();
            getOpponentComment(config, "Rummy", "Valid Show!", "win").then(onCommentary);
            return;
          }
        }
        // Discard least connected non-wild card
        const nonWild = p2Hand.filter((c) => c.rank !== init.wildRank);
        const pool = nonWild.length > 0 ? nonWild : p2Hand;
        const drop = pool[Math.floor(Math.random() * pool.length)];
        discardCard(drop.id);
        getOpponentComment(config, "Rummy", `Discarded ${drop.rank}${drop.suit}.`, "move").then(onCommentary);
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    }
  }, [isAiTurn, phase, discard, p2Hand, init.wildRank, config, drawCard, discardCard, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#34d399"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const topDiscard = discard[discard.length - 1];

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex flex-wrap items-center justify-center gap-4 text-xs">
        <span className="text-[#facc15] font-bold">WILD JOKER: {init.wildRank}</span>
        <span className="text-[#7c8296]">|</span>
        <span className={handEval.hasPure ? "text-[#4ade80]" : "text-[#7c8296]"}>
          PURE SEQ {handEval.hasPure ? "✓" : "○"}
        </span>
        <span className={handEval.hasSecondLife ? "text-[#4ade80]" : "text-[#7c8296]"}>
          2ND LIFE {handEval.hasSecondLife ? "✓" : "○"}
        </span>
      </div>

      {/* Draw & Discard Piles */}
      <div className="flex items-center gap-6 border border-[#193329] bg-[#060b09]/90 px-8 py-4">
        <button
          type="button"
          disabled={isAiTurn || phase !== "draw" || Boolean(winner)}
          onClick={() => drawCard("deck")}
          className="border border-[#34d399] px-4 py-2 text-xs font-bold text-[#34d399] disabled:opacity-35 cursor-pointer hover:bg-emerald-500/10"
        >
          <pre className="leading-tight">{"┌─────┐\n│DECK │\n│DRAW │\n└─────┘"}</pre>
        </button>

        <button
          type="button"
          disabled={isAiTurn || phase !== "draw" || !topDiscard || Boolean(winner)}
          onClick={() => drawCard("discard")}
          className="border border-[#facc15] px-4 py-2 text-xs font-bold text-[#facc15] disabled:opacity-35 cursor-pointer hover:bg-yellow-500/10"
        >
          <pre className="leading-tight">
            {topDiscard
              ? `┌─────┐\n│ ${topDiscard.rank.padEnd(2, " ")}  │\n│  ${topDiscard.suit}  │\n└─────┘`
              : "EMPTY"}
          </pre>
        </button>
      </div>

      {/* Hand Actions */}
      <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => {
            sfx.click();
            const sortFn = (a: RCard, b: RCard) =>
              SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || rankVal(a.rank) - rankVal(b.rank);
            if (turn === 1) setP1Hand((h) => [...h].sort(sortFn));
            else setP2Hand((h) => [...h].sort(sortFn));
          }}
          className="px-3 py-1 border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
        >
          [ SORT SUIT ]
        </button>
        <button
          type="button"
          onClick={() => {
            sfx.click();
            const sortFn = (a: RCard, b: RCard) => rankVal(a.rank) - rankVal(b.rank);
            if (turn === 1) setP1Hand((h) => [...h].sort(sortFn));
            else setP2Hand((h) => [...h].sort(sortFn));
          }}
          className="px-3 py-1 border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
        >
          [ SORT RANK ]
        </button>
        {!isAiTurn && phase === "discard" && selectedId && (
          <>
            <button
              type="button"
              onClick={() => discardCard(selectedId)}
              className="px-4 py-1.5 font-bold border border-[#34d399] text-[#34d399] cursor-pointer"
            >
              [ DISCARD SELECTED ]
            </button>
            <button
              type="button"
              onClick={declareShow}
              className="px-4 py-1.5 font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
            >
              [ ★ DECLARE SHOW ]
            </button>
          </>
        )}
      </div>

      {/* 13/14-Card Hand */}
      <div className="flex flex-wrap justify-center gap-1.5 max-w-4xl">
        {activeHand.map((c) => {
          const sel = selectedId === c.id;
          const isWild = c.rank === init.wildRank;
          const red = c.suit === "♥" || c.suit === "♦";
          return (
            <button
              key={c.id}
              type="button"
              disabled={isAiTurn || Boolean(winner)}
              onClick={() => {
                sfx.click();
                setSelectedId(sel ? null : c.id);
              }}
              className={`p-1 border transition-all cursor-pointer ${
                sel ? "-translate-y-2 border-[#34d399] bg-[#34d399]/15" : isWild ? "border-[#facc15]/60 bg-[#0b100d]" : "border-[#27272a] bg-[#080d0a]"
              }`}
              style={{ color: red ? "#fb7185" : "#e2e8f0" }}
            >
              <pre className="text-[11px] leading-tight font-bold">
                {`┌───┐\n│${c.rank.padEnd(2, " ")}${isWild ? "*" : " "}│\n│ ${c.suit} │\n└───┘`}
              </pre>
            </button>
          );
        })}
      </div>
    </div>
  );
}
