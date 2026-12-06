"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { createStandardDeck, formatAsciiCard, isRedSuit, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

export function AceGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [init] = useState(() => {
    const deck = createStandardDeck({ decks: 1, aceHigh: true, rng: getMatchRng("ace") });
    const p1 = deck.slice(0, 26);
    const p2 = deck.slice(26, 52);
    const p1HasAceSpades = p1.some((c) => c.rank === "A" && c.suit === "♠");
    return { p1, p2, starter: (p1HasAceSpades ? 1 : 2) as 1 | 2 };
  });

  const [p1Hand, setP1Hand] = useState<PlayingCard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<PlayingCard[]>(init.p2);
  const [turn, setTurn] = useState<1 | 2>(init.starter);
  const [trick, setTrick] = useState<Array<{ by: 1 | 2; card: PlayingCard }>>([]);
  const [tricksPlayed, setTricksPlayed] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [banner, setBanner] = useState(`HOLDER OF A♠ MUST LEAD (P${init.starter})`);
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
  const mustPlayAceOfSpades = tricksPlayed === 0 && trick.length === 0;

  const playCard = useCallback(
    (card: PlayingCard, by: 1 | 2) => {
      if (winner || resolving) return;
      if (mustPlayAceOfSpades && !(card.rank === "A" && card.suit === "♠")) {
        sfx.error();
        setCallout({ id: nextCalloutId(), text: "OPENING LEAD MUST BE A♠!", color: "#facc15" });
        return;
      }

      const curHand = by === 1 ? p1Hand : p2Hand;
      const hasLed = ledSuit ? curHand.some((c) => c.suit === ledSuit) : true;
      if (ledSuit && hasLed && card.suit !== ledSuit) return;

      const nextCur = curHand.filter((c) => c.id !== card.id);
      if (by === 1) setP1Hand(nextCur);
      else setP2Hand(nextCur);

      if (by === 2) {
        setOppAction(`${config.opponent === "friend" ? "P2" : "LUNA"} PLAYED ${card.rank}${card.suit}`);
      }

      const nextTrick = [...trick, { by, card }];
      setTrick(nextTrick);

      // First card of trick: keep play moving so defender still gets to respond or CUT
      if (nextTrick.length === 1) {
        sfx.cardSlap();
        setCallout(null);
        setBanner(`P${by} LED ${card.rank}${card.suit} — FOLLOW ${card.suit}`);
        setTurn(by === 1 ? 2 : 1);
        if (config.opponent === "friend") setCurtainOpen(false);
        return;
      }

      // Second card played -> reveal trick on table before settling
      const first = nextTrick[0];
      const isCut = card.suit !== first.card.suit;
      setResolving(true);

      const firstPlayerEmpty = (first.by === 1 ? p1Hand.length : p2Hand.length) === 0;

      if (isCut) {
        sfx.explosion();
        emitAsciiFx("capture");
        const taker = first.by;
        setCallout({ id: nextCalloutId(), text: `✂ THULLA CUT! P${taker} PICKS UP`, color: "#f43f5e" });
        setBanner(`CUT! ${card.rank}${card.suit} FORCES P${taker} TO PICK UP ${nextTrick.length} CARDS!`);
        resolveTimerRef.current = setTimeout(() => {
          const picked = nextTrick.map((t) => t.card);
          if (taker === 1) setP1Hand((h) => [...h, ...picked]);
          else setP2Hand((h) => [...h, ...picked]);
          setTrick([]);
          setTricksPlayed((c) => c + 1);
          setResolving(false);

          if (nextCur.length === 0) {
            setWinner(by);
            if (by === 1 || config.opponent === "friend") {
              emitAsciiFx("win");
              sfx.win();
            } else sfx.lose();
            return;
          }
          setTurn(taker);
          if (config.opponent === "friend" && taker !== by) setCurtainOpen(false);
        }, 680);
        return;
      }

      const trickWinner = first.card.power >= card.power ? first.by : by;
      sfx.cardSlap();
      setCallout({ id: nextCalloutId(), text: `TRICK CLEARED · P${trickWinner} LEADS`, color: "#fb923c" });
      setBanner(`TRICK CLEARED — P${trickWinner} PLAYED HIGHEST & LEADS NEXT`);
      resolveTimerRef.current = setTimeout(() => {
        setTrick([]);
        setTricksPlayed((c) => c + 1);
        setResolving(false);

        if (firstPlayerEmpty) {
          setWinner(first.by);
          if (first.by === 1 || config.opponent === "friend") {
            emitAsciiFx("win");
            sfx.win();
          } else sfx.lose();
          return;
        }
        if (nextCur.length === 0) {
          setWinner(by);
          if (by === 1 || config.opponent === "friend") {
            emitAsciiFx("win");
            sfx.win();
          } else sfx.lose();
          return;
        }
        setTurn(trickWinner);
        if (config.opponent === "friend" && trickWinner !== by) setCurtainOpen(false);
      }, 650);
    },
    [winner, resolving, mustPlayAceOfSpades, p1Hand, p2Hand, ledSuit, trick, config.opponent],
  );

  useEffect(() => {
    if (!isAiTurn || p2Hand.length === 0) return;
    const t = setTimeout(() => {
      let chosen: PlayingCard;
      if (mustPlayAceOfSpades) {
        chosen = p2Hand.find((c) => c.rank === "A" && c.suit === "♠") ?? p2Hand[0];
      } else {
        const matching = ledSuit ? p2Hand.filter((c) => c.suit === ledSuit) : p2Hand;
        if (matching.length > 0) {
          const sorted = [...matching].sort((a, b) => a.power - b.power);
          chosen = config.difficulty === "casual" ? matching[Math.floor(getMatchRng("ace")() * matching.length)] : sorted[0];
        } else {
          const sorted = [...p2Hand].sort((a, b) => b.power - a.power);
          chosen = sorted[0];
        }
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
  }, [isAiTurn, p2Hand, ledSuit, mustPlayAceOfSpades, config, playCard, onCommentary]);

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
      tableTag={mustPlayAceOfSpades ? "TRICK #1 · LEAD A♠" : ledSuit ? `LED SUIT: ${ledSuit}` : "OPEN LEAD — PLAY ANY CARD"}
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2 py-2">
          <div className="flex gap-5 min-h-[92px] items-center">
            {trick.length === 0 ? (
              <span className="text-xs text-[#8e95aa] border border-dashed border-[#2b3040] px-6 py-4">
                [ FLOOR CLEAR · {mustPlayAceOfSpades ? "LEAD A♠" : "LEAD A CARD"} ]
              </span>
            ) : (
              trick.map((t, i) => (
                <div key={`${t.card.id}-${i}`} className="flex flex-col items-center gap-1 animate-card-slam">
                  <pre
                    className="text-xs leading-tight font-bold px-2 py-1 border bg-[#0a0705]"
                    style={{
                      borderColor: t.by === 1 ? "#fb923c" : "#e2e8f0",
                      color: isRedSuit(t.card.suit) ? "#fb7185" : "#e2e8f0",
                    }}
                  >
                    {formatAsciiCard(t.card.rank, t.card.suit)}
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
            const matchesAceRule = !mustPlayAceOfSpades || (card.rank === "A" && card.suit === "♠");
            const legal =
              !isAiTurn &&
              !resolving &&
              !winner &&
              matchesAceRule &&
              (!ledSuit || !hasLed || card.suit === ledSuit);
            return (
              <button
                key={card.id}
                type="button"
                disabled={!legal}
                onClick={() => legal && playCard(card, turn)}
                className={`p-1 border transition-[border-color,transform] duration-150 ${
                  legal
                    ? "cursor-pointer hover:-translate-y-1.5 hover:border-[#fb923c]"
                    : "cursor-default opacity-35"
                }`}
                style={{
                  borderColor: legal ? "#3f2c1c" : "#1f1f24",
                  backgroundColor: "#0a0705",
                  color: isRedSuit(card.suit) ? "#fb7185" : "#e2e8f0",
                }}
              >
                <pre className="text-[11px] leading-tight font-bold">
                  {formatAsciiCard(card.rank, card.suit)}
                </pre>
              </button>
            );
          })}
        </div>
      }
    />
  );
}
