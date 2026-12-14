"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import {
  buildClusterShareGrid,
  CLUSTER_PUZZLES,
  computeWordClustersScore,
  createWordClustersState,
  evaluateClusterSubmission,
  TIER_COLORS,
  type WordClustersSnapshot,
} from "@/lib/games/wordClustersEngine";
import { getActiveMatchSeed, getMatchRng, hashSeed, shuffleInPlace } from "@/lib/games/rng";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { copyTextWithFallback } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

type ClusterIntent =
  | { type: "SUBMIT"; words: string[] }
  | { type: "SET_PLAYERS"; count: 1 | 2 };

export function WordClustersGame({ config, remote, onMatchEnd, onStatusChange, onScoreChange }: GameComponentProps) {
  const activeSeed = getActiveMatchSeed();
  const isDailyOrDuel = Boolean(activeSeed?.startsWith("DAILY-"));
  const isHost = !remote || remote.role === "host";
  const localSeatNum = remote?.localSeat ?? 1;
  const localIdx: 0 | 1 = localSeatNum === 2 ? 1 : 0;
  const isSpectator = Boolean(remote && localSeatNum > 2);

  const [snap, setSnap] = useState<WordClustersSnapshot>(() => {
    const rng = getMatchRng("word-clusters:init");
    const pIdx = activeSeed ? hashSeed(activeSeed) % CLUSTER_PUZZLES.length : undefined;
    return createWordClustersState({
      puzzleIdx: pIdx,
      playerCount: remote ? 2 : isDailyOrDuel ? 1 : 1,
      rng,
    });
  });

  const [selected, setSelected] = useState<string[]>([]);
  const [copiedGrid, setCopiedGrid] = useState(false);

  const snapRef = useRef(snap);
  const mountedRef = useRef(true);
  const endFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: ClusterIntent, fromSeat: SeatNumber) => void>(() => {});

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    snapRef.current = snap;
  }, [snap]);

  const getSeatLabel = useCallback(
    (idx: 0 | 1): string => {
      if (remote) {
        if (idx === localIdx && !isSpectator) return "YOU";
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
      }
      if (config.opponent === "friend") return idx === 0 ? "PLAYER 1" : "PLAYER 2";
      return idx === 0 ? "YOU" : "LUNA";
    },
    [remote, localIdx, isSpectator, config.opponent],
  );

  const getSharedSeatLabel = useCallback(
    (idx: 0 | 1): string => {
      if (remote) {
        const s = remote.seats.find((x) => x.seat === idx + 1);
        return s?.connected && s.name ? s.name.slice(0, 10).toUpperCase() : `P${idx + 1}`;
      }
      return getSeatLabel(idx);
    },
    [remote, getSeatLabel],
  );

  const finishMatchCheck = useCallback(
    (next: WordClustersSnapshot) => {
      const score = next.playerCount === 1 ? computeWordClustersScore(next) : next.scores[localIdx] * 250;
      onScoreChange?.(score);
      if (next.phase === "PLAYING" || endFiredRef.current) return;
      endFiredRef.current = true;
      const won =
        next.playerCount === 1
          ? next.phase === "WON"
          : next.winnerIdx === localIdx || (!remote && config.opponent === "friend" && next.phase === "WON");
      if (won) {
        emitAsciiFx("win");
        sfx.win();
      } else {
        sfx.lose();
      }
      onMatchEnd?.({
        kind: next.winnerIdx === "DRAW" ? "draw" : won ? "win" : "lose",
        score,
        winnerSeat:
          next.winnerIdx === "DRAW" || next.winnerIdx === null
            ? "DRAW"
            : ((next.winnerIdx + 1) as SeatNumber),
      });
    },
    [localIdx, onScoreChange, remote, config.opponent, onMatchEnd],
  );

  const { pushState, sendIntent } = useRemoteGameSync<WordClustersSnapshot, ClusterIntent>({
    gameId: "word-clusters",
    remote,
    getSnapshot: () => snapRef.current,
    applySnapshot: (next) => {
      if (!mountedRef.current || next?.v !== 1) return;
      snapRef.current = next;
      setSnap(next);
      setSelected([]);
      if (next.phase === "PLAYING") endFiredRef.current = false;
      finishMatchCheck(next);
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    onStatusChange(snap.banner);
  }, [snap.banner, onStatusChange]);

  const handleHostIntent = useCallback(
    (act: ClusterIntent, fromSeat: SeatNumber) => {
      if (!isHost) return;
      const cur = snapRef.current;

      if (act.type === "SET_PLAYERS" && cur.guessHistory.length === 0 && fromSeat === 1) {
        const fresh = createWordClustersState({
          puzzleIdx: CLUSTER_PUZZLES.findIndex((p) => p.id === cur.puzzleId),
          playerCount: act.count,
          rng: getMatchRng("word-clusters:cfg"),
        });
        snapRef.current = fresh;
        setSnap(fresh);
        setSelected([]);
        endFiredRef.current = false;
        sfx.click();
        pushState(fresh);
        return;
      }

      if (act.type === "SUBMIT" && cur.phase === "PLAYING" && fromSeat - 1 === cur.turnIdx) {
        const next = evaluateClusterSubmission(cur, act.words, getSharedSeatLabel);
        if (next === cur) return;
        if (next.solvedGroups.length > cur.solvedGroups.length) sfx.levelUp();
        else sfx.error();
        snapRef.current = next;
        setSnap(next);
        setSelected([]);
        pushState(next);
        finishMatchCheck(next);
      }
    },
    [isHost, getSharedSeatLabel, pushState, finishMatchCheck],
  );

  useEffect(() => {
    guestHandlerRef.current = handleHostIntent;
  }, [handleHostIntent]);

  const isBotSeat =
    snap.playerCount === 2 &&
    snap.turnIdx === 1 &&
    ((!remote && config.opponent !== "friend") || (remote && !remote.seats.find((s) => s.seat === 2 && s.connected)));

  useEffect(() => {
    if (!isHost || !isBotSeat || snap.phase !== "PLAYING") return;
    const t = setTimeout(() => {
      if (!mountedRef.current) return;
      const cur = snapRef.current;
      if (cur.phase !== "PLAYING" || cur.turnIdx !== 1) return;
      // Pick first unsolved tier cleanly with difficulty accuracy
      const rng = getMatchRng(`clusters-ai:${cur.guessHistory.length}`);
      const acc = config.difficulty === "ruthless" ? 0.85 : config.difficulty === "tactical" ? 0.65 : 0.4;
      let words: string[];
      if (rng() < acc && cur.remainingTiles.length >= 4) {
        const targetTier = cur.remainingTiles[0].tier;
        words = cur.remainingTiles.filter((x) => x.tier === targetTier).map((x) => x.word);
      } else {
        words = shuffleInPlace([...cur.remainingTiles], rng)
          .slice(0, 4)
          .map((x) => x.word);
      }
      handleHostIntent({ type: "SUBMIT", words }, 2);
    }, 850);
    return () => clearTimeout(t);
  }, [isHost, isBotSeat, snap.phase, snap.guessHistory.length, config.difficulty, handleHostIntent]);

  const canActTurn =
    snap.phase === "PLAYING" &&
    !isSpectator &&
    !isBotSeat &&
    (!remote || snap.turnIdx === localIdx);

  const toggleWord = (word: string) => {
    if (!canActTurn) return;
    sfx.click();
    setSelected((prev) => {
      if (prev.includes(word)) return prev.filter((w) => w !== word);
      if (prev.length >= 4) return prev;
      return [...prev, word];
    });
  };

  const handleSubmit = () => {
    if (!canActTurn || selected.length !== 4) return;
    const act: ClusterIntent = { type: "SUBMIT", words: selected };
    if (remote && remote.role === "guest") sendIntent(act);
    else handleHostIntent(act, ((snap.turnIdx + 1) as SeatNumber));
  };

  const handleShuffle = () => {
    sfx.click();
    setSnap((prev) => ({
      ...prev,
      remainingTiles: shuffleInPlace([...prev.remainingTiles]),
    }));
  };

  const handleCopyShare = async () => {
    sfx.click();
    if (await copyTextWithFallback(buildClusterShareGrid(snap))) {
      setCopiedGrid(true);
      setTimeout(() => setCopiedGrid(false), 1800);
    }
  };

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[660px] mx-auto">
      {/* Header Bar */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border border-[#242a30] bg-[#080a0c]/95 text-xs">
        <div className="flex items-center gap-2">
          {!remote && !isDailyOrDuel && (
            <div className="flex border border-[#242a30]">
              {([1, 2] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  disabled={snap.guessHistory.length > 0}
                  onClick={() => handleHostIntent({ type: "SET_PLAYERS", count: cnt }, 1)}
                  className={`px-2 py-0.5 text-[10px] font-bold cursor-pointer disabled:cursor-default ${
                    snap.playerCount === cnt ? "bg-[#f5c451]/18 text-[#f5c451]" : "text-[#7a868d]"
                  }`}
                >
                  {cnt}P
                </button>
              ))}
            </div>
          )}
          <span className="font-bold text-[#e5e7eb] tracking-wider">{snap.title}</span>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
          {snap.playerCount === 2 && (
            <span className="text-[#38bdf8]">
              {getSeatLabel(0)} {snap.scores[0]}–{snap.scores[1]} {getSeatLabel(1)}
            </span>
          )}
          <span className="text-[#94a3b8]">MISTAKES LEFT:</span>
          <div className="flex gap-1">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`inline-block w-2.5 h-2.5 border ${
                  i < snap.mistakesLeft ? "bg-[#f5c451] border-[#f5c451]" : "border-[#333c44] bg-transparent"
                }`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Solved Group Banners */}
      {snap.solvedGroups.length > 0 && (
        <div className="w-full flex flex-col gap-1.5">
          {snap.solvedGroups.map((g) => {
            const style = TIER_COLORS[g.tier];
            return (
              <div
                key={g.tier}
                className="w-full border px-3 py-2 text-center animate-banner-wipe"
                style={{ borderColor: style.hex, backgroundColor: style.bg }}
              >
                <div className="text-xs font-black tracking-widest" style={{ color: style.hex }}>
                  {style.symbol} {g.theme}
                </div>
                <div className="text-[11px] font-bold text-[#f3f4f6] tracking-wider mt-0.5">
                  {g.words.join(" · ")}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 4×4 Word Grid */}
      {snap.remainingTiles.length > 0 && (
        <div className="w-full grid grid-cols-4 gap-1.5 sm:gap-2">
          {snap.remainingTiles.map((tile) => {
            const isSel = selected.includes(tile.word);
            return (
              <button
                key={tile.word}
                type="button"
                disabled={!canActTurn}
                onClick={() => toggleWord(tile.word)}
                className={`min-h-[54px] sm:min-h-[64px] px-1 py-2 border text-[10px] sm:text-xs font-extrabold tracking-wide uppercase transition-all flex items-center justify-center text-center break-words leading-tight cursor-pointer disabled:cursor-default ${
                  isSel
                    ? "border-[#f5c451] bg-[#f5c451] text-[#070707] -translate-y-0.5"
                    : "border-[#2a3138] bg-[#0d1014] text-[#ededed] hover:border-[#64748b]"
                }`}
              >
                {tile.word}
              </button>
            );
          })}
        </div>
      )}

      {/* Action Strip */}
      {snap.phase === "PLAYING" ? (
        <div className="w-full flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleShuffle}
              className="px-3 py-1.5 text-[11px] font-bold border border-[#2a3138] text-[#cbd5e1] hover:text-[#f5f5f5] cursor-pointer"
            >
              [ SHUFFLE ]
            </button>
            <button
              type="button"
              disabled={selected.length === 0}
              onClick={() => {
                sfx.click();
                setSelected([]);
              }}
              className="px-3 py-1.5 text-[11px] font-bold border border-[#2a3138] text-[#cbd5e1] disabled:opacity-40 cursor-pointer"
            >
              [ CLEAR ]
            </button>
          </div>

          <button
            type="button"
            disabled={!canActTurn || selected.length !== 4}
            onClick={handleSubmit}
            className="px-5 py-1.5 text-xs font-bold tracking-widest border border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] disabled:opacity-35 cursor-pointer"
          >
            [ SUBMIT ({selected.length}/4) ]
          </button>
        </div>
      ) : (
        <div className="w-full flex items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleCopyShare}
            className="px-4 py-2 text-xs font-bold border border-[#34d399] bg-[#34d399]/15 text-[#34d399] hover:bg-[#34d399]/25 cursor-pointer"
          >
            {copiedGrid ? "[ RESULT GRID COPIED ]" : "[ SHARE RESULT GRID ]"}
          </button>
        </div>
      )}
    </div>
  );
}
