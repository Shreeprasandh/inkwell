"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig, RemoteSession, SeatNumber } from "@/lib/ai/types";
import { askOllama } from "@/lib/ai/ollamaClient";
import { pickNextHangmanWord } from "@/lib/games/words";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { createCommitment, verifyCommitment } from "@/lib/net/commitReveal";
import {
  clearGuestSecretCheckpoint,
  readGuestSecretCheckpoint,
  saveGuestSecretCheckpoint,
} from "@/lib/net/roomPersistence";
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

interface HangmanOnlineState {
  round: number;
  setterSeat: 1 | 2;
  phase: "setting" | "guessing" | "won" | "lost";
  wordLength: number;
  hint: string;
  commitmentHash: string | null;
  pattern: Array<string | null>;
  guessed: string[];
  wrong: string[];
  pendingGuess: string | null;
  revealedWord: string | null;
  revealSalt: string | null;
  commitVerified: boolean | null;
  p1Wins: number;
  p2Wins: number;
}

type HangmanIntent =
  | { type: "LOCK_SECRET"; round: number; wordLength: number; hint: string; commitmentHash: string }
  | { type: "GUESS_LETTER"; round: number; ch: string }
  | {
      type: "EVAL_LETTER";
      round: number;
      ch: string;
      positions: number[];
      revealedWord?: string;
      revealSalt?: string;
    };

function makeInitialOnlineState(round: number, p1Wins = 0, p2Wins = 0): HangmanOnlineState {
  return {
    round,
    setterSeat: round % 2 === 1 ? 1 : 2,
    phase: "setting",
    wordLength: 0,
    hint: "",
    commitmentHash: null,
    pattern: [],
    guessed: [],
    wrong: [],
    pendingGuess: null,
    revealedWord: null,
    revealSalt: null,
    commitVerified: null,
    p1Wins,
    p2Wins,
  };
}

export function HangmanGame({
  config,
  onStatusChange,
  onCommentary,
  onMatchEnd,
  onScoreChange,
  remote,
  roundIndex = 0,
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
  onScoreChange?: (score: number | null) => void;
  remote?: RemoteSession;
  roundIndex?: number;
}) {
  const [entry, setEntry] = useState<{ word: string; hint: string }>(() => pickNextHangmanWord());
  const [guessed, setGuessed] = useState<string[]>([]);
  const [loadingOllama, setLoadingOllama] = useState(config.opponent === "ollama");
  const [shakeTick, setShakeTick] = useState(0);

  // Pass & Play / Secret entry
  const [customWord, setCustomWord] = useState("");
  const [customHint, setCustomHint] = useState("");
  const [locked, setLocked] = useState(config.opponent !== "friend");
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");

  // Online zero-leak commit-reveal state
  const [onlineState, setOnlineState] = useState<HangmanOnlineState>(() =>
    makeInitialOnlineState(roundIndex + 1),
  );
  const [lockingSecret, setLockingSecret] = useState(false);

  const localSecretRef = useRef<string>("");
  const localSaltRef = useRef<string>("");
  const localCommitHashRef = useRef<string>("");
  const lastEvalKeyRef = useRef<string>("");
  const reportedRoundRef = useRef<number>(0);
  const prevWrongLenRef = useRef<number>(0);
  const guestHandlerRef = useRef<(action: HangmanIntent, fromSeat: SeatNumber) => void>(() => {});
  const sendIntentRef = useRef<(action: HangmanIntent) => void>(() => {});

  const getSnapshot = useCallback(() => onlineState, [onlineState]);

  const applySnapshot = useCallback(
    (snap: HangmanOnlineState) => {
      setOnlineState(snap);

      if (snap.wrong.length > prevWrongLenRef.current) {
        setShakeTick((s) => s + 1);
        sfx.error();
      } else if (snap.guessed.length > 0 && snap.phase === "guessing") {
        sfx.click();
      }
      prevWrongLenRef.current = snap.wrong.length;

      if (snap.phase === "setting") {
        reportedRoundRef.current = 0;
        lastEvalKeyRef.current = "";
        prevWrongLenRef.current = 0;
      }

      const mySeat = remote?.localSeat ?? 1;
      const isSpec = mySeat > 2;
      if (!isSpec) {
        onScoreChange?.(mySeat === 1 ? snap.p1Wins : snap.p2Wins);
      } else {
        onScoreChange?.(snap.p1Wins);
      }

      if ((snap.phase === "won" || snap.phase === "lost") && reportedRoundRef.current !== snap.round) {
        reportedRoundRef.current = snap.round;
        if (!isSpec) {
          const guesserSeat: 1 | 2 = snap.setterSeat === 1 ? 2 : 1;
          const winnerSeat = snap.phase === "won" ? guesserSeat : snap.setterSeat;
          if (winnerSeat === mySeat) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "win" });
          } else {
            sfx.lose();
            onMatchEnd?.({ kind: "lose" });
          }
        }
      }

      // Guest Setter evaluates Host Guesser's pending letter without transmitting the secret
      if (
        !isSpec &&
        mySeat === snap.setterSeat &&
        mySeat === 2 &&
        snap.phase === "guessing" &&
        snap.pendingGuess
      ) {
        if (!localSecretRef.current && remote?.roomCode) {
          const restored = readGuestSecretCheckpoint(remote.roomCode, "hangman", snap.round);
          if (restored) {
            localSecretRef.current = restored.secret;
            localSaltRef.current = restored.salt;
          }
        }
        const key = `${snap.round}:${snap.guessed.length}:${snap.pendingGuess}`;
        if (lastEvalKeyRef.current !== key && localSecretRef.current.length === snap.wordLength) {
          lastEvalKeyRef.current = key;
          const secret = localSecretRef.current;
          const ch = snap.pendingGuess;
          const positions: number[] = [];
          for (let i = 0; i < secret.length; i++) {
            if (secret[i] === ch) positions.push(i);
          }
          const nextPattern = [...snap.pattern];
          for (const pos of positions) nextPattern[pos] = ch;
          const solvedNow = nextPattern.length > 0 && nextPattern.every((c) => c !== null);
          const nextWrongLen = snap.wrong.length + (positions.length === 0 ? 1 : 0);
          const lostNow = nextWrongLen >= 6;
          sendIntentRef.current({
            type: "EVAL_LETTER",
            round: snap.round,
            ch,
            positions,
            ...(solvedNow || lostNow
              ? { revealedWord: secret, revealSalt: localSaltRef.current }
              : {}),
          });
        }
      }
    },
    [remote, onMatchEnd, onScoreChange],
  );

  const { isRemote, isHost, isSpectator, localSeat, pushState, sendIntent } = useRemoteGameSync<
    HangmanOnlineState,
    HangmanIntent
  >({
    gameId: "hangman",
    remote,
    getSnapshot,
    applySnapshot,
    onGuestIntent: (action, fromSeat) => guestHandlerRef.current(action, fromSeat),
    getHostCheckpoint: () => ({
      onlineState,
      localSecret: localSecretRef.current,
      localSalt: localSaltRef.current,
      localCommitHash: localCommitHashRef.current,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        onlineState: HangmanOnlineState;
        localSecret: string;
        localSalt: string;
        localCommitHash: string;
      };
      localSecretRef.current = cp.localSecret || "";
      localSaltRef.current = cp.localSalt || "";
      localCommitHashRef.current = cp.localCommitHash || "";
      setOnlineState(cp.onlineState);
    },
  });

  useEffect(() => {
    sendIntentRef.current = sendIntent;
  }, [sendIntent]);

  useEffect(() => {
    if (isRemote || config.opponent !== "ollama") return;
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
  }, [isRemote, config.opponent, config.ollamaModel]);

  const applyEvaluationHost = useCallback(
    async (
      state: HangmanOnlineState,
      ch: string,
      positions: number[],
      revealedWord?: string,
      revealSalt?: string,
    ) => {
      if (state.phase !== "guessing" || state.guessed.includes(ch)) return;
      const validPositions = positions.filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < state.wordLength && state.pattern[idx] === null,
      );
      const nextPattern = [...state.pattern];
      for (const idx of validPositions) nextPattern[idx] = ch;
      const nextGuessed = [...state.guessed, ch];
      const nextWrong = validPositions.length > 0 ? state.wrong : [...state.wrong, ch];

      const solvedNow = nextPattern.length > 0 && nextPattern.every((c) => c !== null);
      const lostNow = nextWrong.length >= 6;
      const guesserSeat: 1 | 2 = state.setterSeat === 1 ? 2 : 1;

      if (validPositions.length === 0) {
        setShakeTick((s) => s + 1);
        sfx.error();
      } else {
        sfx.click();
      }

      if (solvedNow || lostNow) {
        const candidateWord = (revealedWord || "").trim().toUpperCase();
        const candidateSalt = revealSalt || "";
        const verified =
          candidateWord.length === state.wordLength && state.commitmentHash
            ? await verifyCommitment(candidateWord, candidateSalt, state.commitmentHash)
            : false;

        const finalPhase: "won" | "lost" = solvedNow ? "won" : "lost";
        const winnerSeat: 1 | 2 = finalPhase === "won" ? guesserSeat : state.setterSeat;
        const nextP1Wins = state.p1Wins + (winnerSeat === 1 ? 1 : 0);
        const nextP2Wins = state.p2Wins + (winnerSeat === 2 ? 1 : 0);

        const nextState: HangmanOnlineState = {
          ...state,
          phase: finalPhase,
          pattern: candidateWord.length === state.wordLength ? candidateWord.split("") : nextPattern,
          guessed: nextGuessed,
          wrong: nextWrong,
          pendingGuess: null,
          revealedWord: candidateWord || null,
          revealSalt: candidateSalt || null,
          commitVerified: verified,
          p1Wins: nextP1Wins,
          p2Wins: nextP2Wins,
        };
        setOnlineState(nextState);
        onScoreChange?.(nextP1Wins);
        pushState(nextState);

        if (winnerSeat === 1) {
          emitAsciiFx("win");
          sfx.win();
          onMatchEnd?.({ kind: "win" });
        } else {
          sfx.lose();
          onMatchEnd?.({ kind: "lose" });
        }
        if (candidateWord) {
          onCommentary(
            solvedNow ? `Cracked "${candidateWord}"!` : `Out of lives — the word was "${candidateWord}".`,
          );
        }
        return;
      }

      const nextState: HangmanOnlineState = {
        ...state,
        pattern: nextPattern,
        guessed: nextGuessed,
        wrong: nextWrong,
        pendingGuess: null,
      };
      setOnlineState(nextState);
      pushState(nextState);
    },
    [onCommentary, onMatchEnd, onScoreChange, pushState],
  );

  useEffect(() => {
    guestHandlerRef.current = (action, fromSeat) => {
      if (!isHost) return;
      if (action.type === "LOCK_SECRET") {
        if (
          onlineState.phase !== "setting" ||
          fromSeat !== onlineState.setterSeat ||
          action.round !== onlineState.round ||
          action.wordLength < 3 ||
          action.wordLength > 18 ||
          !action.commitmentHash
        ) {
          return;
        }
        sfx.click();
        const nextState: HangmanOnlineState = {
          ...onlineState,
          phase: "guessing",
          wordLength: action.wordLength,
          hint: action.hint.trim().slice(0, 80) || "Custom online word",
          commitmentHash: action.commitmentHash,
          pattern: Array(action.wordLength).fill(null),
          guessed: [],
          wrong: [],
          pendingGuess: null,
          revealedWord: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "GUESS_LETTER") {
        const guesserSeat: 1 | 2 = onlineState.setterSeat === 1 ? 2 : 1;
        const ch = action.ch.toUpperCase();
        if (
          onlineState.phase !== "guessing" ||
          fromSeat !== guesserSeat ||
          action.round !== onlineState.round ||
          onlineState.pendingGuess !== null ||
          !/^[A-Z]$/.test(ch) ||
          onlineState.guessed.includes(ch) ||
          onlineState.setterSeat !== 1
        ) {
          return;
        }
        const secret = localSecretRef.current;
        if (secret.length !== onlineState.wordLength) return;
        const positions: number[] = [];
        for (let i = 0; i < secret.length; i++) {
          if (secret[i] === ch) positions.push(i);
        }
        const willSolve = onlineState.pattern.every((c, i) => c !== null || positions.includes(i));
        const willLose = onlineState.wrong.length + (positions.length === 0 ? 1 : 0) >= 6;
        void applyEvaluationHost(
          onlineState,
          ch,
          positions,
          willSolve || willLose ? secret : undefined,
          willSolve || willLose ? localSaltRef.current : undefined,
        );
      } else if (action.type === "EVAL_LETTER") {
        if (
          onlineState.phase !== "guessing" ||
          fromSeat !== onlineState.setterSeat ||
          action.round !== onlineState.round ||
          onlineState.pendingGuess !== action.ch
        ) {
          return;
        }
        void applyEvaluationHost(
          onlineState,
          action.ch,
          action.positions,
          action.revealedWord,
          action.revealSalt,
        );
      }
    };
  }, [isHost, onlineState, applyEvaluationHost, pushState]);

  const localWrong = guessed.filter((ch) => !entry.word.includes(ch));
  const localSolved = entry.word.split("").every((ch) => guessed.includes(ch));
  const localLost = localWrong.length >= 6;

  const p1Name = remote?.seats?.[1]?.name || (isRemote ? "HOST" : "P1");
  const p2Name = remote?.seats?.[2]?.name || (isRemote ? "PLAYER 2" : "P2");
  const onlineGuesserSeat: 1 | 2 = onlineState.setterSeat === 1 ? 2 : 1;
  const onlineSetterName = onlineState.setterSeat === 1 ? p1Name : p2Name;
  const onlineGuesserName = onlineGuesserSeat === 1 ? p1Name : p2Name;

  const wrong = isRemote ? onlineState.wrong : localWrong;
  const mistakes = wrong.length;
  const solved = isRemote ? onlineState.phase === "won" : localSolved;
  const lost = isRemote ? onlineState.phase === "lost" : localLost;

  useEffect(() => {
    if (isRemote) {
      if (onlineState.phase === "setting") {
        onStatusChange(
          localSeat === onlineState.setterSeat
            ? `ROUND ${onlineState.round}: ENTER SECRET WORD FOR ${onlineGuesserName}`
            : `ROUND ${onlineState.round}: WAITING FOR ${onlineSetterName} TO SET WORD...`,
        );
      } else if (onlineState.phase === "won") {
        onStatusChange(
          `${onlineGuesserName} SOLVED IT! (${onlineState.revealedWord ?? ""})`,
        );
      } else if (onlineState.phase === "lost") {
        onStatusChange(
          `OUT OF LIVES — ${onlineSetterName} WINS (${onlineState.revealedWord ?? ""})`,
        );
      } else if (onlineState.pendingGuess) {
        onStatusChange(`CHECKING "${onlineState.pendingGuess}" WITH ${onlineSetterName}...`);
      } else {
        onStatusChange(
          isSpectator
            ? `SPECTATING · ${onlineGuesserName} GUESSING (${6 - mistakes} LIVES)`
            : localSeat === onlineGuesserSeat
              ? `YOUR GUESS · ${6 - mistakes} LIVES LEFT`
              : `${onlineGuesserName} GUESSING · ${6 - mistakes} LIVES LEFT`,
        );
      }
      return;
    }

    if (!locked) {
      onStatusChange("PLAYER 1: ENTER SECRET WORD FOR PLAYER 2");
    } else if (solved) {
      onStatusChange(`WORD SOLVED! (${entry.word})`);
    } else if (lost) {
      onStatusChange(`OUT OF LIVES — WORD WAS ${entry.word}`);
    } else {
      onStatusChange(`HANGMAN — ${6 - mistakes} LIVES LEFT`);
    }
  }, [
    isRemote,
    onlineState.phase,
    onlineState.round,
    onlineState.setterSeat,
    onlineState.revealedWord,
    onlineState.pendingGuess,
    localSeat,
    onlineGuesserName,
    onlineSetterName,
    onlineGuesserSeat,
    isSpectator,
    mistakes,
    locked,
    solved,
    lost,
    entry.word,
    onStatusChange,
  ]);

  const lockOnlineSecret = async () => {
    const clean = customWord.trim().toUpperCase().replace(/[^A-Z]/g, "");
    if (clean.length < 3 || clean.length > 18 || lockingSecret) return;
    setLockingSecret(true);
    try {
      const { salt, hash } = await createCommitment(clean);
      localSecretRef.current = clean;
      localSaltRef.current = salt;
      localCommitHashRef.current = hash;
      if (remote?.roomCode) {
        saveGuestSecretCheckpoint({
          roomCode: remote.roomCode,
          gameId: "hangman",
          round: onlineState.round,
          secret: clean,
          salt,
        });
      }
      const hintText = customHint.trim().slice(0, 80) || `Word by ${onlineSetterName}`;
      setCustomWord("");
      setCustomHint("");
      sfx.click();

      if (isHost && onlineState.setterSeat === 1) {
        const nextState: HangmanOnlineState = {
          ...onlineState,
          phase: "guessing",
          wordLength: clean.length,
          hint: hintText,
          commitmentHash: hash,
          pattern: Array(clean.length).fill(null),
          guessed: [],
          wrong: [],
          pendingGuess: null,
          revealedWord: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (!isHost && localSeat === onlineState.setterSeat) {
        sendIntent({
          type: "LOCK_SECRET",
          round: onlineState.round,
          wordLength: clean.length,
          hint: hintText,
          commitmentHash: hash,
        });
      }
    } finally {
      setLockingSecret(false);
    }
  };

  const guessLetter = useCallback(
    (ch: string) => {
      if (isRemote) {
        if (
          isSpectator ||
          localSeat !== onlineGuesserSeat ||
          onlineState.phase !== "guessing" ||
          onlineState.pendingGuess !== null ||
          onlineState.guessed.includes(ch)
        ) {
          return;
        }
        if (isHost) {
          // Host is Guesser (setterSeat === 2): queue pendingGuess for Guest Setter to evaluate
          sfx.click();
          const nextState: HangmanOnlineState = {
            ...onlineState,
            pendingGuess: ch,
          };
          setOnlineState(nextState);
          pushState(nextState);
        } else {
          // Guest is Guesser (setterSeat === 1)
          sendIntent({ type: "GUESS_LETTER", round: onlineState.round, ch });
        }
        return;
      }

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
    [
      isRemote,
      isSpectator,
      localSeat,
      onlineGuesserSeat,
      onlineState,
      isHost,
      pushState,
      sendIntent,
      loadingOllama,
      locked,
      curtainOpen,
      solved,
      lost,
      guessed,
      entry.word,
      onCommentary,
      onMatchEnd,
    ],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (isRemote) {
        if (
          isSpectator ||
          localSeat !== onlineGuesserSeat ||
          onlineState.phase !== "guessing" ||
          onlineState.pendingGuess !== null
        ) {
          return;
        }
      } else if (loadingOllama || !locked || !curtainOpen || solved || lost) {
        return;
      }
      const up = e.key.toUpperCase();
      if (/^[A-Z]$/.test(up)) guessLetter(up);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    isRemote,
    isSpectator,
    localSeat,
    onlineGuesserSeat,
    onlineState.phase,
    onlineState.pendingGuess,
    loadingOllama,
    locked,
    curtainOpen,
    solved,
    lost,
    guessLetter,
  ]);

  if (isRemote && onlineState.phase === "setting") {
    if (!isSpectator && localSeat === onlineState.setterSeat) {
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lockOnlineSecret();
          }}
          className="flex flex-col items-center gap-4 py-6 w-full px-2"
        >
          <div className="text-[11px] tracking-[0.2em] text-[#fde047]">
            ROUND {onlineState.round} · YOU ARE SETTER · {p1WinsScoreLabel(onlineState, p1Name, p2Name)}
          </div>
          <p className="text-xs text-[#fda4af] text-center max-w-md">
            Enter a secret word (A–Z, 3–18 letters) for {onlineGuesserName}. Stored encrypted by hash — never sent in plaintext.
          </p>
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
            disabled={customWord.trim().length < 3 || lockingSecret}
            className="px-5 py-2 text-xs font-bold border border-[#fda4af] text-[#fda4af] disabled:opacity-30 cursor-pointer"
          >
            {lockingSecret ? "[ HASHING SECRET... ]" : `[ LOCK SECRET & START FOR ${onlineGuesserName} ]`}
          </button>
        </form>
      );
    }

    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <div className="text-[11px] tracking-[0.2em] text-[#fde047]">
          ROUND {onlineState.round} · {p1WinsScoreLabel(onlineState, p1Name, p2Name)}
        </div>
        <div className="border border-[#381d25] bg-[#0b0709] px-6 py-5 text-xs text-[#fda4af]">
          WAITING FOR {onlineSetterName} TO LOCK A SECRET WORD...
        </div>
      </div>
    );
  }

  if (!isRemote && config.opponent === "friend" && !locked) {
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

  if (!isRemote && config.opponent === "friend" && !curtainOpen) {
    return (
      <PrivacyCurtain
        nextPlayerLabel="PLAYER 2 (GUESSER)"
        accentColor="#fda4af"
        onReveal={() => setCurtainOpen(true)}
      />
    );
  }

  const activeGuessed = isRemote ? onlineState.guessed : guessed;
  const activeHint = isRemote ? onlineState.hint : loadingOllama ? "Fetching puzzle..." : entry.hint;
  const activePattern: Array<{ ch: string; missingReveal: boolean }> = isRemote
    ? onlineState.pattern.map((slot, idx) => {
        const revealedChar = onlineState.revealedWord?.[idx] ?? null;
        if (slot !== null) {
          const missedOnLoss = lost && revealedChar === slot && !activeGuessed.includes(slot);
          return { ch: slot, missingReveal: missedOnLoss };
        }
        if (lost && revealedChar) {
          return { ch: revealedChar, missingReveal: true };
        }
        return { ch: " ", missingReveal: false };
      })
    : entry.word.split("").map((ch) => ({
        ch: guessed.includes(ch) || lost ? ch : " ",
        missingReveal: lost && !guessed.includes(ch),
      }));

  const canPressKey = isRemote
    ? !isSpectator &&
      localSeat === onlineGuesserSeat &&
      onlineState.phase === "guessing" &&
      onlineState.pendingGuess === null
    : !solved && !lost;

  const isHit = (ch: string) =>
    isRemote
      ? onlineState.guessed.includes(ch) && !onlineState.wrong.includes(ch)
      : guessed.includes(ch) && entry.word.includes(ch);

  const isMiss = (ch: string) =>
    isRemote
      ? onlineState.wrong.includes(ch)
      : guessed.includes(ch) && !entry.word.includes(ch);

  return (
    <div className="flex flex-col items-center gap-6">
      {isRemote && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] tracking-wider">
          <span className="text-[#fde047] font-bold">ROUND {onlineState.round}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#a3a3a3]">SETTER: {onlineSetterName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#fda4af]">GUESSER: {onlineGuesserName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#4ade80] font-bold">{p1WinsScoreLabel(onlineState, p1Name, p2Name)}</span>
        </div>
      )}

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
            CLUE: {activeHint}
          </span>
          <div className="flex flex-wrap gap-2 text-2xl sm:text-3xl font-bold tracking-widest">
            {activePattern.map((cell, idx) => (
              <span
                key={idx}
                className="w-8 sm:w-10 border-b-2 text-center pb-1"
                style={{
                  borderColor: cell.missingReveal ? "#f43f5e" : "#fda4af",
                  color: cell.missingReveal ? "#f43f5e" : "#f5f5f5",
                }}
              >
                {cell.ch}
              </span>
            ))}
          </div>
          {wrong.length > 0 && (
            <div className="text-xs text-[#f43f5e]">WRONG: {wrong.join(" ")}</div>
          )}
          {isRemote && onlineState.commitmentHash && (
            <div className="text-[10px] text-[#71717a] font-mono">
              SHA256: {onlineState.commitmentHash.slice(0, 12)}...
              {onlineState.commitVerified === true && <span className="text-[#4ade80] ml-2">[VERIFIED]</span>}
              {onlineState.commitVerified === false && <span className="text-[#f43f5e] ml-2">[HASH MISMATCH]</span>}
            </div>
          )}
        </div>
      </div>

      {/* A-Z Keyboard */}
      <div className="grid grid-cols-7 sm:grid-cols-9 gap-1.5 max-w-xl">
        {ALPHABET.map((ch) => {
          const used = activeGuessed.includes(ch);
          const hit = isHit(ch);
          const miss = isMiss(ch);
          const disabled = used || !canPressKey;
          return (
            <button
              key={ch}
              type="button"
              disabled={disabled}
              onClick={() => guessLetter(ch)}
              className={`w-9 h-9 border text-xs font-bold transition-all ${
                !disabled ? "cursor-pointer hover:border-[#fda4af] hover:scale-105" : "cursor-default"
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

      {isRemote && isHost && (solved || lost) && (
        <button
          type="button"
          onClick={() => {
            sfx.click();
            clearGuestSecretCheckpoint();
            localSecretRef.current = "";
            localSaltRef.current = "";
            localCommitHashRef.current = "";
            lastEvalKeyRef.current = "";
            reportedRoundRef.current = 0;
            prevWrongLenRef.current = 0;
            const next = makeInitialOnlineState(onlineState.round + 1, onlineState.p1Wins, onlineState.p2Wins);
            setOnlineState(next);
            pushState(next);
          }}
          className="px-4 py-2 text-xs font-bold border border-[#fda4af] bg-[#fda4af]/15 text-[#fda4af] hover:bg-[#fda4af]/25 cursor-pointer"
        >
          [ NEXT ROUND · SWAP ROLES → ]
        </button>
      )}
    </div>
  );
}

function p1WinsScoreLabel(state: HangmanOnlineState, p1Name: string, p2Name: string): string {
  return `${p1Name} ${state.p1Wins} – ${state.p2Wins} ${p2Name}`;
}
