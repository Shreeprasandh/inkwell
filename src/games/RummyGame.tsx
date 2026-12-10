"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import {
  createStandardDeck,
  refillStockFromDiscard,
  SUITS,
  type PlayingCard,
  type Rank,
} from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const RANKS_LOW = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

function rankLow(r: Rank): number {
  return RANKS_LOW.indexOf(r);
}

/**
 * Generates all valid pure sequences of length >= 3 (including Ace-high Q-K-A) without duplicate cards.
 */
function findPureSequences(cards: PlayingCard[]): PlayingCard[][] {
  const results: PlayingCard[][] = [];
  for (const suit of SUITS) {
    const suited = cards.filter((c) => c.suit === suit);
    for (const highAce of [false, true]) {
      const val = (r: Rank) => (highAce && r === "A" ? 13 : rankLow(r));
      const sorted = [...suited].sort((a, b) => val(a.rank) - val(b.rank));
      // Group strictly distinct ranks in suit (in 2-deck game avoid using duplicate rank inside same sequence)
      const byVal = new Map<number, PlayingCard>();
      for (const c of sorted) {
        const v = val(c.rank);
        if (!byVal.has(v)) byVal.set(v, c);
      }
      const vals = Array.from(byVal.keys()).sort((a, b) => a - b);
      for (let i = 0; i < vals.length; i++) {
        const run: PlayingCard[] = [byVal.get(vals[i])!];
        for (let j = i + 1; j < vals.length; j++) {
          if (vals[j] === vals[j - 1] + 1) {
            run.push(byVal.get(vals[j])!);
            if (run.length >= 3) results.push([...run]);
          } else {
            break;
          }
        }
      }
    }
  }
  return results;
}

/**
 * Exact recursive backtracking solver on remaining cards + wilds:
 * returns true iff all remaining cards partition into valid sets (3-4 distinct suits)
 * and sequences (3+ same suit with optional wilds), including at least 1 additional sequence.
 */
function canPartitionRest(
  nonWilds: PlayingCard[],
  wildCount: number,
  seqCount: number,
): { valid: boolean; hasSecondSeq: boolean } {
  if (nonWilds.length === 0) {
    // Pure wilds left >= 3 or 0 (can extend existing meld cleanly if < 3 only with 0, so require 0 or >= 3 or if seqCount>=1 any extra wilds can attach to an existing set/sequence!)
    return { valid: seqCount >= 1, hasSecondSeq: seqCount >= 1 };
  }

  const first = nonWilds[0];
  const restPool = nonWilds.slice(1);

  // 1) Try forming a Sequence anchored at `first` (length 3 or 4, allowing 0..2 wild gaps)
  const sameSuitOthers = restPool.filter((c) => c.suit === first.suit);
  for (const highAce of [false, true]) {
    const val = (r: Rank) => (highAce && r === "A" ? 13 : rankLow(r));
    const v0 = val(first.rank);
    // Try sequences of span 3 or 4 starting around v0
    for (let len = 3; len <= 4; len++) {
      for (let offset = 0; offset < len; offset++) {
        const startVal = v0 - offset;
        if (startVal < 0 || startVal + len - 1 > 13) continue;
        const chosenIds = new Set<number>([first.id]);
        let wildsUsed = 0;
        let possible = true;
        for (let step = 0; step < len; step++) {
          const needVal = startVal + step;
          if (needVal === v0) continue;
          const match = sameSuitOthers.find((c) => val(c.rank) === needVal && !chosenIds.has(c.id));
          if (match) {
            chosenIds.add(match.id);
          } else {
            wildsUsed++;
          }
        }
        if (wildsUsed > wildCount) possible = false;
        if (!possible) continue;
        const nextPool = nonWilds.filter((c) => !chosenIds.has(c.id));
        const sub = canPartitionRest(nextPool, wildCount - wildsUsed, seqCount + 1);
        if (sub.valid) return { valid: true, hasSecondSeq: true };
      }
    }
  }

  // 2) Try forming a Set anchored at `first` (3 or 4 cards of same rank & strictly distinct suits!)
  const sameRankOthers = restPool.filter((c) => c.rank === first.rank && c.suit !== first.suit);
  const distinctSuitPool: PlayingCard[] = [];
  const seenSuits = new Set<string>([first.suit]);
  for (const c of sameRankOthers) {
    if (!seenSuits.has(c.suit)) {
      seenSuits.add(c.suit);
      distinctSuitPool.push(c);
    }
  }
  for (const targetSize of [3, 4]) {
    for (let takeReal = 0; takeReal <= Math.min(targetSize - 1, distinctSuitPool.length); takeReal++) {
      const wildsUsed = targetSize - 1 - takeReal;
      if (wildsUsed > wildCount) continue;
      // Only take combinations when takeReal === distinctSuitPool.length or subset
      const picked = [first, ...distinctSuitPool.slice(0, takeReal)];
      const pickedIds = new Set(picked.map((c) => c.id));
      const nextPool = nonWilds.filter((c) => !pickedIds.has(c.id));
      const sub = canPartitionRest(nextPool, wildCount - wildsUsed, seqCount);
      if (sub.valid) return { valid: true, hasSecondSeq: sub.hasSecondSeq };
    }
  }

  return { valid: false, hasSecondSeq: false };
}

function isValidRummyHand(cards: PlayingCard[], wildRank: Rank): {
  hasPure: boolean;
  hasSecondLife: boolean;
  validShow: boolean;
} {
  const pures = findPureSequences(cards);
  if (pures.length === 0) return { hasPure: false, hasSecondLife: false, validShow: false };

  let hasSecondLife = false;
  for (const pure of pures) {
    const pureIds = new Set(pure.map((c) => c.id));
    const rest = cards.filter((c) => !pureIds.has(c.id));
    const wilds = rest.filter((c) => c.rank === wildRank);
    const nonWilds = rest.filter((c) => c.rank !== wildRank);

    if (findPureSequences(rest).length > 0) hasSecondLife = true;
    const res = canPartitionRest(nonWilds, wilds.length, 0);
    if (res.hasSecondSeq) hasSecondLife = true;
    if (res.valid) {
      return { hasPure: true, hasSecondLife: true, validShow: true };
    }
  }

  return { hasPure: true, hasSecondLife, validShow: false };
}

export function RummyGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
}) {
  const [init] = useState(() => {
    const shoe = createStandardDeck({ decks: 2, aceHigh: false, rng: getMatchRng("rummy") });
    const wildCard = shoe.pop()!;
    const p1 = shoe.splice(0, 13);
    const p2 = shoe.splice(0, 13);
    const discard = [shoe.pop()!];
    return { deck: shoe, p1, p2, discard, wildRank: wildCard.rank };
  });

  const [deck, setDeck] = useState<PlayingCard[]>(init.deck);
  const [discard, setDiscard] = useState<PlayingCard[]>(init.discard);
  const [p1Hand, setP1Hand] = useState<PlayingCard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<PlayingCard[]>(init.p2);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [phase, setPhase] = useState<"draw" | "discard">("draw");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [discardSeq, setDiscardSeq] = useState(0);
  const [discardBy, setDiscardBy] = useState<1 | 2>(1);
  const [lastDrawnId, setLastDrawnId] = useState<number | null>(null);
  const [aiPausedBeat, setAiPausedBeat] = useState(false);
  const [oppAction, setOppAction] = useState("");
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const aiBeatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (aiBeatTimerRef.current) clearTimeout(aiBeatTimerRef.current);
    };
  }, []);

  const pushLog = useCallback((line: string) => {
    setActionLog((prev) => [line, ...prev].slice(0, 4));
  }, []);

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
      let drawn: PlayingCard | undefined;
      if (source === "discard" && discard.length > 0) {
        const nextD = [...discard];
        drawn = nextD.pop();
        setDiscard(nextD);
      } else {
        let pool = [...deck];
        if (pool.length === 0 && discard.length > 1) {
          const recycled = refillStockFromDiscard(discard, getMatchRng("rummy"));
          pool = recycled.stock;
          setDiscard(recycled.keptTop);
        } else if (pool.length === 0) {
          pool = createStandardDeck({ decks: 1, aceHigh: false, rng: getMatchRng("rummy") });
        }
        drawn = pool.pop();
        setDeck(pool);
      }
      if (!drawn) return;
      sfx.cardFlip();
      setCallout(null);
      setLastDrawnId(drawn.id);
      const actor = turn === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA";
      if (source === "discard") {
        setCallout({
          id: nextCalloutId(),
          text: `${actor} PICKED ${drawn.rank}${drawn.suit} FROM DISCARD`,
          color: "#facc15",
        });
      }
      pushLog(
        source === "discard"
          ? `${actor} PICKED ${drawn.rank}${drawn.suit} FROM DISCARD`
          : `${actor} DREW FROM STOCK`,
      );
      if (turn === 2) {
        setOppAction(
          source === "discard"
            ? `${config.opponent === "friend" ? "P2" : "LUNA"} TOOK ${drawn.rank}${drawn.suit}`
            : `${config.opponent === "friend" ? "P2" : "LUNA"} DREW STOCK`,
        );
        if (source === "discard" && config.opponent !== "friend") {
          setAiPausedBeat(true);
          if (aiBeatTimerRef.current) clearTimeout(aiBeatTimerRef.current);
          aiBeatTimerRef.current = setTimeout(() => setAiPausedBeat(false), 750);
        }
      }
      if (turn === 1) setP1Hand((h) => [...h, drawn]);
      else setP2Hand((h) => [...h, drawn]);
      setPhase("discard");
    },
    [winner, phase, discard, deck, turn, config.opponent, pushLog],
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
      setDiscardBy(turn);
      setDiscardSeq((n) => n + 1);
      setSelectedId(null);
      setLastDrawnId(null);
      setCallout(null);
      setPhase("draw");
      sfx.cardSlap();

      const actor = turn === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA";
      pushLog(`${actor} DISCARDED ${card.rank}${card.suit}`);
      if (turn === 2) {
        setOppAction(`${config.opponent === "friend" ? "P2" : "LUNA"} DISCARDED ${card.rank}${card.suit}`);
      }

      setTurn(turn === 1 ? 2 : 1);
      if (config.opponent === "friend") setCurtainOpen(false);
    },
    [winner, phase, turn, p1Hand, p2Hand, config.opponent, pushLog],
  );

  const declareShow = useCallback(() => {
    if (winner || phase !== "discard" || !selectedId) return;
    const finalDiscard = activeHand.find((c) => c.id === selectedId);
    const rem = activeHand.filter((c) => c.id !== selectedId);
    const check = isValidRummyHand(rem, init.wildRank);
    if (!check.validShow || !finalDiscard) {
      setCallout({ id: nextCalloutId(), text: "INVALID SHOW — NEED PURE SEQ + 2ND LIFE!", color: "#f43f5e" });
      onCommentary("Invalid Show! Need Pure Sequence + 2nd Sequence + valid sets.");
      sfx.error();
      return;
    }

    if (turn === 1) setP1Hand(rem);
    else setP2Hand(rem);
    setDiscard((d) => [...d, finalDiscard]);
    setDiscardSeq((n) => n + 1);
    setSelectedId(null);
    setCallout({ id: nextCalloutId(), text: "RUMMY SHOW DECLARED!", color: "#facc15" });
    setWinner(turn);
    if (turn === 1 || config.opponent === "friend") {
      emitAsciiFx("win");
      sfx.win();
      onMatchEnd?.({ kind: "win" });
    } else {
      sfx.lose();
      onMatchEnd?.({ kind: "lose" });
    }
  }, [winner, phase, selectedId, activeHand, init.wildRank, turn, config.opponent, onCommentary, onMatchEnd]);

  useEffect(() => {
    if (!isAiTurn || aiPausedBeat) return;
    if (phase === "draw") {
      const t = setTimeout(() => {
        const top = discard[discard.length - 1];
        const takeOpen =
          top &&
          (top.rank === init.wildRank ||
            p2Hand.some((c) => c.suit === top.suit && Math.abs(rankLow(c.rank) - rankLow(top.rank)) === 1));
        drawCard(takeOpen ? "discard" : "deck");
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    } else {
      const t = setTimeout(() => {
        for (const cand of p2Hand) {
          const rem = p2Hand.filter((c) => c.id !== cand.id);
          if (isValidRummyHand(rem, init.wildRank).validShow) {
            setP2Hand(rem);
            setDiscard((d) => [...d, cand]);
            setDiscardBy(2);
            setDiscardSeq((n) => n + 1);
            setOppAction(`LUNA SHOWED (-${cand.rank}${cand.suit})`);
            pushLog(`LUNA DECLARED VALID SHOW (-${cand.rank}${cand.suit})`);
            setCallout({ id: nextCalloutId(), text: "LUNA DECLARED SHOW!", color: "#f43f5e" });
            setWinner(2);
            sfx.lose();
            onMatchEnd?.({ kind: "lose" });
            getOpponentComment(config, "Rummy", "Valid Show!", "win").then(onCommentary);
            return;
          }
        }
        const nonWild = p2Hand.filter((c) => c.rank !== init.wildRank);
        const pool = nonWild.length > 0 ? nonWild : p2Hand;
        const drop = pool[Math.floor(getMatchRng("rummy")() * pool.length)];
        discardCard(drop.id);
        getOpponentComment(config, "Rummy", `Discarded ${drop.rank}${drop.suit}.`, "move").then(onCommentary);
      }, humanThinkMs(config.difficulty, "normal"));
      return () => clearTimeout(t);
    }
  }, [isAiTurn, aiPausedBeat, phase, discard, p2Hand, init.wildRank, config, drawCard, discardCard, pushLog, onCommentary, onMatchEnd]);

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
  const recentDiscards = discard.slice(Math.max(0, discard.length - 4), Math.max(0, discard.length - 1));
  const isP2View = config.opponent === "friend" && turn === 2;
  const oppCount = isP2View ? p1Hand.length : p2Hand.length;
  const oppSeatLabel = config.opponent === "friend" ? (isP2View ? "PLAYER 1" : "PLAYER 2") : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor="#34d399"
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn === 2 && !winner}
      opponentAction={oppAction}
      actionLog={actionLog}
      playerLabel={isP2View ? "PLAYER 2 HAND" : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turn === 1 && !winner}
      tableTag={`WILD JOKER: ${init.wildRank} · PURE SEQ ${handEval.hasPure ? "✓" : "○"} · 2ND LIFE ${handEval.hasSecondLife ? "✓" : "○"}`}
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-3 py-1">
          <div className="flex flex-wrap items-center justify-center gap-5 sm:gap-8">
            <button
              type="button"
              disabled={isAiTurn || phase !== "draw" || Boolean(winner)}
              onClick={() => drawCard("deck")}
              className={`group flex flex-col items-center gap-1.5 transition-transform duration-150 ${
                !isAiTurn && phase === "draw"
                  ? "cursor-pointer hover:-translate-y-1 active:scale-[0.97]"
                  : "cursor-not-allowed opacity-45"
              }`}
            >
              <PlayingCardView
                rank="?"
                suit="♠"
                faceDown
                size="lg"
                accentColor={!isAiTurn && phase === "draw" ? "#34d399" : undefined}
              />
              <span className="text-[10px] font-bold text-[#a3a3a3] tabular-nums">
                STOCK ({deck.length})
              </span>
            </button>

            <div className="flex items-center gap-2">
              {recentDiscards.length > 0 && (
                <div className="hidden sm:flex items-center -space-x-7 opacity-45 scale-90">
                  {recentDiscards.map((dc) => (
                    <PlayingCardView
                      key={dc.id}
                      rank={dc.rank}
                      suit={dc.suit}
                      wild={dc.rank === init.wildRank}
                      size="md"
                    />
                  ))}
                </div>
              )}

              <button
                type="button"
                disabled={isAiTurn || phase !== "draw" || !topDiscard || Boolean(winner)}
                onClick={() => drawCard("discard")}
                className={`flex flex-col items-center gap-1.5 transition-transform duration-150 ${
                  !isAiTurn && phase === "draw" && topDiscard
                    ? "cursor-pointer hover:-translate-y-1 active:scale-[0.97]"
                    : "cursor-not-allowed opacity-65"
                }`}
              >
                {topDiscard ? (
                  <PlayingCardView
                    key={`${discardSeq}-${topDiscard.id}`}
                    rank={topDiscard.rank}
                    suit={topDiscard.suit}
                    wild={topDiscard.rank === init.wildRank}
                    highlighted={!isAiTurn && phase === "draw"}
                    accentColor="#facc15"
                    size="lg"
                    animClass={
                      discardSeq > 0
                        ? discardBy === 1
                          ? "animate-card-play-up"
                          : "animate-card-play-down"
                        : ""
                    }
                  />
                ) : (
                  <div className="w-[66px] h-[94px] border border-dashed border-[#2e2e2e] flex items-center justify-center text-[10px] text-[#707070]">
                    EMPTY
                  </div>
                )}
                <span className="text-[10px] font-bold text-[#facc15] tabular-nums">
                  DISCARD ({discard.length})
                </span>
              </button>
            </div>
          </div>
          <div className="text-[11px] text-[#a3a3a3] text-center">
            {isAiTurn
              ? "LUNA ARRANGING HER HAND..."
              : phase === "draw"
                ? "STEP 1: CLICK STOCK DECK OR OPEN DISCARD TO DRAW"
                : "STEP 2: SELECT ANY CARD BELOW & DISCARD (OR DECLARE SHOW)"}
          </div>
        </div>
      }
      controls={
        <>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              const sortFn = (a: PlayingCard, b: PlayingCard) =>
                SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || rankLow(a.rank) - rankLow(b.rank);
              if (turn === 1) setP1Hand((h) => [...h].sort(sortFn));
              else setP2Hand((h) => [...h].sort(sortFn));
            }}
            className="px-3 py-1.5 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ SORT SUIT ]
          </button>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              const sortFn = (a: PlayingCard, b: PlayingCard) => rankLow(a.rank) - rankLow(b.rank);
              if (turn === 1) setP1Hand((h) => [...h].sort(sortFn));
              else setP2Hand((h) => [...h].sort(sortFn));
            }}
            className="px-3 py-1.5 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ SORT RANK ]
          </button>
          {!isAiTurn && phase === "discard" && selectedId && (
            <>
              <button
                type="button"
                onClick={() => discardCard(selectedId)}
                className="px-4 py-1.5 text-xs font-bold border border-[#34d399] bg-[#34d399]/10 text-[#34d399] cursor-pointer"
              >
                [ DISCARD SELECTED ]
              </button>
              <button
                type="button"
                onClick={declareShow}
                className="px-4 py-1.5 text-xs font-bold border border-[#facc15] bg-[#facc15]/15 text-[#facc15] cursor-pointer"
              >
                [ ★ DECLARE SHOW ]
              </button>
            </>
          )}
        </>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((c, idx) => {
            const sel = selectedId === c.id;
            const isWild = c.rank === init.wildRank;
            const blocked = isAiTurn || Boolean(winner);
            return (
              <button
                key={c.id}
                type="button"
                disabled={blocked}
                onClick={() => {
                  sfx.click();
                  setSelectedId(sel ? null : c.id);
                }}
                className={`transition-transform duration-150 ${
                  blocked
                    ? "cursor-not-allowed opacity-45"
                    : sel
                      ? "-translate-y-2.5 cursor-pointer"
                      : "hover:-translate-y-1.5 cursor-pointer active:scale-[0.97]"
                }`}
              >
                <PlayingCardView
                  rank={c.rank}
                  suit={c.suit}
                  wild={isWild}
                  selected={sel}
                  accentColor="#34d399"
                  size="md"
                  animClass={c.id === lastDrawnId ? "animate-card-draw-arc" : discardSeq === 0 ? "animate-card-deal" : ""}
                  animDelayMs={discardSeq === 0 ? idx * 35 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
