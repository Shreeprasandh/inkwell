"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

type UnoColor = "R" | "G" | "B" | "Y";
type UnoKind = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "SKIP" | "REV" | "+2" | "WILD" | "W+4";

interface UnoCard {
  id: number;
  color: UnoColor | "W";
  kind: UnoKind;
}

const COLOR_META: Record<UnoColor | "W", { name: string; hex: string }> = {
  R: { name: "RED", hex: "#f43f5e" },
  G: { name: "GRN", hex: "#4ade80" },
  B: { name: "BLU", hex: "#38bdf8" },
  Y: { name: "YLW", hex: "#facc15" },
  W: { name: "WLD", hex: "#e2e8f0" },
};

function buildDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  let id = 1;
  const colors: UnoColor[] = ["R", "G", "B", "Y"];
  for (const color of colors) {
    deck.push({ id: id++, color, kind: "0" });
    const doubled: UnoKind[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "SKIP", "REV", "+2"];
    for (const kind of doubled) {
      deck.push({ id: id++, color, kind });
      deck.push({ id: id++, color, kind });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: id++, color: "W", kind: "WILD" });
    deck.push({ id: id++, color: "W", kind: "W+4" });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function canPlay(card: UnoCard, top: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === "W") return true;
  if (card.color === activeColor) return true;
  return card.kind === top.kind;
}

export function UnoGame({
  config,
  onStatusChange,
  onCommentary,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
}) {
  const [init] = useState(() => {
    const d = buildDeck();
    const p1 = d.splice(0, 7);
    const p2 = d.splice(0, 7);
    const firstIdx = d.findIndex((c) => c.color !== "W");
    const top = d.splice(firstIdx >= 0 ? firstIdx : 0, 1)[0];
    return {
      deck: d,
      p1,
      p2,
      top,
      color: (top.color === "W" ? "R" : top.color) as UnoColor,
    };
  });

  const [deck, setDeck] = useState<UnoCard[]>(init.deck);
  const [p1Hand, setP1Hand] = useState<UnoCard[]>(init.p1);
  const [p2Hand, setP2Hand] = useState<UnoCard[]>(init.p2);
  const [topCard, setTopCard] = useState<UnoCard>(init.top);
  const [activeColor, setActiveColor] = useState<UnoColor>(init.color);
  const [turn, setTurn] = useState<1 | 2>(1);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [pendingWild, setPendingWild] = useState<UnoCard | null>(null);
  const [unoCalled, setUnoCalled] = useState(false);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [reversed, setReversed] = useState(false);
  const [playSeq, setPlaySeq] = useState(0);
  const [oppAction, setOppAction] = useState<string>("");
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);

  const isAiTurn = config.opponent !== "friend" && turn === 2 && !winner;

  useEffect(() => {
    if (winner === 1) onStatusChange("PLAYER 1 WINS UNO!");
    else if (winner === 2)
      onStatusChange(config.opponent === "friend" ? "PLAYER 2 WINS UNO!" : "LUNA WINS UNO!");
    else
      onStatusChange(
        turn === 1
          ? `P1 TURN · ACTIVE COLOR: ${COLOR_META[activeColor].name}`
          : config.opponent === "friend"
            ? `P2 TURN · ACTIVE COLOR: ${COLOR_META[activeColor].name}`
            : `LUNA CONSIDERING (${COLOR_META[activeColor].name})...`,
      );
  }, [winner, turn, activeColor, config.opponent, onStatusChange]);

  const drawFromDeck = useCallback(
    (count: number, currentDeck: UnoCard[]): { drawn: UnoCard[]; rest: UnoCard[] } => {
      const pool = [...currentDeck];
      if (pool.length < count) {
        const refill = buildDeck();
        pool.push(...refill);
      }
      const drawn = pool.splice(0, count);
      return { drawn, rest: pool };
    },
    [],
  );

  const playCard = useCallback(
    (card: UnoCard, chosenWildColor?: UnoColor) => {
      if (winner || !canPlay(card, topCard, activeColor)) return;

      const curHand = turn === 1 ? p1Hand : p2Hand;
      const oppHand = turn === 1 ? p2Hand : p1Hand;
      const setCur = turn === 1 ? setP1Hand : setP2Hand;
      const setOpp = turn === 1 ? setP2Hand : setP1Hand;

      let nextCur = curHand.filter((c) => c.id !== card.id);
      let nextDeck = [...deck];
      let nextOpp = [...oppHand];

      // UNO penalty check if dropping from 2 -> 1 without calling UNO! (human only)
      if (turn === 1 && curHand.length === 2 && !unoCalled) {
        const pen = drawFromDeck(2, nextDeck);
        nextCur = [...nextCur, ...pen.drawn];
        nextDeck = pen.rest;
        onCommentary("Forgot to call UNO! +2 penalty cards.");
      }
      setUnoCalled(false);

      const nextColor: UnoColor = card.color === "W" ? chosenWildColor ?? "R" : card.color;
      setTopCard(card);
      setActiveColor(nextColor);
      setPendingWild(null);
      setPlaySeq((n) => n + 1);

      let keepTurn = false;
      const actor = turn === 1 ? "P1" : config.opponent === "friend" ? "P2" : "LUNA";
      if (card.kind === "+2") {
        const d2 = drawFromDeck(2, nextDeck);
        nextOpp = [...nextOpp, ...d2.drawn];
        nextDeck = d2.rest;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("capture");
        setCallout({ id: Date.now(), text: `${actor} HIT +2 DRAW!`, color: "#facc15" });
      } else if (card.kind === "W+4") {
        const d4 = drawFromDeck(4, nextDeck);
        nextOpp = [...nextOpp, ...d4.drawn];
        nextDeck = d4.rest;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("explosion");
        setCallout({ id: Date.now(), text: `${actor} DROPPED WILD +4!`, color: "#f43f5e" });
      } else if (card.kind === "SKIP" || card.kind === "REV") {
        keepTurn = true;
        if (card.kind === "REV") setReversed((r) => !r);
        sfx.capture();
        setCallout({
          id: Date.now(),
          text: card.kind === "REV" ? `${actor} REVERSED TURN!` : `${actor} SKIPPED OPPONENT!`,
          color: COLOR_META[nextColor].hex,
        });
      } else {
        sfx.cardSlap();
        setCallout(
          nextCur.length === 1
            ? { id: Date.now(), text: `${actor} SHOUTED UNO!`, color: "#facc15" }
            : null,
        );
      }
      if (turn === 2) {
        setOppAction(
          `${config.opponent === "friend" ? "P2" : "LUNA"} PLAYED ${card.kind} ${COLOR_META[nextColor].name}`,
        );
      }

      setCur(nextCur);
      setOpp(nextOpp);
      setDeck(nextDeck);

      if (nextCur.length === 0) {
        setWinner(turn);
        emitAsciiFx("win");
        if (turn === 1 || config.opponent === "friend") sfx.win();
        else sfx.lose();
        return;
      }

      if (!keepTurn) {
        setTurn(turn === 1 ? 2 : 1);
        if (config.opponent === "friend") setCurtainOpen(false);
      }
    },
    [winner, topCard, activeColor, turn, p1Hand, p2Hand, deck, unoCalled, drawFromDeck, config.opponent, onCommentary],
  );

  const handleDraw = useCallback(() => {
    if (winner) return;
    const { drawn, rest } = drawFromDeck(1, deck);
    setDeck(rest);
    const curHand = turn === 1 ? p1Hand : p2Hand;
    const setCur = turn === 1 ? setP1Hand : setP2Hand;
    setCur([...curHand, ...drawn]);
    sfx.cardFlip();
    if (turn === 2) {
      setOppAction(`${config.opponent === "friend" ? "P2" : "LUNA"} DREW FROM DECK`);
    }
    setTurn(turn === 1 ? 2 : 1);
    if (config.opponent === "friend") setCurtainOpen(false);
  }, [winner, deck, turn, p1Hand, p2Hand, drawFromDeck, config.opponent]);

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => {
      const playable = p2Hand.filter((c) => canPlay(c, topCard, activeColor));
      if (playable.length === 0) {
        handleDraw();
        getOpponentComment(config, "UNO", "Drawing a card.", "setback").then(onCommentary);
        return;
      }
      // Prefer action/colored cards before wilds on tactical/ruthless
      const sorted = [...playable].sort((a, b) => {
        if (config.difficulty === "casual") return Math.random() - 0.5;
        const score = (c: UnoCard) => (c.kind === "W+4" ? 5 : c.kind === "+2" ? 4 : c.kind === "SKIP" ? 3 : c.color === "W" ? 1 : 2);
        return score(b) - score(a);
      });
      const pick = sorted[0];
      const counts: Record<UnoColor, number> = { R: 0, G: 0, B: 0, Y: 0 };
      p2Hand.forEach((c) => {
        if (c.color !== "W") counts[c.color]++;
      });
      const bestColor = (Object.keys(counts) as UnoColor[]).sort((a, b) => counts[b] - counts[a])[0];
      playCard(pick, bestColor);
      getOpponentComment(
        config,
        "UNO",
        `Played ${pick.kind} (${COLOR_META[pick.color === "W" ? bestColor : pick.color].name}).`,
        pick.kind === "W+4" || pick.kind === "+2" ? "big_play" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, p2Hand, topCard, activeColor, config, playCard, handleDraw, onCommentary]);

  if (config.opponent === "friend" && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeHand = turn === 1 || config.opponent !== "friend" ? p1Hand : p2Hand;
  const isP2View = config.opponent === "friend" && turn === 2;
  const oppCount = isP2View ? p1Hand.length : p2Hand.length;
  const oppSeatLabel = config.opponent === "friend" ? (isP2View ? "PLAYER 1" : "PLAYER 2") : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor={COLOR_META[activeColor].hex}
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn === 2 && !winner}
      opponentAction={oppAction}
      opponentUno={oppCount === 1}
      playerLabel={isP2View ? "PLAYER 2 HAND" : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turn === 1 && !winner}
      tableTag={`${reversed ? "↺ REVERSED" : "↻ CLOCKWISE"} · ${deck.length} IN DECK`}
      callout={callout}
      centerContent={
        <div className="flex items-center justify-center gap-8 py-2">
          <button
            type="button"
            disabled={isAiTurn || Boolean(winner)}
            onClick={handleDraw}
            className="border border-[#3f3f46] bg-[#14141a] px-4 py-3 text-xs font-bold text-[#cbd5e1] hover:border-[#facc15] hover:-translate-y-0.5 transition-all cursor-pointer disabled:opacity-40"
          >
            <pre className="leading-tight">{"┌─────┐\n│ UNO │\n│+DRAW│\n└─────┘"}</pre>
            <div className="text-[9px] text-[#7c8296] mt-1">{deck.length} LEFT</div>
          </button>

          <div className="text-center">
            <div className="text-[10px] mb-1.5 font-bold tracking-widest" style={{ color: COLOR_META[activeColor].hex }}>
              ACTIVE: {COLOR_META[activeColor].name}
            </div>
            <pre
              key={playSeq}
              className="text-xs leading-tight font-bold px-3 py-2 border-2 animate-card-slam bg-[#09070b]"
              style={{
                borderColor: COLOR_META[activeColor].hex,
                color: COLOR_META[topCard.color].hex,
                boxShadow: `0 0 18px ${COLOR_META[activeColor].hex}30`,
              }}
            >
              {`┌─────┐\n│ ${topCard.kind.padEnd(4, " ")}│\n│ ${COLOR_META[topCard.color].name} │\n└─────┘`}
            </pre>
          </div>
        </div>
      }
      controls={
        <>
          {pendingWild && (
            <div className="flex items-center gap-2 border border-[#2b3040] bg-[#07080c] p-3 animate-card-draw">
              <span className="text-xs text-[#e2e8f0] mr-2">CHOOSE WILD COLOR:</span>
              {(["R", "G", "B", "Y"] as const).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => playCard(pendingWild, col)}
                  className="px-3 py-1.5 text-xs font-bold border cursor-pointer hover:scale-105 transition-transform"
                  style={{ borderColor: COLOR_META[col].hex, color: COLOR_META[col].hex }}
                >
                  {COLOR_META[col].name}
                </button>
              ))}
            </div>
          )}

          {activeHand.length === 2 && !isAiTurn && !winner && (
            <button
              type="button"
              onClick={() => {
                sfx.capture();
                setUnoCalled(true);
              }}
              className={`px-4 py-1.5 text-xs font-bold border cursor-pointer ${
                unoCalled
                  ? "border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80]"
                  : "border-[#facc15] text-[#facc15] animate-pulse"
              }`}
            >
              {unoCalled ? "[ UNO! CALLED ✓ ]" : "[ ! CALL UNO! BEFORE PLAYING ]"}
            </button>
          )}
        </>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-2">
          {activeHand.map((card) => {
            const playable = !isAiTurn && !winner && canPlay(card, topCard, activeColor);
            return (
              <button
                key={card.id}
                type="button"
                disabled={!playable}
                onClick={() => {
                  if (!playable) return;
                  if (card.color === "W") setPendingWild(card);
                  else playCard(card);
                }}
                className={`p-1.5 border transition-all ${
                  playable
                    ? "cursor-pointer hover:-translate-y-2 hover:scale-105"
                    : "cursor-default opacity-40"
                }`}
                style={{
                  borderColor: playable ? COLOR_META[card.color].hex : "#27272a",
                  color: COLOR_META[card.color].hex,
                  backgroundColor: "#0a080c",
                  boxShadow: playable ? `0 4px 12px ${COLOR_META[card.color].hex}18` : "none",
                }}
              >
                <pre className="text-[11px] leading-tight font-bold">
                  {`┌─────┐\n│ ${card.kind.padEnd(4, " ")}│\n│ ${COLOR_META[card.color].name} │\n└─────┘`}
                </pre>
              </button>
            );
          })}
        </div>
      }
    />
  );
}
