"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { isRedSuit, type PlayingCard } from "@/lib/games/cards";
import {
  applyCallbreakBid,
  applyCallbreakCardPlay,
  buildCallbreakSnapshotForSeat,
  chooseCallbreakAiBid,
  chooseCallbreakAiCard,
  dealCallbreakRound,
  getLegalCallbreakCardIds,
  type CallbreakCoreState,
  type CallbreakMode,
  type CallbreakRedactedSnapshot,
} from "@/lib/games/callbreakEngine";
import { getMatchRng } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { humanThinkMs } from "@/lib/ai/timing";

type CallbreakIntent =
  | { type: "SET_CONFIG"; mode?: CallbreakMode; maxRounds?: number }
  | { type: "BID"; bid: number }
  | { type: "PLAY"; cardId: number }
  | { type: "NEXT_ROUND" };

const SEAT_COLORS = ["#38bdf8", "#f5c451", "#34d399", "#fb7185"] as const;

function CardFace({ card, small = false }: { card: PlayingCard; small?: boolean }) {
  const red = isRedSuit(card.suit);
  return (
    <div
      className={`border bg-[#0c0e11] flex flex-col justify-between font-bold select-none tabular-nums ${
        red ? "border-[#fb7185]/60 text-[#fb7185]" : "border-[#9ca3af]/50 text-[#f3f4f6]"
      } ${small ? "w-11 h-15 p-1 text-[11px]" : "w-13 sm:w-14 h-19 sm:h-20 p-1.5 text-xs sm:text-sm"}`}
    >
      <span className="leading-none">{card.rank}</span>
      <span className="self-center text-base sm:text-lg leading-none">{card.suit}</span>
      <span className="self-end leading-none rotate-180">{card.rank}</span>
    </div>
  );
}

export function CallbreakGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const isHost = !remote || remote.role === "host";
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx = localSeatNum - 1;
  const isSpectator = Boolean(remote && localSeatNum > 4);

  const [{ initCore }] = useState(() => ({
    initCore: dealCallbreakRound(
      {
        mode: "callbreak",
        maxRounds: 3,
        round: 1,
        dealerIdx: 0,
        scores: [0, 0, 0, 0],
        bags: [0, 0],
        rng: getMatchRng("callbreak:r1"),
      },
      (idx) => (idx === 0 ? "YOU" : `BOT-${idx + 1}`),
    ),
  }));

  const [hostCore, setHostCore] = useState<CallbreakCoreState>(initCore);
  const [guestView, setGuestView] = useState<CallbreakRedactedSnapshot | null>(null);
  const [curtainDismissedTurnKey, setCurtainDismissedTurnKey] = useState<string>("");
  const [showPrevTrick, setShowPrevTrick] = useState(false);

  const coreRef = useRef<CallbreakCoreState>(initCore);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: CallbreakIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isSeatBot = useCallback(
    (idx: number): boolean => {
      if (!remote) return config.opponent === "friend" ? false : idx !== 0;
      const s = remote.seats.find((x) => x.seat === idx + 1);
      return !s?.connected;
    },
    [remote, config.opponent],
  );

  const getSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      return idx === 0 ? "YOU" : `BOT-${idx + 1}`;
    },
    [remote, localIdx, isSpectator, config.opponent],
  );

  const getSharedSeatLabel = useCallback(
    (idx: number): string => {
      if (remote) {
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const view: CallbreakRedactedSnapshot =
    !isHost && guestView
      ? guestView
      : buildCallbreakSnapshotForSeat(
          !remote && config.opponent === "friend"
            ? ((hostCore.turnIdx + 1) as SeatNumber)
            : isSpectator
              ? "spectator"
              : (localSeatNum as SeatNumber),
          hostCore,
        );

  const finishMatchCheck = useCallback(
    (snapView: Pick<CallbreakRedactedSnapshot, "phase" | "scores" | "winnerSeatIndices">) => {
      const safeIdx = isSpectator ? 0 : Math.max(0, Math.min(3, localIdx));
      const myScore = Math.round(snapView.scores[safeIdx] * 10);
      onScoreChange?.(myScore);
      if (snapView.phase !== "GAME_OVER" || !snapView.winnerSeatIndices || endFiredRef.current) return;
      endFiredRef.current = true;
      const won = snapView.winnerSeatIndices.includes(safeIdx) || (!remote && config.opponent === "friend");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({
        kind: won ? "win" : "lose",
        score: snapView.scores[safeIdx],
        winnerSeat: ((snapView.winnerSeatIndices[0] ?? 0) + 1) as SeatNumber,
      });
    },
    [isSpectator, localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<CallbreakRedactedSnapshot, CallbreakIntent>({
    gameId: "callbreak",
    remote,
    getSnapshot: () => buildCallbreakSnapshotForSeat(isSpectator ? "spectator" : (localSeatNum as SeatNumber), coreRef.current),
    getSnapshotForSeat: (seat) => buildCallbreakSnapshotForSeat(seat, coreRef.current),
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      setGuestView(next);
      if (next.phase !== "GAME_OVER") endFiredRef.current = false;
      finishMatchCheck(next);
    },
    getHostCheckpoint: () => coreRef.current,
    restoreHostCheckpoint: (saved) => {
      const c = saved as CallbreakCoreState;
      if (c?.v === 1 && Array.isArray(c.hands)) {
        coreRef.current = c;
        setHostCore(c);
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    onStatusChange(view.banner);
  }, [view.banner, onStatusChange]);

  const commitCore = useCallback(
    (nextCore: CallbreakCoreState) => {
      coreRef.current = nextCore;
      setHostCore(nextCore);
      pushState();
      finishMatchCheck(nextCore);
    },
    [pushState, finishMatchCheck],
  );

  const handleHostIntent = useCallback(
    (act: CallbreakIntent, fromSeat: SeatNumber) => {
      if (!isHost) return;
      const actorIdx = fromSeat - 1;
      const cur = coreRef.current;

      if (act.type === "SET_CONFIG" && !cur.hasStarted && actorIdx === 0) {
        const fresh = dealCallbreakRound(
          {
            mode: act.mode ?? cur.mode,
            maxRounds: act.maxRounds ?? cur.maxRounds,
            round: 1,
            dealerIdx: 0,
            scores: [0, 0, 0, 0],
            bags: [0, 0],
            rng: getMatchRng("callbreak:cfg"),
          },
          getSharedSeatLabel,
        );
        endFiredRef.current = false;
        sfx.click();
        commitCore(fresh);
        return;
      }

      if (act.type === "NEXT_ROUND" && cur.phase === "ROUND_END" && actorIdx === 0) {
        const nextRound = dealCallbreakRound(
          {
            mode: cur.mode,
            maxRounds: cur.maxRounds,
            round: cur.round + 1,
            dealerIdx: (cur.dealerIdx + 1) % 4,
            scores: cur.scores,
            bags: cur.bags,
            rng: getMatchRng(`callbreak:r${cur.round + 1}`),
            hasStarted: true,
          },
          getSharedSeatLabel,
        );
        sfx.cardFlip();
        commitCore(nextRound);
        return;
      }

      if (actorIdx !== cur.turnIdx) return;

      if (act.type === "BID" && cur.phase === "BIDDING") {
        const next = applyCallbreakBid(cur, actorIdx, act.bid, getSharedSeatLabel);
        if (next === cur) return;
        sfx.click();
        commitCore(next);
        return;
      }

      if (act.type === "PLAY" && cur.phase === "PLAYING") {
        const next = applyCallbreakCardPlay(cur, actorIdx, act.cardId, getSharedSeatLabel);
        if (next === cur) {
          sfx.error();
          return;
        }
        if (next.phase === "ROUND_END") sfx.levelUp();
        else sfx.cardSlap();
        commitCore(next);
      }
    },
    [isHost, getSharedSeatLabel, commitCore],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const dispatchAction = useCallback(
    (act: CallbreakIntent) => {
      if (isSpectator) return;
      if (remote && remote.role === "guest") {
        sendIntent(act);
        return;
      }
      const actorSeat: SeatNumber =
        !remote && config.opponent === "friend"
          ? act.type === "SET_CONFIG" || act.type === "NEXT_ROUND"
            ? 1
            : ((coreRef.current.turnIdx + 1) as SeatNumber)
          : (localSeatNum as SeatNumber);
      handleHostIntent(act, actorSeat);
    },
    [isSpectator, remote, sendIntent, config.opponent, localSeatNum, handleHostIntent],
  );

  const botTurnActive =
    isHost &&
    (hostCore.phase === "BIDDING" || hostCore.phase === "PLAYING") &&
    isSeatBot(hostCore.turnIdx);

  useEffect(() => {
    if (!botTurnActive) return;
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = coreRef.current;
      if (!isSeatBot(cur.turnIdx)) return;
      if (cur.phase === "BIDDING") {
        const b = chooseCallbreakAiBid(cur.hands[cur.turnIdx], cur.mode, config.difficulty);
        handleHostIntent({ type: "BID", bid: b }, ((cur.turnIdx + 1) as SeatNumber));
      } else if (cur.phase === "PLAYING") {
        const card = chooseCallbreakAiCard(cur, cur.turnIdx, config.difficulty);
        handleHostIntent({ type: "PLAY", cardId: card.id }, ((cur.turnIdx + 1) as SeatNumber));
      }
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [botTurnActive, hostCore.turnIdx, hostCore.phase, hostCore.currentTrick.length, config.difficulty, isSeatBot, handleHostIntent]);

  const canHumanAct =
    !isSpectator &&
    (view.phase === "BIDDING" || view.phase === "PLAYING") &&
    (!remote ? !isSeatBot(view.turnIdx) : view.turnIdx === localIdx);

  const passPlayTurnKey = `${view.round}-${view.phase}-${view.turnIdx}-${view.currentTrick.length}`;
  const needsPassPlayCurtain =
    !remote &&
    config.opponent === "friend" &&
    (view.phase === "BIDDING" || view.phase === "PLAYING") &&
    curtainDismissedTurnKey !== passPlayTurnKey;

  if (needsPassPlayCurtain) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={getSeatLabel(view.turnIdx)}
        accentColor={SEAT_COLORS[view.turnIdx % 4]}
        onReveal={() => setCurtainDismissedTurnKey(passPlayTurnKey)}
      />
    );
  }

  const legalIds =
    view.phase === "PLAYING" && canHumanAct
      ? new Set(getLegalCallbreakCardIds(view.myHand, view.currentTrick, view.spadesBroken, view.mode))
      : new Set<number>();

  const displayedTrick = showPrevTrick && view.lastCompletedTrick.length > 0 ? view.lastCompletedTrick : view.currentTrick;

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[780px] mx-auto">
      {/* Top Rules & Round Bar */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-[#232b2d] bg-[#080b0c]/95 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex border border-[#232b2d]">
            {(["callbreak", "spades"] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={view.hasStarted || !isHost}
                onClick={() => dispatchAction({ type: "SET_CONFIG", mode: m })}
                className={`px-2 py-0.5 text-[10px] font-bold uppercase cursor-pointer disabled:cursor-default ${
                  view.mode === m ? "bg-[#38bdf8]/18 text-[#38bdf8]" : "text-[#7c8a91] hover:text-[#ededed]"
                }`}
              >
                {m === "callbreak" ? "CALLBREAK" : "SPADES 2V2"}
              </button>
            ))}
          </div>
          <div className="flex border border-[#232b2d]">
            {([3, 5] as const).map((r) => (
              <button
                key={r}
                type="button"
                disabled={view.hasStarted || !isHost}
                onClick={() => dispatchAction({ type: "SET_CONFIG", maxRounds: r })}
                className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                  view.maxRounds === r ? "bg-[#f5c451]/18 text-[#f5c451]" : "text-[#7c8a91] hover:text-[#ededed]"
                }`}
              >
                {r} RNDS
              </button>
            ))}
          </div>
          <span className="text-[10px] font-bold text-[#94a3b8] border border-[#232b2d] px-2 py-0.5 tabular-nums">
            R{view.round}/{view.maxRounds} · ♠ TRUMP
          </span>
        </div>

        {view.lastCompletedTrick.length > 0 && (
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setShowPrevTrick((v) => !v);
            }}
            className={`px-2 py-0.5 text-[10px] font-bold border cursor-pointer ${
              showPrevTrick ? "border-[#f5c451] text-[#f5c451]" : "border-[#2a3136] text-[#9aa5ac]"
            }`}
          >
            {showPrevTrick ? "HIDE PREV TRICK" : "PREV TRICK"}
          </button>
        )}
      </div>

      {/* 4-Seat Live Score & Bid / Tricks Ledger */}
      <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {[0, 1, 2, 3].map((idx) => {
          const active = idx === view.turnIdx && (view.phase === "BIDDING" || view.phase === "PLAYING");
          const color = SEAT_COLORS[idx];
          const bid = view.bids[idx];
          return (
            <div
              key={idx}
              className={`border px-2.5 py-1.5 flex flex-col gap-0.5 ${
                active ? "bg-[#11171b]" : "border-[#1f262a] bg-[#080a0c]/85 opacity-80"
              }`}
              style={active ? { borderColor: color } : undefined}
            >
              <div className="flex items-center justify-between text-[10px] sm:text-xs font-bold">
                <span className="truncate" style={{ color }}>
                  {active ? "▸ " : ""}
                  {getSeatLabel(idx)}
                </span>
                <span className="text-[#e5e7eb] tabular-nums">{view.scores[idx]}</span>
              </div>
              <div className="flex items-center justify-between text-[9px] text-[#839199] tabular-nums">
                <span>TRICKS: {view.tricksWon[idx]}/{bid === null ? "?" : bid === 0 ? "NIL" : bid}</span>
                {view.mode === "spades" && (
                  <span className="text-[#f5c451]/80">{idx % 2 === 0 ? "TEAM A" : "TEAM B"}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Velvet Trick Surface */}
      <div className="w-full border border-[#223029] bg-[#07110d] p-4 min-h-[156px] flex flex-col items-center justify-center gap-3">
        {displayedTrick.length === 0 ? (
          <div className="text-xs text-[#648274] tracking-wider text-center">
            {view.phase === "BIDDING"
              ? `${getSeatLabel(view.turnIdx)} CHOOSING BID (♠ TRUMP)...`
              : `WAITING FOR ${getSeatLabel(view.turnIdx)} TO LEAD`}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {displayedTrick.map((play) => (
              <div key={play.card.id} className="flex flex-col items-center gap-1">
                <CardFace card={play.card} />
                <span className="text-[9px] font-bold" style={{ color: SEAT_COLORS[play.seatIdx % 4] }}>
                  {getSeatLabel(play.seatIdx)}
                </span>
              </div>
            ))}
          </div>
        )}

        {view.phase === "ROUND_END" && isHost && (
          <button
            type="button"
            onClick={() => dispatchAction({ type: "NEXT_ROUND" })}
            className="px-5 py-2 text-xs font-bold tracking-widest border border-[#34d399] bg-[#34d399]/15 text-[#34d399] hover:bg-[#34d399]/25 cursor-pointer"
          >
            [ DEAL ROUND {view.round + 1}/{view.maxRounds} ]
          </button>
        )}
      </div>

      {/* Interactive Bid Picker */}
      {view.phase === "BIDDING" && canHumanAct && (
        <div className="w-full border border-[#f5c451]/60 bg-[#0d0c08] p-3 flex flex-wrap items-center justify-center gap-2">
          <span className="text-xs font-bold text-[#f5c451] mr-1">SELECT YOUR TRICK BID:</span>
          {(view.mode === "spades" ? [0, 1, 2, 3, 4, 5, 6, 7, 8] : [1, 2, 3, 4, 5, 6, 7, 8]).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => dispatchAction({ type: "BID", bid: b })}
              className="px-3 py-1.5 text-xs font-bold border border-[#3b3320] bg-[#14120c] text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer"
            >
              {b === 0 ? "NIL" : b}
            </button>
          ))}
        </div>
      )}

      {/* Local Player's Sorted Hand */}
      {!isSpectator && (
        <div className="w-full border border-[#232b2d] bg-[#080a0c]/95 p-3">
          <div className="flex items-center justify-between mb-2 text-[10px] font-bold">
            <span className="text-[#94a3b8]">
              YOUR HAND ({view.myHand.length} CARDS)
            </span>
            {view.phase === "PLAYING" && canHumanAct && (
              <span className="text-[#f5c451]">
                {view.currentTrick.length === 0
                  ? "YOUR LEAD — TAP ANY HIGHLIGHTED CARD"
                  : `FOLLOW ${view.currentTrick[0].card.suit} / PLAY ♠ TRUMP`}
              </span>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">
            {view.myHand.map((card) => {
              const isLegal = view.phase === "PLAYING" && canHumanAct && legalIds.has(card.id);
              const dimmed = view.phase === "PLAYING" && canHumanAct && !isLegal;
              return (
                <button
                  key={card.id}
                  type="button"
                  disabled={!isLegal}
                  onClick={() => dispatchAction({ type: "PLAY", cardId: card.id })}
                  className={`transition-transform text-left ${
                    isLegal
                      ? "cursor-pointer hover:-translate-y-1.5 ring-1 ring-[#f5c451]/70"
                      : dimmed
                        ? "opacity-35 cursor-not-allowed"
                        : "opacity-85 cursor-default"
                  }`}
                >
                  <CardFace card={card} small />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
