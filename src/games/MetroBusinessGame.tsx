"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { MetroTileIcon, UiIcon, type MetroIconKind } from "@/components/InkwellIcons";
import {
  AUDIT_CARDS,
  applyAuctionAction,
  applyAutoLiquidate,
  applyBuildHouse,
  applySellHouse,
  applyTradeResponse,
  advanceTurn,
  BAIL_FEE,
  BANK_HOUSE_CAP,
  BANK_TOWER_CAP,
  canBuildHouse,
  canMortgageTile,
  canSellHouse,
  canTradeTile,
  canUnmortgageTile,
  cloneSnapshot,
  computeBotAuctionBid,
  computeBotBuyDecision,
  computeMaxLiquidation,
  createInitialMetroState,
  evaluateBotTradeOffer,
  finishPostAction,
  getBankSupply,
  getBoardTiles,
  getDistrictSibling,
  getDistrictTiles,
  getUnmortgageCost,
  isOwnableTile,
  METRO_BOARD_META,
  METRO_SEAT_META,
  ownsFullDistrict,
  PAYDAY_PASS_BONUS,
  pickBotLiquidationAction,
  pickBotManageAction,
  pickNextEvenBuildTile,
  playerNetWorth,
  resolveArrivalOnTile,
  settleOrBankrupt,
  startTileAuction,
  WIRE_CARDS,
  type MetroBoardId,
  type MetroCardSpec,
  type MetroDistrict,
  type MetroHostCheckpoint,
  type MetroIntent,
  type MetroPreset,
  type MetroSnapshot,
  type MetroTileSpec,
  type MetroTradeOffer,
} from "@/lib/games/metroBusinessEngine";
import {
  generateMatchSeed,
  getActiveMatchSeed,
  getMatchRng,
  hashSeed,
  mulberry32,
  rollDieFace,
} from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const ONLINE_TURN_TIMEOUT_MS = 28_000;
const ONLINE_AUCTION_TIMEOUT_MS = 10_000;
const DISTRICTS_ORDER: MetroDistrict[] = ["copper", "sky", "rose", "emerald", "violet", "gold"];

const DIE_PIP_POSITIONS: Record<number, Array<[number, number]>> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
};

function MiniPipDie({
  value,
  rolling,
  settled,
  accentHex,
}: {
  value: number;
  rolling: boolean;
  settled: boolean;
  accentHex: string;
}) {
  const pips = DIE_PIP_POSITIONS[value] ?? DIE_PIP_POSITIONS[1];
  return (
    <div
      className={`relative w-10 h-10 sm:w-12 sm:h-12 rounded-[6px] border bg-[#0c0b09] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_4px_12px_rgba(0,0,0,0.65)] transition-colors ${
        rolling ? "animate-dice-tumble" : settled ? "animate-dice-land" : ""
      }`}
      style={{ borderColor: rolling ? "#facc15" : `${accentHex}99` }}
      aria-label={`Die showing ${value}`}
    >
      {pips.map(([cx, cy], idx) => (
        <span
          key={idx}
          className="absolute w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full -translate-x-1/2 -translate-y-1/2"
          style={{
            left: `${cx}%`,
            top: `${cy}%`,
            backgroundColor: rolling ? "#fef08a" : accentHex,
          }}
        />
      ))}
    </div>
  );
}

function getTileBadgeMeta(tile: MetroTileSpec): { icon: MetroIconKind | null; shortLabel: string } {
  switch (tile.kind) {
    case "payday":
      return { icon: "payday", shortLabel: "PAYDAY" };
    case "lockup":
      return { icon: "lockup", shortLabel: "LOCK" };
    case "plaza":
      return { icon: "plaza", shortLabel: "PLAZA" };
    case "warrant":
      return { icon: "warrant", shortLabel: "WRNT" };
    case "transit":
      return { icon: "transit", shortLabel: "" };
    case "utility":
      return { icon: tile.idx === 9 ? "power" : "water", shortLabel: "" };
    case "tax":
      return { icon: "tax", shortLabel: "" };
    case "wire":
      return { icon: "wire", shortLabel: "" };
    case "audit":
      return { icon: "audit", shortLabel: "" };
    default:
      return { icon: null, shortLabel: "" };
  }
}

const BOARD_IDS: readonly MetroBoardId[] = ["metropolis", "neotokyo", "sovereign", "shuffled"];

export function MetroBusinessGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const remoteConnectedCount = remote
    ? Math.min(4, Math.max(2, ...remote.seats.map((s) => s.seat)))
    : 2;
  const defaultSeatCount: 2 | 3 | 4 = remote
    ? (remoteConnectedCount as 2 | 3 | 4)
    : config.opponent === "friend"
      ? 2
      : 4;

  // Seeded deterministic PRNG controller stored via pure lazy boot + refs (zero render-time ref access)
  const [boot] = useState(() => {
    const seed = getActiveMatchSeed() ?? generateMatchSeed();
    const prng = mulberry32(hashSeed(seed));
    const init = createInitialMetroState(defaultSeatCount, "blitz", prng, "metropolis", seed);
    return { seed, prng, init };
  });

  const seedRef = useRef<string>(boot.seed);
  const rngStepRef = useRef<number>(0);
  const prngRef = useRef<() => number>(boot.prng);
  const wireOrderRef = useRef<number[]>(boot.init.wireOrder);
  const auditOrderRef = useRef<number[]>(boot.init.auditOrder);
  const wireCursorRef = useRef<number>(0);
  const auditCursorRef = useRef<number>(0);

  const nextRng = useCallback((): number => {
    // Honor __INKWELL_TEST__ queues only in non-production test/dev runs
    if (
      process.env.NODE_ENV !== "production" &&
      typeof window !== "undefined" &&
      window.__INKWELL_TEST__?.rngQueue?.length
    ) {
      return getMatchRng("metro")();
    }
    rngStepRef.current += 1;
    return prngRef.current();
  }, []);

  const rollSyncedDie = useCallback((): number => {
    if (
      process.env.NODE_ENV !== "production" &&
      typeof window !== "undefined" &&
      window.__INKWELL_TEST__?.diceQueue?.length
    ) {
      return rollDieFace();
    }
    return 1 + Math.floor(nextRng() * 6);
  }, [nextRng]);

  const [snap, setSnap] = useState<MetroSnapshot>(boot.init.snapshot);

  const [spinDice, setSpinDice] = useState<[number, number]>([4, 2]);
  const [hopJob, setHopJob] = useState<{
    playerIdx: number;
    stepsRemaining: number;
    rollSum: number;
    wasDoubles: boolean;
    fromLockupThird: boolean;
  } | null>(null);
  const [calloutKey, setCalloutKey] = useState(0);
  const [inspectedTileIdx, setInspectedTileIdx] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<"portfolio" | "trade" | "log">("portfolio");
  const [tradeTargetIdx, setTradeTargetIdx] = useState<number>(1);
  const [tradeOfferDeeds, setTradeOfferDeeds] = useState<number[]>([]);
  const [tradeAskDeeds, setTradeAskDeeds] = useState<number[]>([]);
  const [tradeOfferCash, setTradeOfferCash] = useState<number>(0);
  const [tradeAskCash, setTradeAskCash] = useState<number>(0);
  const [confirmBankrupt, setConfirmBankrupt] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const mountedRef = useRef(true);
  const rollTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const endFiredRef = useRef(false);
  const snapRef = useRef<MetroSnapshot>(boot.init.snapshot);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      rollTimersRef.current.forEach(clearTimeout);
    };
  }, []);

  // Tick visual timer once per second when deadline active
  useEffect(() => {
    if (!snap.phaseDeadlineAt || snap.phase === "GAME_OVER") return;
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [snap.phaseDeadlineAt, snap.phase]);

  const localSeat = remote?.localSeat ?? 1;
  const localIdx = Math.max(0, Math.min(snap.seatCount - 1, localSeat - 1));

  const getSharedSeatLabel = useCallback(
    (pIdx: number) => {
      const meta = METRO_SEAT_META[pIdx % 4];
      if (remote) {
        const seatNum = pIdx + 1;
        const entry = remote.seats.find((s) => s.seat === seatNum);
        if (entry) return `${entry.name.slice(0, 10).toUpperCase()}`;
        return `BOT P${seatNum}`;
      }
      if (config.opponent === "friend") return `P${pIdx + 1} ${meta.name.slice(0, 4)}`;
      if (pIdx === 0) return "YOU";
      return meta.bot;
    },
    [remote, config.opponent],
  );

  const getSeatLabel = useCallback(
    (pIdx: number) => {
      const meta = METRO_SEAT_META[pIdx % 4];
      if (remote) {
        const seatNum = pIdx + 1;
        if (seatNum === localSeat) return `YOU`;
        const entry = remote.seats.find((s) => s.seat === seatNum);
        if (entry) return `${entry.name.slice(0, 10).toUpperCase()}${entry.connected ? "" : " OFF"}`;
        return `BOT P${seatNum}`;
      }
      if (config.opponent === "friend") return `P${pIdx + 1} ${meta.name.slice(0, 4)}`;
      if (pIdx === 0) return "YOU";
      return meta.bot;
    },
    [remote, localSeat, config.opponent],
  );

  const isSeatOfflineFallback = useCallback(
    (pIdx: number) => {
      if (!remote || remote.role !== "host" || pIdx === 0) return false;
      const entry = remote.seats.find((s) => s.seat === pIdx + 1);
      return !entry || !entry.connected;
    },
    [remote],
  );

  const isBotSeat = useCallback(
    (pIdx: number) =>
      (!remote && (config.opponent === "luna" || config.opponent === "ollama") && pIdx !== 0) ||
      isSeatOfflineFallback(pIdx),
    [remote, config.opponent, isSeatOfflineFallback],
  );

  const computeDeadline = useCallback(
    (phase: MetroSnapshot["phase"]): number | null => {
      if (!remote) return null;
      if (phase === "GAME_OVER" || phase === "MOVING" || phase === "SETUP") return null;
      if (phase === "AUCTION" || phase === "TRADE_RESPONSE") return Date.now() + ONLINE_AUCTION_TIMEOUT_MS;
      return Date.now() + ONLINE_TURN_TIMEOUT_MS;
    },
    [remote],
  );

  const guestHandlerRef = useRef<(act: MetroIntent, fromSeat: SeatNumber) => void>(() => {});

  const { pushState, sendIntent } = useRemoteGameSync<MetroSnapshot, MetroIntent>({
    gameId: "metro-business",
    remote,
    getSnapshot: () => snapRef.current,
    getHostCheckpoint: (): MetroHostCheckpoint => ({
      snapshot: snapRef.current,
      seed: seedRef.current,
      rngStep: rngStepRef.current,
      wireOrder: wireOrderRef.current,
      auditOrder: auditOrderRef.current,
      wireCursor: wireCursorRef.current,
      auditCursor: auditCursorRef.current,
    }),
    restoreHostCheckpoint: (raw) => {
      const cp = raw as MetroHostCheckpoint | undefined;
      if (!cp?.snapshot) return;
      seedRef.current = cp.seed || seedRef.current;
      rngStepRef.current = cp.rngStep ?? 0;
      const restoredPrng = mulberry32(hashSeed(seedRef.current));
      for (let i = 0; i < rngStepRef.current; i++) restoredPrng();
      prngRef.current = restoredPrng;
      wireOrderRef.current = cp.wireOrder ?? [0, 1, 2, 3, 4, 5, 6, 7];
      auditOrderRef.current = cp.auditOrder ?? [0, 1, 2, 3, 4, 5, 6, 7];
      wireCursorRef.current = cp.wireCursor ?? 0;
      auditCursorRef.current = cp.auditCursor ?? 0;
      let restoredSnap = cp.snapshot;
      if (restoredSnap.phase === "MOVING") {
        restoredSnap = resolveArrivalOnTile(restoredSnap, getSharedSeatLabel, drawDeckCard, 7);
      }
      snapRef.current = restoredSnap;
      setSnap(restoredSnap);
    },
    applySnapshot: (next) => {
      if (next.turnIdx !== snapRef.current.turnIdx) {
        setTradeOfferDeeds([]);
        setTradeAskDeeds([]);
        setTradeOfferCash(0);
        setTradeAskCash(0);
        setConfirmBankrupt(false);
      }
      snapRef.current = next;
      setSnap((prev) => {
        if (next.lastCallout !== prev.lastCallout) setCalloutKey((k) => k + 1);
        if (next.rolling && !prev.rolling) sfx.dice();
        else if (next.dice && !next.rolling && prev.rolling) sfx.dieLand();
        else if (next.players.some((p, i) => p.pos !== prev.players[i]?.pos)) sfx.click();
        return next;
      });
      onScoreChange?.(playerNetWorth(next, localIdx));
      if (next.phase === "GAME_OVER" && !endFiredRef.current) {
        endFiredRef.current = true;
        const won = !next.isDraw && next.winnerIdx === localIdx;
        if (next.isDraw) sfx.banner();
        else if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        onMatchEnd?.({
          kind: next.isDraw ? "draw" : won ? "win" : "lose",
          score: playerNetWorth(next, localIdx),
          winnerSeat: next.isDraw
            ? "DRAW"
            : next.winnerIdx !== null
              ? ((next.winnerIdx + 1) as SeatNumber)
              : undefined,
        });
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  const commitState = useCallback(
    (next: MetroSnapshot, opts?: { skipDeadline?: boolean; sound?: "coin" | "click" | "build" | "bust" | "card" }) => {
      const withDeadline: MetroSnapshot = opts?.skipDeadline
        ? next
        : { ...next, phaseDeadlineAt: computeDeadline(next.phase) };
      if (withDeadline.lastCallout !== snapRef.current.lastCallout) {
        setCalloutKey((k) => k + 1);
      }
      if (opts?.sound === "coin") sfx.coin();
      else if (opts?.sound === "build") sfx.levelUp();
      else if (opts?.sound === "bust") sfx.bust();
      else if (opts?.sound === "card") sfx.cardFlip();
      else if (opts?.sound === "click") sfx.click();

      snapRef.current = withDeadline;
      setSnap(withDeadline);
      onScoreChange?.(playerNetWorth(withDeadline, localIdx));
      pushState(withDeadline);

      if (withDeadline.phase === "GAME_OVER" && !endFiredRef.current) {
        endFiredRef.current = true;
        const won = !withDeadline.isDraw && (withDeadline.winnerIdx === localIdx || (!remote && config.opponent === "friend"));
        if (withDeadline.isDraw) {
          sfx.banner();
        } else if (won) {
          emitAsciiFx("win");
          sfx.win();
        } else {
          sfx.lose();
        }
        if (!remote && withDeadline.winnerIdx !== null) {
          void getOpponentComment(
            config,
            "Metro Business",
            `${getSeatLabel(withDeadline.winnerIdx)} closed the syndicate match!`,
            won ? "lose" : "win",
          ).then((m) => mountedRef.current && onCommentary(m));
        }
        onMatchEnd?.({
          kind: withDeadline.isDraw ? "draw" : won ? "win" : "lose",
          score: playerNetWorth(withDeadline, localIdx),
          winnerSeat: withDeadline.isDraw
            ? "DRAW"
            : withDeadline.winnerIdx !== null
              ? ((withDeadline.winnerIdx + 1) as SeatNumber)
              : undefined,
        });
      }
    },
    [computeDeadline, config, getSeatLabel, localIdx, onCommentary, onMatchEnd, onScoreChange, pushState, remote],
  );

  // Sync status banner without triggering false substring win/lose heuristics mid-match
  useEffect(() => {
    if (snap.phase === "GAME_OVER") {
      if (snap.isDraw) {
        onStatusChange(`ROUND ${snap.round} DRAW — EQUAL NET WORTH`);
      } else if (snap.winnerIdx !== null) {
        const wIdx = snap.winnerIdx;
        onStatusChange(`${getSeatLabel(wIdx)} SYNDICATE CHAMPION ($${playerNetWorth(snap, wIdx)})`);
      }
    } else {
      onStatusChange(snap.lastCallout);
    }
  }, [snap, getSeatLabel, onStatusChange]);

  const drawDeckCard = useCallback(
    (deck: "wire" | "audit"): MetroCardSpec => {
      if (deck === "wire") {
        if (wireCursorRef.current >= wireOrderRef.current.length) {
          wireCursorRef.current = 0;
        }
        const id = wireOrderRef.current[wireCursorRef.current++];
        return WIRE_CARDS[id] ?? WIRE_CARDS[0];
      }
      if (auditCursorRef.current >= auditOrderRef.current.length) {
        auditCursorRef.current = 0;
      }
      const id = auditOrderRef.current[auditCursorRef.current++];
      return AUDIT_CARDS[id] ?? AUDIT_CARDS[0];
    },
    [],
  );

  const reinitPreMatch = useCallback(
    (newSeats: 2 | 3 | 4, newPreset: MetroPreset, newBoardId: MetroBoardId = snapRef.current.boardId ?? "metropolis") => {
      if (remote && remote.role !== "host") return;
      if (snapRef.current.hasStarted || snapRef.current.rolling || hopJob) return;
      const freshSeed = newBoardId === "shuffled" ? `${seedRef.current}-${Date.now() % 10000}` : seedRef.current;
      const freshPrng = mulberry32(hashSeed(freshSeed));
      rngStepRef.current = 0;
      prngRef.current = freshPrng;
      const init = createInitialMetroState(
        newSeats,
        newPreset,
        () => {
          rngStepRef.current += 1;
          return prngRef.current();
        },
        newBoardId,
        freshSeed,
      );
      wireOrderRef.current = init.wireOrder;
      auditOrderRef.current = init.auditOrder;
      wireCursorRef.current = 0;
      auditCursorRef.current = 0;
      endFiredRef.current = false;
      commitState(init.snapshot, { skipDeadline: true, sound: "click" });
    },
    [remote, hopJob, commitState],
  );

  // Host dice roll animation + physics -> transitions into tile stepping or Lockup outcome
  const executeHostRoll = useCallback(() => {
    const s = snapRef.current;
    if (s.phase !== "ROLL_OR_BAIL" || s.rolling || hopJob) return;
    const pIdx = s.turnIdx;
    const who = getSharedSeatLabel(pIdx);

    rollTimersRef.current.forEach(clearTimeout);
    rollTimersRef.current = [];
    sfx.dice();

    const started = cloneSnapshot(s);
    started.hasStarted = true;
    started.rolling = true;
    started.lastCard = null;
    started.lastCallout = `${who} ROLLING 2D6...`;
    commitState(started, { skipDeadline: true });

    const d1 = rollSyncedDie();
    const d2 = rollSyncedDie();

    const frameIntervals = [65, 130, 200, 280, 370];
    frameIntervals.forEach((ms, idx) => {
      const t = setTimeout(() => {
        if (!mountedRef.current) return;
        sfx.dieTick(idx);
        setSpinDice([1 + ((idx + 1) % 6), 1 + ((idx + 4) % 6)]);
      }, ms);
      rollTimersRef.current.push(t);
    });

    const settle = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = cloneSnapshot(snapRef.current);
      cur.rolling = false;
      cur.dice = [d1, d2];
      setSpinDice([d1, d2]);

      const sum = d1 + d2;
      const isDoubles = d1 === d2;
      const p = cur.players[pIdx];

      if (isDoubles) sfx.diceSix();
      else sfx.dieLand();

      // Case 1: Player inside Precinct 7 Lockup
      if (p.inLockup) {
        if (isDoubles) {
          p.inLockup = false;
          p.jailTurns = 0;
          cur.doublesStreak = 0;
          cur.rolledDoublesThisTurn = false;
          cur.phase = "MOVING";
          cur.lastCallout = `${who} ROLLED DOUBLES [${d1}+${d2}] — RELEASED!`;
          cur.logs = [`${who} ESCAPED LOCKUP WITH DOUBLES (${d1}+${d2})`, ...cur.logs].slice(0, 6);
          commitState(cur, { skipDeadline: true });
          setHopJob({ playerIdx: pIdx, stepsRemaining: sum, rollSum: sum, wasDoubles: false, fromLockupThird: true });
          return;
        }

        p.jailTurns += 1;
        if (p.jailTurns < 3) {
          cur.lastCallout = `${who} ROLLED ${d1}+${d2} — STAYS IN LOCKUP (${p.jailTurns}/3)`;
          cur.logs = [`${who} HELD IN PRECINCT 7 (${p.jailTurns}/3)`, ...cur.logs].slice(0, 6);
          commitState(advanceTurn(cur, computeDeadline("ROLL_OR_BAIL")));
          return;
        }

        // 3rd failed roll -> mandatory $50 bail + move
        if (p.cash >= BAIL_FEE) {
          p.cash -= BAIL_FEE;
          p.inLockup = false;
          p.jailTurns = 0;
          cur.doublesStreak = 0;
          cur.rolledDoublesThisTurn = false;
          cur.phase = "MOVING";
          cur.lastCallout = `${who} PAID $50 MANDATORY BAIL — MOVING ${sum}`;
          cur.logs = [`${who} PAID $50 BAIL AFTER 3RD TURN`, ...cur.logs].slice(0, 6);
          commitState(cur, { skipDeadline: true, sound: "coin" });
          setHopJob({ playerIdx: pIdx, stepsRemaining: sum, rollSum: sum, wasDoubles: false, fromLockupThird: true });
          return;
        }

        cur.debt = {
          debtorIdx: pIdx,
          creditorIdx: "BANK",
          amount: BAIL_FEE,
          reason: "3RD-TURN LOCKUP BAIL",
          afterDebtMode: "jail-roll-move",
          pendingRollSum: sum,
          pendingWasDoubles: false,
        };
        cur.phase = "DEBT_SETTLE";
        cur.lastCallout = `${who} MUST RAISE $${BAIL_FEE} BAIL`;
        commitState(cur, { sound: "bust" });
        return;
      }

      // Case 2: 3rd consecutive doubles -> instant Lockup
      if (isDoubles && cur.doublesStreak + 1 >= 3) {
        p.pos = 6;
        p.inLockup = true;
        p.jailTurns = 0;
        cur.doublesStreak = 0;
        cur.rolledDoublesThisTurn = false;
        cur.lastCallout = `${who} 3RD CONSECUTIVE DOUBLES — PRECINCT 7!`;
        cur.logs = [`${who} SPEEDING WARRANT (3× DOUBLES) -> LOCKUP`, ...cur.logs].slice(0, 6);
        commitState(advanceTurn(cur, computeDeadline("ROLL_OR_BAIL")), { sound: "bust" });
        return;
      }

      cur.doublesStreak = isDoubles ? cur.doublesStreak + 1 : 0;
      cur.rolledDoublesThisTurn = isDoubles;
      cur.phase = "MOVING";
      cur.lastCallout = `${who} ROLLED ${sum}${isDoubles ? " (DOUBLES!)" : ""} — STEPPING`;
      commitState(cur, { skipDeadline: true });
      setHopJob({ playerIdx: pIdx, stepsRemaining: sum, rollSum: sum, wasDoubles: isDoubles, fromLockupThird: false });
    }, 450);

    rollTimersRef.current.push(settle);
  }, [hopJob, getSharedSeatLabel, commitState, rollSyncedDie, computeDeadline]);

  // Smooth step-by-step perimeter movement (`95ms` per tile hop)
  useEffect(() => {
    if (!hopJob) return;
    if (remote?.role === "guest") return;

    if (hopJob.stepsRemaining > 0) {
      const t = setTimeout(() => {
        if (!mountedRef.current) return;
        const cur = cloneSnapshot(snapRef.current);
        const p = cur.players[hopJob.playerIdx];
        const nextPos = (p.pos + 1) % 24;
        p.pos = nextPos;
        const passedPayday = nextPos === 0 && hopJob.stepsRemaining > 1;
        if (nextPos === 0) {
          p.cash += PAYDAY_PASS_BONUS;
          if (passedPayday) {
            cur.lastCallout = `${getSharedSeatLabel(hopJob.playerIdx)} PASSED PAYDAY (+$${PAYDAY_PASS_BONUS})`;
            sfx.coin();
          } else {
            sfx.click();
          }
        } else {
          sfx.click();
        }
        snapRef.current = cur;
        setSnap(cur);
        pushState(cur);
        setHopJob((prev) => (prev ? { ...prev, stepsRemaining: prev.stepsRemaining - 1 } : null));
      }, 95);
      return () => clearTimeout(t);
    }

    // Arrival resolution after final hop
    const done = setTimeout(() => {
      if (!mountedRef.current) return;
      const resolved = resolveArrivalOnTile(
        snapRef.current,
        getSharedSeatLabel,
        drawDeckCard,
        hopJob.rollSum,
      );
      setHopJob(null);
      const arrivedTile = getBoardTiles(resolved.boardId, resolved.boardSeed)[resolved.players[hopJob.playerIdx]?.pos ?? 0];
      if (arrivedTile?.kind === "warrant" || resolved.phase === "DEBT_SETTLE") {
        commitState(resolved, { sound: "bust" });
      } else if (arrivedTile?.kind === "wire" || arrivedTile?.kind === "audit") {
        commitState(resolved, { sound: "card" });
      } else if (arrivedTile?.kind === "payday") {
        commitState(resolved, { sound: "coin" });
      } else {
        commitState(resolved, { sound: "click" });
      }
      if (!remote && resolved.phase === "DEBT_SETTLE") {
        void getOpponentComment(
          config,
          "Metro Business",
          `${getSharedSeatLabel(hopJob.playerIdx)} hit heavy rent and needs cash!`,
          "setback",
        ).then((m) => mountedRef.current && onCommentary(m));
      }
    }, 150);
    return () => clearTimeout(done);
  }, [hopJob, remote, getSharedSeatLabel, drawDeckCard, pushState, commitState, config, onCommentary]);

  // Unified Host action dispatcher (handles local Seat 1 actions, Guest intents, and Timeout fallbacks)
  const handleHostIntent = useCallback(
    (act: MetroIntent, actorIdx: number) => {
      const s = snapRef.current;
      if (s.phase === "GAME_OVER" || s.rolling || hopJob) return;

      if (act.type === "SET_SEATS") {
        reinitPreMatch(act.seatCount, s.preset, s.boardId ?? "metropolis");
        return;
      }
      if (act.type === "SET_PRESET") {
        reinitPreMatch(s.seatCount, act.preset, s.boardId ?? "metropolis");
        return;
      }
      if (act.type === "SET_BOARD") {
        reinitPreMatch(s.seatCount, s.preset, act.boardId);
        return;
      }

      const actor = s.players[actorIdx];
      if (!actor || actor.bankrupt) return;

      if (act.type === "AUCTION_BID" || act.type === "AUCTION_PASS") {
        if (s.phase !== "AUCTION" || s.auction?.turnIdx !== actorIdx) return;
        const next = applyAuctionAction(
          s,
          actorIdx,
          act.type === "AUCTION_BID" ? { type: "BID", amount: act.amount } : { type: "PASS" },
          getSharedSeatLabel,
        );
        commitState(next, { sound: next.phase !== "AUCTION" && next.logs[0]?.includes("BOUGHT") ? "coin" : "click" });
        return;
      }

      if (act.type === "RESPOND_TRADE") {
        if (s.phase !== "TRADE_RESPONSE" || s.trade?.toIdx !== actorIdx) return;
        const next = applyTradeResponse(s, actorIdx, act.accept, getSharedSeatLabel);
        commitState(next, { sound: act.accept ? "coin" : "click" });
        return;
      }

      // All remaining actions belong strictly to current turn holder
      if (actorIdx !== s.turnIdx) return;

      if (act.type === "ROLL") {
        if (s.phase === "ROLL_OR_BAIL" || (s.phase === "MANAGE" && s.rolledDoublesThisTurn && !actor.inLockup)) {
          if (s.phase === "MANAGE") {
            const resetPhase = cloneSnapshot(s);
            resetPhase.phase = "ROLL_OR_BAIL";
            snapRef.current = resetPhase;
          }
          executeHostRoll();
        }
        return;
      }

      if (act.type === "PAY_BAIL" && s.phase === "ROLL_OR_BAIL" && actor.inLockup) {
        if (actor.cash < BAIL_FEE) return;
        const next = cloneSnapshot(s);
        next.hasStarted = true;
        next.players[actorIdx].cash -= BAIL_FEE;
        next.players[actorIdx].inLockup = false;
        next.players[actorIdx].jailTurns = 0;
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} PAID $50 BAIL — ROLL NOW`;
        next.logs = [`${getSharedSeatLabel(actorIdx)} PAID $50 BAIL`, ...next.logs].slice(0, 6);
        commitState(next, { sound: "coin" });
        return;
      }

      if (act.type === "USE_BAIL_PASS" && s.phase === "ROLL_OR_BAIL" && actor.inLockup && actor.bailPasses > 0) {
        const next = cloneSnapshot(s);
        next.hasStarted = true;
        next.players[actorIdx].bailPasses -= 1;
        next.players[actorIdx].inLockup = false;
        next.players[actorIdx].jailTurns = 0;
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} USED BAIL PASS — ROLL NOW`;
        next.logs = [`${getSharedSeatLabel(actorIdx)} USED FREE BAIL PASS`, ...next.logs].slice(0, 6);
        commitState(next, { sound: "card" });
        return;
      }

      if (act.type === "BUY_DEED" && s.phase === "BUY_OR_AUCTION") {
        const tiles = getBoardTiles(s.boardId, s.boardSeed);
        const meta = METRO_BOARD_META[s.boardId ?? "metropolis"];
        const tile = tiles[actor.pos];
        if (!isOwnableTile(tile) || s.owners[actor.pos] !== -1 || actor.cash < tile.price) return;
        const next = cloneSnapshot(s);
        next.players[actorIdx].cash -= tile.price;
        next.owners[tile.idx] = actorIdx;
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} BOUGHT ${tile.short} ($${tile.price})`;
        next.logs = [`${getSharedSeatLabel(actorIdx)} BOUGHT ${tile.name} FOR $${tile.price}`, ...next.logs].slice(0, 6);
        const completed = tile.district && ownsFullDistrict(next, actorIdx, tile.district);
        if (completed) {
          next.lastCallout = `${getSharedSeatLabel(actorIdx)} COMPLETED ${meta.districtLabels[tile.district!]} PAIR!`;
        }
        commitState(finishPostAction(next), { sound: completed ? "build" : "coin" });
        return;
      }

      if (act.type === "START_AUCTION" && s.phase === "BUY_OR_AUCTION") {
        const next = startTileAuction(s, actor.pos, getSharedSeatLabel);
        commitState(next, { sound: "click" });
        return;
      }

      const canManagePhase = s.phase === "MANAGE" || s.phase === "ROLL_OR_BAIL";

      if (act.type === "BUILD_HOUSE" && canManagePhase) {
        const built = applyBuildHouse(s, actorIdx, act.tileIdx, getSharedSeatLabel);
        if (!built) return;
        if (built.builtTower) emitAsciiFx("win");
        commitState(built.snapshot, { sound: "build" });
        return;
      }

      if (act.type === "BUILD_PAIR" && canManagePhase) {
        const nextTileIdx = pickNextEvenBuildTile(s, actorIdx, act.district);
        if (nextTileIdx === null) return;
        const built = applyBuildHouse(s, actorIdx, nextTileIdx, getSharedSeatLabel);
        if (!built) return;
        if (built.builtTower) emitAsciiFx("win");
        commitState(built.snapshot, { sound: "build" });
        return;
      }

      if (act.type === "SELL_HOUSE" && (canManagePhase || s.phase === "DEBT_SETTLE")) {
        const sold = applySellHouse(s, actorIdx, act.tileIdx, getSharedSeatLabel);
        if (!sold) return;
        commitState(sold, { sound: "coin" });
        return;
      }

      if (act.type === "MORTGAGE" && (canManagePhase || s.phase === "DEBT_SETTLE")) {
        if (!canMortgageTile(s, actorIdx, act.tileIdx).ok) return;
        const next = cloneSnapshot(s);
        const tile = getBoardTiles(next.boardId, next.boardSeed)[act.tileIdx];
        next.mortgaged[act.tileIdx] = 1;
        next.players[actorIdx].cash += tile.mortgage;
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} MORTGAGED ${tile.short} (+$${tile.mortgage})`;
        next.logs = [`${getSharedSeatLabel(actorIdx)} MORTGAGED ${tile.name} (+$${tile.mortgage})`, ...next.logs].slice(0, 24);
        commitState(next, { sound: "coin" });
        return;
      }

      if (act.type === "UNMORTGAGE" && canManagePhase) {
        if (!canUnmortgageTile(s, actorIdx, act.tileIdx).ok) return;
        const next = cloneSnapshot(s);
        const tile = getBoardTiles(next.boardId, next.boardSeed)[act.tileIdx];
        const cost = getUnmortgageCost(tile);
        next.mortgaged[act.tileIdx] = 0;
        next.players[actorIdx].cash -= cost;
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} REDEEMED ${tile.short} (-$${cost})`;
        next.logs = [`${getSharedSeatLabel(actorIdx)} UNMORTGAGED ${tile.name} (-$${cost})`, ...next.logs].slice(0, 24);
        commitState(next, { sound: "click" });
        return;
      }

      if (act.type === "PAY_DEBT" && s.phase === "DEBT_SETTLE") {
        const { snapshot: settled, continueRollMove } = settleOrBankrupt(s, actorIdx, false, getSharedSeatLabel);
        if (settled === s) return;
        setConfirmBankrupt(false);
        if (continueRollMove) {
          settled.phase = "MOVING";
          commitState(settled, { skipDeadline: true, sound: "coin" });
          setHopJob({ playerIdx: actorIdx, stepsRemaining: continueRollMove, rollSum: continueRollMove, wasDoubles: false, fromLockupThird: true });
          return;
        }
        commitState(settled, { sound: "coin" });
        return;
      }

      if (act.type === "AUTO_LIQUIDATE" && s.phase === "DEBT_SETTLE") {
        const { snapshot: settled, continueRollMove } = applyAutoLiquidate(s, actorIdx, getSharedSeatLabel);
        if (settled === s) return;
        setConfirmBankrupt(false);
        if (continueRollMove) {
          settled.phase = "MOVING";
          commitState(settled, { skipDeadline: true, sound: "coin" });
          setHopJob({ playerIdx: actorIdx, stepsRemaining: continueRollMove, rollSum: continueRollMove, wasDoubles: false, fromLockupThird: true });
          return;
        }
        commitState(settled, { sound: "coin" });
        return;
      }

      if (act.type === "DECLARE_BANKRUPTCY" && s.phase === "DEBT_SETTLE") {
        setConfirmBankrupt(false);
        const { snapshot: settled } = settleOrBankrupt(s, actorIdx, true, getSharedSeatLabel);
        commitState(settled, { sound: "bust" });
        return;
      }

      if (act.type === "PROPOSE_TRADE" && canManagePhase && !s.tradeUsedThisTurn) {
        const o = act.offer;
        const target = s.players[o.toIdx];
        if (!target || target.bankrupt || o.toIdx === actorIdx) return;
        if (o.offerCash < 0 || o.askCash < 0 || actor.cash < o.offerCash || target.cash < o.askCash) return;
        if (
          o.offerCash === 0 &&
          o.askCash === 0 &&
          o.offerDeeds.length === 0 &&
          o.askDeeds.length === 0
        ) {
          return;
        }
        const deedsOk =
          o.offerDeeds.every((id) => canTradeTile(s, actorIdx, id)) &&
          o.askDeeds.every((id) => canTradeTile(s, o.toIdx, id));
        if (!deedsOk) return;

        const offer: MetroTradeOffer = { ...o, fromIdx: actorIdx };
        const next = cloneSnapshot(s);
        next.tradeUsedThisTurn = true;
        next.trade = offer;
        next.phase = "TRADE_RESPONSE";
        next.lastCallout = `${getSharedSeatLabel(actorIdx)} OFFERED TRADE TO ${getSharedSeatLabel(o.toIdx)}`;
        commitState(next, { sound: "click" });
        return;
      }

      if (act.type === "END_TURN" && s.phase === "MANAGE") {
        commitState(advanceTurn(s, computeDeadline("ROLL_OR_BAIL")), { sound: "click" });
      }
    },
    [hopJob, reinitPreMatch, getSharedSeatLabel, commitState, executeHostRoll, computeDeadline],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      handleHostIntent(act, fromSeat - 1);
    };
  }, [handleHostIntent]);

  const dispatchAction = useCallback(
    (act: MetroIntent) => {
      if (remote?.role === "guest") {
        sendIntent(act);
        return;
      }
      handleHostIntent(act, localIdx);
    },
    [remote, sendIntent, handleHostIntent, localIdx],
  );

  // Bot Automation (Offline Luna/Ollama or Disconnected Online Guest Seats)
  const activeActorIdx =
    snap.phase === "AUCTION" && snap.auction
      ? snap.auction.turnIdx
      : snap.phase === "TRADE_RESPONSE" && snap.trade
        ? snap.trade.toIdx
        : snap.turnIdx;

  const isBotActor = snap.phase !== "GAME_OVER" && !snap.rolling && !hopJob && isBotSeat(activeActorIdx);

  useEffect(() => {
    if (remote?.role === "guest" || !isBotActor) return;
    const delay = isSeatOfflineFallback(activeActorIdx)
      ? 1100
      : humanThinkMs(config.difficulty, snap.phase === "AUCTION" ? "quick" : "normal");
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = snapRef.current;
      if (cur.phase === "ROLL_OR_BAIL") {
        const bot = cur.players[activeActorIdx];
        // Use free bail pass first; pay cash bail on turns 0-1 early game only if cash is abundant
        if (bot?.inLockup && bot.bailPasses > 0) {
          handleHostIntent({ type: "USE_BAIL_PASS" }, activeActorIdx);
        } else if (
          bot?.inLockup &&
          bot.jailTurns === 0 &&
          cur.owners.filter((o) => o === -1).length >= 6 &&
          bot.cash >= BAIL_FEE + 180
        ) {
          handleHostIntent({ type: "PAY_BAIL" }, activeActorIdx);
        } else {
          handleHostIntent({ type: "ROLL" }, activeActorIdx);
        }
        return;
      }
      if (cur.phase === "BUY_OR_AUCTION") {
        const pos = cur.players[activeActorIdx].pos;
        const want = computeBotBuyDecision(cur, activeActorIdx, pos, config.difficulty);
        handleHostIntent({ type: want ? "BUY_DEED" : "START_AUCTION" }, activeActorIdx);
        return;
      }
      if (cur.phase === "AUCTION") {
        const decision = computeBotAuctionBid(cur, activeActorIdx, config.difficulty);
        handleHostIntent(
          decision.type === "BID"
            ? { type: "AUCTION_BID", amount: decision.amount }
            : { type: "AUCTION_PASS" },
          activeActorIdx,
        );
        return;
      }
      if (cur.phase === "TRADE_RESPONSE" && cur.trade) {
        const accept = evaluateBotTradeOffer(cur, cur.trade, config.difficulty);
        handleHostIntent({ type: "RESPOND_TRADE", accept }, activeActorIdx);
        return;
      }
      if (cur.phase === "DEBT_SETTLE" && cur.debt) {
        const bot = cur.players[activeActorIdx];
        if (bot.cash >= cur.debt.amount) {
          handleHostIntent({ type: "PAY_DEBT" }, activeActorIdx);
        } else if (computeMaxLiquidation(cur, activeActorIdx) < cur.debt.amount) {
          handleHostIntent({ type: "DECLARE_BANKRUPTCY" }, activeActorIdx);
        } else {
          const liq = pickBotLiquidationAction(cur, activeActorIdx);
          if (liq) handleHostIntent({ type: liq.kind, tileIdx: liq.tileIdx }, activeActorIdx);
          else handleHostIntent({ type: "DECLARE_BANKRUPTCY" }, activeActorIdx);
        }
        return;
      }
      if (cur.phase === "MANAGE") {
        const buildMove = pickBotManageAction(cur, activeActorIdx, config.difficulty);
        if (buildMove) {
          handleHostIntent({ type: buildMove.kind, tileIdx: buildMove.tileIdx }, activeActorIdx);
          return;
        }
        if (cur.rolledDoublesThisTurn && !cur.players[activeActorIdx].inLockup) {
          handleHostIntent({ type: "ROLL" }, activeActorIdx);
        } else {
          handleHostIntent({ type: "END_TURN" }, activeActorIdx);
        }
      }
    }, delay);

    return () => clearTimeout(t);
  }, [remote, isBotActor, activeActorIdx, isSeatOfflineFallback, snap.phase, snap.turnIdx, snap.players, snap.auction, snap.houses, snap.mortgaged, config.difficulty, handleHostIntent]);

  // Online Anti-Stall Guard (Host auto-resolves only in remote P2P rooms if a connected peer goes AFK)
  useEffect(() => {
    if (!remote || remote.role !== "host" || !snap.phaseDeadlineAt || snap.phase === "GAME_OVER") return;
    if (snap.rolling || hopJob || isBotActor) return;
    const msLeft = Math.max(250, snap.phaseDeadlineAt - Date.now());
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = snapRef.current;
      if (cur.rolling || hopJob || cur.phase === "GAME_OVER") return;
      if (cur.phase === "AUCTION" && cur.auction) {
        handleHostIntent({ type: "AUCTION_PASS" }, cur.auction.turnIdx);
      } else if (cur.phase === "TRADE_RESPONSE" && cur.trade) {
        handleHostIntent({ type: "RESPOND_TRADE", accept: false }, cur.trade.toIdx);
      } else if (cur.phase === "ROLL_OR_BAIL") {
        handleHostIntent({ type: "ROLL" }, cur.turnIdx);
      } else if (cur.phase === "BUY_OR_AUCTION") {
        handleHostIntent({ type: "START_AUCTION" }, cur.turnIdx);
      } else if (cur.phase === "DEBT_SETTLE") {
        if (cur.debt && cur.players[cur.turnIdx].cash >= cur.debt.amount) {
          handleHostIntent({ type: "PAY_DEBT" }, cur.turnIdx);
        } else if (cur.debt && computeMaxLiquidation(cur, cur.turnIdx) >= cur.debt.amount) {
          handleHostIntent({ type: "AUTO_LIQUIDATE" }, cur.turnIdx);
        } else {
          handleHostIntent({ type: "DECLARE_BANKRUPTCY" }, cur.turnIdx);
        }
      } else if (cur.phase === "MANAGE") {
        handleHostIntent({ type: "END_TURN" }, cur.turnIdx);
      }
    }, msLeft);
    return () => clearTimeout(t);
  }, [remote, snap.phaseDeadlineAt, snap.phase, snap.rolling, snap.turnIdx, hopJob, isBotActor, handleHostIntent]);

  // Permission check: in local Pass & Play ("friend"), current human player on seat works; online/bots lock to localIdx
  const canControlActor = useCallback(
    (targetIdx: number): boolean => {
      if (snap.phase === "GAME_OVER" || snap.rolling || hopJob !== null) return false;
      if (isBotSeat(targetIdx)) return false;
      if (!remote) {
        return config.opponent === "friend" ? true : targetIdx === 0;
      }
      return remote.status === "connected" && localSeat <= snap.seatCount && targetIdx === localIdx;
    },
    [snap.phase, snap.rolling, snap.seatCount, hopJob, isBotSeat, remote, config.opponent, localSeat, localIdx],
  );

  // Keyboard shortcut: Space rolls or rolls doubles or closes Turn
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        if (
          (snap.phase === "ROLL_OR_BAIL" ||
            (snap.phase === "MANAGE" && snap.rolledDoublesThisTurn && !snap.players[snap.turnIdx]?.inLockup)) &&
          canControlActor(snap.turnIdx)
        ) {
          const act: MetroIntent = { type: "ROLL" };
          if (!remote && config.opponent === "friend") handleHostIntent(act, snap.turnIdx);
          else dispatchAction(act);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [snap.phase, snap.rolledDoublesThisTurn, snap.players, snap.turnIdx, canControlActor, remote, config.opponent, handleHostIntent, dispatchAction]);

  // Trigger context dispatch cleanly even in Pass & Play where local clicks act for active seat
  const fireForActor = useCallback(
    (actorIdx: number, act: MetroIntent) => {
      if (!canControlActor(actorIdx)) return;
      if (!remote && config.opponent === "friend") {
        handleHostIntent(act, actorIdx);
      } else {
        dispatchAction(act);
      }
    },
    [canControlActor, remote, config.opponent, handleHostIntent, dispatchAction],
  );

  // Derived UI Helpers
  const playersByTile = useMemo(() => {
    const m = new Map<number, number[]>();
    snap.players.forEach((p, idx) => {
      if (p.bankrupt) return;
      m.set(p.pos, [...(m.get(p.pos) ?? []), idx]);
    });
    return m;
  }, [snap.players]);

  const viewingSeatIdx = !remote && config.opponent === "friend" ? snap.turnIdx : localIdx;
  const activeSeatMeta = METRO_SEAT_META[activeActorIdx % 4];
  const activePlayer = snap.players[snap.turnIdx];
  const bankSupply = getBankSupply(snap);
  const secondsLeft = snap.phaseDeadlineAt ? Math.max(0, Math.ceil((snap.phaseDeadlineAt - nowMs) / 1000)) : null;

  const validTradeTargets = snap.players
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => !p.bankrupt && i !== snap.turnIdx);
  const resolvedTradeTarget = validTradeTargets.some((t) => t.i === tradeTargetIdx)
    ? tradeTargetIdx
    : (validTradeTargets[0]?.i ?? 0);

  const boardId: MetroBoardId = snap.boardId ?? "metropolis";
  const boardMeta = METRO_BOARD_META[boardId];
  const boardTiles = useMemo(
    () => getBoardTiles(boardId, snap.boardSeed),
    [boardId, snap.boardSeed],
  );

  const canManageNow = snap.phase === "MANAGE" || snap.phase === "ROLL_OR_BAIL";
  const inspectedTile = inspectedTileIdx !== null ? boardTiles[inspectedTileIdx] : null;
  const canInspectManage =
    inspectedTile &&
    snap.owners[inspectedTile.idx] === snap.turnIdx &&
    (canManageNow || snap.phase === "DEBT_SETTLE") &&
    canControlActor(snap.turnIdx);

  const buyTile = snap.phase === "BUY_OR_AUCTION" && activePlayer ? boardTiles[activePlayer.pos] : null;
  const buySibling = buyTile ? getDistrictSibling(buyTile.idx, boardTiles) : null;
  const buyCompletesPair = buySibling !== null && snap.owners[buySibling] === snap.turnIdx;
  const buyBlocksRival = buySibling !== null && snap.owners[buySibling] >= 0 && snap.owners[buySibling] !== snap.turnIdx;
  const canBuyAct = canControlActor(snap.turnIdx);

  const auctionState = snap.phase === "AUCTION" ? snap.auction : null;
  const auctionTile = auctionState ? boardTiles[auctionState.tileIdx] : null;
  const auctionMinNext = auctionState ? (auctionState.highIdx === null ? auctionState.minBid : auctionState.highBid + 5) : 0;
  const auctionBidder = auctionState ? snap.players[auctionState.turnIdx] : null;
  const canBidNow = auctionState ? canControlActor(auctionState.turnIdx) : false;

  const debtState = snap.phase === "DEBT_SETTLE" ? snap.debt : null;
  const debtorPlayer = debtState ? snap.players[debtState.debtorIdx] : null;
  const canSettleDebt = debtState ? canControlActor(debtState.debtorIdx) : false;
  const debtLiquidOk = Boolean(debtState && debtorPlayer && debtorPlayer.cash >= debtState.amount);
  const debtMaxPossible = debtState ? computeMaxLiquidation(snap, debtState.debtorIdx) : 0;

  const tradeState = snap.phase === "TRADE_RESPONSE" ? snap.trade : null;
  const canRespondTrade = tradeState ? canControlActor(tradeState.toIdx) : false;

  const quickBuildIdx =
    canManageNow && activePlayer
      ? boardTiles.findIndex((t) => t.kind === "street" && canBuildHouse(snap, snap.turnIdx, t.idx).ok)
      : -1;

  const inspectedBuildCheck =
    inspectedTile && inspectedTile.kind === "street"
      ? canBuildHouse(snap, snap.turnIdx, inspectedTile.idx)
      : null;
  const inspectedMortgageCheck = inspectedTile
    ? canMortgageTile(snap, snap.turnIdx, inspectedTile.idx)
    : null;
  const inspectedSellOk = inspectedTile ? canSellHouse(snap, snap.turnIdx, inspectedTile.idx).ok : false;
  const inspectedRedeemOk = inspectedTile ? canUnmortgageTile(snap, snap.turnIdx, inspectedTile.idx).ok : false;

  const ownedMonopolies = useMemo(() => {
    if (!activePlayer) return [];
    return DISTRICTS_ORDER.filter((dist) => ownsFullDistrict(snap, snap.turnIdx, dist));
  }, [snap, activePlayer]);

  return (
    <div className="flex flex-col xl:flex-row items-center xl:items-start justify-center gap-3.5 sm:gap-5 w-full">
      {/* ================================================================= */}
      {/* LEFT / TOP: MAP SELECTOR + 7x7 BOARD WITH ARCHITECTURAL PLAZA     */}
      {/* ================================================================= */}
      <div className="w-full max-w-[368px] sm:max-w-[520px] xl:max-w-[556px] flex flex-col gap-1.5 shrink-0">
        {(!remote || remote.role === "host") && !snap.hasStarted && !snap.rolling && !hopJob && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 border border-[#2a241b] bg-[#0a0907]/95 text-[9px] sm:text-[10px]">
            <span className="text-[#8f897c] font-bold tracking-wider">CITY BOARD:</span>
            <div className="flex flex-wrap items-center gap-1">
              {BOARD_IDS.map((id) => {
                const m = METRO_BOARD_META[id];
                const active = boardId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => fireForActor(snap.turnIdx, { type: "SET_BOARD", boardId: id })}
                    title={m.tagline}
                    className={`px-2 py-0.5 border font-bold uppercase cursor-pointer transition-colors ${
                      active
                        ? "bg-white/10 text-[#f5f5f5]"
                        : "border-[#26231d] text-[#858075] hover:text-[#ededed]"
                    }`}
                    style={active ? { borderColor: m.accent, color: m.accent } : undefined}
                  >
                    {id === "shuffled" && active ? "↻ REMIX" : m.short}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div
          className="border-2 bg-[#070605]/95 p-1 sm:p-2 shadow-[0_20px_54px_rgba(0,0,0,0.82)]"
          style={{ borderColor: `${boardMeta.accent}44` }}
        >
          <div
            className="relative grid gap-[2px] sm:gap-[3px] aspect-square"
            style={{
              gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
              gridTemplateRows: "repeat(7, minmax(0, 1fr))",
            }}
          >
            {/* 24 Architectural Perimeter Tiles */}
            {boardTiles.map((tile) => {
              const ownerIdx = snap.owners[tile.idx];
              const isMortgaged = snap.mortgaged[tile.idx] === 1;
              const houseCount = snap.houses[tile.idx] ?? 0;
              const ownerMeta = ownerIdx >= 0 ? METRO_SEAT_META[ownerIdx % 4] : null;
              const riders = playersByTile.get(tile.idx) ?? [];
              const activeStanding = riders.includes(snap.turnIdx) && snap.phase !== "GAME_OVER";
              const isInspected = inspectedTileIdx === tile.idx;
              const liveRent = ownerIdx >= 0 && !isMortgaged ? calculateTileRentText(snap, tile, boardTiles) : null;

              const isCorner =
                tile.idx === 0 || tile.idx === 6 || tile.idx === 12 || tile.idx === 18;
              const isPairOwned =
                tile.kind === "street" &&
                tile.district &&
                ownerIdx >= 0 &&
                ownsFullDistrict(snap, ownerIdx, tile.district);
              const badge = getTileBadgeMeta(tile);

              return (
                <button
                  key={tile.idx}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setInspectedTileIdx((prev) => (prev === tile.idx ? null : tile.idx));
                  }}
                  style={{
                    gridRowStart: tile.row + 1,
                    gridColumnStart: tile.col + 1,
                    borderColor: isInspected
                      ? "#f5c451"
                      : activeStanding
                        ? activeSeatMeta.hex
                        : ownerMeta
                          ? `${ownerMeta.hex}99`
                          : "#24211c",
                    backgroundColor: isCorner
                      ? "#12100c"
                      : ownerMeta
                        ? `${ownerMeta.hex}0b`
                        : "#0c0b09",
                  }}
                  className={`relative border flex flex-col justify-between p-[2px] sm:p-1 text-left overflow-hidden cursor-pointer transition-all hover:brightness-125 ${
                    isMortgaged ? "opacity-50" : ""
                  } ${activeStanding ? "ring-1 ring-[#f5c451]/70 z-10" : ""}`}
                  title={`${tile.name}${tile.price ? ` · $${tile.price}` : ""}`}
                >
                  {/* Top District Header Ribbon / Geometric Houses & Towers / Special Header */}
                  {tile.kind === "street" ? (
                    <div
                      className="w-full h-[10px] sm:h-[13px] flex items-center justify-between px-[3px] shrink-0 shadow-[inset_0_-1px_0_rgba(0,0,0,0.5)]"
                      style={{ backgroundColor: tile.colorHex }}
                    >
                      <div className="flex items-center gap-[2px]">
                        {houseCount === 4 ? (
                          <span className="inline-flex items-center gap-0.5 px-1 py-[1px] bg-[#070707] text-[#f5c451] text-[6px] sm:text-[7.5px] font-black leading-none">
                            <MetroTileIcon kind="tower" className="w-2 h-2 sm:w-2.5 sm:h-2.5" />
                            <span>TWR</span>
                          </span>
                        ) : (
                          Array.from({ length: houseCount }).map((_, hIdx) => (
                            <span
                              key={hIdx}
                              className="w-[5px] h-[5px] sm:w-[7px] sm:h-[7px] bg-[#4ade80] border border-[#070707]"
                              title={`House #${hIdx + 1}`}
                            />
                          ))
                        )}
                      </div>
                      <div className="flex items-center gap-[2px]">
                        {isPairOwned && houseCount === 0 && (
                          <span className="text-[6px] sm:text-[7px] font-black text-[#070707] leading-none">
                            2x
                          </span>
                        )}
                        {ownerMeta && (
                          <span
                            className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full border border-[#070707]"
                            style={{ backgroundColor: ownerMeta.hex }}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[6.5px] sm:text-[8.5px] leading-none font-bold px-[1px] shrink-0">
                      <span style={{ color: tile.colorHex }} className="inline-flex items-center gap-0.5 truncate">
                        {badge.icon && <MetroTileIcon kind={badge.icon} className="w-2.5 h-2.5 sm:w-3 sm:h-3" />}
                        {badge.shortLabel && (
                          <span className="hidden sm:inline">{badge.shortLabel}</span>
                        )}
                      </span>
                      {ownerMeta && (
                        <span
                          className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0"
                          style={{ backgroundColor: ownerMeta.hex }}
                        />
                      )}
                    </div>
                  )}

                  {/* Center Property / Landmark Title & Economy Figure */}
                  <div className="flex flex-col items-center justify-center leading-tight px-[1px] my-auto">
                    <span className="text-[7.5px] sm:text-[9.5px] font-bold tracking-tight text-[#f0ede6] truncate max-w-full">
                      {tile.short}
                    </span>
                    {tile.price > 0 ? (
                      <span
                        className="text-[6.5px] sm:text-[8.5px] font-bold tabular-nums"
                        style={{ color: isMortgaged ? "#ef4444" : ownerMeta ? ownerMeta.hex : "#9e9688" }}
                      >
                        {isMortgaged ? "MORT" : liveRent ?? `$${tile.price}`}
                      </span>
                    ) : tile.taxAmount ? (
                      <span className="text-[6.5px] sm:text-[8.5px] font-bold text-[#f87171] tabular-nums">
                        -${tile.taxAmount}
                      </span>
                    ) : tile.idx === 0 ? (
                      <span className="text-[6.5px] sm:text-[8px] font-bold text-[#f5c451]">+$150</span>
                    ) : tile.idx === 6 ? (
                      <span className="text-[5.5px] sm:text-[7px] text-[#94a3b8]">
                        {riders.some((r) => snap.players[r]?.inLockup) ? "LOCKED · $50" : "VISIT · $50"}
                      </span>
                    ) : null}
                  </div>

                  {/* Dedicated Non-Overlapping Token Dock along Bottom Strip */}
                  <div className="min-h-[11px] sm:min-h-[16px] w-full flex items-center justify-center shrink-0">
                    {riders.length > 0 && (
                      <div className="flex items-center justify-center gap-[1px] sm:gap-[1.5px] pointer-events-none z-20">
                        {riders.map((rIdx) => {
                          const rm = METRO_SEAT_META[rIdx % 4];
                          const isHopping = hopJob !== null && hopJob.playerIdx === rIdx;
                          const inJail = tile.idx === 6 && snap.players[rIdx]?.inLockup;
                          const compact = riders.length > 2;
                          return (
                            <span
                              key={`tok-${rIdx}`}
                              className={`rounded-full border border-[#070707] flex items-center justify-center font-black shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
                                compact
                                  ? "w-[9px] h-[9px] sm:w-3.5 sm:h-3.5 text-[5.5px] sm:text-[8px]"
                                  : riders.length === 2
                                    ? "w-3 h-3 sm:w-4 sm:h-4 text-[7px] sm:text-[9px]"
                                    : "w-3.5 h-3.5 sm:w-[20px] sm:h-[20px] text-[8px] sm:text-[11px]"
                              } ${rIdx === localIdx ? "ring-1 sm:ring-2 ring-white" : ""} ${
                                isHopping ? "animate-token-hop" : ""
                              } ${inJail ? "opacity-80 ring-1 ring-[#ef4444]" : ""}`}
                              style={{ backgroundColor: rm.hex, color: "#070707" }}
                            >
                              {rm.emblem}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}

            {/* =============================================================== */}
            {/* CENTER 5x5 ARCHITECTURAL PLAZA (Deed Certificate / Cards / Dice)*/}
            {/* =============================================================== */}
            <div
              style={{
                gridColumn: "2 / 7",
                gridRow: "2 / 7",
                backgroundImage:
                  "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.03), transparent 72%), linear-gradient(rgba(255,255,255,0.018) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.018) 1px, transparent 1px)",
                backgroundSize: "100% 100%, 24px 24px, 24px 24px",
              }}
              className="border border-[#2a241b] bg-[#090807] p-2 sm:p-3.5 flex flex-col justify-between relative overflow-hidden"
            >
              {/* Top City Crest, Turn & Bank Counter */}
              <div className="flex items-center justify-between gap-1 border-b border-[#1f1c17] pb-1.5 text-[8.5px] sm:text-[11px] tabular-nums">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: activeSeatMeta.hex }}
                  />
                  <span className="font-bold truncate" style={{ color: activeSeatMeta.hex }}>
                    {snap.phase === "AUCTION"
                      ? `BID: ${getSeatLabel(activeActorIdx)}`
                      : snap.phase === "TRADE_RESPONSE"
                        ? `DEAL: ${getSeatLabel(activeActorIdx)}`
                        : getSeatLabel(snap.turnIdx)}
                  </span>
                  <span
                    className="hidden sm:inline px-1.5 py-[1px] text-[8px] border font-bold"
                    style={{ borderColor: `${boardMeta.accent}55`, color: boardMeta.accent }}
                  >
                    {boardMeta.short}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 text-[#9c9587]">
                  <span className="hidden sm:inline-flex items-center gap-1.5 text-[9px] text-[#7a7468]">
                    <span className="inline-flex items-center gap-0.5">
                      <MetroTileIcon kind="house" className="w-2.5 h-2.5 text-[#4ade80]" />
                      {bankSupply.housesLeft}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <MetroTileIcon kind="tower" className="w-2.5 h-2.5 text-[#f5c451]" />
                      {bankSupply.towersLeft}
                    </span>
                  </span>
                  <span>{snap.maxRounds ? `R${snap.round}/${snap.maxRounds}` : `R${snap.round}`}</span>
                  {secondsLeft !== null && (
                    <span
                      className={`px-1 border ${
                        secondsLeft <= 5 ? "border-[#ef4444] text-[#ef4444] animate-urgency-pulse" : "border-[#2a241b]"
                      }`}
                    >
                      {secondsLeft}s
                    </span>
                  )}
                </div>
              </div>

              {/* Inspected Title Deed Certificate Overlay */}
              {inspectedTile ? (
                <div className="flex-1 flex flex-col justify-between py-1.5 gap-1.5">
                  <div
                    className="border-t-4 border-x border-b border-[#2c271d] bg-[#070706] p-2 space-y-1.5"
                    style={{ borderTopColor: inspectedTile.colorHex }}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <div className="text-[11px] sm:text-xs font-black text-[#f5f3ee] truncate">
                          {inspectedTile.name}
                        </div>
                        <div className="text-[8px] sm:text-[9px] text-[#918a7c]">
                          {inspectedTile.district
                            ? `${boardMeta.districtLabels[inspectedTile.district]} DISTRICT`
                            : inspectedTile.kind.toUpperCase()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectedTileIdx(null)}
                        className="px-1.5 py-0.5 text-[9px] border border-[#2c2822] text-[#9c9587] hover:text-[#ededed] cursor-pointer shrink-0"
                      >
                        ✕
                      </button>
                    </div>

                    {isOwnableTile(inspectedTile) ? (
                      <div className="text-[8.5px] sm:text-[10.5px] space-y-1.5 text-[#c7c0b0] tabular-nums">
                        <div className="flex justify-between border-b border-[#1c1914] pb-1">
                          <span>
                            OWNER:{" "}
                            <strong
                              style={{
                                color:
                                  snap.owners[inspectedTile.idx] >= 0
                                    ? METRO_SEAT_META[snap.owners[inspectedTile.idx] % 4].hex
                                    : "#9c9587",
                              }}
                            >
                              {snap.owners[inspectedTile.idx] >= 0
                                ? getSeatLabel(snap.owners[inspectedTile.idx])
                                : `BANK $${inspectedTile.price}`}
                            </strong>
                          </span>
                          <span>MORT ${inspectedTile.mortgage}</span>
                        </div>
                        {inspectedTile.kind === "street" ? (
                          (() => {
                            const hCur = snap.houses[inspectedTile.idx] ?? 0;
                            const oCur = snap.owners[inspectedTile.idx];
                            const isMono =
                              oCur >= 0 &&
                              inspectedTile.district &&
                              ownsFullDistrict(snap, oCur, inspectedTile.district);
                            const activeTier =
                              oCur < 0 || snap.mortgaged[inspectedTile.idx] === 1
                                ? -1
                                : hCur > 0
                                  ? Math.min(5, hCur + 1)
                                  : isMono
                                    ? 1
                                    : 0;
                            const tierNames = ["BASE", "PAIR ×2", "1 H", "2 H", "3 H", "TOWER"];
                            return (
                              <div className="grid grid-cols-3 gap-1 text-[8px] sm:text-[9.5px]">
                                {tierNames.map((lbl, tIdx) => (
                                  <div
                                    key={lbl}
                                    className={`px-1 py-0.5 border flex justify-between ${
                                      activeTier === tIdx
                                        ? "border-[#f5c451] bg-[#f5c451]/15 text-[#fef08a] font-bold"
                                        : "border-[#1c1a16] bg-[#0a0908] text-[#9b9384]"
                                    }`}
                                  >
                                    <span>{lbl}</span>
                                    <span>${inspectedTile.rents[tIdx]}</span>
                                  </div>
                                ))}
                              </div>
                            );
                          })()
                        ) : inspectedTile.kind === "transit" ? (
                          <div className="border border-[#1d1b17] bg-[#0a0908] p-1.5 text-center">
                            1 HUB: <strong className="text-[#ededed]">$35</strong> · BOTH HUBS:{" "}
                            <strong className="text-[#f5c451]">$90</strong>
                          </div>
                        ) : (
                          <div className="border border-[#1d1b17] bg-[#0a0908] p-1.5 text-center">
                            1 UTIL: <strong className="text-[#ededed]">4× DICE</strong> · BOTH:{" "}
                            <strong className="text-[#f5c451]">10× DICE</strong>
                          </div>
                        )}
                        {canInspectManage && (
                          <div className="space-y-1 pt-0.5">
                            <div className="flex flex-wrap gap-1">
                              {inspectedTile.kind === "street" && inspectedBuildCheck && (
                                <button
                                  type="button"
                                  disabled={!inspectedBuildCheck.ok}
                                  title={inspectedBuildCheck.reason || "Build House or Tower"}
                                  onClick={() =>
                                    fireForActor(snap.turnIdx, { type: "BUILD_HOUSE", tileIdx: inspectedTile.idx })
                                  }
                                  className="px-2 py-1 text-[9px] font-bold border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/10 disabled:opacity-35 cursor-pointer"
                                >
                                  +BUILD (${inspectedTile.buildCost})
                                </button>
                              )}
                              {inspectedSellOk && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    fireForActor(snap.turnIdx, { type: "SELL_HOUSE", tileIdx: inspectedTile.idx })
                                  }
                                  className="px-2 py-1 text-[9px] font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/10 cursor-pointer"
                                >
                                  -SELL (+${Math.floor(inspectedTile.buildCost / 2)})
                                </button>
                              )}
                              {snap.mortgaged[inspectedTile.idx] === 0 && inspectedMortgageCheck && (
                                <button
                                  type="button"
                                  disabled={!inspectedMortgageCheck.ok}
                                  title={inspectedMortgageCheck.reason || "Mortgage deed"}
                                  onClick={() =>
                                    fireForActor(snap.turnIdx, { type: "MORTGAGE", tileIdx: inspectedTile.idx })
                                  }
                                  className="px-2 py-1 text-[9px] font-bold border border-[#fb7185] text-[#fb7185] hover:bg-[#fb7185]/10 disabled:opacity-35 cursor-pointer"
                                >
                                  MORT (+${inspectedTile.mortgage})
                                </button>
                              )}
                              {snap.mortgaged[inspectedTile.idx] === 1 && (
                                <button
                                  type="button"
                                  disabled={!inspectedRedeemOk}
                                  onClick={() =>
                                    fireForActor(snap.turnIdx, { type: "UNMORTGAGE", tileIdx: inspectedTile.idx })
                                  }
                                  className="px-2 py-1 text-[9px] font-bold border border-[#38bdf8] text-[#38bdf8] disabled:opacity-40 cursor-pointer"
                                >
                                  REDEEM (-${getUnmortgageCost(inspectedTile)})
                                </button>
                              )}
                            </div>
                            {inspectedBuildCheck && !inspectedBuildCheck.ok && (
                              <div className="text-[8px] text-[#9c9587]">
                                BUILD STATUS: {inspectedBuildCheck.reason}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[10px] sm:text-xs text-[#a69f90] py-2 leading-snug">
                        {inspectedTile.idx === 0 && "Pass Start for +$150. Land directly for +$200."}
                        {inspectedTile.idx === 6 && "Visiting only unless arrested. Bail via Doubles, Pass, or $50."}
                        {inspectedTile.idx === 12 && "Safe harbor plaza. Collect zero fees & plan next move."}
                        {inspectedTile.idx === 18 && "Direct warrant — sends active player straight to Lockup."}
                        {inspectedTile.kind === "wire" && `Draw a ${boardMeta.wireLabel} syndicate card.`}
                        {inspectedTile.kind === "audit" && `Draw a ${boardMeta.auditLabel} treasury card.`}
                        {inspectedTile.kind === "tax" && `Mandatory treasury levy (-$${inspectedTile.taxAmount}).`}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setInspectedTileIdx(null)}
                    className="w-full py-1 text-[9px] sm:text-[10px] font-bold border border-[#322d24] text-[#ededed] hover:bg-white/5 cursor-pointer"
                  >
                    RETURN TO EXCHANGE FLOOR
                  </button>
                </div>
              ) : (
                /* Active Phase Console View */
                <div className="flex-1 flex flex-col justify-between py-1.5 gap-1.5 min-h-0">
                  {/* Callout Banner */}
                  <div
                    key={calloutKey}
                    className="text-center text-[9px] sm:text-[11px] font-bold text-[#f5c451] truncate animate-float-callout"
                  >
                    {snap.lastCallout}
                  </div>

                  {/* Phase-Specific Center Card */}
                  {buyTile && activePlayer ? (
                    <div className="flex-1 flex flex-col justify-between border border-[#2b261d] bg-[#070706] p-2">
                      <div className="border-t-4 pt-1.5 flex items-start justify-between gap-1" style={{ borderColor: buyTile.colorHex }}>
                        <div>
                          <div className="text-[10px] sm:text-xs font-bold text-[#ededed]">{buyTile.name}</div>
                          <div className="text-[8px] sm:text-[10px] text-[#8f897c]">
                            {buyTile.district ? `${boardMeta.districtLabels[buyTile.district]} DISTRICT` : buyTile.kind.toUpperCase()}
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="text-xs sm:text-sm font-black text-[#f5c451]">${buyTile.price}</div>
                          <div className="text-[8px] sm:text-[10px] text-[#8f897c]">RENT ${buyTile.rents[0]}</div>
                        </div>
                      </div>
                      {(buyCompletesPair || buyBlocksRival) && (
                        <div className="text-[8px] sm:text-[10px] font-bold px-1.5 py-0.5 border border-[#f5c451]/40 text-[#f5c451] bg-[#f5c451]/10 text-center flex items-center justify-center gap-1">
                          {buyCompletesPair ? (
                            <>
                              <UiIcon kind="star-filled" className="w-2.5 h-2.5" />
                              <span>COMPLETES MONOPOLY PAIR (2× RENT + BUILDS)</span>
                            </>
                          ) : (
                            <span>BLOCKS RIVAL MONOPOLY</span>
                          )}
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={!canBuyAct || activePlayer.cash < buyTile.price}
                          onClick={() => fireForActor(snap.turnIdx, { type: "BUY_DEED" })}
                          className="py-1.5 sm:py-2 text-[10px] sm:text-xs font-bold border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/12 disabled:opacity-35 cursor-pointer"
                        >
                          BUY ${buyTile.price}
                        </button>
                        <button
                          type="button"
                          disabled={!canBuyAct}
                          onClick={() => fireForActor(snap.turnIdx, { type: "START_AUCTION" })}
                          className="py-1.5 sm:py-2 text-[10px] sm:text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/12 disabled:opacity-35 cursor-pointer"
                        >
                          AUCTION
                        </button>
                      </div>
                    </div>
                  ) : auctionState && auctionTile ? (
                    <div className="flex-1 flex flex-col justify-between border border-[#f5c451]/45 bg-[#090806] p-2">
                      <div className="flex items-center justify-between text-[9px] sm:text-[11px]">
                        <span className="font-bold text-[#f5c451]">AUCTION: {auctionTile.name}</span>
                        <span className="text-[#8f897c]">VAL ${auctionTile.price}</span>
                      </div>
                      <div className="text-center py-1 tabular-nums">
                        <div className="text-sm sm:text-base font-black text-[#ededed]">
                          {auctionState.highIdx !== null ? `$${auctionState.highBid}` : `OPEN $${auctionState.minBid}`}
                        </div>
                        <div className="text-[8px] sm:text-[10px] text-[#9c9587]">
                          {auctionState.highIdx !== null ? `LEADING: ${getSeatLabel(auctionState.highIdx)}` : "NO BIDS YET"}
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-center gap-1">
                        {[auctionMinNext, auctionMinNext + 20, auctionMinNext + 45].map((amt, i) => (
                          <button
                            key={amt}
                            type="button"
                            disabled={!canBidNow || !auctionBidder || auctionBidder.cash < amt}
                            onClick={() => fireForActor(auctionState.turnIdx, { type: "AUCTION_BID", amount: amt })}
                            className="px-2 py-1 text-[9px] sm:text-[11px] font-bold border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/12 disabled:opacity-30 cursor-pointer"
                          >
                            {i === 0 ? `BID $${amt}` : `+$${amt - (auctionState.highIdx === null ? auctionState.minBid : auctionState.highBid)}`}
                          </button>
                        ))}
                        <button
                          type="button"
                          disabled={!canBidNow}
                          onClick={() => fireForActor(auctionState.turnIdx, { type: "AUCTION_PASS" })}
                          className="px-2 py-1 text-[9px] sm:text-[11px] font-bold border border-[#fb7185] text-[#fb7185] hover:bg-[#fb7185]/12 disabled:opacity-30 cursor-pointer"
                        >
                          PASS
                        </button>
                      </div>
                    </div>
                  ) : debtState && debtorPlayer ? (
                    <div className="flex-1 flex flex-col justify-between border border-[#ef4444]/60 bg-[#120707] p-2">
                      <div className="text-[9px] sm:text-[11px] font-bold text-[#f87171]">
                        DEBT DUE: ${debtState.amount} ({debtState.reason})
                      </div>
                      <div className="text-[9px] sm:text-[10px] text-[#d4d4d4] tabular-nums">
                        CASH: ${debtorPlayer.cash} · MAX LIQUID: ${debtMaxPossible}
                        {!debtLiquidOk && debtMaxPossible >= debtState.amount && (
                          <div className="text-[#f5c451] mt-0.5">Liquid assets cover debt — Auto-Liquidate or sell below.</div>
                        )}
                        {debtMaxPossible < debtState.amount && (
                          <div className="text-[#f87171] mt-0.5 font-bold">INSOLVENT — TOTAL ASSETS BELOW DEBT DUE</div>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {debtLiquidOk ? (
                          <button
                            type="button"
                            disabled={!canSettleDebt}
                            onClick={() => fireForActor(debtState.debtorIdx, { type: "PAY_DEBT" })}
                            className="flex-1 py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#34d399] text-[#34d399] disabled:opacity-30 cursor-pointer"
                          >
                            PAY ${debtState.amount}
                          </button>
                        ) : debtMaxPossible >= debtState.amount ? (
                          <button
                            type="button"
                            disabled={!canSettleDebt}
                            onClick={() => fireForActor(debtState.debtorIdx, { type: "AUTO_LIQUIDATE" })}
                            className="flex-1 py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#f5c451] bg-[#f5c451]/15 text-[#f5c451] hover:bg-[#f5c451]/25 disabled:opacity-30 cursor-pointer"
                          >
                            AUTO-LIQUIDATE &amp; PAY (${debtState.amount})
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={!canSettleDebt || debtLiquidOk}
                          onClick={() => {
                            if (debtMaxPossible >= debtState.amount && !confirmBankrupt) {
                              setConfirmBankrupt(true);
                              return;
                            }
                            fireForActor(debtState.debtorIdx, { type: "DECLARE_BANKRUPTCY" });
                          }}
                          className="flex-1 py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#ef4444] text-[#ef4444] hover:bg-[#ef4444]/15 disabled:opacity-30 cursor-pointer"
                        >
                          {confirmBankrupt ? "CONFIRM BANKRUPT?" : debtMaxPossible < debtState.amount ? "INSOLVENT · BANKRUPT" : "BANKRUPT"}
                        </button>
                      </div>
                    </div>
                  ) : tradeState ? (
                    <div className="flex-1 flex flex-col justify-between border border-[#38bdf8]/50 bg-[#070b0f] p-2">
                      <div className="text-[9px] sm:text-[11px] font-bold text-[#38bdf8]">
                        TRADE PROPOSAL · FROM {getSeatLabel(tradeState.fromIdx)}
                      </div>
                      <div className="text-[8px] sm:text-[10px] text-[#e5e5e5] space-y-0.5">
                        <div>
                          GIVES: {tradeState.offerCash > 0 ? `$${tradeState.offerCash}` : ""}{" "}
                          {tradeState.offerDeeds.map((i) => boardTiles[i].short).join(", ") || (tradeState.offerCash ? "" : "$0")}
                        </div>
                        <div>
                          WANTS: {tradeState.askCash > 0 ? `$${tradeState.askCash}` : ""}{" "}
                          {tradeState.askDeeds.map((i) => boardTiles[i].short).join(", ") || (tradeState.askCash ? "" : "$0")}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          disabled={!canRespondTrade}
                          onClick={() => fireForActor(tradeState.toIdx, { type: "RESPOND_TRADE", accept: true })}
                          className="py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#34d399] text-[#34d399] disabled:opacity-30 cursor-pointer"
                        >
                          ACCEPT
                        </button>
                        <button
                          type="button"
                          disabled={!canRespondTrade}
                          onClick={() => fireForActor(tradeState.toIdx, { type: "RESPOND_TRADE", accept: false })}
                          className="py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#fb7185] text-[#fb7185] disabled:opacity-30 cursor-pointer"
                        >
                          DECLINE
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Center Exchange Felt: Flanking Deck Cards + Dice Tray + Event Card */
                    <div className="flex-1 flex flex-col items-center justify-center gap-2">
                      <div className="w-full flex items-center justify-center gap-1.5 sm:gap-3.5">
                        {/* Left Wire Deck Stack */}
                        <div className="flex flex-col items-center justify-center w-10 h-12 sm:w-14 sm:h-16 border border-[#fbbf24]/35 bg-[#120e07] shadow-[2px_2px_0_#2a2212] text-center p-1">
                          <MetroTileIcon kind="wire" className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#fbbf24]" />
                          <span className="text-[6px] sm:text-[7px] font-bold text-[#e5c158] leading-tight mt-0.5 truncate max-w-full">
                            {boardMeta.wireLabel}
                          </span>
                        </div>

                        {/* Recessed Dice Felt Pad */}
                        <div className="flex items-center justify-center gap-2 sm:gap-3 border border-[#2b241a] bg-[#0e0c09]/95 px-2.5 py-1.5 sm:px-4 sm:py-2.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.7)]">
                          <MiniPipDie
                            value={snap.rolling ? spinDice[0] : (snap.dice?.[0] ?? spinDice[0])}
                            rolling={snap.rolling}
                            settled={!snap.rolling && snap.dice !== null}
                            accentHex={activeSeatMeta.hex}
                          />
                          <MiniPipDie
                            value={snap.rolling ? spinDice[1] : (snap.dice?.[1] ?? spinDice[1])}
                            rolling={snap.rolling}
                            settled={!snap.rolling && snap.dice !== null}
                            accentHex={activeSeatMeta.hex}
                          />
                        </div>

                        {/* Right Audit Deck Stack */}
                        <div className="flex flex-col items-center justify-center w-10 h-12 sm:w-14 sm:h-16 border border-[#38bdf8]/35 bg-[#070f15] shadow-[2px_2px_0_#132634] text-center p-1">
                          <MetroTileIcon kind="audit" className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#38bdf8]" />
                          <span className="text-[6px] sm:text-[7px] font-bold text-[#7dd3fc] leading-tight mt-0.5 truncate max-w-full">
                            {boardMeta.auditLabel}
                          </span>
                        </div>
                      </div>

                      {snap.lastCard && (
                        <div className="w-full border-l-2 border border-[#2c271d] bg-[#0e0c09] px-2 py-1 text-center animate-card-draw" style={{ borderLeftColor: snap.lastCard.deck === "wire" ? "#fbbf24" : "#38bdf8" }}>
                          <div className="text-[8px] sm:text-[9px] font-bold text-[#f5c451] flex items-center justify-center gap-1">
                            <MetroTileIcon kind={snap.lastCard.deck === "wire" ? "wire" : "audit"} className="w-2.5 h-2.5" />
                            <span>{snap.lastCard.deck === "wire" ? boardMeta.wireLabel : boardMeta.auditLabel}: {snap.lastCard.title}</span>
                          </div>
                          <div className="text-[8px] sm:text-[10px] text-[#b7b0a2] leading-tight">
                            {snap.lastCard.text}
                          </div>
                        </div>
                      )}

                      {!snap.lastCard && snap.phase !== "GAME_OVER" && activePlayer && (
                        <div className="text-[8px] sm:text-[10px] text-[#9b9384] text-center leading-tight">
                          {activePlayer.inLockup
                            ? `LOCKUP (${activePlayer.jailTurns}/3 TURNS)`
                            : snap.dice
                              ? `ROLLED ${snap.dice[0]} + ${snap.dice[1]} = ${snap.dice[0] + snap.dice[1]}${snap.rolledDoublesThisTurn ? " · DOUBLES!" : ""}`
                              : `${boardMeta.label} · TAP ANY TILE TO INSPECT`}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Bottom Action Strip for ROLL / LOCKUP / MANAGE */}
                  {snap.phase === "ROLL_OR_BAIL" && activePlayer && (
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      {activePlayer.inLockup && (
                        <>
                          <button
                            type="button"
                            disabled={!canControlActor(snap.turnIdx) || activePlayer.cash < BAIL_FEE}
                            onClick={() => fireForActor(snap.turnIdx, { type: "PAY_BAIL" })}
                            className="px-2.5 py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#f5c451] text-[#f5c451] disabled:opacity-30 cursor-pointer"
                          >
                            BAIL ${BAIL_FEE}
                          </button>
                          {activePlayer.bailPasses > 0 && (
                            <button
                              type="button"
                              disabled={!canControlActor(snap.turnIdx)}
                              onClick={() => fireForActor(snap.turnIdx, { type: "USE_BAIL_PASS" })}
                              className="px-2.5 py-1.5 text-[9px] sm:text-[11px] font-bold border border-[#34d399] text-[#34d399] disabled:opacity-30 cursor-pointer"
                            >
                              USE PASS
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        disabled={!canControlActor(snap.turnIdx)}
                        onClick={() => fireForActor(snap.turnIdx, { type: "ROLL" })}
                        className="flex-1 min-w-[120px] py-1.5 sm:py-2 text-[10px] sm:text-xs font-bold border hover:bg-white/10 disabled:opacity-35 cursor-pointer"
                        style={{ borderColor: activeSeatMeta.hex, color: activeSeatMeta.hex }}
                      >
                        {snap.rolling
                          ? "ROLLING..."
                          : activePlayer.inLockup
                            ? "ROLL DOUBLES"
                            : "ROLL DICE (SPACE)"}
                      </button>
                    </div>
                  )}

                  {snap.phase === "ROLL_OR_BAIL" && activePlayer && quickBuildIdx !== -1 && canControlActor(snap.turnIdx) && (
                    <button
                      type="button"
                      onClick={() =>
                        fireForActor(snap.turnIdx, { type: "BUILD_HOUSE", tileIdx: quickBuildIdx })
                      }
                      className="w-full py-1 text-[9px] sm:text-[10px] font-bold border border-[#34d399]/70 text-[#34d399] bg-[#34d399]/10 hover:bg-[#34d399]/15 cursor-pointer flex items-center justify-center gap-1"
                    >
                      <MetroTileIcon kind="house" className="w-2.5 h-2.5" />
                      <span>PRE-ROLL BUILD ON {boardTiles[quickBuildIdx].short} (-${boardTiles[quickBuildIdx].buildCost})</span>
                    </button>
                  )}

                  {snap.phase === "MANAGE" && activePlayer && (
                    <div className="flex flex-col gap-1">
                      {quickBuildIdx !== -1 && canControlActor(snap.turnIdx) && (
                        <button
                          type="button"
                          onClick={() =>
                            fireForActor(snap.turnIdx, { type: "BUILD_HOUSE", tileIdx: quickBuildIdx })
                          }
                          className="w-full py-1 text-[9px] sm:text-[10px] font-bold border border-[#f5c451]/70 text-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451]/15 cursor-pointer flex items-center justify-center gap-1"
                        >
                          <MetroTileIcon kind="house" className="w-2.5 h-2.5" />
                          <span>BUILD ON {boardTiles[quickBuildIdx].short} (-${boardTiles[quickBuildIdx].buildCost})</span>
                        </button>
                      )}
                      <div className="flex items-center justify-center gap-1.5">
                        {snap.rolledDoublesThisTurn && !activePlayer.inLockup ? (
                          <button
                            type="button"
                            disabled={!canControlActor(snap.turnIdx)}
                            onClick={() => fireForActor(snap.turnIdx, { type: "ROLL" })}
                            className="flex-1 py-1.5 sm:py-2 text-[10px] sm:text-xs font-bold border border-[#f5c451] text-[#f5c451] hover:bg-[#f5c451]/10 disabled:opacity-35 cursor-pointer"
                          >
                            ROLL DOUBLES AGAIN
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canControlActor(snap.turnIdx)}
                            onClick={() => fireForActor(snap.turnIdx, { type: "END_TURN" })}
                            className="flex-1 py-1.5 sm:py-2 text-[10px] sm:text-xs font-bold border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/10 disabled:opacity-35 cursor-pointer"
                          >
                            END TURN
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* RIGHT / BOTTOM: STANDINGS, BANK SUPPLY, PORTFOLIO, TRADE & LOG    */}
      {/* ================================================================= */}
      <div className="w-full max-w-[368px] sm:max-w-[520px] xl:max-w-[380px] border border-[#2a241b] bg-[#090807]/95 p-3 sm:p-4 flex flex-col gap-3">
        {/* Pre-Match Seat Count & Preset Switcher */}
        {(!remote || remote.role === "host") && !snap.hasStarted && !snap.rolling && !hopJob && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#1d1a15] text-[10px]">
            <div className="flex items-center gap-1">
              <span className="text-[#858585]">SEATS:</span>
              {([2, 3, 4] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => fireForActor(snap.turnIdx, { type: "SET_SEATS", seatCount: n })}
                  className={`px-2 py-0.5 border cursor-pointer ${
                    snap.seatCount === n
                      ? "border-[#f5c451] text-[#f5c451] font-bold bg-[#f5c451]/10"
                      : "border-[#2a2a2a] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {n}P
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {(["blitz", "classic"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => fireForActor(snap.turnIdx, { type: "SET_PRESET", preset: p })}
                  className={`px-2 py-0.5 border cursor-pointer uppercase ${
                    snap.preset === p
                      ? "border-[#34d399] text-[#34d399] font-bold bg-[#34d399]/10"
                      : "border-[#2a2a2a] text-[#858585] hover:text-[#ededed]"
                  }`}
                >
                  {p === "blitz" ? "BLITZ 20R" : "CLASSIC"}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Bank Supply Ticker */}
        <div className="flex items-center justify-between text-[9px] sm:text-[10px] text-[#8f897c] tabular-nums">
          <span>
            BANK SUPPLY: <strong className="text-[#ededed]">{bankSupply.housesLeft}/{BANK_HOUSE_CAP} HOUSES</strong> ·{" "}
            <strong className="text-[#f5c451]">{bankSupply.towersLeft}/{BANK_TOWER_CAP} TOWERS</strong>
          </span>
          <span>{snap.preset === "blitz" ? `R${snap.round}/20` : "CLASSIC"}</span>
        </div>

        {/* 4-Seat Asset Cards */}
        <div className="grid grid-cols-2 gap-1.5 tabular-nums">
          {snap.players.map((p, idx) => {
            const meta = METRO_SEAT_META[idx % 4];
            const isActive = snap.turnIdx === idx && snap.phase !== "GAME_OVER";
            const nw = playerNetWorth(snap, idx);
            const deedsCount = snap.owners.filter((o) => o === idx).length;
            return (
              <div
                key={p.seat}
                className={`border p-2 flex flex-col gap-0.5 ${p.bankrupt ? "opacity-40" : ""}`}
                style={{
                  borderColor: isActive ? meta.hex : "#221f1a",
                  backgroundColor: isActive ? `${meta.hex}12` : "#070706",
                }}
              >
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="truncate" style={{ color: meta.hex }}>
                    {isActive ? "▸ " : `${meta.emblem} `}
                    {getSeatLabel(idx)}
                  </span>
                  <span className="text-[9px] text-[#9c9587] flex items-center gap-1">
                    {p.bailPasses > 0 && (
                      <span className="px-1 border border-[#34d399]/50 text-[#34d399]">BP×{p.bailPasses}</span>
                    )}
                    <span>{p.bankrupt ? "OUT" : p.inLockup ? "LOCK" : `${deedsCount}D`}</span>
                  </span>
                </div>
                <div className="flex items-baseline justify-between">
                  <span className="text-xs sm:text-sm font-black text-[#ededed]">
                    ${p.cash}
                  </span>
                  <span className="text-[9px] text-[#8f897c]">NW ${nw}</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Drawer Navigation Tabs */}
        <div className="grid grid-cols-3 gap-1 text-[10px] font-bold">
          {(["portfolio", "trade", "log"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                sfx.click();
                setActiveTab(tab);
              }}
              className={`py-1.5 border uppercase cursor-pointer ${
                activeTab === tab
                  ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/10"
                  : "border-[#23201b] text-[#8f897c] hover:text-[#ededed]"
              }`}
            >
              {tab === "portfolio" ? "DEEDS & BUILD" : tab === "trade" ? "TRADE" : "LEDGER"}
            </button>
          ))}
        </div>

        {/* Tab Panel Content */}
        {activeTab === "portfolio" && (
          <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1 text-[10px]">
            {/* One-Tap Build Console for Active Player's Completed Pairs */}
            {ownedMonopolies.length > 0 && (
              <div className="border border-[#f5c451]/45 bg-[#120e07] p-2 space-y-1.5">
                <div className="flex items-center justify-between text-[9px] font-bold text-[#f5c451]">
                  <span className="inline-flex items-center gap-1">
                    <MetroTileIcon kind="house" className="w-2.5 h-2.5" />
                    <span>YOUR BUILDABLE EMPIRES ({getSeatLabel(snap.turnIdx)})</span>
                  </span>
                  <span className="text-[#9c9587]">{canManageNow ? "READY TO BUILD" : "WAIT"}</span>
                </div>
                {ownedMonopolies.map((dist) => {
                  const pair = getDistrictTiles(dist, boardTiles);
                  const tA = boardTiles[pair[0]];
                  const tB = boardTiles[pair[1]];
                  const nextIdx = pickNextEvenBuildTile(snap, snap.turnIdx, dist);
                  const nextTile = nextIdx !== null ? boardTiles[nextIdx] : tA;
                  const nextCheck = canBuildHouse(snap, snap.turnIdx, nextTile.idx);
                  const curH = (snap.houses[tA.idx] ?? 0) + (snap.houses[tB.idx] ?? 0);
                  return (
                    <div
                      key={`emp-${dist}`}
                      className="flex items-center justify-between gap-2 border border-[#2a2214] bg-[#090806] px-2 py-1"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 font-bold text-[#ededed]">
                          <span className="w-2 h-2 shrink-0" style={{ backgroundColor: tA.colorHex }} />
                          <span className="truncate">{boardMeta.districtLabels[dist]}</span>
                          <span className="text-[9px] text-[#4ade80]">({curH}/8)</span>
                        </div>
                        <div className="text-[8.5px] text-[#9c9587]">
                          {tA.short} [{snap.houses[tA.idx] === 4 ? "TWR" : `${snap.houses[tA.idx] ?? 0}H`}] · {tB.short} [{snap.houses[tB.idx] === 4 ? "TWR" : `${snap.houses[tB.idx] ?? 0}H`}]
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!canManageNow || !canControlActor(snap.turnIdx) || nextIdx === null}
                        title={nextCheck.reason || "Build next even upgrade on this pair"}
                        onClick={() => fireForActor(snap.turnIdx, { type: "BUILD_PAIR", district: dist })}
                        className="px-2 py-1 border border-[#34d399] text-[#34d399] hover:bg-[#34d399]/12 text-[9px] font-bold disabled:opacity-35 cursor-pointer shrink-0"
                      >
                        {nextIdx !== null ? `+BUILD (${nextTile.short} $${nextTile.buildCost})` : nextCheck.reason ?? "LOCKED"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 6 Color District Pairs Summary */}
            {DISTRICTS_ORDER.map((dist) => {
              const pair = getDistrictTiles(dist, boardTiles);
              const tA = boardTiles[pair[0]];
              const tB = boardTiles[pair[1]];
              const ownerA = snap.owners[tA.idx];
              const ownerB = snap.owners[tB.idx];
              if (ownerA === -1 && ownerB === -1) return null;

              const monopolyOwner = ownerA >= 0 && ownerA === ownerB ? ownerA : null;
              return (
                <div key={dist} className="border border-[#1f1c17] bg-[#070706] p-1.5 space-y-1">
                  <div className="flex items-center justify-between text-[9px] font-bold">
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2" style={{ backgroundColor: tA.colorHex }} />
                      <span className="text-[#d4d4d4]">{boardMeta.districtLabels[dist]}</span>
                    </span>
                    {monopolyOwner !== null && (
                      <span style={{ color: METRO_SEAT_META[monopolyOwner % 4].hex }}>
                        {getSeatLabel(monopolyOwner)} PAIR (2×)
                      </span>
                    )}
                  </div>
                  {[tA, tB].map((t) => {
                    const o = snap.owners[t.idx];
                    if (o < 0) {
                      return (
                        <div key={t.idx} className="flex justify-between text-[#666] pl-2">
                          <span>{t.name}</span>
                          <span>UNOWNED (${t.price})</span>
                        </div>
                      );
                    }
                    const oMeta = METRO_SEAT_META[o % 4];
                    const h = snap.houses[t.idx] ?? 0;
                    const mort = snap.mortgaged[t.idx] === 1;
                    const canActHere =
                      (canManageNow || snap.phase === "DEBT_SETTLE") &&
                      o === snap.turnIdx &&
                      canControlActor(snap.turnIdx);
                    const buildRes = canBuildHouse(snap, o, t.idx);
                    const sellRes = canSellHouse(snap, o, t.idx);
                    const mortRes = canMortgageTile(snap, o, t.idx);

                    return (
                      <div key={t.idx} className="flex items-center justify-between gap-1 pl-2 tabular-nums">
                        <button
                          type="button"
                          onClick={() => setInspectedTileIdx(t.idx)}
                          className="truncate text-left hover:underline cursor-pointer"
                          style={{ color: mort ? "#ef4444" : oMeta.hex }}
                        >
                          {t.short} · {getSeatLabel(o)} {mort ? "[M]" : h === 4 ? "[TWR]" : h > 0 ? `[${h}H]` : ""}
                        </button>
                        {canActHere && (
                          <div className="flex items-center gap-1 shrink-0">
                            {canManageNow && monopolyOwner === o && (
                              <button
                                type="button"
                                disabled={!buildRes.ok}
                                title={buildRes.reason || `Build upgrade for $${t.buildCost}`}
                                onClick={() => fireForActor(o, { type: "BUILD_HOUSE", tileIdx: t.idx })}
                                className="px-1.5 py-0.5 border border-[#34d399] text-[#34d399] text-[9px] disabled:opacity-30 cursor-pointer"
                              >
                                +H ${t.buildCost}
                              </button>
                            )}
                            {sellRes.ok && (
                              <button
                                type="button"
                                onClick={() => fireForActor(o, { type: "SELL_HOUSE", tileIdx: t.idx })}
                                className="px-1.5 py-0.5 border border-[#f5c451] text-[#f5c451] text-[9px] cursor-pointer"
                              >
                                -H
                              </button>
                            )}
                            {!mort && (
                              <button
                                type="button"
                                disabled={!mortRes.ok}
                                title={mortRes.reason || `Mortgage for +$${t.mortgage}`}
                                onClick={() => fireForActor(o, { type: "MORTGAGE", tileIdx: t.idx })}
                                className="px-1.5 py-0.5 border border-[#fb7185] text-[#fb7185] text-[9px] disabled:opacity-30 cursor-pointer"
                              >
                                MORT +${t.mortgage}
                              </button>
                            )}
                            {canManageNow && mort && (
                              <button
                                type="button"
                                disabled={!canUnmortgageTile(snap, o, t.idx).ok}
                                onClick={() => fireForActor(o, { type: "UNMORTGAGE", tileIdx: t.idx })}
                                className="px-1.5 py-0.5 border border-[#38bdf8] text-[#38bdf8] text-[9px] disabled:opacity-35 cursor-pointer"
                              >
                                REDEEM
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            {/* Transit Hubs & Utilities Owned */}
            {boardTiles.filter(
              (t) => (t.kind === "transit" || t.kind === "utility") && snap.owners[t.idx] >= 0,
            ).map((t) => {
              const o = snap.owners[t.idx];
              const oMeta = METRO_SEAT_META[o % 4];
              const mort = snap.mortgaged[t.idx] === 1;
              const canActHere =
                (canManageNow || snap.phase === "DEBT_SETTLE") &&
                o === snap.turnIdx &&
                canControlActor(snap.turnIdx);
              return (
                <div
                  key={t.idx}
                  className="border border-[#1f1c17] bg-[#070706] p-1.5 flex items-center justify-between gap-1 tabular-nums"
                >
                  <span style={{ color: mort ? "#ef4444" : oMeta.hex }}>
                    {t.name} · {getSeatLabel(o)} {mort ? "[M]" : ""}
                  </span>
                  {canActHere && (
                    <div className="flex gap-1">
                      {!mort && canMortgageTile(snap, o, t.idx).ok && (
                        <button
                          type="button"
                          onClick={() => fireForActor(o, { type: "MORTGAGE", tileIdx: t.idx })}
                          className="px-1.5 py-0.5 border border-[#fb7185] text-[#fb7185] text-[9px] cursor-pointer"
                        >
                          MORT +${t.mortgage}
                        </button>
                      )}
                      {canManageNow && mort && (
                        <button
                          type="button"
                          disabled={!canUnmortgageTile(snap, o, t.idx).ok}
                          onClick={() => fireForActor(o, { type: "UNMORTGAGE", tileIdx: t.idx })}
                          className="px-1.5 py-0.5 border border-[#38bdf8] text-[#38bdf8] text-[9px] disabled:opacity-35 cursor-pointer"
                        >
                          REDEEM
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {snap.owners.every((o) => o === -1) && (
              <div className="text-center text-[#787266] py-6">
                NO DEEDS ACQUIRED YET — ROLL DICE TO LAND & BUY.
              </div>
            )}
          </div>
        )}

        {activeTab === "trade" && (
          <div className="space-y-2 text-[10px]">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#8f897c]">PARTNER:</span>
              <div className="flex flex-wrap gap-1">
                {validTradeTargets.map(({ i }) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setTradeTargetIdx(i);
                      setTradeAskDeeds([]);
                    }}
                    className={`px-2 py-0.5 border cursor-pointer ${
                      resolvedTradeTarget === i
                        ? "border-[#f5c451] text-[#f5c451] font-bold"
                        : "border-[#25221d] text-[#8f897c]"
                    }`}
                  >
                    {getSeatLabel(i)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 border border-[#1f1c17] bg-[#070706] p-2">
              <div>
                <div className="font-bold text-[#34d399] mb-1">{getSeatLabel(snap.turnIdx)} OFFERS (${tradeOfferCash})</div>
                <div className="flex flex-wrap gap-1 mb-1.5">
                  <button
                    type="button"
                    onClick={() => setTradeOfferCash(0)}
                    className="px-1 border border-[#252525] text-[8px] text-[#888] hover:text-[#ededed] cursor-pointer"
                  >
                    CLR
                  </button>
                  {[-25, 25, 100, 250].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setTradeOfferCash((prev) =>
                          Math.max(0, Math.min(snap.players[snap.turnIdx]?.cash ?? 0, prev + c)),
                        )
                      }
                      className={`px-1 border border-[#252525] text-[8px] cursor-pointer ${
                        c < 0 ? "text-[#fb7185] hover:border-[#fb7185]" : "text-[#34d399] hover:border-[#34d399]"
                      }`}
                    >
                      {c > 0 ? `+${c}` : c}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {boardTiles.filter((t) => canTradeTile(snap, snap.turnIdx, t.idx)).map((t) => {
                    const selected = tradeOfferDeeds.includes(t.idx);
                    const sib = getDistrictSibling(t.idx, boardTiles);
                    const partnerPair = sib !== null && snap.owners[sib] === resolvedTradeTarget;
                    return (
                      <button
                        key={t.idx}
                        type="button"
                        onClick={() =>
                          setTradeOfferDeeds((prev) =>
                            prev.includes(t.idx) ? prev.filter((x) => x !== t.idx) : [...prev, t.idx],
                          )
                        }
                        title={`${t.name} ($${t.price})${partnerPair ? " — Completes rival's pair!" : ""}`}
                        className={`px-1.5 py-0.5 border text-[9px] cursor-pointer inline-flex items-center gap-1 ${
                          selected ? "border-[#34d399] bg-[#34d399]/15 text-[#ededed]" : "border-[#26231e] text-[#9c9587]"
                        }`}
                      >
                        <span className="w-1.5 h-1.5 shrink-0" style={{ backgroundColor: t.colorHex }} />
                        <span>{t.short}</span>
                        <span className="text-[7.5px] text-[#7a7468]">${t.price}</span>
                        {partnerPair && <span className="text-[7px] text-[#fb7185]">2x!</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="font-bold text-[#f5c451] mb-1">REQUEST (${tradeAskCash})</div>
                <div className="flex flex-wrap gap-1 mb-1.5">
                  <button
                    type="button"
                    onClick={() => setTradeAskCash(0)}
                    className="px-1 border border-[#252525] text-[8px] text-[#888] hover:text-[#ededed] cursor-pointer"
                  >
                    CLR
                  </button>
                  {[-25, 25, 100, 250].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setTradeAskCash((prev) =>
                          Math.max(0, Math.min(snap.players[resolvedTradeTarget]?.cash ?? 0, prev + c)),
                        )
                      }
                      className={`px-1 border border-[#252525] text-[8px] cursor-pointer ${
                        c < 0 ? "text-[#fb7185] hover:border-[#fb7185]" : "text-[#f5c451] hover:border-[#f5c451]"
                      }`}
                    >
                      {c > 0 ? `+${c}` : c}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1">
                  {boardTiles.filter((t) => canTradeTile(snap, resolvedTradeTarget, t.idx)).map((t) => {
                    const selected = tradeAskDeeds.includes(t.idx);
                    const sib = getDistrictSibling(t.idx, boardTiles);
                    const myPair = sib !== null && snap.owners[sib] === snap.turnIdx;
                    return (
                      <button
                        key={t.idx}
                        type="button"
                        onClick={() =>
                          setTradeAskDeeds((prev) =>
                            prev.includes(t.idx) ? prev.filter((x) => x !== t.idx) : [...prev, t.idx],
                          )
                        }
                        title={`${t.name} ($${t.price})${myPair ? " — Completes your monopoly pair!" : ""}`}
                        className={`px-1.5 py-0.5 border text-[9px] cursor-pointer inline-flex items-center gap-1 ${
                          selected ? "border-[#f5c451] bg-[#f5c451]/15 text-[#ededed]" : "border-[#26231e] text-[#9c9587]"
                        }`}
                      >
                        <span className="w-1.5 h-1.5 shrink-0" style={{ backgroundColor: t.colorHex }} />
                        <span>{t.short}</span>
                        <span className="text-[7.5px] text-[#7a7468]">${t.price}</span>
                        {myPair && <span className="text-[7px] text-[#4ade80]">2x!</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={
                !canManageNow ||
                snap.tradeUsedThisTurn ||
                !canControlActor(snap.turnIdx) ||
                (tradeOfferCash === 0 &&
                  tradeAskCash === 0 &&
                  tradeOfferDeeds.length === 0 &&
                  tradeAskDeeds.length === 0)
              }
              onClick={() => {
                fireForActor(snap.turnIdx, {
                  type: "PROPOSE_TRADE",
                  offer: {
                    toIdx: resolvedTradeTarget,
                    offerCash: tradeOfferCash,
                    offerDeeds: tradeOfferDeeds,
                    askCash: tradeAskCash,
                    askDeeds: tradeAskDeeds,
                  },
                });
                setTradeOfferDeeds([]);
                setTradeAskDeeds([]);
                setTradeOfferCash(0);
                setTradeAskCash(0);
              }}
              className="w-full py-1.5 font-bold border border-[#38bdf8] text-[#38bdf8] disabled:opacity-35 cursor-pointer"
            >
              {snap.tradeUsedThisTurn
                ? "TRADE COMPLETED THIS TURN"
                : !canManageNow
                  ? "FINISH CURRENT ROLL FIRST TO TRADE"
                  : "PROPOSE SYNDICATE DEAL"}
            </button>
          </div>
        )}

        {activeTab === "log" && (
          <div className="space-y-1 max-h-[240px] overflow-y-auto text-[10px] tabular-nums">
            {snap.logs.map((entry, idx) => (
              <div
                key={idx}
                className={`px-2 py-1 border-l-2 ${
                  idx === 0 ? "border-[#f5c451] text-[#ededed] bg-[#f5c451]/5" : "border-[#26231e] text-[#8f897c]"
                }`}
              >
                {entry}
              </div>
            ))}
          </div>
        )}

        {/* Quick Reference Legend */}
        <div className="text-[9px] text-[#7a756c] border-t border-[#1d1a15] pt-2 flex flex-wrap justify-between gap-1">
          <span>OWN 2 DEEDS = PAIR (2× + BUILDS)</span>
          <span style={{ color: METRO_SEAT_META[viewingSeatIdx % 4].hex }}>
            NW RANKING: ${playerNetWorth(snap, viewingSeatIdx)}
          </span>
        </div>
      </div>
    </div>
  );
}

function calculateTileRentText(
  snap: MetroSnapshot,
  tile: MetroTileSpec,
  tiles: readonly MetroTileSpec[],
): string | null {
  const owner = snap.owners[tile.idx];
  if (owner < 0 || snap.mortgaged[tile.idx] === 1) return null;
  if (tile.kind === "street") {
    const h = snap.houses[tile.idx] ?? 0;
    if (h > 0) return `R$${tile.rents[Math.min(5, h + 1)]}`;
    const amt = tile.district && ownsFullDistrict(snap, owner, tile.district) ? tile.rents[1] : tile.rents[0];
    return `R$${amt}`;
  }
  if (tile.kind === "transit") {
    const count = tiles.filter((t) => t.kind === "transit" && snap.owners[t.idx] === owner).length;
    return `R$${count >= 2 ? 90 : 35}`;
  }
  if (tile.kind === "utility") {
    const count = tiles.filter((t) => t.kind === "utility" && snap.owners[t.idx] === owner).length;
    return count >= 2 ? "10×" : "4×";
  }
  return null;
}
