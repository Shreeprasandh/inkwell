"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { GameComponentProps } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { pickNextWord5, WORD5_VALID_SET } from "@/lib/games/words";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

type TileState = "correct" | "present" | "absent" | "empty";

const EXTRA_OPENERS = new Set([
  "ADIEU", "CRATE", "SLATE", "STARE", "SOARE", "ROATE", "IRATE", "AROSE", "TRACE", "AUDIO",
  "ORATE", "RAISE", "LEAST", "STALE", "STEAM", "TALES", "MEANT", "TEARS", "SALET", "REAST",
]);

function evaluateGuess(guess: string, target: string): TileState[] {
  const result: TileState[] = Array(5).fill("absent");
  const remaining: Record<string, number> = {};

  for (let i = 0; i < 5; i++) {
    if (guess[i] === target[i]) {
      result[i] = "correct";
    } else {
      remaining[target[i]] = (remaining[target[i]] ?? 0) + 1;
    }
  }

  for (let i = 0; i < 5; i++) {
    if (result[i] === "correct") continue;
    const ch = guess[i];
    if ((remaining[ch] ?? 0) > 0) {
      result[i] = "present";
      remaining[ch]--;
    }
  }
  return result;
}

const KEY_ROWS = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
  ["ENTER", "Z", "X", "C", "V", "B", "N", "M", "⌫"],
];

const TILE_COLORS: Record<TileState, { bg: string; border: string; text: string }> = {
  correct: { bg: "rgba(34, 197, 94, 0.25)", border: "#22c55e", text: "#86efac" },
  present: { bg: "rgba(234, 179, 8, 0.22)", border: "#eab308", text: "#fef08a" },
  absent: { bg: "#141414", border: "#242424", text: "#707070" },
  empty: { bg: "#0a0a0a", border: "#282828", text: "#f2f2f2" },
};

export function WordCrackGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
}: GameComponentProps) {
  const [target, setTarget] = useState(() => (config.opponent === "friend" ? "" : pickNextWord5()));
  const [secretInput, setSecretInput] = useState("");
  const [curtainOpen, setCurtainOpen] = useState(false);
  const [guesses, setGuesses] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [outcome, setOutcome] = useState<"playing" | "won" | "lost">("playing");

  const isSettingSecret = config.opponent === "friend" && target.length !== 5;

  useEffect(() => {
    if (isSettingSecret) {
      onStatusChange("PLAYER 1: ENTER SECRET 5-LETTER WORD FOR P2");
    } else if (curtainOpen) {
      onStatusChange("HAND DEVICE TO PLAYER 2");
    } else if (outcome === "won") {
      onStatusChange(`CRACKED "${target}" IN ${guesses.length}/6 TRIES!`);
    } else if (outcome === "lost") {
      onStatusChange(`OUT OF TRIES — WORD WAS "${target}"`);
    } else {
      onStatusChange(`LEXICON · GUESS ${guesses.length + 1}/6 (${current.length}/5 LETTERS)`);
    }
  }, [isSettingSecret, curtainOpen, outcome, target, guesses.length, current.length, onStatusChange]);

  const keyStates = useMemo(() => {
    const map: Record<string, TileState> = {};
    const rank = { empty: 0, absent: 1, present: 2, correct: 3 };
    for (const g of guesses) {
      const states = evaluateGuess(g, target);
      for (let i = 0; i < 5; i++) {
        const ch = g[i];
        const nextSt = states[i];
        if (rank[nextSt] > rank[map[ch] ?? "empty"]) {
          map[ch] = nextSt;
        }
      }
    }
    return map;
  }, [guesses, target]);

  const submitGuess = useCallback(() => {
    if (outcome !== "playing" || isSettingSecret || curtainOpen) return;
    if (current.length !== 5) {
      setErrorMsg("ENTER 5 LETTERS FIRST");
      setShakeTick((s) => s + 1);
      sfx.error();
      return;
    }

    const strictDict = config.difficulty !== "casual" && config.opponent !== "friend";
    if (strictDict && current !== target && !WORD5_VALID_SET.has(current) && !EXTRA_OPENERS.has(current)) {
      setErrorMsg("NOT IN 5-LETTER DICTIONARY");
      setShakeTick((s) => s + 1);
      sfx.error();
      return;
    }

    setErrorMsg(null);
    sfx.clear();
    const nextGuesses = [...guesses, current];
    setGuesses(nextGuesses);
    setCurrent("");

    if (current === target) {
      const score = (7 - nextGuesses.length) * 100;
      setOutcome("won");
      emitAsciiFx("win");
      sfx.win();
      onScoreChange?.(score);
      onMatchEnd?.({ kind: "win", score });
      onCommentary(`Solved "${target}" on guess ${nextGuesses.length}!`);
    } else if (nextGuesses.length >= 6) {
      setOutcome("lost");
      emitAsciiFx("explosion");
      sfx.lose();
      onScoreChange?.(0);
      onMatchEnd?.({ kind: config.opponent === "friend" ? "win" : "lose", score: 0 });
      onCommentary(`The word was "${target}" — better luck next grid!`);
    } else {
      sfx.drop();
    }
  }, [outcome, isSettingSecret, curtainOpen, current, config.difficulty, config.opponent, target, guesses, onCommentary, onMatchEnd, onScoreChange]);

  const pressKey = useCallback(
    (k: string) => {
      if (outcome !== "playing" || isSettingSecret || curtainOpen) return;
      if (k === "ENTER") {
        submitGuess();
      } else if (k === "⌫" || k === "BACKSPACE") {
        setErrorMsg(null);
        setCurrent((c) => c.slice(0, -1));
        sfx.click();
      } else if (/^[A-Z]$/.test(k) && current.length < 5) {
        setErrorMsg(null);
        setCurrent((c) => c + k);
        sfx.click();
      }
    },
    [outcome, isSettingSecret, curtainOpen, current.length, submitGuess],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]') || isSettingSecret || curtainOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") {
        e.preventDefault();
        pressKey("ENTER");
      } else if (e.key === "Backspace") {
        e.preventDefault();
        pressKey("BACKSPACE");
      } else {
        const up = e.key.toUpperCase();
        if (/^[A-Z]$/.test(up)) pressKey(up);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSettingSecret, curtainOpen, pressKey]);

  if (isSettingSecret) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const clean = secretInput.trim().toUpperCase().replace(/[^A-Z]/g, "");
          if (clean.length !== 5) return;
          sfx.click();
          setTarget(clean);
          setSecretInput("");
          setCurtainOpen(true);
        }}
        className="flex flex-col items-center gap-4 py-8"
      >
        <p className="text-xs text-[#a3a3a3] text-center max-w-md">
          Enter any 5-letter word (A–Z) for Player 2 to crack in 6 attempts:
        </p>
        <input
          type="password"
          autoComplete="off"
          enterKeyHint="done"
          value={secretInput}
          maxLength={5}
          autoFocus
          onChange={(e) => setSecretInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
          placeholder="5 LETTERS..."
          className="bg-[#0c0c0c] border border-[#22c55e] px-4 py-2 text-center text-base tracking-[0.35em] font-bold text-[#f2f2f2] uppercase outline-none"
        />
        <button
          type="submit"
          disabled={secretInput.length !== 5}
          className="px-5 py-2 text-xs font-bold border border-[#22c55e] text-[#22c55e] disabled:opacity-35 cursor-pointer"
        >
          [ LOCK WORD &amp; CURTAIN ]
        </button>
      </form>
    );
  }

  if (curtainOpen) {
    return (
      <PrivacyCurtain
        nextPlayerLabel="PLAYER 2"
        accentColor="#22c55e"
        onReveal={() => setCurtainOpen(false)}
      />
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="text-[11px] h-4 font-bold text-[#fb7185]">{errorMsg ?? ""}</div>

      {/* 6x5 Word Grid */}
      <div className="border-2 border-[#1b3324] bg-[#060908] p-2 sm:p-3">
        <div className="grid grid-rows-6 gap-1.5">
          {Array.from({ length: 6 }).map((_, r) => {
            const committed = guesses[r];
            const isCurrentRow = r === guesses.length && outcome === "playing";
            const word = committed ?? (isCurrentRow ? current : "");
            const states: TileState[] = committed ? evaluateGuess(committed, target) : Array(5).fill("empty");

            return (
              <div
                key={isCurrentRow ? `cur-${r}-${shakeTick}` : r}
                className={`grid grid-cols-5 gap-1.5 ${isCurrentRow && errorMsg ? "animate-ascii-shake" : ""}`}
              >
                {Array.from({ length: 5 }).map((__, c) => {
                  const st = TILE_COLORS[states[c]];
                  const ch = word[c] ?? "";
                  return (
                    <div
                      key={committed ? `locked-${r}-${c}` : `live-${r}-${c}-${ch}`}
                      className={`w-11 h-11 sm:w-13 sm:h-13 border-2 flex items-center justify-center text-lg sm:text-xl font-bold transition-colors ${
                        committed
                          ? "animate-row-flip"
                          : isCurrentRow && ch
                            ? "animate-tile-pop"
                            : ""
                      }`}
                      style={{
                        backgroundColor: st.bg,
                        borderColor: isCurrentRow && ch ? "#86efac" : st.border,
                        color: st.text,
                        animationDelay: committed ? `${c * 75}ms` : undefined,
                      }}
                    >
                      {ch}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* On-screen QWERTY Keyboard */}
      <div className="flex flex-col items-center gap-1.5 w-full max-w-md px-0.5">
        {KEY_ROWS.map((row, ri) => (
          <div key={ri} className="flex justify-center gap-0.5 sm:gap-1 w-full">
            {row.map((k) => {
              const state = keyStates[k] ?? "empty";
              const st = TILE_COLORS[state];
              const wide = k === "ENTER" || k === "⌫";
              return (
                <button
                  key={k}
                  type="button"
                  disabled={outcome !== "playing"}
                  onClick={() => pressKey(k)}
                  className={`${
                    wide ? "px-2 sm:px-3 text-[10px] sm:text-xs" : "w-[26px] sm:w-9 text-xs sm:text-sm"
                  } h-9 sm:h-10 border font-bold flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-50`}
                  style={{
                    backgroundColor: st.bg,
                    borderColor: st.border,
                    color: st.text,
                  }}
                >
                  {k}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
