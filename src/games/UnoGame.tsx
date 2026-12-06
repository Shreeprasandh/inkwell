"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { nextCardId, refillStockFromDiscard } from "@/lib/games/cards";
import { getMatchRng, nextCalloutId, shuffleInPlace } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { CardTableDesk } from "@/components/CardTableDesk";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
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

function buildDeck(rng = getMatchRng("uno")): UnoCard[] {
  const deck: UnoCard[] = [];
  const colors: UnoColor[] = ["R", "G", "B", "Y"];
  for (const color of colors) {
    deck.push({ id: nextCardId(), color, kind: "0" });
    const doubled: UnoKind[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "SKIP", "REV", "+2"];
    for (const kind of doubled) {
      deck.push({ id: nextCardId(), color, kind });
      deck.push({ id: nextCardId(), color, kind });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: nextCardId(), color: "W", kind: "WILD" });
    deck.push({ id: nextCardId(), color: "W", kind: "W+4" });
  }
  return shuffleInPlace(deck, rng);
}

function canPlay(card: UnoCard, top: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === "W") return true;
  if (card.color === activeColor) return true;
  return card.kind === top.kind;
}

interface UnoRedactedForGuest {
  myHand: UnoCard[];
  oppCount: number;
  deckCount: number;
  topCard: UnoCard;
  activeColor: UnoColor;
  turn: 1 | 2;
  winner: 1 | 2 | null;
  reversed: boolean;
  playSeq: number;
  oppAction: string;
  callout: { id: number; text: string; color: string } | null;
}

type UnoIntent =
  | { type: "PLAY"; cardId: number; wildColor?: UnoColor; unoCalled?: boolean }
  | { type: "DRAW" };

export function UnoGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const [init] = useState(() => {
    const rng = getMatchRng("uno");
    const d = buildDeck(rng);
    const p1 = d.splice(0, 7);
    const p2 = d.splice(0, 7);
    const firstIdx = d.findIndex((c) => c.color !== "W" && c.kind !== "SKIP" && c.kind !== "REV" && c.kind !== "+2");
    const top = d.splice(firstIdx >= 0 ? firstIdx : 0, 1)[0];
    return {
      deck: d,
      p1,
      p2,
      discard: [top],
      top,
      color: (top.color === "W" ? "R" : top.color) as UnoColor,
    };
  });

  const [deck, setDeck] = useState<UnoCard[]>(init.deck);
  const [discardPile, setDiscardPile] = useState<UnoCard[]>(init.discard);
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
  const [guestOppCount, setGuestOppCount] = useState(7);
  const [guestDeckCount, setGuestDeckCount] = useState(init.deck.length);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winner;
  const localSeat = remote?.localSeat ?? 1;
  const canLocalAct = !isAiTurn && !winner && (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const pushRef = useRef<(s?: UnoRedactedForGuest) => void>(() => {});

  useEffect(() => {
    if (winner === 1) {
      onStatusChange(remote ? `${remote.role === "host" ? "YOU" : remote.peerName} WIN UNO!` : "PLAYER 1 WINS UNO!");
    } else if (winner === 2) {
      onStatusChange(
        remote
          ? `${remote.role === "guest" ? "YOU" : remote.peerName} WIN UNO!`
          : config.opponent === "friend"
            ? "PLAYER 2 WINS UNO!"
            : "LUNA WINS UNO!",
      );
    } else {
      onStatusChange(
        remote
          ? `${turn === localSeat ? "YOUR TURN" : `WAITING FOR ${remote.peerName}`} · ACTIVE COLOR: ${COLOR_META[activeColor].name}`
          : turn === 1
            ? `P1 TURN · ACTIVE COLOR: ${COLOR_META[activeColor].name}`
            : config.opponent === "friend"
              ? `P2 TURN · ACTIVE COLOR: ${COLOR_META[activeColor].name}`
              : `LUNA CONSIDERING (${COLOR_META[activeColor].name})...`,
      );
    }
  }, [winner, turn, activeColor, config.opponent, remote, localSeat, onStatusChange]);

  const drawFromDeck = useCallback(
    (
      count: number,
      currentDeck: UnoCard[],
      currentDiscard: UnoCard[],
    ): { drawn: UnoCard[]; rest: UnoCard[]; nextDiscard: UnoCard[] } => {
      const pool = [...currentDeck];
      let nextDiscard = [...currentDiscard];
      if (pool.length < count && nextDiscard.length > 1) {
        const recycled = refillStockFromDiscard(nextDiscard, getMatchRng("uno"));
        pool.push(...recycled.stock);
        nextDiscard = recycled.keptTop;
      }
      if (pool.length < count) {
        pool.push(...buildDeck(getMatchRng("uno")));
      }
      const drawn = pool.splice(0, count);
      return { drawn, rest: pool, nextDiscard };
    },
    [],
  );

  const playHostCard = useCallback(
    (card: UnoCard, chosenWildColor?: UnoColor, remoteUnoCalled?: boolean) => {
      if (winner || !canPlay(card, topCard, activeColor)) return;

      const curHand = turn === 1 ? p1Hand : p2Hand;
      const oppHand = turn === 1 ? p2Hand : p1Hand;

      let nextCur = curHand.filter((c) => c.id !== card.id);
      let nextDeck = [...deck];
      let nextDiscard = [...discardPile, card];
      let nextOpp = [...oppHand];

      const actor = turn === 1 ? "P1" : remote ? remote.peerName : config.opponent === "friend" ? "P2" : "LUNA";
      let forgotUno = false;
      const unoWasCalled = remote && turn === 2 ? Boolean(remoteUnoCalled) : unoCalled;

      if (curHand.length === 2) {
        const isHuman = turn === 1 || config.opponent === "friend" || Boolean(remote);
        const aiForgetChance =
          config.difficulty === "casual" ? 0.35 : config.difficulty === "tactical" ? 0.14 : 0.05;
        const missedUno = isHuman ? !unoWasCalled : getMatchRng("uno")() < aiForgetChance;
        if (missedUno) {
          forgotUno = true;
          const pen = drawFromDeck(2, nextDeck, nextDiscard);
          nextCur = [...nextCur, ...pen.drawn];
          nextDeck = pen.rest;
          nextDiscard = pen.nextDiscard;
          onCommentary(`${actor} forgot to call UNO! +2 penalty cards.`);
        }
      }
      setUnoCalled(false);

      const nextColor: UnoColor = card.color === "W" ? chosenWildColor ?? "R" : card.color;
      setTopCard(card);
      setActiveColor(nextColor);
      setPendingWild(null);
      const nextSeq = playSeq + 1;
      setPlaySeq(nextSeq);

      let keepTurn = false;
      let nextReversed = reversed;
      let nextCallout: { id: number; text: string; color: string } | null = null;
      if (card.kind === "+2") {
        const d2 = drawFromDeck(2, nextDeck, nextDiscard);
        nextOpp = [...nextOpp, ...d2.drawn];
        nextDeck = d2.rest;
        nextDiscard = d2.nextDiscard;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("capture");
        nextCallout = { id: nextCalloutId(), text: `${actor} HIT +2 DRAW!`, color: "#facc15" };
      } else if (card.kind === "W+4") {
        const d4 = drawFromDeck(4, nextDeck, nextDiscard);
        nextOpp = [...nextOpp, ...d4.drawn];
        nextDeck = d4.rest;
        nextDiscard = d4.nextDiscard;
        keepTurn = true;
        sfx.explosion();
        emitAsciiFx("explosion");
        nextCallout = { id: nextCalloutId(), text: `${actor} DROPPED WILD +4!`, color: "#f43f5e" };
      } else if (card.kind === "SKIP" || card.kind === "REV") {
        keepTurn = true;
        if (card.kind === "REV") {
          nextReversed = !reversed;
          setReversed(nextReversed);
        }
        sfx.capture();
        nextCallout = {
          id: nextCalloutId(),
          text: card.kind === "REV" ? `${actor} REVERSED TURN!` : `${actor} SKIPPED OPPONENT!`,
          color: COLOR_META[nextColor].hex,
        };
      } else {
        sfx.cardSlap();
        if (forgotUno) {
          nextCallout = { id: nextCalloutId(), text: `${actor} FORGOT UNO! +2 CARDS`, color: "#f43f5e" };
        } else if (nextCur.length === 1) {
          nextCallout = { id: nextCalloutId(), text: `${actor} CALLED UNO!`, color: "#facc15" };
        }
      }
      setCallout(nextCallout);

      let nextOppAction = oppAction;
      if (turn === 2) {
        nextOppAction = `${remote ? remote.peerName : config.opponent === "friend" ? "P2" : "LUNA"} PLAYED ${card.kind} ${COLOR_META[nextColor].name}`;
        setOppAction(nextOppAction);
      } else if (remote) {
        nextOppAction = `HOST PLAYED ${card.kind} ${COLOR_META[nextColor].name}`;
      }

      const nextP1 = turn === 1 ? nextCur : nextOpp;
      const nextP2 = turn === 1 ? nextOpp : nextCur;
      setP1Hand(nextP1);
      setP2Hand(nextP2);
      setDeck(nextDeck);
      setDiscardPile(nextDiscard);

      if (nextCur.length === 0) {
        setWinner(turn);
        pushRef.current({
          myHand: nextP2,
          oppCount: nextP1.length,
          deckCount: nextDeck.length,
          topCard: card,
          activeColor: nextColor,
          turn,
          winner: turn,
          reversed: nextReversed,
          playSeq: nextSeq,
          oppAction: nextOppAction,
          callout: nextCallout,
        });
        const localWon = remote ? turn === localSeat : turn === 1 || config.opponent === "friend";
        if (localWon) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: localWon ? "win" : "lose" });
        return;
      }

      const nextTurn: 1 | 2 = keepTurn ? turn : turn === 1 ? 2 : 1;
      if (!keepTurn) {
        setTurn(nextTurn);
        if (config.opponent === "friend" && !remote) setCurtainOpen(false);
      }

      pushRef.current({
        myHand: nextP2,
        oppCount: nextP1.length,
        deckCount: nextDeck.length,
        topCard: card,
        activeColor: nextColor,
        turn: nextTurn,
        winner: null,
        reversed: nextReversed,
        playSeq: nextSeq,
        oppAction: nextOppAction,
        callout: nextCallout,
      });
    },
    [
      winner,
      topCard,
      activeColor,
      turn,
      p1Hand,
      p2Hand,
      deck,
      discardPile,
      unoCalled,
      playSeq,
      reversed,
      oppAction,
      drawFromDeck,
      config.opponent,
      config.difficulty,
      remote,
      localSeat,
      onCommentary,
      onMatchEnd,
    ],
  );

  const handleHostDraw = useCallback(() => {
    if (winner) return;
    const { drawn, rest, nextDiscard } = drawFromDeck(1, deck, discardPile);
    setDeck(rest);
    setDiscardPile(nextDiscard);
    const nextP1 = turn === 1 ? [...p1Hand, ...drawn] : p1Hand;
    const nextP2 = turn === 2 ? [...p2Hand, ...drawn] : p2Hand;
    setP1Hand(nextP1);
    setP2Hand(nextP2);
    setPendingWild(null);
    setUnoCalled(false);
    setCallout(null);
    sfx.cardFlip();
    const nextAction =
      turn === 2
        ? `${remote ? remote.peerName : config.opponent === "friend" ? "P2" : "LUNA"} DREW FROM DECK`
        : remote
          ? "HOST DREW FROM DECK"
          : oppAction;
    if (turn === 2 || remote) setOppAction(nextAction);
    const nextTurn: 1 | 2 = turn === 1 ? 2 : 1;
    setTurn(nextTurn);
    if (config.opponent === "friend" && !remote) setCurtainOpen(false);

    pushRef.current({
      myHand: nextP2,
      oppCount: nextP1.length,
      deckCount: rest.length,
      topCard,
      activeColor,
      turn: nextTurn,
      winner: null,
      reversed,
      playSeq,
      oppAction: nextAction,
      callout: null,
    });
  }, [winner, deck, discardPile, turn, p1Hand, p2Hand, topCard, activeColor, reversed, playSeq, oppAction, drawFromDeck, config.opponent, remote]);

  const { sendIntent, pushState } = useRemoteGameSync<UnoRedactedForGuest, UnoIntent>({
    gameId: "uno",
    remote,
    getSnapshot: () => ({
      myHand: p2Hand,
      oppCount: p1Hand.length,
      deckCount: deck.length,
      topCard,
      activeColor,
      turn,
      winner,
      reversed,
      playSeq,
      oppAction,
      callout,
    }),
    applySnapshot: (snap) => {
      // Guest overwrites ONLY its own seat hand; P1's cards and deck array never touch Guest memory!
      setP2Hand(snap.myHand);
      setGuestOppCount(snap.oppCount);
      setGuestDeckCount(snap.deckCount);
      setTopCard(snap.topCard);
      setActiveColor(snap.activeColor);
      setTurn(snap.turn);
      setWinner(snap.winner);
      setReversed(snap.reversed);
      setPlaySeq(snap.playSeq);
      setOppAction(snap.oppAction);
      setCallout(snap.callout);
      setPendingWild(null);
      setUnoCalled(false);
      sfx.cardFlip();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        const won = snap.winner === localSeat;
        if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({ kind: won ? "win" : "lose" });
      }
    },
    onGuestIntent: (act) => {
      if (turn !== 2 || winner) return;
      if (act.type === "DRAW") {
        handleHostDraw();
      } else if (act.type === "PLAY") {
        const card = p2Hand.find((c) => c.id === act.cardId);
        if (card) playHostCard(card, act.wildColor, act.unoCalled);
      }
    },
  });

  useEffect(() => {
    pushRef.current = pushState;
  }, [pushState]);

  const playCard = useCallback(
    (card: UnoCard, chosenWildColor?: UnoColor) => {
      if (!canLocalAct) return;
      if (remote && remote.role === "guest") {
        sendIntent({ type: "PLAY", cardId: card.id, wildColor: chosenWildColor, unoCalled });
        setPendingWild(null);
        setUnoCalled(false);
        return;
      }
      playHostCard(card, chosenWildColor);
    },
    [canLocalAct, remote, unoCalled, sendIntent, playHostCard],
  );

  const handleDraw = useCallback(() => {
    if (!canLocalAct) return;
    if (remote && remote.role === "guest") {
      sendIntent({ type: "DRAW" });
      setPendingWild(null);
      return;
    }
    handleHostDraw();
  }, [canLocalAct, remote, sendIntent, handleHostDraw]);

  useEffect(() => {
    if (!isAiTurn) return;
    const t = setTimeout(() => {
      const playable = p2Hand.filter((c) => canPlay(c, topCard, activeColor));
      if (playable.length === 0) {
        handleHostDraw();
        getOpponentComment(config, "UNO", "Drawing a card.", "setback").then(onCommentary);
        return;
      }
      const sorted = [...playable].sort((a, b) => {
        if (config.difficulty === "casual") return getMatchRng("uno")() - 0.5;
        const score = (c: UnoCard) =>
          c.kind === "W+4" ? 5 : c.kind === "+2" ? 4 : c.kind === "SKIP" ? 3 : c.color === "W" ? 1 : 2;
        return score(b) - score(a);
      });
      const pick = sorted[0];
      const counts: Record<UnoColor, number> = { R: 0, G: 0, B: 0, Y: 0 };
      p2Hand.forEach((c) => {
        if (c.color !== "W") counts[c.color]++;
      });
      const bestColor = (Object.keys(counts) as UnoColor[]).sort((a, b) => counts[b] - counts[a])[0];
      playHostCard(pick, bestColor);
      getOpponentComment(
        config,
        "UNO",
        `Played ${pick.kind} (${COLOR_META[pick.color === "W" ? bestColor : pick.color].name}).`,
        pick.kind === "W+4" || pick.kind === "+2" ? "big_play" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(t);
  }, [isAiTurn, p2Hand, topCard, activeColor, config, playHostCard, handleHostDraw, onCommentary]);

  if (config.opponent === "friend" && !remote && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#f43f5e"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const isGuestView = Boolean(remote && remote.role === "guest");
  const isP2View = isGuestView || (config.opponent === "friend" && !remote && turn === 2);
  const activeHand = isP2View ? p2Hand : p1Hand;
  const oppCount = isGuestView ? guestOppCount : isP2View ? p1Hand.length : p2Hand.length;
  const visibleDeckCount = isGuestView ? guestDeckCount : deck.length;
  const oppSeatLabel = remote
    ? `${remote.peerName}`
    : config.opponent === "friend"
      ? isP2View
        ? "PLAYER 1"
        : "PLAYER 2"
      : "LUNA SEAT";

  return (
    <CardTableDesk
      accentColor={COLOR_META[activeColor].hex}
      opponentLabel={oppSeatLabel}
      opponentCount={oppCount}
      opponentTurn={turn !== localSeat && !winner}
      opponentAction={oppAction}
      opponentUno={oppCount === 1}
      playerLabel={remote ? `YOUR HAND (P${localSeat})` : isP2View ? "PLAYER 2 HAND" : "YOUR HAND (P1)"}
      playerCount={activeHand.length}
      playerTurn={turn === localSeat && !winner}
      tableTag={`${reversed ? "↺ REVERSED" : "↻ CLOCKWISE"} · ${visibleDeckCount} IN DECK`}
      callout={callout}
      centerContent={
        <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-8 py-2">
          <button
            type="button"
            disabled={!canLocalAct}
            onClick={handleDraw}
            className="border border-[#3f3f46] bg-[#14141a] px-4 py-3 text-xs font-bold text-[#cbd5e1] hover:border-[#facc15] hover:-translate-y-0.5 transition-[border-color,transform] duration-150 cursor-pointer disabled:opacity-40"
          >
            <pre className="leading-tight">{"┌─────┐\n│ UNO │\n│+DRAW│\n└─────┘"}</pre>
            <div className="text-[9px] text-[#8e95aa] mt-1 tabular-nums">{visibleDeckCount} LEFT</div>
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
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 border border-[#2b3040] bg-[#07080c] p-2.5 sm:p-3 max-w-full animate-card-draw">
              <span className="text-xs text-[#e2e8f0] w-full sm:w-auto text-center sm:mr-2">
                CHOOSE WILD COLOR:
              </span>
              {(["R", "G", "B", "Y"] as const).map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => playCard(pendingWild, col)}
                  className="px-3 py-1.5 text-xs font-bold border cursor-pointer active:scale-[0.97] transition-transform"
                  style={{ borderColor: COLOR_META[col].hex, color: COLOR_META[col].hex }}
                >
                  {COLOR_META[col].name}
                </button>
              ))}
            </div>
          )}

          {activeHand.length === 2 && canLocalAct && (
            <button
              type="button"
              onClick={() => {
                sfx.capture();
                setUnoCalled(true);
              }}
              className={`px-4 py-1.5 text-xs font-bold border cursor-pointer ${
                unoCalled
                  ? "border-[#4ade80] bg-[#4ade80]/15 text-[#4ade80]"
                  : "border-[#facc15] text-[#facc15]"
              }`}
            >
              {unoCalled ? "[ UNO! CALLED ✓ ]" : "[ ! CALL UNO! BEFORE PLAYING ]"}
            </button>
          )}
        </>
      }
      handContent={
        <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">
          {activeHand.map((card) => {
            const playable = canLocalAct && canPlay(card, topCard, activeColor);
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
                className={`p-1.5 border transition-[border-color,transform] duration-150 ${
                  playable
                    ? "cursor-pointer hover:-translate-y-1.5 active:scale-[0.97]"
                    : "cursor-default opacity-40"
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
      }
    />
  );
}
