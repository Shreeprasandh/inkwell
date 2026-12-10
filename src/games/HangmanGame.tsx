"use client";

import { useCallback, useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { askOllama } from "@/lib/ai/ollamaClient";
import { pickNextHangmanWord } from "@/lib/games/words";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

const STAGES = [
  "  +---+\n  |   |\n      |\n      |\n      |\n=========",
  "  +---+\n  |   |\n  O   |\n      |\n      |\n=========",
  "  +---+\n  |   |\n  O   |\n  |   |\n      |\n=========",
  "  +---+\n  |   |\n  O   |\n /|   |\n      |\n=========",
  "  +---+\n  |   |\n  O   |\n /|\\  |\n      |\n=========",
  "  +---+\n  |   |\n  O   |\n /|\\  |\n /    |\n=========",
  "  +---+\n  |   |\n  O   |\n /|\\  |\n / \\  |\n=========",
];

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

export function HangmanGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
}) {
  const [entry, setEntry] = useState<{ word: string; hint: string }>(() => pickNextHangmanWord());
  const [guessed, setGuessed] = useState<string[]>([]);
  const [loadingOllama, setLoadingOllama] = useState(config.opponent === "ollama");
  const [shakeTick, setShakeTick] = useState(0);

  // Pass & Play
  const [customWord, setCustomWord] = useState("");
  const [customHint, setCustomHint] = useState("");
  const [locked, setLocked] = useState(config.opponent !== "friend");
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");

  useEffect(() => {
    if (config.opponent !== "ollama") return;
    let active = true;
    askOllama(
      config.ollamaModel || "llama3.2:3b",
      "Pick ONE single English noun (6 to 10 letters, A-Z only) and a 3-word clue. Format exactly: WORD|THREE WORD CLUE",
      "Give me a word puzzle.",
    ).then((res) => {
      if (!active) return;
      setLoadingOllama(false);
      if (res && res.includes("|")) {
        const [wRaw, hRaw] = res.split("|");
        const cleanW = wRaw.trim().toUpperCase().replace(/[^A-Z]/g, "");
        if (cleanW.length >= 4 && cleanW.length <= 12) {
          setEntry({ word: cleanW, hint: hRaw.trim() });
          setGuessed([]);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [config.opponent, config.ollamaModel]);

  const wrong = guessed.filter((ch) => !entry.word.includes(ch));
  const mistakes = wrong.length;
  const solved = entry.word.split("").every((ch) => guessed.includes(ch));
  const lost = mistakes >= 6;

  useEffect(() => {
    if (!locked) {
      onStatusChange("PLAYER 1: ENTER SECRET WORD FOR PLAYER 2");
    } else if (solved) {
      onStatusChange(`WORD SOLVED! (${entry.word})`);
    } else if (lost) {
      onStatusChange(`OUT OF LIVES — WORD WAS ${entry.word}`);
    } else {
      onStatusChange(`HANGMAN — ${6 - mistakes} LIVES LEFT`);
    }
  }, [locked, solved, lost, mistakes, entry.word, onStatusChange]);

  const guessLetter = useCallback(
    (ch: string) => {
      if (loadingOllama || !locked || !curtainOpen || solved || lost || guessed.includes(ch)) return;
      const next = [...guessed, ch];
      setGuessed(next);

      if (entry.word.includes(ch)) {
        sfx.click();
        if (entry.word.split("").every((c) => next.includes(c))) {
          sfx.win();
          emitAsciiFx("win");
          onCommentary("Word cracked!");
          onMatchEnd?.({ kind: "win" });
        }
      } else {
        sfx.error();
        setShakeTick((s) => s + 1);
        const nextMistakes = next.filter((c) => !entry.word.includes(c)).length;
        if (nextMistakes >= 6) {
          sfx.lose();
          onCommentary(`The word was ${entry.word}.`);
          onMatchEnd?.({ kind: "lose" });
        }
      }
    },
    [loadingOllama, locked, curtainOpen, solved, lost, guessed, entry.word, onCommentary, onMatchEnd],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (loadingOllama || !locked || !curtainOpen || solved || lost) return;
      const up = e.key.toUpperCase();
      if (/^[A-Z]$/.test(up)) guessLetter(up);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [loadingOllama, locked, curtainOpen, solved, lost, guessLetter]);

  if (config.opponent === "friend" && !locked) {
    const lockWord = () => {
      if (customWord.trim().length < 3) return;
      sfx.click();
      setEntry({
        word: customWord.trim().toUpperCase(),
        hint: customHint.trim() || "Custom Player 1 word",
      });
      setLocked(true);
      setCurtainOpen(false);
    };
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          lockWord();
        }}
        className="flex flex-col items-center gap-4 py-6 w-full px-2"
      >
        <p className="text-xs text-[#fda4af] text-center">PLAYER 1: Enter a secret word (A–Z, up to 18 chars) and optional clue.</p>
        <input
          type="password"
          autoComplete="off"
          enterKeyHint="next"
          maxLength={18}
          value={customWord}
          onChange={(e) => setCustomWord(e.target.value.replace(/[^a-zA-Z]/g, ""))}
          placeholder="Secret word..."
          className="w-full max-w-xs bg-[#070707] border border-[#fda4af] px-4 py-2 text-base sm:text-sm outline-none"
        />
        <input
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          value={customHint}
          onChange={(e) => setCustomHint(e.target.value)}
          placeholder="Optional clue..."
          className="w-full max-w-xs bg-[#070707] border border-[#2e2e2e] px-4 py-2 text-base sm:text-xs outline-none"
        />
        <button
          type="submit"
          disabled={customWord.trim().length < 3}
          className="px-5 py-2 text-xs font-bold border border-[#fda4af] text-[#fda4af] disabled:opacity-30 cursor-pointer"
        >
          [ LOCK WORD &amp; PASS TO P2 ]
        </button>
      </form>
    );
  }

  if (config.opponent === "friend" && !curtainOpen) {
    return (
      <PrivacyCurtain
        nextPlayerLabel="PLAYER 2 (GUESSER)"
        accentColor="#fda4af"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  return (
    <div className="flex flex-col items-center gap-6">
      <div className="border border-[#381d25] bg-[#0b0709] p-4 sm:p-6 flex flex-col sm:flex-row items-center gap-6 sm:gap-8 max-w-full">
        <pre
          key={shakeTick}
          className={`text-base sm:text-lg leading-tight font-bold ${shakeTick > 0 ? "animate-ascii-shake" : ""}`}
          style={{ color: mistakes >= 5 ? "#f43f5e" : "#fda4af" }}
        >
          {STAGES[Math.min(6, mistakes)]}
        </pre>

        <div className="flex flex-col items-center sm:items-start gap-3">
          <span className="text-[11px] text-[#fde047] tracking-wider">
            CLUE: {loadingOllama ? "Fetching puzzle..." : entry.hint}
          </span>
          <div className="flex flex-wrap gap-2 text-2xl sm:text-3xl font-bold tracking-widest">
            {entry.word.split("").map((ch, idx) => {
              const revealed = guessed.includes(ch) || lost;
              return (
                <span
                  key={idx}
                  className="w-8 sm:w-10 border-b-2 text-center pb-1"
                  style={{
                    borderColor: lost && !guessed.includes(ch) ? "#f43f5e" : "#fda4af",
                    color: lost && !guessed.includes(ch) ? "#f43f5e" : "#f5f5f5",
                  }}
                >
                  {revealed ? ch : " "}
                </span>
              );
            })}
          </div>
          {wrong.length > 0 && (
            <div className="text-xs text-[#f43f5e]">WRONG: {wrong.join(" ")}</div>
          )}
        </div>
      </div>

      {/* A-Z Keyboard */}
      <div className="grid grid-cols-7 sm:grid-cols-9 gap-1.5 max-w-xl">
        {ALPHABET.map((ch) => {
          const used = guessed.includes(ch);
          const hit = used && entry.word.includes(ch);
          const miss = used && !entry.word.includes(ch);
          return (
            <button
              key={ch}
              type="button"
              disabled={used || solved || lost}
              onClick={() => guessLetter(ch)}
              className={`w-9 h-9 border text-xs font-bold transition-all ${
                !used && !solved && !lost ? "cursor-pointer hover:border-[#fda4af] hover:scale-105" : "cursor-default"
              }`}
              style={{
                borderColor: hit ? "#4ade80" : miss ? "#3f1d24" : "#27272a",
                backgroundColor: hit ? "rgba(74,222,128,0.16)" : miss ? "rgba(244,63,94,0.1)" : "#0d090b",
                color: hit ? "#4ade80" : miss ? "#707070" : "#e4e4e7",
              }}
            >
              {ch}
            </button>
          );
        })}
      </div>
    </div>
  );
}
