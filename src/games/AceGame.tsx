"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { createStandardDeck, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk, type TableOpponentSeat } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const SEAT_ACCENTS = ["#fb923c", "#38bdf8", "#4ade80", "#facc15"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function dealAceHands(seatCount: number) {
  const deck = createStandardDeck({ decks: 1, aceHigh: true, rng: getMatchRng("ace") });
  const hands: PlayingCard[][] = Array.from({ length: seatCount }, () => []);
  deck.forEach((card, i) => {
    hands[i % seatCount].push(card);
  });
  let starter = 0;
  hands.forEach((h, s) => {
    if (h.some((c) => c.rank === "A" && c.suit === "♠")) starter = s;
  });
  return { hands, starter };
}

export function AceGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const defaultSeats: 2 | 3 | 4 = config.opponent === "friend" ? 2 : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultSeats);
  const [init] = useState(() => dealAceHands(defaultSeats));

  const [hands, setHands] = useState<PlayingCard[][]>(init.hands);
  const [turnSeat, setTurnSeat] = useState<number>(init.starter);
  const [trick, setTrick] = useState<Array<{ by: number; card: PlayingCard }>>([]);
  const [tricksPlayed, setTricksPlayed] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [banner, setBanner] = useState(`HOLDER OF A♠ MUST LEAD (SEAT ${init.starter + 1})`);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);
  const [resolving, setResolving] = useState(false);
  const [oppAction, setOppAction] = useState("");
  const [seatActions, setSeatActions] = useState<Record<number, string>>({});
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
    };
  }, []);

  const getSeatName = useCallback(
    (s: number) => {
      if (config.opponent === "friend") return `P${s + 1}`;
      if (s === 0) return "YOU (P1)";
      return BOT_NAMES[(s - 1) % BOT_NAMES.length];
    },
    [config.opponent],
  );

  const isAiTurn = config.opponent !== "friend" && turnSeat > 0 && winnerSeat === null && !resolving;

  useEffect(() => {
    if (winnerSeat !== null) {
      onStatusChange(`${getSeatName(winnerSeat)} SHED ALL CARDS — VICTORY!`);
    } else {
      onStatusChange(banner);
    }
  }, [winnerSeat, banner, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback((n: 2 | 3 | 4) => {
    if (tricksPlayed > 0 || trick.length > 0) return;
    if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
    const fresh = dealAceHands(n);
    setSeatCount(n);
    setHands(fresh.hands);
    setTurnSeat(fresh.starter);
    setTrick([]);
    setWinnerSeat(null);
    setResolving(false);
    setSeatActions({});
    setActionLog([]);
    setCallout(null);
    setBanner(`HOLDER OF A♠ MUST LEAD (SEAT ${fresh.starter + 1})`);
    sfx.click();
  }, [tricksPlayed, trick.length]);

  const ledSuit = trick.length > 0 ? trick[0].card.suit : null;
  const mustPlayAceOfSpades = tricksPlayed === 0 && trick.length === 0;

  const finishWithWinner = useCallback(
    (winSeat: number) => {
      setWinnerSeat(winSeat);
      const localWon = winSeat === 0 || config.opponent === "friend";
      if (localWon) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({ kind: localWon ? "win" : "lose" });
    },
    [config.opponent, onMatchEnd],
  );

  const playCard = useCallback(
    (card: PlayingCard, by: number) => {
      if (winnerSeat !== null || resolving) return;
      if (mustPlayAceOfSpades && !(card.rank === "A" && card.suit === "♠")) {
        sfx.error();
        setCallout({ id: nextCalloutId(), text: "OPENING LEAD MUST BE A♠!", color: "#facc15" });
        return;
      }

      const curHand = hands[by] ?? [];
      const hasLed = ledSuit ? curHand.some((c) => c.suit === ledSuit) : true;
      if (ledSuit && hasLed && card.suit !== ledSuit) return;

      const nextHands = hands.map((h, i) => (i === by ? h.filter((c) => c.id !== card.id) : [...h]));
      setHands(nextHands);

      const actor = getSeatName(by);
      const tag = `PLAYED ${card.rank}${card.suit}`;
      setSeatActions((prev) => ({ ...prev, [by]: tag }));
      if (by > 0) setOppAction(`${actor} ${tag}`);
      setActionLog((prev) => [`${actor} PLAYED ${card.rank}${card.suit}`, ...prev].slice(0, 4));

      const nextTrick = [...trick, { by, card }];
      setTrick(nextTrick);

      const activeSeatsStillIn = nextHands.filter((h, s) => h.length > 0 || nextTrick.some((t) => t.by === s)).length;
      const isCut = ledSuit !== null && card.suit !== ledSuit;

      // Immediate THULLA CUT when a player cannot follow the led suit!
      if (isCut) {
        sfx.explosion();
        emitAsciiFx("capture", { label: "THULLA CUT!" });
        const matchingEntries = nextTrick.filter((t) => t.card.suit === ledSuit);
        const highestSoFar = matchingEntries.reduce((best, cur) =>
          cur.card.power > best.card.power ? cur : best,
        );
        const taker = highestSoFar.by;
        const takerName = getSeatName(taker);
        setResolving(true);
        setCallout({
          id: nextCalloutId(),
          text: `✂ ${actor} CUT! ${takerName} PICKS UP ${nextTrick.length} CARDS`,
          color: "#f43f5e",
        });
        setBanner(`CUT! ${card.rank}${card.suit} FORCES ${takerName} TO PICK UP ${nextTrick.length} CARDS!`);
        setActionLog((prev) => [`✂ ${actor} CUT! ${takerName} TOOK ${nextTrick.length}`, ...prev].slice(0, 4));

        resolveTimerRef.current = setTimeout(() => {
          const picked = nextTrick.map((t) => t.card);
          const afterPickup = nextHands.map((h, s) => (s === taker ? [...h, ...picked] : h));
          setHands(afterPickup);
          setTrick([]);
          setTricksPlayed((c) => c + 1);
          setResolving(false);

          const emptied = afterPickup.findIndex((h) => h.length === 0);
          if (emptied !== -1) {
            finishWithWinner(emptied);
            return;
          }
          setTurnSeat(taker);
          if (config.opponent === "friend" && taker !== by) setCurtainOpen(false);
        }, 1150);
        return;
      }

      // If everyone still active has played to this trick, highest power takes trick & leads fresh
      if (nextTrick.length >= Math.max(2, activeSeatsStillIn)) {
        const winnerEntry = nextTrick.reduce((best, cur) =>
          cur.card.power > best.card.power ? cur : best,
        );
        const trickWinner = winnerEntry.by;
        const winName = getSeatName(trickWinner);
        sfx.cardSlap();
        setResolving(true);
        setCallout({
          id: nextCalloutId(),
          text: `TRICK CLEARED · ${winName} LEADS NEXT`,
          color: "#fb923c",
        });
        setBanner(`TRICK CLEARED — ${winName} PLAYED HIGHEST (${winnerEntry.card.rank}${winnerEntry.card.suit})`);
        setActionLog((prev) => [`✓ ${winName} CLEARED TRICK`, ...prev].slice(0, 4));

        resolveTimerRef.current = setTimeout(() => {
          setTrick([]);
          setTricksPlayed((c) => c + 1);
          setResolving(false);

          const emptied = nextHands.findIndex((h) => h.length === 0);
          if (emptied !== -1) {
            finishWithWinner(emptied);
            return;
          }
          setTurnSeat(trickWinner);
          if (config.opponent === "friend" && trickWinner !== by) setCurtainOpen(false);
        }, 950);
        return;
      }

      // Advance to next non-empty seat clockwise
      sfx.cardSlap();
      setCallout(null);
      let nextSeat = (by + 1) % seatCount;
      for (let step = 0; step < seatCount; step++) {
        if ((nextHands[nextSeat] ?? []).length > 0) break;
        nextSeat = (nextSeat + 1) % seatCount;
      }
      setBanner(`${actor} LED ${card.rank}${card.suit} · ${getSeatName(nextSeat)} TO FOLLOW ${nextTrick[0].card.suit}`);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && nextSeat !== by) setCurtainOpen(false);
    },
    [
      winnerSeat,
      resolving,
      mustPlayAceOfSpades,
      hands,
      ledSuit,
      getSeatName,
      trick,
      seatCount,
      config.opponent,
      finishWithWinner,
    ],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const aiHand = hands[turnSeat] ?? [];
    if (aiHand.length === 0) return;
    const t = setTimeout(() => {
      let chosen: PlayingCard;
      if (mustPlayAceOfSpades) {
        chosen = aiHand.find((c) => c.rank === "A" && c.suit === "♠") ?? aiHand[0];
      } else {
        const matching = ledSuit ? aiHand.filter((c) => c.suit === ledSuit) : aiHand;
        if (matching.length > 0) {
          const sorted = [...matching].sort((a, b) => a.power - b.power);
          chosen =
            config.difficulty === "casual"
              ? matching[Math.floor(getMatchRng("ace")() * matching.length)]
              : sorted[0];
        } else {
          const sorted = [...aiHand].sort((a, b) => b.power - a.power);
          chosen = sorted[0];
        }
      }
      playCard(chosen, turnSeat);
      getOpponentComment(
        config,
        "Ace",
        ledSuit && chosen.suit !== ledSuit
          ? `Cut with ${chosen.rank}${chosen.suit}!`
          : `Played ${chosen.rank}${chosen.suit}.`,
        ledSuit && chosen.suit !== ledSuit ? "big_play" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, hands, turnSeat, ledSuit, mustPlayAceOfSpades, config, seatCount, playCard, onCommentary]);

  const opponentsList: TableOpponentSeat[] | undefined = useMemo(() => {
    if (seatCount <= 2) return undefined;
    const viewedSeat = config.opponent === "friend" ? turnSeat : 0;
    const list: TableOpponentSeat[] = [];
    for (let offset = 1; offset < seatCount; offset++) {
      const idx = (viewedSeat + offset) % seatCount;
      list.push({
        id: `ace-${idx}`,
        label: getSeatName(idx),
        count: (hands[idx] ?? []).length,
        isTurn: turnSeat === idx && winnerSeat === null,
        action: seatActions[idx],
        out: (hands[idx] ?? []).length === 0,
        accentColor: SEAT_ACCENTS[idx % 4],
      });
    }
    return list;
  }, [seatCount, config.opponent, turnSeat, winnerSeat, hands, seatActions, getSeatName]);

  if (config.opponent === "friend" && !curtainOpen && winnerSeat === null) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#fb923c"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const viewedSeat = config.opponent === "friend" ? turnSeat : 0;
  const activeHand = hands[viewedSeat] ?? [];
  const hasLed = ledSuit ? activeHand.some((c) => c.suit === ledSuit) : true;
  const opp2P = viewedSeat === 0 ? 1 : 0;

  return (
    <CardTableDesk
      accentColor="#fb923c"
      opponents={opponentsList}
      actionLog={actionLog}
      opponentLabel={getSeatName(opp2P)}
      opponentCount={(hands[opp2P] ?? []).length}
      opponentTurn={turnSeat === opp2P && winnerSeat === null}
      opponentAction={oppAction}
      playerLabel={config.opponent === "friend" ? `PLAYER ${viewedSeat + 1} HAND` : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turnSeat === viewedSeat && winnerSeat === null && !resolving}
      tableTag={
        mustPlayAceOfSpades
          ? `${seatCount}P ACE · LEAD A♠`
          : ledSuit
            ? `${seatCount}P ACE · LED SUIT: ${ledSuit}`
            : `${seatCount}P ACE · OPEN LEAD`
      }
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2.5 py-1 w-full">
          {tricksPlayed === 0 && trick.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
              <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => changeSeatCount(n)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    seatCount === n
                      ? "border-[#fb923c] text-[#fb923c] font-bold bg-[#fb923c]/10"
                      : "border-[#2e2e2e] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {config.opponent === "friend" ? `${n}P` : `${n}P (${n - 1} ${n - 1 === 1 ? "BOT" : "BOTS"})`}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap justify-center gap-3 sm:gap-5 min-h-[96px] items-center">
            {trick.length === 0 ? (
              <span className="text-xs text-[#858585] border border-dashed border-[#2e2e2e] px-6 py-4">
                [ FLOOR CLEAR · {mustPlayAceOfSpades ? "LEAD A♠" : "LEAD A CARD"} ]
              </span>
            ) : (
              trick.map((t, i) => (
                <div key={`${t.card.id}-${i}`} className="flex flex-col items-center gap-1">
                  <PlayingCardView
                    rank={t.card.rank}
                    suit={t.card.suit}
                    highlighted
                    accentColor={SEAT_ACCENTS[t.by % 4]}
                    size="md"
                    animClass={t.by === viewedSeat ? "animate-card-play-up" : "animate-card-play-down"}
                  />
                  <span
                    className="text-[10px] font-bold"
                    style={{ color: SEAT_ACCENTS[t.by % 4] }}
                  >
                    {getSeatName(t.by)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((card, idx) => {
            const matchesAceRule = !mustPlayAceOfSpades || (card.rank === "A" && card.suit === "♠");
            const legal =
              !isAiTurn &&
              !resolving &&
              winnerSeat === null &&
              matchesAceRule &&
              (!ledSuit || !hasLed || card.suit === ledSuit);
            return (
              <button
                key={card.id}
                type="button"
                disabled={!legal}
                onClick={() => legal && playCard(card, turnSeat)}
                className={`transition-transform duration-150 ${
                  legal
                    ? "cursor-pointer hover:-translate-y-2 active:scale-[0.97]"
                    : "cursor-not-allowed"
                }`}
              >
                <PlayingCardView
                  rank={card.rank}
                  suit={card.suit}
                  dimmed={!legal}
                  accentColor="#fb923c"
                  size="sm"
                  animClass={tricksPlayed === 0 && trick.length === 0 ? "animate-card-deal" : ""}
                  animDelayMs={tricksPlayed === 0 && trick.length === 0 ? Math.min(idx, 13) * 25 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
