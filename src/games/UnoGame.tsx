"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { emitAsciiFx } from "@/lib/ascii/fx";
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

      let keepTurn = false;
      if (card.kind === "+2") {
        const d2 = drawFromDeck(2, nextDeck);
        nextOpp = [...nextOpp, ...d2.drawn];
        nextDeck = d2.rest;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("capture");
      } else if (card.kind === "W+4") {
        const d4 = drawFromDeck(4, nextDeck);
        nextOpp = [...nextOpp, ...d4.drawn];
        nextDeck = d4.rest;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("explosion");
      } else if (card.kind === "SKIP" || card.kind === "REV") {
        keepTurn = true;
        sfx.capture();
      } else {
        sfx.click();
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
    sfx.drop();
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

  return (
    <div className="flex flex-col items-center gap-6">
      <div className="flex items-center gap-6 text-xs">
        <span className="text-[#f43f5e] font-bold">P1 CARDS: {p1Hand.length}</span>
        <span className="text-[#7c8296]">|</span>
        <span className="text-[#facc15] font-bold">
          {config.opponent === "friend" ? "P2" : "LUNA"} CARDS: {p2Hand.length}
        </span>
      </div>

      {/* Table Top */}
      <div className="flex items-center gap-6 border border-[#2d1a21] bg-[#0c0709]/90 px-8 py-5">
        <button
          type="button"
          disabled={isAiTurn || Boolean(winner)}
          onClick={handleDraw}
          className="border border-[#3f3f46] bg-[#14141a] px-4 py-3 text-xs font-bold text-[#cbd5e1] hover:border-[#facc15] cursor-pointer disabled:opacity-40"
        >
          <pre className="leading-tight">{"┌─────┐\n│ UNO │\n│+DRAW│\n└─────┘"}</pre>
        </button>

        <div className="text-center">
          <div className="text-[10px] mb-1 font-bold" style={{ color: COLOR_META[activeColor].hex }}>
            ACTIVE: {COLOR_META[activeColor].name}
          </div>
          <pre
            className="text-xs leading-tight font-bold px-2 py-1 border"
            style={{
              borderColor: COLOR_META[activeColor].hex,
              color: COLOR_META[topCard.color].hex,
            }}
          >
            {`┌─────┐\n│ ${topCard.kind.padEnd(4, " ")}│\n│ ${COLOR_META[topCard.color].name} │\n└─────┘`}
          </pre>
        </div>
      </div>

      {/* Wild Color Picker */}
      {pendingWild && (
        <div className="flex items-center gap-2 border border-[#2b3040] bg-[#07080c] p-3">
          <span className="text-xs text-[#e2e8f0] mr-2">CHOOSE WILD COLOR:</span>
          {(["R", "G", "B", "Y"] as const).map((col) => (
            <button
              key={col}
              type="button"
              onClick={() => playCard(pendingWild, col)}
              className="px-3 py-1.5 text-xs font-bold border cursor-pointer"
              style={{ borderColor: COLOR_META[col].hex, color: COLOR_META[col].hex }}
            >
              {COLOR_META[col].name}
            </button>
          ))}
        </div>
      )}

      {/* Active Hand */}
      <div className="flex flex-col items-center gap-3 w-full max-w-3xl">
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
                    ? "cursor-pointer hover:-translate-y-1.5 hover:scale-105"
                    : "cursor-default opacity-45"
                }`}
                style={{
                  borderColor: playable ? COLOR_META[card.color].hex : "#27272a",
                  color: COLOR_META[card.color].hex,
                  backgroundColor: "#0a080c",
                }}
              >
                <pre className="text-[11px] leading-tight font-bold">
                  {`┌─────┐\n│ ${card.kind.padEnd(4, " ")}│\n│ ${COLOR_META[card.color].name} │\n└─────┘`}
                </pre>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
