"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;
const SUITS = ["♠", "♥", "♦", "♣"] as const;

interface Card {
  id: number;
  rank: (typeof RANKS)[number];
  suit: (typeof SUITS)[number];
}

function dealDeck(): { p1: Card[]; p2: Card[] } {
  const deck: Card[] = [];
  let id = 1;
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: id++, rank, suit });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return { p1: deck.slice(0, 14), p2: deck.slice(14, 28) };
}

export function BluffGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [deal] = useState(() => dealDeck());
  const [p1Hand, setP1Hand] = useState<Card[]>(deal.p1);
  const [p2Hand, setP2Hand] = useState<Card[]>(deal.p2);
  const [pile, setPile] = useState<Card[]>([]);
  const [lastPlay, setLastPlay] = useState<{
    by: 1 | 2;
    rank: (typeof RANKS)[number];
    cards: Card[];
  } | null>(null);
  const [activeRank, setActiveRank] = useState<(typeof RANKS)[number]>("A");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [revealMsg, setRevealMsg] = useState<string | null>(null);
  const [revealedCards, setRevealedCards] = useState<Card[]>([]);
  const [pileSeq, setPileSeq] = useState(0);
  const [oppAction, setOppAction] = useState("");
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const [winner, setWinner] = useState<1 | 2 | null>(null);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner && !revealMsg;

  useEffect(() => {
    if (winner === 1) onStatusChange("PLAYER 1 WINS BLUFF!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "PLAYER 2 WINS BLUFF!" : "LUNA WINS BLUFF!");
    else if (revealMsg) onStatusChange(revealMsg);
    else if (lastPlay)
      onStatusChange(
        `P${lastPlay.by} CLAIMED ${lastPlay.cards.length}× [${lastPlay.rank}] · P${turn} PLAY OR CALL BLUFF!`,
      );
    else onStatusChange(`FRESH PILE · P${turn} PICK RANK & PLAY FACE-DOWN`);
  }, [winner, revealMsg, lastPlay, turn, config.opponent, onStatusChange]);

  const playCards = useCallback(
    (cards: Card[], claimedRank: (typeof RANKS)[number], by: 1 | 2) => {
      if (winner || cards.length === 0 || cards.length > 4) return;
      const curHand = by === 1 ? p1Hand : p2Hand;
      const setCur = by === 1 ? setP1Hand : setP2Hand;
      const nextHand = curHand.filter((c) => !cards.some((x) => x.id === c.id));

      setCur(nextHand);
      setPile((prev) => [...prev, ...cards]);
      setPileSeq((n) => n + 1);
      setLastPlay({ by, rank: claimedRank, cards });
      setActiveRank(claimedRank);
      setSelectedIds([]);
      setRevealMsg(null);
      setRevealedCards([]);
      sfx.cardSlap();
      if (by === 2) {
        setOppAction(
          `${config.opponent === "friend" ? "P2" : "LUNA"} CLAIMED ${cards.length}× [${claimedRank}]`,
        );
      }

      if (nextHand.length === 0) {
        setWinner(by);
        emitAsciiFx("win");
        if (by === 1 || config.opponent === "friend") sfx.win();
        else sfx.lose();
        return;
      }

      setTurn(by === 1 ? 2 : 1);
      if (config.opponent === "friend") setCurtainOpen(false);
    },
    [winner, p1Hand, p2Hand, config.opponent],
  );

  const callBluff = useCallback(
    (caller: 1 | 2) => {
      if (!lastPlay || winner) return;
      const wasTruth = lastPlay.cards.every((c) => c.rank === lastPlay.rank);
      const penaltyTarget: 1 | 2 = wasTruth ? caller : lastPlay.by;
      const revealedText = lastPlay.cards.map((c) => `${c.rank}${c.suit}`).join(" ");

      sfx.explosion();
      emitAsciiFx("explosion");
      setRevealedCards(lastPlay.cards);
      setCallout({
        id: Date.now(),
        text: wasTruth ? `TRUTH CONFIRMED! P${penaltyTarget} TAKES PILE` : `CAUGHT BLUFFING! P${penaltyTarget} TAKES PILE`,
        color: wasTruth ? "#4ade80" : "#f43f5e",
      });
      if (caller === 2) {
        setOppAction(`${config.opponent === "friend" ? "P2" : "LUNA"} CALLED BLUFF!`);
      }

      if (penaltyTarget === 1) {
        setP1Hand((h) => [...h, ...pile]);
      } else {
        setP2Hand((h) => [...h, ...pile]);
      }

      setRevealMsg(
        `${wasTruth ? "TRUTH!" : "CAUGHT BLUFFING!"} (${revealedText}) — P${penaltyTarget} PICKS UP ${pile.length} CARDS`,
      );
      setPile([]);
      setLastPlay(null);
      setTurn(penaltyTarget === 1 ? 2 : 1);
    },
    [lastPlay, winner, pile, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => {
      // Decide whether to call bluff on lastPlay
      if (lastPlay && lastPlay.by === 1) {
        const myMatching = p2Hand.filter((c) => c.rank === lastPlay.rank).length;
        const callChance =
          myMatching + lastPlay.cards.length > 4
            ? 0.95
            : config.difficulty === "ruthless"
              ? 0.34
              : 0.22;
        if (Math.random() < callChance) {
          callBluff(2);
          getOpponentComment(config, "Bluff", "I don't buy it — show the cards!", "big_play").then(onCommentary);
          return;
        }
      }

      const targetRank = lastPlay
        ? lastPlay.rank
        : RANKS[Math.floor(Math.random() * RANKS.length)];
      const matching = p2Hand.filter((c) => c.rank === targetRank);
      let chosen: Card[];
      if (matching.length > 0) {
        chosen = matching.slice(0, Math.min(3, matching.length));
      } else {
        // Bluff 1 or 2 cards
        chosen = p2Hand.slice(0, Math.min(config.difficulty === "casual" ? 1 : 2, p2Hand.length));
      }
      playCards(chosen, targetRank, 2);
      getOpponentComment(
        config,
        "Bluff",
        `Placed ${chosen.length}× ${targetRank} face down.`,
        "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, lastPlay, p2Hand, config, callBluff, playCards, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#a78bfa"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = turn === 1 || config.opponent !== "friend" ? p1Hand : p2Hand;
  const rankLocked = Boolean(lastPlay);
  const isP2View = config.opponent === "friend" && turn === 2;
  const oppCount = isP2View ? p1Hand.length : p2Hand.length;
  const oppSeatLabel = config.opponent === "friend" ? (isP2View ? "PLAYER 1" : "PLAYER 2") : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor="#a78bfa"
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn === 2 && !winner}
      opponentAction={oppAction}
      playerLabel={isP2View ? "PLAYER 2 HAND" : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turn === 1 && !winner}
      tableTag={
        lastPlay
          ? `ACTIVE CLAIM: ${lastPlay.cards.length}× [${lastPlay.rank}]`
          : `CENTER PILE: ${pile.length} CARDS`
      }
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-3 py-1">
          {revealedCards.length > 0 ? (
            <div className="flex flex-col items-center gap-2">
              <div className="text-[10px] tracking-widest text-[#fbbf24] font-bold">
                REVEALED CARDS ON TABLE
              </div>
              <div className="flex gap-2">
                {revealedCards.map((c, idx) => (
                  <pre
                    key={c.id}
                    className="text-xs leading-tight font-bold px-1.5 py-1 border border-[#fbbf24] bg-[#0d0a16] animate-card-slam"
                    style={{
                      color: c.suit === "♥" || c.suit === "♦" ? "#fb7185" : "#e2e8f0",
                      animationDelay: `${idx * 65}ms`,
                    }}
                  >
                    {`┌───┐\n│${c.rank.padEnd(2, " ")} │\n│ ${c.suit} │\n└───┘`}
                  </pre>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center justify-center min-h-[76px]">
                {pile.length === 0 ? (
                  <span className="text-xs text-[#64748b] border border-dashed border-[#2b2240] px-6 py-4">
                    [ EMPTY CENTER · PICK ANY RANK ]
                  </span>
                ) : (
                  <div key={pileSeq} className="flex items-center animate-card-slam">
                    {Array.from({ length: Math.min(5, pile.length) }).map((_, i) => (
                      <pre
                        key={i}
                        className="text-xs leading-tight font-bold -ml-3 first:ml-0 border border-[#a78bfa]/70 bg-[#0d0a16] px-1.5 py-1 text-[#a78bfa]"
                      >
                        {"┌───┐\n│░░░│\n│░░░│\n└───┘"}
                      </pre>
                    ))}
                    <span className="ml-3 text-sm font-bold text-[#fbbf24]">
                      [ {pile.length} FACE-DOWN ]
                    </span>
                  </div>
                )}
              </div>
              {lastPlay && (
                <div className="text-xs font-bold text-[#a78bfa]">
                  LAST CLAIM: {lastPlay.by === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA"} →{" "}
                  {lastPlay.cards.length}× {lastPlay.rank}
                </div>
              )}
            </div>
          )}
        </div>
      }
      controls={
        !winner &&
        !isAiTurn && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {!rankLocked && (
              <div className="flex items-center gap-1 border border-[#2b3040] px-2 py-1 text-xs">
                <span className="text-[#7c8296]">CLAIM RANK:</span>
                <select
                  value={activeRank}
                  onChange={(e) => setActiveRank(e.target.value as (typeof RANKS)[number])}
                  className="bg-[#09070d] text-[#fbbf24] font-bold outline-none px-1"
                >
                  {RANKS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              disabled={selectedIds.length === 0 || selectedIds.length > 4}
              onClick={() => {
                const chosen = activeHand.filter((c) => selectedIds.includes(c.id));
                playCards(chosen, rankLocked ? lastPlay!.rank : activeRank, turn);
              }}
              className="px-4 py-2 text-xs font-bold border border-[#a78bfa] text-[#a78bfa] disabled:opacity-30 cursor-pointer hover:bg-[#a78bfa]/10"
            >
              [ PLAY {selectedIds.length} AS {rankLocked ? lastPlay!.rank : activeRank} ]
            </button>

            {lastPlay && (
              <button
                type="button"
                onClick={() => callBluff(turn)}
                className="px-4 py-2 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer hover:bg-[#fbbf24]/25"
              >
                [ ! CALL BLUFF ]
              </button>
            )}
          </div>
        )
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-2 max-w-3xl">
          {activeHand.map((card) => {
            const picked = selectedIds.includes(card.id);
            const red = card.suit === "♥" || card.suit === "♦";
            return (
              <button
                key={card.id}
                type="button"
                disabled={isAiTurn || Boolean(winner)}
                onClick={() => {
                  sfx.click();
                  setSelectedIds((prev) =>
                    prev.includes(card.id)
                      ? prev.filter((x) => x !== card.id)
                      : prev.length < 4
                        ? [...prev, card.id]
                        : prev,
                  );
                }}
                className={`p-1.5 border transition-all cursor-pointer ${
                  picked
                    ? "-translate-y-2.5 scale-105 border-[#a78bfa] bg-[#a78bfa]/15"
                    : "border-[#27272a] bg-[#0b0912] hover:-translate-y-1"
                }`}
                style={{ color: red ? "#fb7185" : "#e2e8f0" }}
              >
                <pre className="text-[11px] leading-tight font-bold">
                  {`┌───┐\n│${card.rank.padEnd(2, " ")} │\n│ ${card.suit} │\n└───┘`}
                </pre>
              </button>
            );
          })}
        </div>
      }
    />
  );
}
