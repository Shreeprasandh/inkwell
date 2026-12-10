"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { createStandardDeck, RANKS_ACE_LOW, type PlayingCard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PlayingCardView } from "@/components/AsciiCard";
import { CardTableDesk, type TableOpponentSeat } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const RANKS = RANKS_ACE_LOW;
const SEAT_ACCENTS = ["#a78bfa", "#38bdf8", "#4ade80", "#facc15"] as const;
const BOT_NAMES = ["LUNA", "NOVA", "KAI"] as const;

function dealBluffHands(seatCount: number) {
  const deck = createStandardDeck({ decks: 1, aceHigh: false, rng: getMatchRng("bluff") });
  const hands: PlayingCard[][] = Array.from({ length: seatCount }, () => []);
  deck.forEach((c, i) => {
    hands[i % seatCount].push(c);
  });
  return hands;
}

export function BluffGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const defaultSeats: 2 | 3 | 4 = config.opponent === "friend" ? 2 : 4;
  const [seatCount, setSeatCount] = useState<2 | 3 | 4>(defaultSeats);
  const [hands, setHands] = useState<PlayingCard[][]>(() => dealBluffHands(defaultSeats));
  const [pile, setPile] = useState<PlayingCard[]>([]);
  const [lastPlay, setLastPlay] = useState<{
    by: number;
    rank: (typeof RANKS)[number];
    cards: PlayingCard[];
    claimedWin?: boolean;
  } | null>(null);
  const [consecutivePasses, setConsecutivePasses] = useState(0);
  const [activeRank, setActiveRank] = useState<(typeof RANKS)[number]>("A");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [turnSeat, setTurnSeat] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [revealMsg, setRevealMsg] = useState<string | null>(null);
  const [revealedCards, setRevealedCards] = useState<PlayingCard[]>([]);
  const [revealPauseBusy, setRevealPauseBusy] = useState(false);
  const [pileSeq, setPileSeq] = useState(0);
  const [lastPlayBy, setLastPlayBy] = useState(0);
  const [oppAction, setOppAction] = useState("");
  const [seatActions, setSeatActions] = useState<Record<number, string>>({});
  const [actionLog, setActionLog] = useState<string[]>([]);
  const [callout, setCallout] = useState<{ id: number; text: string; color: string } | null>(null);
  const [winnerSeat, setWinnerSeat] = useState<number | null>(null);

  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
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

  const isAiTurn =
    config.opponent !== "friend" && turnSeat > 0 && winnerSeat === null && !revealPauseBusy;

  useEffect(() => {
    if (winnerSeat !== null) {
      onStatusChange(`${getSeatName(winnerSeat)} WINS BLUFF!`);
    } else if (lastPlay?.claimedWin) {
      onStatusChange(
        `${getSeatName(lastPlay.by)} PLAYED FINAL ${lastPlay.cards.length}× [${lastPlay.rank}] — CALL BLUFF OR PASS`,
      );
    } else if (revealMsg) {
      onStatusChange(revealMsg);
    } else if (lastPlay) {
      onStatusChange(
        `${getSeatName(lastPlay.by)} CLAIMED ${lastPlay.cards.length}× [${lastPlay.rank}] · ${getSeatName(turnSeat)} ACT!`,
      );
    } else {
      onStatusChange(`FRESH PILE · ${getSeatName(turnSeat)} PICK RANK & PLAY FACE-DOWN`);
    }
  }, [winnerSeat, revealMsg, lastPlay, turnSeat, getSeatName, onStatusChange]);

  const changeSeatCount = useCallback((n: 2 | 3 | 4) => {
    if (pileSeq > 0) return;
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    setSeatCount(n);
    setHands(dealBluffHands(n));
    setPile([]);
    setLastPlay(null);
    setConsecutivePasses(0);
    setSelectedIds([]);
    setTurnSeat(0);
    setRevealMsg(null);
    setRevealedCards([]);
    setRevealPauseBusy(false);
    setSeatActions({});
    setActionLog([]);
    setCallout(null);
    setWinnerSeat(null);
    sfx.click();
  }, [pileSeq]);

  const declareWinner = useCallback(
    (w: number) => {
      setWinnerSeat(w);
      const localWon = w === 0 || config.opponent === "friend";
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

  const nextSeatClockwise = useCallback(
    (from: number) => (from + 1) % seatCount,
    [seatCount],
  );

  const playCards = useCallback(
    (cards: PlayingCard[], claimedRank: (typeof RANKS)[number], by: number) => {
      if (winnerSeat !== null || cards.length === 0 || cards.length > 4) return;
      const curHand = hands[by] ?? [];
      const nextHand = curHand.filter((c) => !cards.some((x) => x.id === c.id));
      const nextHands = hands.map((h, i) => (i === by ? nextHand : h));

      setHands(nextHands);
      setPile((prev) => [...prev, ...cards]);
      setPileSeq((n) => n + 1);
      setLastPlayBy(by);
      setLastPlay({ by, rank: claimedRank, cards, claimedWin: nextHand.length === 0 });
      setConsecutivePasses(0);
      setActiveRank(claimedRank);
      setSelectedIds([]);
      setRevealMsg(null);
      setRevealedCards([]);
      setCallout(null);
      sfx.cardSlap();

      const actor = getSeatName(by);
      const tag = `CLAIMED ${cards.length}× [${claimedRank}]`;
      setSeatActions((prev) => ({ ...prev, [by]: tag }));
      if (by > 0) setOppAction(`${actor} ${tag}`);
      setActionLog((prev) => [`${actor} LAID ${cards.length}× AS [${claimedRank}]`, ...prev].slice(0, 4));

      const nextSeat = nextSeatClockwise(by);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && nextSeat !== by) setCurtainOpen(false);
    },
    [winnerSeat, hands, getSeatName, nextSeatClockwise, config.opponent],
  );

  const passTurn = useCallback(
    (by: number) => {
      if (winnerSeat !== null || !lastPlay) return;
      sfx.click();
      const actor = getSeatName(by);
      const nextPasses = consecutivePasses + 1;
      setSeatActions((prev) => ({ ...prev, [by]: "PASSED" }));
      if (by > 0) setOppAction(`${actor} PASSED`);

      if (nextPasses >= seatCount - 1) {
        if (lastPlay.claimedWin) {
          declareWinner(lastPlay.by);
          return;
        }
        setPile([]);
        setLastPlay(null);
        setConsecutivePasses(0);
        setRevealMsg(`ALL PASSED — ${pile.length} CARDS BURNED · ${getSeatName(lastPlay.by)} LEADS FRESH`);
        setCallout({ id: nextCalloutId(), text: "PILE CLEARED · FRESH LEAD", color: "#a78bfa" });
        setActionLog((prev) => [`ALL PASSED · PILE BURNED (${pile.length})`, ...prev].slice(0, 4));
        setTurnSeat(lastPlay.by);
        if (config.opponent === "friend" && lastPlay.by !== by) setCurtainOpen(false);
        return;
      }

      setConsecutivePasses(nextPasses);
      setRevealMsg(`${actor} PASSED ON [${lastPlay.rank}]`);
      setActionLog((prev) => [`${actor} PASSED`, ...prev].slice(0, 4));
      const nextSeat = nextSeatClockwise(by);
      setTurnSeat(nextSeat);
      if (config.opponent === "friend" && nextSeat !== by) setCurtainOpen(false);
    },
    [winnerSeat, lastPlay, getSeatName, consecutivePasses, seatCount, pile.length, nextSeatClockwise, config.opponent, declareWinner],
  );

  const callBluff = useCallback(
    (caller: number) => {
      if (!lastPlay || winnerSeat !== null) return;
      const wasTruth = lastPlay.cards.every((c) => c.rank === lastPlay.rank);
      const penaltyTarget = wasTruth ? caller : lastPlay.by;
      const winnerOfChallenge = wasTruth ? lastPlay.by : caller;
      const revealedText = lastPlay.cards.map((c) => `${c.rank}${c.suit}`).join(" ");
      const callerName = getSeatName(caller);
      const victimName = getSeatName(penaltyTarget);

      sfx.explosion();
      emitAsciiFx("explosion", { label: wasTruth ? "TRUTH!" : "CAUGHT BLUFFING!" });
      setRevealedCards(lastPlay.cards);
      setConsecutivePasses(0);
      setCallout({
        id: nextCalloutId(),
        text: wasTruth
          ? `TRUTH CONFIRMED (${revealedText}) · ${victimName} TAKES ${pile.length}!`
          : `CAUGHT BLUFFING (${revealedText}) · ${victimName} TAKES ${pile.length}!`,
        color: wasTruth ? "#4ade80" : "#f43f5e",
      });
      setSeatActions((prev) => ({ ...prev, [caller]: "CALLED BLUFF!" }));
      if (caller > 0) setOppAction(`${callerName} CALLED BLUFF!`);
      setActionLog((prev) =>
        [
          `${callerName} CHALLENGED → ${wasTruth ? "TRUTH!" : "BLUFF!"} (${revealedText})`,
          ...prev,
        ].slice(0, 4),
      );

      const updatedHands = hands.map((h, i) => (i === penaltyTarget ? [...h, ...pile] : h));
      setHands(updatedHands);
      setRevealMsg(
        `${wasTruth ? "TRUTH!" : "CAUGHT BLUFFING!"} (${revealedText}) — ${victimName} PICKS UP ${pile.length} CARDS`,
      );
      setPile([]);
      setLastPlay(null);

      if (lastPlay.claimedWin && wasTruth) {
        declareWinner(lastPlay.by);
        return;
      }

      // Hold the revealed cards on screen so human sees the bluff before AI plays next
      if (config.opponent !== "friend" && winnerOfChallenge > 0) {
        setRevealPauseBusy(true);
        if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
        revealTimerRef.current = setTimeout(() => setRevealPauseBusy(false), 1400);
      }

      setTurnSeat(winnerOfChallenge);
      if (config.opponent === "friend" && winnerOfChallenge !== caller) setCurtainOpen(false);
    },
    [lastPlay, winnerSeat, getSeatName, pile, hands, config.opponent, declareWinner],
  );

  useEffect(() => {
    if (!isAiTurn) return;
    const aiHand = hands[turnSeat] ?? [];
    if (aiHand.length === 0) return;
    const t = setTimeout(() => {
      const rng = getMatchRng("bluff");
      if (lastPlay && lastPlay.by !== turnSeat) {
        const myMatching = aiHand.filter((c) => c.rank === lastPlay.rank).length;
        const mustChallengeFinal = Boolean(lastPlay.claimedWin);
        const callChance = mustChallengeFinal
          ? 0.9
          : myMatching + lastPlay.cards.length > 4
            ? 0.95
            : config.difficulty === "ruthless"
              ? 0.34
              : 0.22;
        if (rng() < callChance) {
          callBluff(turnSeat);
          getOpponentComment(config, "Bluff", "I don't buy it — show the cards!", "big_play").then(onCommentary);
          return;
        }
        if (mustChallengeFinal) {
          passTurn(turnSeat);
          return;
        }
      }

      const targetRank = lastPlay
        ? lastPlay.rank
        : RANKS[Math.floor(rng() * RANKS.length)];
      const matching = aiHand.filter((c) => c.rank === targetRank);
      let chosen: PlayingCard[];
      if (matching.length > 0) {
        chosen = matching.slice(0, Math.min(3, matching.length));
      } else if (lastPlay && rng() < 0.36) {
        passTurn(turnSeat);
        getOpponentComment(config, "Bluff", "Passing on this claim.", "move").then(onCommentary);
        return;
      } else {
        chosen = aiHand.slice(0, Math.min(config.difficulty === "casual" ? 1 : 2, aiHand.length));
      }
      playCards(chosen, targetRank, turnSeat);
      getOpponentComment(
        config,
        "Bluff",
        `Placed ${chosen.length}× ${targetRank} face down.`,
        "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, seatCount > 2 ? "quick" : "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, hands, turnSeat, lastPlay, config, seatCount, callBluff, passTurn, playCards, onCommentary]);

  const opponentsList: TableOpponentSeat[] | undefined = useMemo(() => {
    if (seatCount <= 2) return undefined;
    const viewedSeat = config.opponent === "friend" ? turnSeat : 0;
    const list: TableOpponentSeat[] = [];
    for (let offset = 1; offset < seatCount; offset++) {
      const idx = (viewedSeat + offset) % seatCount;
      list.push({
        id: `bluff-${idx}`,
        label: getSeatName(idx),
        count: (hands[idx] ?? []).length,
        isTurn: turnSeat === idx && winnerSeat === null,
        action: seatActions[idx],
        accentColor: SEAT_ACCENTS[idx % 4],
      });
    }
    return list;
  }, [seatCount, config.opponent, turnSeat, winnerSeat, hands, seatActions, getSeatName]);

  if (config.opponent === "friend" && !curtainOpen && winnerSeat === null) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turnSeat + 1}`}
        accentColor="#a78bfa"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const viewedSeat = config.opponent === "friend" ? turnSeat : 0;
  const activeHand = hands[viewedSeat] ?? [];
  const rankLocked = Boolean(lastPlay);
  const opp2P = viewedSeat === 0 ? 1 : 0;
  const stackShown = Math.min(5, pile.length);

  return (
    <CardTableDesk
      accentColor="#a78bfa"
      opponents={opponentsList}
      actionLog={actionLog}
      opponentLabel={getSeatName(opp2P)}
      opponentCount={(hands[opp2P] ?? []).length}
      opponentTurn={turnSeat === opp2P && winnerSeat === null}
      opponentAction={oppAction}
      playerLabel={config.opponent === "friend" ? `PLAYER ${viewedSeat + 1} HAND` : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turnSeat === viewedSeat && winnerSeat === null}
      tableTag={
        lastPlay
          ? `${seatCount}P BLUFF · ACTIVE CLAIM: ${lastPlay.cards.length}× [${lastPlay.rank}]`
          : `${seatCount}P BLUFF · CENTER PILE: ${pile.length}`
      }
      callout={callout}
      centerContent={
        <div className="flex flex-col items-center gap-2.5 py-1 w-full">
          {pileSeq === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px]">
              <span className="text-[#858585] tracking-wider mr-1">PLAYERS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => changeSeatCount(n)}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    seatCount === n
                      ? "border-[#a78bfa] text-[#a78bfa] font-bold bg-[#a78bfa]/10"
                      : "border-[#2e2e2e] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {config.opponent === "friend" ? `${n}P` : `${n}P (${n - 1} ${n - 1 === 1 ? "BOT" : "BOTS"})`}
                </button>
              ))}
            </div>
          )}

          {revealedCards.length > 0 ? (
            <div className="flex flex-col items-center gap-2">
              <div className="text-[10px] tracking-widest text-[#fbbf24] font-bold">
                REVEALED CARDS ON TABLE
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {revealedCards.map((c, idx) => (
                  <PlayingCardView
                    key={c.id}
                    rank={c.rank}
                    suit={c.suit}
                    highlighted
                    accentColor="#fbbf24"
                    size="md"
                    animClass="animate-card-flip-3d"
                    animDelayMs={idx * 75}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center justify-center min-h-[82px]">
                {pile.length === 0 ? (
                  <span className="text-xs text-[#858585] border border-dashed border-[#2b2240] px-6 py-4">
                    [ EMPTY CENTER · PICK ANY RANK ]
                  </span>
                ) : (
                  <div className="flex items-center">
                    <div className="flex items-center -space-x-6">
                      {Array.from({ length: stackShown }).map((_, i) => {
                        const isTop = i === stackShown - 1;
                        return (
                          <div
                            key={isTop ? `top-${pileSeq}` : `base-${i}`}
                            style={{ transform: `rotate(${(i % 2 === 0 ? -1 : 1) * ((i + 1) * 2)}deg)` }}
                          >
                            <PlayingCardView
                              rank="?"
                              suit="♠"
                              faceDown
                              size="md"
                              accentColor="#a78bfa"
                              animClass={
                                isTop
                                  ? lastPlayBy === viewedSeat
                                    ? "animate-card-play-up"
                                    : "animate-card-play-down"
                                  : ""
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                    <span className="ml-4 text-xs sm:text-sm font-bold text-[#fbbf24] tabular-nums">
                      [ {pile.length} FACE-DOWN ]
                    </span>
                  </div>
                )}
              </div>
              {lastPlay && (
                <div className="text-xs font-bold text-[#a78bfa]">
                  LAST CLAIM: {getSeatName(lastPlay.by)} → {lastPlay.cards.length}× [{lastPlay.rank}]
                </div>
              )}
            </div>
          )}
        </div>
      }
      controls={
        winnerSeat === null &&
        !isAiTurn && (
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {!rankLocked && (
              <div className="flex items-center gap-1 border border-[#2e2e2e] px-2 py-1 text-xs">
                <span className="text-[#858585]">CLAIM RANK:</span>
                <select
                  value={activeRank}
                  onChange={(e) => setActiveRank(e.target.value as (typeof RANKS)[number])}
                  className="bg-[#070707] text-[#fbbf24] font-bold outline-none px-1 text-base sm:text-xs"
                >
                  {RANKS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!lastPlay?.claimedWin && (
              <button
                type="button"
                disabled={selectedIds.length === 0 || selectedIds.length > 4}
                onClick={() => {
                  const chosen = activeHand.filter((c) => selectedIds.includes(c.id));
                  playCards(chosen, rankLocked ? lastPlay!.rank : activeRank, turnSeat);
                }}
                className="px-4 py-2 text-xs font-bold border border-[#a78bfa] text-[#a78bfa] disabled:opacity-30 cursor-pointer hover:bg-[#a78bfa]/10"
              >
                [ PLAY {selectedIds.length} AS {rankLocked ? lastPlay!.rank : activeRank} ]
              </button>
            )}

            {lastPlay && lastPlay.by !== turnSeat && (
              <>
                <button
                  type="button"
                  onClick={() => callBluff(turnSeat)}
                  className="px-4 py-2 text-xs font-bold border border-[#fbbf24] bg-[#fbbf24]/15 text-[#fbbf24] cursor-pointer hover:bg-[#fbbf24]/25"
                >
                  [ ! CALL BLUFF ]
                </button>
                <button
                  type="button"
                  onClick={() => passTurn(turnSeat)}
                  className="px-3.5 py-2 text-xs font-bold border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
                >
                  {lastPlay.claimedWin ? "[ CONCEDE ]" : "[ PASS ]"}
                </button>
              </>
            )}
          </div>
        )
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1 sm:gap-1.5 max-w-4xl">
          {activeHand.map((card, idx) => {
            const picked = selectedIds.includes(card.id);
            const blocked = isAiTurn || winnerSeat !== null;
            return (
              <button
                key={card.id}
                type="button"
                disabled={blocked}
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
                className={`transition-transform duration-150 ${
                  blocked
                    ? "cursor-not-allowed opacity-45"
                    : picked
                      ? "-translate-y-2.5 cursor-pointer"
                      : "hover:-translate-y-1.5 cursor-pointer active:scale-[0.97]"
                }`}
              >
                <PlayingCardView
                  rank={card.rank}
                  suit={card.suit}
                  selected={picked}
                  accentColor="#a78bfa"
                  size="sm"
                  animClass={pileSeq === 0 ? "animate-card-deal" : ""}
                  animDelayMs={pileSeq === 0 ? Math.min(idx, 13) * 25 : 0}
                />
              </button>
            );
          })}
        </div>
      }
    />
  );
}
