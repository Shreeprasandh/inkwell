"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"] as const;
const SUITS = ["♠", "♥", "♦", "♣"] as const;

interface ACard {
  id: number;
  rank: (typeof RANKS)[number];
  suit: (typeof SUITS)[number];
  power: number;
}

function createAceDeal() {
  const deck: ACard[] = [];
  let id = 1;
  for (const suit of SUITS) {
    RANKS.forEach((rank, idx) => {
      deck.push({ id: id++, rank, suit, power: idx });
    });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const p1 = deck.slice(0, 26);
  const p2 = deck.slice(26, 52);
  const p1HasAceSpades = p1.some((c) => c.rank === "A" && c.suit === "♠");
  return { p1, p2, starter: (p1HasAceSpades ? 1 : 2) as 1 | 2 };
}

export function AceGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [init] = useState(() => createAceDeal());
  const [p1Hand, setP1Hand] = useState<ACard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<ACard[]>(init.p2);
  const [turn, setTurn] = useState<1 | 2>(init.starter);
  const [trick, setTrick] = useState<Array<{ by: 1 | 2; card: ACard }>>([]);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [banner, setBanner] = useState(`HOLDER OF A♠ LEADS (P${init.starter})`);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [resolving, setResolving] = useState(false);
  const [oppAction, setOppAction] = useState("");
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
    };
  }, []);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner && !resolving;

  useEffect(() => {
    if (winner === 1) onStatusChange("PLAYER 1 SHED ALL CARDS — VICTORY!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "PLAYER 2 WINS!" : "LUNA SHED ALL CARDS!");
    else onStatusChange(banner);
  }, [winner, banner, config.opponent, onStatusChange]);

  const ledSuit = trick.length > 0 ? trick[0].card.suit : null;

  const playCard = useCallback(
    (card: ACard, by: 1 | 2) => {
      if (winner || resolving) return;
      const curHand = by === 1 ? p1Hand : p2Hand;
      const hasLed = ledSuit ? curHand.some((c) => c.suit === ledSuit) : true;
      if (ledSuit && hasLed && card.suit !== ledSuit) return; // Must follow suit if holding one

      const nextCur = curHand.filter((c) => c.id !== card.id);
      if (by === 1) setP1Hand(nextCur);
      else setP2Hand(nextCur);

      if (by === 2) {
        setOppAction(`${config.opponent === "friend" ? "P2" : "LUNA"} PLAYED ${card.rank}${card.suit}`);
      }

      const nextTrick = [...trick, { by, card }];
      setTrick(nextTrick);

      // First card of trick
      if (nextTrick.length === 1) {
        sfx.cardSlap();
        setBanner(`P${by} LED ${card.rank}${card.suit} — FOLLOW ${card.suit}`);
        if (nextCur.length === 0) {
          setWinner(by);
          emitAsciiFx("win");
          if (by === 1 || config.opponent === "friend") sfx.win();
          else sfx.lose();
          return;
        }
        setTurn(by === 1 ? 2 : 1);
        if (config.opponent === "friend") setCurtainOpen(false);
        return;
      }

      // Second card played -> pause briefly on the desk so both cards & cut/clear effect are clearly visible
      const first = nextTrick[0];
      const isCut = card.suit !== first.card.suit;
      setResolving(true);

      if (isCut) {
        sfx.explosion();
        emitAsciiFx("capture");
        const taker = first.by;
        setCallout({ id: Date.now(), text: `✂ THULLA CUT! P${taker} PICKS UP`, color: "#f43f5e" });
        setBanner(`CUT! ${card.rank}${card.suit} FORCES P${taker} TO PICK UP ${nextTrick.length} CARDS!`);
        resolveTimerRef.current = setTimeout(() => {
          const picked = nextTrick.map((t) => t.card);
          if (taker === 1) setP1Hand((h) => [...h, ...picked]);
          else setP2Hand((h) => [...h, ...picked]);
          setTrick([]);
          setResolving(false);
          if (nextCur.length === 0) {
            setWinner(by);
            emitAsciiFx("win");
            if (by === 1 || config.opponent === "friend") sfx.win();
            else sfx.lose();
            return;
          }
          setTurn(taker);
          if (config.opponent === "friend") setCurtainOpen(false);
        }, 680);
        return;
      }

      const trickWinner = first.card.power >= card.power ? first.by : by;
      sfx.cardSlap();
      setCallout({ id: Date.now(), text: `TRICK CLEARED · P${trickWinner} LEADS`, color: "#fb923c" });
      setBanner(`TRICK CLEARED — P${trickWinner} PLAYED HIGHEST & LEADS NEXT`);
      resolveTimerRef.current = setTimeout(() => {
        setTrick([]);
        setResolving(false);
        if (nextCur.length === 0) {
          setWinner(by);
          emitAsciiFx("win");
          if (by === 1 || config.opponent === "friend") sfx.win();
          else sfx.lose();
          return;
        }
        setTurn(trickWinner);
        if (config.opponent === "friend") setCurtainOpen(false);
      }, 650);
    },
    [winner, resolving, p1Hand, p2Hand, ledSuit, trick, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn || p2Hand.length === 0) return;
    const t = setTimeout(() => {
      const matching = ledSuit ? p2Hand.filter((c) => c.suit === ledSuit) : p2Hand;
      let chosen: ACard;
      if (matching.length > 0) {
        // Play lowest or beat carefully
        const sorted = [...matching].sort((a, b) => a.power - b.power);
        chosen = config.difficulty === "casual" ? matching[Math.floor(Math.random() * matching.length)] : sorted[0];
      } else {
        // Off-suit CUT! Throw highest card!
        const sorted = [...p2Hand].sort((a, b) => b.power - a.power);
        chosen = sorted[0];
      }
      playCard(chosen, 2);
      getOpponentComment(
        config,
        "Ace",
        ledSuit && chosen.suit !== ledSuit ? `Cut with ${chosen.rank}${chosen.suit}!` : `Played ${chosen.rank}${chosen.suit}.`,
        ledSuit && chosen.suit !== ledSuit ? "big_play" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, p2Hand, ledSuit, config, playCard, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#fb923c"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = turn === 1 || config.opponent !== "friend" ? p1Hand : p2Hand;
  const hasLed = ledSuit ? activeHand.some((c) => c.suit === ledSuit) : true;
  const isP2View = config.opponent === "friend" && turn === 2;
  const oppCount = isP2View ? p1Hand.length : p2Hand.length;
  const oppSeatLabel = config.opponent === "friend" ? (isP2View ? "PLAYER 1" : "PLAYER 2") : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor="#fb923c"
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn === 2 && !winner}
      opponentAction={oppAction}
      playerLabel={isP2View ? "PLAYER 2 HAND" : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turn === 1 && !winner && !resolving}
      tableTag={ledSuit ? `LED SUIT: ${ledSuit}` : "OPEN LEAD — PLAY ANY CARD"}
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2 py-2">
          <div className="flex gap-5 min-h-[92px] items-center">
            {trick.length === 0 ? (
              <span className="text-xs text-[#64748b] border border-dashed border-[#2b3040] px-6 py-4">
                [ FLOOR CLEAR · LEAD A CARD ]
              </span>
            ) : (
              trick.map((t, i) => (
                <div key={`${t.card.id}-${i}`} className="flex flex-col items-center gap-1 animate-card-slam">
                  <pre
                    className="text-xs leading-tight font-bold px-2 py-1 border bg-[#0a0705]"
                    style={{
                      borderColor: t.by === 1 ? "#fb923c" : "#e2e8f0",
                      color: t.card.suit === "♥" || t.card.suit === "♦" ? "#fb7185" : "#e2e8f0",
                    }}
                  >
                    {`┌───┐\n│${t.card.rank.padEnd(2, " ")} │\n│ ${t.card.suit} │\n└───┘`}
                  </pre>
                  <span className="text-[10px] font-bold text-[#9ca3af]">
                    {t.by === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA"}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1.5 max-w-4xl">
          {activeHand.map((card) => {
            const legal = !isAiTurn && !resolving && !winner && (!ledSuit || !hasLed || card.suit === ledSuit);
            const red = card.suit === "♥" || card.suit === "♦";
            return (
              <button
                key={card.id}
                type="button"
                disabled={!legal}
                onClick={() => legal && playCard(card, turn)}
                className={`p-1 border transition-all ${
                  legal
                    ? "cursor-pointer hover:-translate-y-2 hover:border-[#fb923c]"
                    : "cursor-default opacity-35"
                }`}
                style={{
                  borderColor: legal ? "#3f2c1c" : "#1f1f24",
                  backgroundColor: "#0a0705",
                  color: red ? "#fb7185" : "#e2e8f0",
                }}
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
