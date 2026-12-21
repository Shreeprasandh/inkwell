"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { isRedSuit, type PlayingCard } from "@/lib/games/cards";
import {
  applyHoldemAction,
  buildHoldemSnapshotForSeat,
  chooseHoldemAiAction,
  dealHoldemHand,
  evaluateBestHoldemHand,
  type HoldemActionKind,
  type HoldemCoreState,
  type HoldemRedactedSnapshot,
} from "@/lib/games/holdemEngine";
import { getMatchRng } from "@/lib/games/rng";
import { generateSaltHex, sha256Hex } from "@/lib/net/commitReveal";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";
import { humanThinkMs } from "@/lib/ai/timing";

type HoldemIntent =
  | { type: "SET_PLAYERS"; count: number }
  | { type: "ACTION"; action: HoldemActionKind }
  | { type: "NEXT_HAND" };

const SEAT_COLORS = ["#38bdf8", "#f5c451", "#34d399", "#fb7185"] as const;

function PokerCard({ card, hidden = false }: { card?: PlayingCard; hidden?: boolean }) {
  if (hidden || !card) {
    return (
      <div className="w-11 h-15 sm:w-13 sm:h-18 border border-[#334155] bg-[#0b1218] flex items-center justify-center text-[10px] font-bold text-[#475569] select-none">
        ▓▓
      </div>
    );
  }
  const red = isRedSuit(card.suit);
  return (
    <div
      className={`w-11 h-15 sm:w-13 sm:h-18 border bg-[#0c0e11] p-1 sm:p-1.5 flex flex-col justify-between font-bold select-none tabular-nums ${
        red ? "border-[#fb7185]/65 text-[#fb7185]" : "border-[#cbd5e1]/50 text-[#f8fafc]"
      }`}
    >
      <span className="text-[11px] sm:text-xs leading-none">{card.rank}</span>
      <span className="self-center text-sm sm:text-base leading-none">{card.suit}</span>
      <span className="self-end text-[11px] sm:text-xs leading-none rotate-180">{card.rank}</span>
    </div>
  );
}

export function HoldemGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const defaultCount = remote ? remote.maxSeats : 2;
  const isHost = !remote || remote.role === "host";
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx = localSeatNum - 1;

  const [{ initCore }] = useState(() => ({
    initCore: dealHoldemHand(
      {
        playerCount: defaultCount,
        handNum: 1,
        dealerIdx: 0,
        stacks: Array.from({ length: defaultCount }, () => 1000),
        rng: getMatchRng("holdem:h1"),
        deckSalt: generateSaltHex(12),
        deckCommitHash: "SEALED",
      },
      (idx) => (idx === 0 ? "YOU" : defaultCount === 2 ? "LUNA" : `BOT-${idx + 1}`),
    ),
  }));

  const [hostCore, setHostCore] = useState<HoldemCoreState>(initCore);
  const [guestView, setGuestView] = useState<HoldemRedactedSnapshot | null>(null);
  const [raiseInput, setRaiseInput] = useState<number>(40);
  const [curtainKey, setCurtainKey] = useState<string>("");

  const coreRef = useRef<HoldemCoreState>(initCore);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: HoldemIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Stamp real SHA-256 deck commitment on Host once ready
  const stampCommitHash = useCallback((core: HoldemCoreState) => {
    const raw = `${core.deckSalt}:${core.holeCards.flat().map((c) => `${c.rank}${c.suit}`).join("")}:${core.deck.map((c) => `${c.rank}${c.suit}`).join("")}`;
    void sha256Hex(raw).then((hash) => {
      if (!mountedRef.current || coreRef.current.handNum !== core.handNum) return;
      if (coreRef.current.deckCommitHash === "SEALED") {
        const updated = { ...coreRef.current, deckCommitHash: hash.slice(0, 16).toUpperCase() };
        coreRef.current = updated;
        setHostCore(updated);
      }
    });
  }, []);

  useEffect(() => {
    if (isHost) stampCommitHash(coreRef.current);
  }, [isHost, stampCommitHash]);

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
        if (idx === localIdx && localSeatNum <= hostCore.playerCount) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `BOT-${idx + 1}`;
      }
      if (config.opponent === "friend") return `PLAYER ${idx + 1}`;
      if (idx === 0) return "YOU";
      return (guestView?.playerCount ?? hostCore.playerCount) === 2 ? "LUNA" : `BOT-${idx + 1}`;
    },
    [remote, localIdx, localSeatNum, hostCore.playerCount, config.opponent, guestView?.playerCount],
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

  const rawPlayerCount = !isHost && guestView ? guestView.playerCount : hostCore.playerCount;
  const isSpectator = Boolean(remote && localSeatNum > rawPlayerCount);

  const view: HoldemRedactedSnapshot =
    !isHost && guestView
      ? guestView
      : buildHoldemSnapshotForSeat(
          !remote && config.opponent === "friend"
            ? ((hostCore.turnIdx + 1) as SeatNumber)
            : isSpectator
              ? "spectator"
              : (localSeatNum as SeatNumber),
          hostCore,
        );

  const finishMatchCheck = useCallback(
    (snapView: Pick<HoldemRedactedSnapshot, "street" | "seats" | "playerCount" | "winnerSeatIndices">) => {
      const safeIdx = isSpectator ? 0 : Math.min(snapView.playerCount - 1, Math.max(0, localIdx));
      const myChips = snapView.seats[safeIdx]?.chips ?? 0;
      onScoreChange?.(myChips);
      if (snapView.street !== "GAME_OVER" || !snapView.winnerSeatIndices || endFiredRef.current) return;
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
        score: myChips,
        winnerSeat: ((snapView.winnerSeatIndices[0] ?? 0) + 1) as SeatNumber,
      });
    },
    [isSpectator, localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<HoldemRedactedSnapshot, HoldemIntent>({
    gameId: "texas-holdem",
    remote,
    getSnapshot: () => buildHoldemSnapshotForSeat(isSpectator ? "spectator" : (localSeatNum as SeatNumber), coreRef.current),
    getSnapshotForSeat: (seat) => buildHoldemSnapshotForSeat(seat, coreRef.current),
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      setGuestView(next);
      setRaiseInput(Math.max(next.currentBet + next.minRaiseDelta, next.bigBlind * 2));
      if (next.street !== "GAME_OVER") endFiredRef.current = false;
      finishMatchCheck(next);
    },
    getHostCheckpoint: () => coreRef.current,
    restoreHostCheckpoint: (saved) => {
      const c = saved as HoldemCoreState;
      if (c?.v === 1 && Array.isArray(c.seats)) {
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
    (nextCore: HoldemCoreState) => {
      coreRef.current = nextCore;
      setHostCore(nextCore);
      setRaiseInput(Math.max(nextCore.currentBet + nextCore.minRaiseDelta, nextCore.bigBlind * 2));
      pushState();
      finishMatchCheck(nextCore);
    },
    [pushState, finishMatchCheck],
  );

  const handleHostIntent = useCallback(
    (act: HoldemIntent, fromSeat: SeatNumber) => {
      if (!isHost) return;
      const actorIdx = fromSeat - 1;
      const cur = coreRef.current;

      if (act.type === "SET_PLAYERS" && !cur.hasStarted && actorIdx === 0) {
        const fresh = dealHoldemHand(
          {
            playerCount: act.count,
            handNum: 1,
            dealerIdx: 0,
            stacks: Array.from({ length: act.count }, () => 1000),
            rng: getMatchRng("holdem:cfg"),
            deckSalt: generateSaltHex(12),
            deckCommitHash: "SEALED",
          },
          getSharedSeatLabel,
        );
        endFiredRef.current = false;
        sfx.click();
        commitCore(fresh);
        stampCommitHash(fresh);
        return;
      }

      if (act.type === "NEXT_HAND" && cur.street === "SHOWDOWN" && actorIdx === 0) {
        const nextHand = dealHoldemHand(
          {
            playerCount: cur.playerCount,
            handNum: cur.handNum + 1,
            dealerIdx: (cur.dealerIdx + 1) % cur.playerCount,
            stacks: cur.seats.map((s) => s.chips),
            rng: getMatchRng(`holdem:h${cur.handNum + 1}`),
            deckSalt: generateSaltHex(12),
            deckCommitHash: "SEALED",
            hasStarted: true,
          },
          getSharedSeatLabel,
        );
        sfx.cardFlip();
        commitCore(nextHand);
        stampCommitHash(nextHand);
        return;
      }

      if (act.type === "ACTION" && actorIdx === cur.turnIdx && cur.street !== "SHOWDOWN" && cur.street !== "GAME_OVER") {
        const next = applyHoldemAction(cur, actorIdx, act.action, getSharedSeatLabel);
        if (next === cur) return;
        if (act.action.type === "FOLD") sfx.drop();
        else if (next.street === "SHOWDOWN" || next.street === "GAME_OVER") sfx.levelUp();
        else if (act.action.type === "RAISE") sfx.coin();
        else sfx.cardSlap();
        commitCore(next);
      }
    },
    [isHost, getSharedSeatLabel, commitCore, stampCommitHash],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const dispatchAction = useCallback(
    (act: HoldemIntent) => {
      if (isSpectator) return;
      if (remote && remote.role === "guest") {
        sendIntent(act);
        return;
      }
      const actorSeat: SeatNumber =
        !remote && config.opponent === "friend"
          ? act.type === "SET_PLAYERS" || act.type === "NEXT_HAND"
            ? 1
            : ((coreRef.current.turnIdx + 1) as SeatNumber)
          : (localSeatNum as SeatNumber);
      handleHostIntent(act, actorSeat);
    },
    [isSpectator, remote, sendIntent, config.opponent, localSeatNum, handleHostIntent],
  );

  const isBettingOpen = view.street !== "SHOWDOWN" && view.street !== "GAME_OVER";

  const botTurnActive = isHost && isBettingOpen && isSeatBot(hostCore.turnIdx);

  useEffect(() => {
    if (!botTurnActive) return;
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = coreRef.current;
      if (!isSeatBot(cur.turnIdx) || cur.street === "SHOWDOWN" || cur.street === "GAME_OVER") return;
      const rng = getMatchRng(`holdem:ai:${cur.handNum}:${cur.pot}`);
      const aiAct = chooseHoldemAiAction(cur, cur.turnIdx, config.difficulty, rng);
      handleHostIntent({ type: "ACTION", action: aiAct }, ((cur.turnIdx + 1) as SeatNumber));
    }, humanThinkMs(config.difficulty, "quick"));
    return () => clearTimeout(t);
  }, [botTurnActive, hostCore.turnIdx, hostCore.street, hostCore.pot, hostCore.currentBet, config.difficulty, isSeatBot, handleHostIntent]);

  const canHumanAct =
    !isSpectator &&
    isBettingOpen &&
    (!remote ? !isSeatBot(view.turnIdx) : view.turnIdx === localIdx);

  const passPlayKey = `${view.handNum}-${view.street}-${view.turnIdx}`;
  if (!remote && config.opponent === "friend" && isBettingOpen && curtainKey !== passPlayKey) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={getSeatLabel(view.turnIdx)}
        accentColor={SEAT_COLORS[view.turnIdx % 4]}
        onReveal={() => setCurtainKey(passPlayKey)}
      />
    );
  }

  const viewerSeatIdx = !remote && config.opponent === "friend" ? view.turnIdx : isSpectator ? -1 : localIdx;
  const myHole = viewerSeatIdx >= 0 ? view.seatHoleCards[viewerSeatIdx] ?? [] : [];
  const myEval = myHole.length === 2 ? evaluateBestHoldemHand([...myHole, ...view.community]) : null;
  const activeActor = view.seats[view.turnIdx];
  const toCall = activeActor ? Math.max(0, view.currentBet - activeActor.roundBet) : 0;
  const maxAllInTo = activeActor ? activeActor.roundBet + activeActor.chips : view.bigBlind;
  const minRaiseTo = activeActor ? Math.min(maxAllInTo, view.currentBet + view.minRaiseDelta) : view.bigBlind * 2;
  const clampedRaiseTo = Math.max(minRaiseTo, Math.min(maxAllInTo, raiseInput));

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[780px] mx-auto">
      {/* Top Blind & Proof Strip */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-[#1f2d24] bg-[#070b08]/95 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {!remote && (
            <div className="flex border border-[#1f2d24]">
              {([2, 3, 4] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={view.hasStarted}
                  onClick={() => dispatchAction({ type: "SET_PLAYERS", count: cnt })}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    view.playerCount === cnt ? "bg-[#34d399]/20 text-[#34d399]" : "text-[#76877c] hover:text-[#ededed]"
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          )}
          <span className="text-[10px] font-bold text-[#f5c451] border border-[#f5c451]/40 px-2 py-0.5 tabular-nums">
            HAND #{view.handNum} · BLINDS {view.smallBlind}/{view.bigBlind}
          </span>
        </div>

        <span className="text-[10px] text-[#6ee7b7] border border-[#14532d] bg-[#052e16]/40 px-2 py-0.5 tabular-nums">
          {view.revealedSeedProof ? `✓ FAIR DECK VERIFIED (${view.deckCommitHash.slice(0, 8)})` : `DECK COMMIT: ${view.deckCommitHash.slice(0, 10)}`}
        </span>
      </div>

      {/* Seats & Stacks Strip */}
      <div className={`w-full grid gap-1.5 ${view.playerCount === 2 ? "grid-cols-2" : view.playerCount === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4"}`}>
        {view.seats.map((s, idx) => {
          const hole = view.seatHoleCards[idx];
          const active = idx === view.turnIdx && isBettingOpen;
          const color = SEAT_COLORS[idx % 4];
          return (
            <div
              key={idx}
              className={`border p-2 flex flex-col gap-1.5 ${
                s.folded || s.busted
                  ? "border-[#1b2022] bg-[#070809] opacity-55"
                  : active
                    ? "bg-[#0d1511]"
                    : "border-[#222a26] bg-[#080c0a]"
              }`}
              style={active ? { borderColor: color } : undefined}
            >
              <div className="flex items-center justify-between gap-1 text-[10px] sm:text-xs font-bold">
                <span className="truncate" style={{ color }}>
                  {idx === view.dealerIdx ? "[D] " : ""}
                  {getSeatLabel(idx)}
                </span>
                <span className="text-[#f5c451] tabular-nums">${s.chips}</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {s.busted ? (
                    <span className="text-[9px] text-[#f43f5e] font-bold">BUSTED</span>
                  ) : hole ? (
                    hole.map((c) => <PokerCard key={c.id} card={c} />)
                  ) : (
                    <>
                      <PokerCard hidden />
                      <PokerCard hidden />
                    </>
                  )}
                </div>
                <div className="text-right text-[9px] font-bold">
                  {s.lastAction && <div className="text-[#cbd5e1]">{s.lastAction}</div>}
                  {s.roundBet > 0 && <div className="text-[#34d399] tabular-nums">BET ${s.roundBet}</div>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Central Emerald Poker Felt Board */}
      <div className="w-full border border-[#1f3b2c] bg-[#061811] p-4 sm:p-5 flex flex-col items-center gap-3 shadow-[inset_0_0_40px_rgba(0,0,0,0.65)]">
        <div className="flex items-center gap-3 text-xs sm:text-sm font-black tracking-wider">
          <span className="text-[#94a3b8]">{view.street}</span>
          <span className="px-3 py-1 border border-[#f5c451]/60 bg-[#f5c451]/12 text-[#f5c451] tabular-nums">
            POT ${view.pot}
          </span>
        </div>

        <div className="flex flex-wrap justify-center gap-2">
          {[0, 1, 2, 3, 4].map((slot) => {
            const c = view.community[slot];
            return c ? <PokerCard key={c.id} card={c} /> : <PokerCard key={slot} hidden />;
          })}
        </div>

        {myEval && !isSpectator && (
          <div className="text-[11px] font-bold text-[#6ee7b7] tracking-wider">
            YOUR HAND: <span className="text-[#f5f5f5]">{myEval.label}</span>
          </div>
        )}

        {view.street === "SHOWDOWN" && isHost && (
          <button
            type="button"
            onClick={() => dispatchAction({ type: "NEXT_HAND" })}
            className="px-5 py-2 text-xs font-bold tracking-widest border border-[#34d399] bg-[#34d399]/18 text-[#34d399] hover:bg-[#34d399]/28 cursor-pointer"
          >
            [ DEAL HAND #{view.handNum + 1} ]
          </button>
        )}
      </div>

      {/* Betting Console */}
      {canHumanAct && (
        <div className="w-full border border-[#232f28] bg-[#080c09]/95 p-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            {toCall > 0 && (
              <button
                type="button"
                onClick={() => dispatchAction({ type: "ACTION", action: { type: "FOLD" } })}
                className="px-4 py-2 text-xs font-bold border border-[#f43f5e]/60 text-[#f43f5e] hover:bg-[#f43f5e]/15 cursor-pointer"
              >
                [ FOLD ]
              </button>
            )}
            <button
              type="button"
              onClick={() => dispatchAction({ type: "ACTION", action: { type: "CHECK_CALL" } })}
              className="px-4 py-2 text-xs font-bold border border-[#38bdf8] bg-[#38bdf8]/15 text-[#38bdf8] hover:bg-[#38bdf8]/25 cursor-pointer"
            >
              {toCall === 0 ? "[ CHECK ]" : `[ CALL $${Math.min(activeActor?.chips ?? 0, toCall)} ]`}
            </button>
            {(activeActor?.chips ?? 0) > toCall && (
              <button
                type="button"
                onClick={() =>
                  dispatchAction({ type: "ACTION", action: { type: "RAISE", toAmount: clampedRaiseTo } })
                }
                className="px-4 py-2 text-xs font-bold border border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451] hover:bg-[#f5c451]/28 cursor-pointer tabular-nums"
              >
                {clampedRaiseTo >= maxAllInTo
                  ? `[ ALL-IN $${maxAllInTo} ]`
                  : `[ ${view.currentBet === 0 ? "BET" : "RAISE TO"} $${clampedRaiseTo} ]`}
              </button>
            )}
          </div>

          {(activeActor?.chips ?? 0) > toCall && maxAllInTo > minRaiseTo && (
            <div className="flex flex-wrap items-center gap-2">
              {[
                { lbl: "MIN", val: minRaiseTo },
                { lbl: "½ POT", val: Math.max(minRaiseTo, view.currentBet + Math.round(view.pot * 0.5)) },
                { lbl: "POT", val: Math.max(minRaiseTo, view.currentBet + view.pot) },
                { lbl: "ALL-IN", val: maxAllInTo },
              ].map((p) => (
                <button
                  key={p.lbl}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setRaiseInput(Math.min(maxAllInTo, p.val));
                  }}
                  className="px-2 py-0.5 text-[10px] font-bold border border-[#2d3832] text-[#9fb3a8] hover:text-[#f5c451] cursor-pointer"
                >
                  {p.lbl}
                </button>
              ))}
              <input
                type="range"
                aria-label="Poker raise amount slider"
                min={minRaiseTo}
                max={maxAllInTo}
                step={Math.max(5, view.smallBlind)}
                value={clampedRaiseTo}
                onChange={(e) => setRaiseInput(Number(e.target.value))}
                className="flex-1 min-w-[120px] accent-[#f5c451] cursor-pointer"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
