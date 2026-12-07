"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { createStandardDeck, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk } from "@/components/CardTableDesk";
import { sfx } from "@/lib/sound/sfx";

interface HandState {
  cards: PlayingCard[];
  bet: number;
  doubled: boolean;
  stood: boolean;
}

function handTotal(cards: readonly PlayingCard[]): { total: number; soft: boolean; busted: boolean; blackjack: boolean } {
  let sum = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === "A") {
      sum += 11;
      aces++;
    } else if (["K", "Q", "J", "10"].includes(c.rank)) {
      sum += 10;
    } else {
      sum += Number(c.rank);
    }
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces--;
  }
  return {
    total: sum,
    soft: aces > 0,
    busted: sum > 21,
    blackjack: cards.length === 2 && sum === 21,
  };
}

function cardValue(c: PlayingCard): number {
  if (c.rank === "A") return 11;
  if (["K", "Q", "J", "10"].includes(c.rank)) return 10;
  return Number(c.rank);
}

export function BlackjackGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const rngRef = useRef<(() => number) | null>(null);
  const [shoe, setShoe] = useState<PlayingCard[]>(() =>
    createStandardDeck({ decks: 2, aceHigh: true, rng: getMatchRng("blackjack") }),
  );
  const [chips, setChips] = useState(500);
  const [p2Chips, setP2Chips] = useState(500);
  const [bet, setBet] = useState(25);
  const [hands, setHands] = useState<HandState[]>([]);
  const [activeHand, setActiveHand] = useState(0);
  const [dealer, setDealer] = useState<PlayingCard[]>([]);
  const [phase, setPhase] = useState<"betting" | "player" | "resolving" | "settled" | "over">("betting");
  const [resultNote, setResultNote] = useState("CHOOSE WAGER AND DEAL HAND");
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [playerSeat, setPlayerSeat] = useState<1 | 2>(1);
  const dealerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (dealerTimerRef.current) clearTimeout(dealerTimerRef.current);
    };
  }, []);

  const pushLog = useCallback((line: string) => {
    setActionLog((prev) => [line, ...prev].slice(0, 4));
  }, []);

  const activeChips = playerSeat === 1 ? chips : p2Chips;

  const ensureShoe = useCallback((current: PlayingCard[], minNeeded: number): PlayingCard[] => {
    if (current.length >= minNeeded) return [...current];
    if (!rngRef.current) rngRef.current = getMatchRng("blackjack-reshuffle");
    return [...current, ...createStandardDeck({ decks: 2, aceHigh: true, rng: rngRef.current })];
  }, []);

  useEffect(() => {
    if (phase === "over") {
      if (config.opponent === "friend") {
        onStatusChange(
          chips > p2Chips
            ? `PLAYER 1 WINS TABLE ($${chips} vs $${p2Chips})!`
            : p2Chips > chips
              ? `PLAYER 2 WINS TABLE ($${p2Chips} vs $${chips})!`
              : `DRAW TABLE ($${chips} EACH)!`,
        );
      } else {
        onStatusChange(chips > 0 ? `CASHED OUT WITH $${chips} CHIPS!` : "BANKRUPT AT 21 — HOUSE WINS!");
      }
    } else {
      onStatusChange(
        `BLACKJACK · ${playerSeat === 1 ? "P1" : "P2"} BANK: $${activeChips} · ${resultNote}`,
      );
    }
  }, [phase, chips, p2Chips, playerSeat, activeChips, resultNote, config.opponent, onStatusChange]);

  const settleTable = useCallback(
    (resolvedHands: HandState[], dCards: PlayingCard[], nextShoe: PlayingCard[]) => {
      const allBusted = resolvedHands.every((h) => handTotal(h.cards).busted);
      const onlyNatural =
        resolvedHands.length === 1 && handTotal(resolvedHands[0].cards).blackjack && !handTotal(dCards).blackjack;
      const dEval = handTotal(dCards);
      let netPayout = 0;
      let totalWagered = 0;
      const summaryParts: string[] = [];

      resolvedHands.forEach((h, idx) => {
        totalWagered += h.bet;
        const pEval = handTotal(h.cards);
        const tag = resolvedHands.length > 1 ? `H${idx + 1}: ` : "";
        if (pEval.busted) {
          summaryParts.push(`${tag}BUST`);
        } else if (pEval.blackjack && !dEval.blackjack && resolvedHands.length === 1) {
          const gain = Math.floor(h.bet * 2.5);
          netPayout += gain;
          summaryParts.push(`${tag}NATURAL BLACKJACK! +$${gain - h.bet}`);
        } else if (dEval.blackjack && !pEval.blackjack) {
          summaryParts.push(`${tag}DEALER BLACKJACK`);
        } else if (dEval.busted || pEval.total > dEval.total) {
          netPayout += h.bet * 2;
          summaryParts.push(`${tag}WIN +$${h.bet}`);
        } else if (pEval.total === dEval.total) {
          netPayout += h.bet;
          summaryParts.push(`${tag}PUSH`);
        } else {
          summaryParts.push(`${tag}LOSE -$${h.bet}`);
        }
      });

      setDealer(dCards);
      setShoe(nextShoe);
      setHands(resolvedHands);

      const nextBank = activeChips + netPayout;
      if (playerSeat === 1) setChips(nextBank);
      else setP2Chips(nextBank);

      if (netPayout > totalWagered) {
        sfx.win();
        emitAsciiFx("win", { label: onlyNatural ? "NATURAL 21!" : `+$${netPayout - totalWagered}` });
        onCommentary("Clean 21 payout!");
      } else if (netPayout === totalWagered) {
        sfx.drop();
      } else if (allBusted) {
        sfx.bust();
        emitAsciiFx("bust", { label: "BUST!", shake: true });
      } else {
        sfx.lose();
      }

      onScoreChange?.(playerSeat === 1 ? nextBank : Math.max(chips, nextBank));
      const msg = summaryParts.join(" · ");
      setResultNote(msg);
      setCallout({ id: nextCalloutId(), text: msg, color: netPayout >= totalWagered ? "#4ade80" : "#fb7185" });
      pushLog(`SETTLED: ${msg}`);

      if (nextBank <= 0) {
        setPhase("over");
        onMatchEnd?.({ kind: config.opponent === "friend" ? "win" : "lose", score: 0 });
      } else {
        setPhase("settled");
      }
    },
    [activeChips, chips, config.opponent, onCommentary, onMatchEnd, onScoreChange, playerSeat, pushLog],
  );

  const finishDealerAndSettle = useCallback(
    (resolvedHands: HandState[], curDealer: PlayingCard[], curShoe: PlayingCard[]) => {
      if (dealerTimerRef.current) {
        clearTimeout(dealerTimerRef.current);
        dealerTimerRef.current = null;
      }

      const allBusted = resolvedHands.every((h) => handTotal(h.cards).busted);
      const onlyNatural =
        resolvedHands.length === 1 && handTotal(resolvedHands[0].cards).blackjack && !handTotal(curDealer).blackjack;

      if (allBusted || onlyNatural) {
        settleTable(resolvedHands, curDealer, ensureShoe(curShoe, 10));
        return;
      }

      // Reveal hole card with a 3D flip beat before dealer draws step-by-step
      setPhase("resolving");
      setHands(resolvedHands);
      setResultNote("DEALER REVEALS HOLE CARD...");
      sfx.cardFlip();
      pushLog(`DEALER FLIPS ${curDealer[1]?.rank ?? ""}${curDealer[1]?.suit ?? ""} (TOTAL ${handTotal(curDealer).total})`);

      const runDealerStep = (curD: PlayingCard[], curS: PlayingCard[]) => {
        const evalD = handTotal(curD);
        const mustHit =
          evalD.total < 17 || (config.difficulty === "ruthless" && evalD.total === 17 && evalD.soft);

        if (!mustHit) {
          settleTable(resolvedHands, curD, curS);
          return;
        }

        const nextS = ensureShoe(curS, 6);
        const drawn = nextS.pop()!;
        const updatedD = [...curD, drawn];
        setDealer(updatedD);
        setShoe(nextS);
        sfx.cardSlap();
        const nextTotal = handTotal(updatedD);
        setResultNote(`DEALER DRAWS ${drawn.rank}${drawn.suit} → ${nextTotal.busted ? "BUST!" : nextTotal.total}`);
        pushLog(`DEALER HIT ${drawn.rank}${drawn.suit} (${nextTotal.total})`);

        dealerTimerRef.current = setTimeout(() => {
          runDealerStep(updatedD, nextS);
        }, 520);
      };

      dealerTimerRef.current = setTimeout(() => {
        runDealerStep(curDealer, ensureShoe(curShoe, 10));
      }, 480);
    },
    [config.difficulty, ensureShoe, pushLog, settleTable],
  );

  const dealHand = () => {
    const wager = Math.min(bet, activeChips);
    if (wager <= 0) return;

    const s = ensureShoe(shoe, 12);
    const p1 = s.pop()!;
    const d1 = s.pop()!;
    const p2 = s.pop()!;
    const d2 = s.pop()!;
    setShoe(s);

    const remaining = activeChips - wager;
    if (playerSeat === 1) setChips(remaining);
    else setP2Chips(remaining);

    const initialHands: HandState[] = [{ cards: [p1, p2], bet: wager, doubled: false, stood: false }];
    const initialDealer = [d1, d2];
    setHands(initialHands);
    setActiveHand(0);
    setDealer(initialDealer);
    setCallout(null);
    pushLog(`DEALT $${wager} · SHOWING ${cardValue(d1)}`);
    sfx.cardFlip();

    const pEval = handTotal([p1, p2]);
    const dEval = handTotal(initialDealer);
    if (pEval.blackjack || dEval.blackjack) {
      // Immediate Blackjack showdown using updated bankroll calculation manually
      const gain =
        pEval.blackjack && dEval.blackjack
          ? wager
          : pEval.blackjack
            ? Math.floor(wager * 2.5)
            : 0;
      const newBank = remaining + gain;
      if (playerSeat === 1) setChips(newBank);
      else setP2Chips(newBank);
      const msg =
        pEval.blackjack && dEval.blackjack
          ? "DOUBLE BLACKJACK — PUSH"
          : pEval.blackjack
            ? `NATURAL 21! +$${gain - wager}`
            : "DEALER BLACKJACK!";
      setResultNote(msg);
      setCallout({ id: nextCalloutId(), text: msg, color: pEval.blackjack ? "#facc15" : "#fb7185" });
      if (pEval.blackjack && !dEval.blackjack) {
        emitAsciiFx("win");
        sfx.win();
      } else if (!pEval.blackjack) {
        sfx.lose();
      }
      onScoreChange?.(playerSeat === 1 ? newBank : Math.max(chips, newBank));
      if (newBank <= 0) {
        setPhase("over");
        onMatchEnd?.({ kind: config.opponent === "friend" ? "win" : "lose", score: 0 });
      } else {
        setPhase("settled");
      }
      return;
    }

    setResultNote(`HIT, STAND${remaining >= wager ? ", DOUBLE" : ""}`);
    setPhase("player");
  };

  const advanceOrSettle = (nextHands: HandState[], nextShoe: PlayingCard[]) => {
    const nextIdx = activeHand + 1;
    if (nextIdx < nextHands.length) {
      setHands(nextHands);
      setShoe(nextShoe);
      setActiveHand(nextIdx);
      sfx.click();
    } else {
      finishDealerAndSettle(nextHands, dealer, nextShoe);
    }
  };

  const hit = () => {
    if (phase !== "player") return;
    const s = ensureShoe(shoe, 4);
    const card = s.pop()!;
    sfx.cardSlap();
    const nextHands = hands.map((h, i) => (i === activeHand ? { ...h, cards: [...h.cards, card] } : h));
    const ev = handTotal(nextHands[activeHand].cards);
    if (ev.busted || ev.total === 21) {
      advanceOrSettle(nextHands.map((h, i) => (i === activeHand ? { ...h, stood: true } : h)), s);
    } else {
      setHands(nextHands);
      setShoe(s);
    }
  };

  const stand = () => {
    if (phase !== "player") return;
    const nextHands = hands.map((h, i) => (i === activeHand ? { ...h, stood: true } : h));
    advanceOrSettle(nextHands, shoe);
  };

  const doubleDown = () => {
    const cur = hands[activeHand];
    if (phase !== "player" || cur.cards.length !== 2 || activeChips < cur.bet) return;
    if (playerSeat === 1) setChips(activeChips - cur.bet);
    else setP2Chips(activeChips - cur.bet);

    const s = ensureShoe(shoe, 4);
    const card = s.pop()!;
    sfx.cardSlap();
    const nextHands = hands.map((h, i) =>
      i === activeHand ? { ...h, cards: [...h.cards, card], bet: h.bet * 2, doubled: true, stood: true } : h,
    );
    advanceOrSettle(nextHands, s);
  };

  const splitHand = () => {
    const cur = hands[activeHand];
    if (
      phase !== "player" ||
      hands.length > 1 ||
      cur.cards.length !== 2 ||
      cardValue(cur.cards[0]) !== cardValue(cur.cards[1]) ||
      activeChips < cur.bet
    ) {
      return;
    }
    if (playerSeat === 1) setChips(activeChips - cur.bet);
    else setP2Chips(activeChips - cur.bet);

    const s = ensureShoe(shoe, 6);
    const c1 = s.pop()!;
    const c2 = s.pop()!;
    sfx.cardFlip();
    setShoe(s);
    setHands([
      { cards: [cur.cards[0], c1], bet: cur.bet, doubled: false, stood: false },
      { cards: [cur.cards[1], c2], bet: cur.bet, doubled: false, stood: false },
    ]);
    setActiveHand(0);
  };

  const curHand = hands[activeHand];
  const hideHole = phase === "player" && dealer.length >= 2;
  const visibleDealerTotal = hideHole ? cardValue(dealer[0]) : handTotal(dealer).total;

  return (
    <CardTableDesk
      accentColor="#eab308"
      opponentLabel={config.opponent === "friend" ? "HOUSE DEALER" : "DEALER LUNA"}
      opponentCount={dealer.length}
      opponentTurn={phase === "resolving"}
      opponentAction={
        phase === "resolving"
          ? `DRAWING (${visibleDealerTotal})`
          : dealer.length
            ? `SHOWING ${visibleDealerTotal}`
            : "READY"
      }
      actionLog={actionLog}
      playerLabel={`${playerSeat === 1 ? "PLAYER 1" : "PLAYER 2"} · $${activeChips}`}
      playerCount={curHand?.cards.length ?? 0}
      playerTurn={phase === "player" || phase === "betting"}
      tableTag="21 BLACKJACK · PAYS 3:2"
      callout={callout}
      deskFx={
        phase === "settled"
          ? hands.every((h) => handTotal(h.cards).busted)
            ? "bust"
            : resultNote.includes("WIN") || resultNote.includes("BLACKJACK!")
              ? "win"
              : null
          : null
      }
      centerContent={
        <div className="flex flex-col items-center gap-3 w-full">
          {dealer.length > 0 ? (
            <div className="flex flex-col items-center gap-2">
              <div className="text-[11px] text-[#999999] tabular-nums">
                DEALER ({hideHole ? `${visibleDealerTotal}+?` : visibleDealerTotal})
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {dealer.map((card, idx) => (
                  <PlayingCardView
                    key={idx === 1 && !hideHole ? `rev-${card.id}` : card.id}
                    rank={card.rank}
                    suit={card.suit}
                    faceDown={hideHole && idx === 1}
                    size="md"
                    animClass={
                      idx === 1 && !hideHole
                        ? "animate-card-flip-3d"
                        : idx >= 2
                          ? "animate-card-play-down"
                          : "animate-card-deal"
                    }
                    animDelayMs={idx < 2 ? idx * 80 : 0}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="py-5 text-xs text-[#858585] tracking-widest">
              SELECT CHIP WAGER BELOW TO DEAL
            </div>
          )}
        </div>
      }
      controls={
        <div className="flex flex-wrap items-center justify-center gap-2">
          {phase === "betting" && (
            <>
              {[10, 25, 50, 100].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={activeChips < amt}
                  onClick={() => {
                    sfx.click();
                    setBet(amt);
                  }}
                  className="px-2.5 py-1.5 text-xs font-bold border disabled:opacity-30 cursor-pointer"
                  style={{
                    borderColor: bet === amt ? "#facc15" : "#2e2e2e",
                    color: bet === amt ? "#facc15" : "#d4d4d4",
                  }}
                >
                  ${amt}
                </button>
              ))}
              <button
                type="button"
                onClick={dealHand}
                className="px-4 py-1.5 text-xs font-bold border border-[#4ade80] text-[#4ade80] hover:bg-emerald-500/15 cursor-pointer"
              >
                [ DEAL (${Math.min(bet, activeChips)}) ]
              </button>
            </>
          )}

          {phase === "player" && curHand && (
            <>
              <button
                type="button"
                onClick={hit}
                className="px-4 py-1.5 text-xs font-bold border border-[#22d3ee] text-[#22d3ee] hover:bg-cyan-500/15 cursor-pointer"
              >
                [ HIT ]
              </button>
              <button
                type="button"
                onClick={stand}
                className="px-4 py-1.5 text-xs font-bold border border-[#facc15] text-[#facc15] hover:bg-yellow-500/15 cursor-pointer"
              >
                [ STAND ]
              </button>
              <button
                type="button"
                disabled={curHand.cards.length !== 2 || activeChips < curHand.bet}
                onClick={doubleDown}
                className="px-3.5 py-1.5 text-xs font-bold border border-[#fb923c] text-[#fb923c] disabled:opacity-30 cursor-pointer"
              >
                [ DOUBLE ]
              </button>
              {hands.length === 1 &&
                curHand.cards.length === 2 &&
                cardValue(curHand.cards[0]) === cardValue(curHand.cards[1]) &&
                activeChips >= curHand.bet && (
                  <button
                    type="button"
                    onClick={splitHand}
                    className="px-3.5 py-1.5 text-xs font-bold border border-[#c084fc] text-[#c084fc] cursor-pointer"
                  >
                    [ SPLIT ]
                  </button>
                )}
            </>
          )}

          {phase === "settled" && (
            <>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  if (config.opponent === "friend") {
                    setPlayerSeat((s) => (s === 1 ? 2 : 1));
                  }
                  setHands([]);
                  setDealer([]);
                  setPhase("betting");
                }}
                className="px-4 py-1.5 text-xs font-bold border border-[#4ade80] text-[#4ade80] hover:bg-emerald-500/15 cursor-pointer"
              >
                {config.opponent === "friend"
                  ? `[ NEXT HAND (PASS TO P${playerSeat === 1 ? 2 : 1}) ]`
                  : "[ NEXT HAND ]"}
              </button>
              <button
                type="button"
                onClick={() => {
                  sfx.win();
                  setPhase("over");
                  onMatchEnd?.({
                    kind:
                      config.opponent === "friend"
                        ? chips === p2Chips
                          ? "draw"
                          : "win"
                        : chips >= 500
                          ? "win"
                          : "lose",
                    score: Math.max(chips, p2Chips),
                  });
                }}
                className="px-3.5 py-1.5 text-xs font-bold border border-[#facc15] text-[#facc15] hover:bg-yellow-500/15 cursor-pointer"
              >
                [ CASH OUT ]
              </button>
            </>
          )}
        </div>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-4">
          {hands.map((h, idx) => {
            const ev = handTotal(h.cards);
            const active = phase === "player" && idx === activeHand;
            return (
              <div
                key={idx}
                className={`flex flex-col items-center gap-1.5 p-2 border ${
                  ev.busted ? "animate-stage-shake border-[#f43f5e]" : ev.blackjack ? "animate-tile-pop" : ""
                }`}
                style={{
                  borderColor: ev.busted ? "#f43f5e" : active ? "#facc15" : "#242424",
                  backgroundColor: ev.busted
                    ? "rgba(244,63,94,0.08)"
                    : active
                      ? "rgba(250,204,21,0.06)"
                      : "transparent",
                }}
              >
                <div className="text-[11px] font-bold text-[#e5e5e5] tabular-nums">
                  {hands.length > 1 ? `HAND ${idx + 1} · ` : ""}
                  TOTAL {ev.total}
                  {ev.soft && !ev.busted ? " SOFT" : ""} · BET ${h.bet}
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {h.cards.map((card, cIdx) => (
                    <PlayingCardView
                      key={card.id}
                      rank={card.rank}
                      suit={card.suit}
                      size="md"
                      animClass={cIdx >= 2 ? "animate-card-draw-arc" : "animate-card-deal"}
                      animDelayMs={cIdx < 2 ? 40 + cIdx * 75 : 0}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      }
    />
  );
}
