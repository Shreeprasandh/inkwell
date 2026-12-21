"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { pickNextWord5, WORD5_VALID_SET } from "@/lib/games/words";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { createCommitment, verifyCommitment } from "@/lib/net/commitReveal";
import {
  clearGuestSecretCheckpoint,
  readGuestSecretCheckpoint,
  saveGuestSecretCheckpoint,
} from "@/lib/net/roomPersistence";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

type TileState = "correct" | "present" | "absent" | "empty";

interface EvaluatedGuessRow {
  word: string;
  states: TileState[];
}

interface WordCrackOnlineState {
  round: number;
  setterSeat: 1 | 2;
  phase: "setting" | "guessing" | "won" | "lost";
  commitmentHash: string | null;
  evaluatedGuesses: EvaluatedGuessRow[];
  pendingGuess: string | null;
  revealedTarget: string | null;
  revealSalt: string | null;
  commitVerified: boolean | null;
  p1Wins: number;
  p2Wins: number;
}

type WordCrackIntent =
  | { type: "LOCK_SECRET"; round: number; commitmentHash: string }
  | { type: "SUBMIT_GUESS"; round: number; word: string }
  | {
      type: "EVAL_GUESS";
      round: number;
      word: string;
      states: TileState[];
      revealedTarget?: string;
      revealSalt?: string;
    };

function makeInitialWordCrackOnline(round: number, p1Wins = 0, p2Wins = 0): WordCrackOnlineState {
  return {
    round,
    setterSeat: round % 2 === 1 ? 1 : 2,
    phase: "setting",
    commitmentHash: null,
    evaluatedGuesses: [],
    pendingGuess: null,
    revealedTarget: null,
    revealSalt: null,
    commitVerified: null,
    p1Wins,
    p2Wins,
  };
}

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
  remote,
  roundIndex = 0,
}: GameComponentProps) {
  const [target, setTarget] = useState(() => (config.opponent === "friend" ? "" : pickNextWord5()));
  const [secretInput, setSecretInput] = useState("");
  const [curtainOpen, setCurtainOpen] = useState(false);
  const [guesses, setGuesses] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeTick, setShakeTick] = useState(0);
  const [outcome, setOutcome] = useState<"playing" | "won" | "lost">("playing");

  // Online zero-leak commit-reveal state
  const [onlineState, setOnlineState] = useState<WordCrackOnlineState>(() =>
    makeInitialWordCrackOnline(roundIndex + 1),
  );
  const [lockingSecret, setLockingSecret] = useState(false);

  const localSecretRef = useRef<string>("");
  const localSaltRef = useRef<string>("");
  const lastEvalKeyRef = useRef<string>("");
  const prevRowCountRef = useRef<number>(0);
  const reportedRoundRef = useRef<number>(0);
  const guestHandlerRef = useRef<(action: WordCrackIntent, fromSeat: SeatNumber) => void>(() => {});
  const sendIntentRef = useRef<(action: WordCrackIntent) => void>(() => {});

  const getSnapshot = useCallback(() => onlineState, [onlineState]);

  const applySnapshot = useCallback(
    (snap: WordCrackOnlineState) => {
      setOnlineState(snap);

      if (snap.phase === "setting") {
        reportedRoundRef.current = 0;
        lastEvalKeyRef.current = "";
        prevRowCountRef.current = 0;
        setCurrent("");
        setErrorMsg(null);
      } else if (snap.evaluatedGuesses.length > prevRowCountRef.current) {
        if (snap.phase === "guessing") sfx.drop();
      }
      prevRowCountRef.current = snap.evaluatedGuesses.length;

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
          const pts = snap.phase === "won" ? (7 - snap.evaluatedGuesses.length) * 100 : 0;
          if (winnerSeat === mySeat) {
            emitAsciiFx("win");
            sfx.win();
            onMatchEnd?.({ kind: "win", score: pts });
          } else {
            emitAsciiFx("explosion");
            sfx.lose();
            onMatchEnd?.({ kind: "lose", score: 0 });
          }
        }
      }

      // Guest Setter evaluates Host Guesser's pending 5-letter word privately
      if (
        !isSpec &&
        mySeat === snap.setterSeat &&
        mySeat === 2 &&
        snap.phase === "guessing" &&
        snap.pendingGuess
      ) {
        if (!localSecretRef.current && remote?.roomCode) {
          const restored = readGuestSecretCheckpoint(remote.roomCode, "wordcrack", snap.round);
          if (restored) {
            localSecretRef.current = restored.secret;
            localSaltRef.current = restored.salt;
          }
        }
        const key = `${snap.round}:${snap.evaluatedGuesses.length}:${snap.pendingGuess}`;
        if (lastEvalKeyRef.current !== key && localSecretRef.current.length === 5) {
          lastEvalKeyRef.current = key;
          const secret = localSecretRef.current;
          const word = snap.pendingGuess;
          const states = evaluateGuess(word, secret);
          const wonNow = states.every((st) => st === "correct");
          const lostNow = !wonNow && snap.evaluatedGuesses.length + 1 >= 6;
          sendIntentRef.current({
            type: "EVAL_GUESS",
            round: snap.round,
            word,
            states,
            ...(wonNow || lostNow
              ? { revealedTarget: secret, revealSalt: localSaltRef.current }
              : {}),
          });
        }
      }
    },
    [remote, onMatchEnd, onScoreChange],
  );

  const { isRemote, isHost, isSpectator, localSeat, pushState, sendIntent } = useRemoteGameSync<
    WordCrackOnlineState,
    WordCrackIntent
  >({
    gameId: "wordcrack",
    remote,
    getSnapshot,
    applySnapshot,
    onGuestIntent: (action, fromSeat) => guestHandlerRef.current(action, fromSeat),
    getHostCheckpoint: () => ({
      onlineState,
      localSecret: localSecretRef.current,
      localSalt: localSaltRef.current,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        onlineState: WordCrackOnlineState;
        localSecret: string;
        localSalt: string;
      };
      localSecretRef.current = cp.localSecret || "";
      localSaltRef.current = cp.localSalt || "";
      setOnlineState(cp.onlineState);
    },
  });

  useEffect(() => {
    sendIntentRef.current = sendIntent;
  }, [sendIntent]);

  const applyEvaluationHost = useCallback(
    async (
      state: WordCrackOnlineState,
      word: string,
      states: TileState[],
      revealedTarget?: string,
      revealSalt?: string,
    ) => {
      if (state.phase !== "guessing" || word.length !== 5 || states.length !== 5) return;
      const nextRows = [...state.evaluatedGuesses, { word, states }];
      const wonNow = states.every((s) => s === "correct");
      const lostNow = !wonNow && nextRows.length >= 6;
      const guesserSeat: 1 | 2 = state.setterSeat === 1 ? 2 : 1;

      if (wonNow || lostNow) {
        const candidate = (revealedTarget || "").trim().toUpperCase();
        const salt = revealSalt || "";
        const verified =
          candidate.length === 5 && state.commitmentHash
            ? await verifyCommitment(candidate, salt, state.commitmentHash)
            : false;

        const finalPhase: "won" | "lost" = wonNow ? "won" : "lost";
        const winnerSeat: 1 | 2 = finalPhase === "won" ? guesserSeat : state.setterSeat;
        const nextP1Wins = state.p1Wins + (winnerSeat === 1 ? 1 : 0);
        const nextP2Wins = state.p2Wins + (winnerSeat === 2 ? 1 : 0);
        const pts = wonNow ? (7 - nextRows.length) * 100 : 0;

        const nextState: WordCrackOnlineState = {
          ...state,
          phase: finalPhase,
          evaluatedGuesses: nextRows,
          pendingGuess: null,
          revealedTarget: candidate || null,
          revealSalt: salt || null,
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
          onMatchEnd?.({ kind: "win", score: pts });
        } else {
          emitAsciiFx("explosion");
          sfx.lose();
          onMatchEnd?.({ kind: "lose", score: 0 });
        }
        if (candidate) {
          onCommentary(
            wonNow
              ? `Solved "${candidate}" on guess ${nextRows.length}!`
              : `The word was "${candidate}" — better luck next round!`,
          );
        }
        return;
      }

      sfx.drop();
      const nextState: WordCrackOnlineState = {
        ...state,
        evaluatedGuesses: nextRows,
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
          !action.commitmentHash
        ) {
          return;
        }
        sfx.click();
        const nextState: WordCrackOnlineState = {
          ...onlineState,
          phase: "guessing",
          commitmentHash: action.commitmentHash,
          evaluatedGuesses: [],
          pendingGuess: null,
          revealedTarget: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "SUBMIT_GUESS") {
        const guesserSeat: 1 | 2 = onlineState.setterSeat === 1 ? 2 : 1;
        const clean = action.word.trim().toUpperCase().replace(/[^A-Z]/g, "");
        if (
          onlineState.phase !== "guessing" ||
          fromSeat !== guesserSeat ||
          action.round !== onlineState.round ||
          onlineState.pendingGuess !== null ||
          clean.length !== 5 ||
          onlineState.setterSeat !== 1
        ) {
          return;
        }
        const secret = localSecretRef.current;
        if (secret.length !== 5) return;
        const states = evaluateGuess(clean, secret);
        const wonNow = states.every((st) => st === "correct");
        const lostNow = !wonNow && onlineState.evaluatedGuesses.length + 1 >= 6;
        void applyEvaluationHost(
          onlineState,
          clean,
          states,
          wonNow || lostNow ? secret : undefined,
          wonNow || lostNow ? localSaltRef.current : undefined,
        );
      } else if (action.type === "EVAL_GUESS") {
        if (
          onlineState.phase !== "guessing" ||
          fromSeat !== onlineState.setterSeat ||
          action.round !== onlineState.round ||
          onlineState.pendingGuess !== action.word
        ) {
          return;
        }
        void applyEvaluationHost(
          onlineState,
          action.word,
          action.states,
          action.revealedTarget,
          action.revealSalt,
        );
      }
    };
  }, [isHost, onlineState, applyEvaluationHost, pushState]);

  const isSettingSecret = !isRemote && config.opponent === "friend" && target.length !== 5;
  const p1Name = remote?.seats?.[1]?.name || (isRemote ? "HOST" : "P1");
  const p2Name = remote?.seats?.[2]?.name || (isRemote ? "PLAYER 2" : "P2");
  const onlineGuesserSeat: 1 | 2 = onlineState.setterSeat === 1 ? 2 : 1;
  const onlineSetterName = onlineState.setterSeat === 1 ? p1Name : p2Name;
  const onlineGuesserName = onlineGuesserSeat === 1 ? p1Name : p2Name;

  useEffect(() => {
    if (isRemote) {
      if (onlineState.phase === "setting") {
        onStatusChange(
          localSeat === onlineState.setterSeat
            ? `ROUND ${onlineState.round}: PICK 5-LETTER SECRET FOR ${onlineGuesserName}`
            : `ROUND ${onlineState.round}: WAITING FOR ${onlineSetterName} TO LOCK WORD...`,
        );
      } else if (onlineState.phase === "won") {
        onStatusChange(
          `${onlineGuesserName} CRACKED "${onlineState.revealedTarget ?? ""}" IN ${onlineState.evaluatedGuesses.length}/6 TRIES!`,
        );
      } else if (onlineState.phase === "lost") {
        onStatusChange(
          `OUT OF TRIES — WORD WAS "${onlineState.revealedTarget ?? ""}"`,
        );
      } else if (onlineState.pendingGuess) {
        onStatusChange(`EVALUATING "${onlineState.pendingGuess}" WITH ${onlineSetterName}...`);
      } else {
        onStatusChange(
          isSpectator
            ? `SPECTATING · ${onlineGuesserName} GUESS ${onlineState.evaluatedGuesses.length + 1}/6`
            : localSeat === onlineGuesserSeat
              ? `LEXICON · GUESS ${onlineState.evaluatedGuesses.length + 1}/6 (${current.length}/5)`
              : `${onlineGuesserName} THINKING · GUESS ${onlineState.evaluatedGuesses.length + 1}/6`,
        );
      }
      return;
    }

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
  }, [
    isRemote,
    onlineState.phase,
    onlineState.round,
    onlineState.setterSeat,
    onlineState.revealedTarget,
    onlineState.pendingGuess,
    onlineState.evaluatedGuesses.length,
    localSeat,
    onlineGuesserName,
    onlineSetterName,
    onlineGuesserSeat,
    isSpectator,
    isSettingSecret,
    curtainOpen,
    outcome,
    target,
    guesses.length,
    current.length,
    onStatusChange,
  ]);

  const keyStates = useMemo(() => {
    const map: Record<string, TileState> = {};
    const rank = { empty: 0, absent: 1, present: 2, correct: 3 };
    if (isRemote) {
      for (const row of onlineState.evaluatedGuesses) {
        for (let i = 0; i < 5; i++) {
          const ch = row.word[i];
          const nextSt = row.states[i];
          if (ch && nextSt && rank[nextSt] > rank[map[ch] ?? "empty"]) {
            map[ch] = nextSt;
          }
        }
      }
      return map;
    }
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
  }, [isRemote, onlineState.evaluatedGuesses, guesses, target]);

  const lockOnlineSecret = async () => {
    const clean = secretInput.trim().toUpperCase().replace(/[^A-Z]/g, "");
    if (clean.length !== 5 || lockingSecret) return;
    setLockingSecret(true);
    try {
      const { salt, hash } = await createCommitment(clean);
      localSecretRef.current = clean;
      localSaltRef.current = salt;
      if (remote?.roomCode) {
        saveGuestSecretCheckpoint({
          roomCode: remote.roomCode,
          gameId: "wordcrack",
          round: onlineState.round,
          secret: clean,
          salt,
        });
      }
      setSecretInput("");
      sfx.click();
      if (isHost && onlineState.setterSeat === 1) {
        const nextState: WordCrackOnlineState = {
          ...onlineState,
          phase: "guessing",
          commitmentHash: hash,
          evaluatedGuesses: [],
          pendingGuess: null,
          revealedTarget: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (!isHost && localSeat === onlineState.setterSeat) {
        sendIntent({
          type: "LOCK_SECRET",
          round: onlineState.round,
          commitmentHash: hash,
        });
      }
    } finally {
      setLockingSecret(false);
    }
  };

  const canOnlineGuess =
    isRemote &&
    !isSpectator &&
    localSeat === onlineGuesserSeat &&
    onlineState.phase === "guessing" &&
    onlineState.pendingGuess === null;

  const submitGuess = useCallback(() => {
    if (isRemote) {
      if (!canOnlineGuess) return;
      if (current.length !== 5) {
        setErrorMsg("ENTER 5 LETTERS FIRST");
        setShakeTick((s) => s + 1);
        sfx.error();
        return;
      }
      const word = current;
      setErrorMsg(null);
      setCurrent("");
      if (isHost) {
        // Host is Guesser (setterSeat === 2): queue pendingGuess for Guest Setter to evaluate
        sfx.clear();
        const nextState: WordCrackOnlineState = {
          ...onlineState,
          pendingGuess: word,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else {
        sfx.clear();
        sendIntent({ type: "SUBMIT_GUESS", round: onlineState.round, word });
      }
      return;
    }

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
  }, [
    isRemote,
    canOnlineGuess,
    current,
    isHost,
    onlineState,
    pushState,
    sendIntent,
    outcome,
    isSettingSecret,
    curtainOpen,
    config.difficulty,
    config.opponent,
    target,
    guesses,
    onCommentary,
    onMatchEnd,
    onScoreChange,
  ]);

  const pressKey = useCallback(
    (k: string) => {
      if (isRemote ? !canOnlineGuess : outcome !== "playing" || isSettingSecret || curtainOpen) return;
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
    [isRemote, canOnlineGuess, outcome, isSettingSecret, curtainOpen, current.length, submitGuess],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if (isRemote ? !canOnlineGuess : isSettingSecret || curtainOpen) return;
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
  }, [isRemote, canOnlineGuess, isSettingSecret, curtainOpen, pressKey]);

  if (isRemote && onlineState.phase === "setting") {
    if (!isSpectator && localSeat === onlineState.setterSeat) {
      return (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void lockOnlineSecret();
          }}
          className="flex flex-col items-center gap-4 py-8"
        >
          <div className="text-[11px] tracking-[0.2em] text-[#86efac]">
            ROUND {onlineState.round} · YOU ARE SETTER · {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
          </div>
          <p className="text-xs text-[#a3a3a3] text-center max-w-md">
            Enter a 5-letter secret word (A–Z) for {onlineGuesserName} to crack in 6 attempts:
          </p>
          <input
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            value={secretInput}
            maxLength={5}
            autoFocus
            onChange={(e) => setSecretInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
            placeholder="5 LETTERS..."
            className="bg-[#0c0c0c] border border-[#22c55e] px-4 py-2 text-center text-base tracking-[0.35em] font-bold text-[#f2f2f2] uppercase outline-none"
          />
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setSecretInput(pickNextWord5());
              }}
              className="px-4 py-2 text-xs font-bold border border-[#282828] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
            >
              [ ↻ RANDOM 5-LETTER ]
            </button>
            <button
              type="submit"
              disabled={secretInput.length !== 5 || lockingSecret}
              className="px-5 py-2 text-xs font-bold border border-[#22c55e] text-[#22c55e] disabled:opacity-35 cursor-pointer"
            >
              {lockingSecret ? "[ HASHING... ]" : `[ LOCK SECRET FOR ${onlineGuesserName} ]`}
            </button>
          </div>
        </form>
      );
    }

    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <div className="text-[11px] tracking-[0.2em] text-[#86efac]">
          ROUND {onlineState.round} · {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
        </div>
        <div className="border border-[#1b3324] bg-[#060908] px-6 py-5 text-xs text-[#86efac]">
          WAITING FOR {onlineSetterName} TO LOCK A 5-LETTER WORD...
        </div>
      </div>
    );
  }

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

  if (!isRemote && curtainOpen) {
    return (
      <PrivacyCurtain
        nextPlayerLabel="PLAYER 2"
        accentColor="#22c55e"
        onReveal={() => setCurtainOpen(false)}
      />
    );
  }

  const activeOutcome = isRemote
    ? onlineState.phase === "won"
      ? "won"
      : onlineState.phase === "lost"
        ? "lost"
        : "playing"
    : outcome;

  const guessCount = isRemote ? onlineState.evaluatedGuesses.length : guesses.length;
  const allowKeyboardClicks = isRemote ? canOnlineGuess : activeOutcome === "playing";

  return (
    <div className="flex flex-col items-center gap-4 w-full">
      {isRemote && (
        <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] tracking-wider">
          <span className="text-[#86efac] font-bold">ROUND {onlineState.round}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#a3a3a3]">SETTER: {onlineSetterName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#fde047]">GUESSER: {onlineGuesserName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#4ade80] font-bold">
            {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
          </span>
        </div>
      )}

      <div className="text-[11px] h-4 font-bold text-[#fb7185]">{errorMsg ?? ""}</div>

      {/* 6x5 Word Grid */}
      <div className="border-2 border-[#1b3324] bg-[#060908] p-2 sm:p-3">
        <div className="grid grid-rows-6 gap-1.5">
          {Array.from({ length: 6 }).map((_, r) => {
            const onlineRow = isRemote ? onlineState.evaluatedGuesses[r] : undefined;
            const localWord = !isRemote ? guesses[r] : undefined;
            const committed = isRemote ? onlineRow?.word : localWord;
            const isPendingRow =
              isRemote &&
              r === guessCount &&
              onlineState.phase === "guessing" &&
              onlineState.pendingGuess !== null;
            const isCurrentRow =
              r === guessCount &&
              activeOutcome === "playing" &&
              !isPendingRow &&
              (!isRemote || localSeat === onlineGuesserSeat);
            const word = committed ?? (isPendingRow ? onlineState.pendingGuess! : isCurrentRow ? current : "");
            const states: TileState[] = isRemote
              ? onlineRow
                ? onlineRow.states
                : Array(5).fill("empty")
              : localWord
                ? evaluateGuess(localWord, target)
                : Array(5).fill("empty");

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
                        borderColor: (isCurrentRow || isPendingRow) && ch ? "#86efac" : st.border,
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

      {isRemote && onlineState.commitmentHash && (
        <div className="text-[10px] text-[#71717a] font-mono text-center">
          SHA256: {onlineState.commitmentHash.slice(0, 14)}...
          {onlineState.commitVerified === true && <span className="text-[#4ade80] ml-2">[VERIFIED]</span>}
          {onlineState.commitVerified === false && <span className="text-[#f43f5e] ml-2">[HASH MISMATCH]</span>}
          {activeOutcome !== "playing" && onlineState.revealedTarget && (
            <span className="text-[#86efac] ml-2 font-bold">WORD: {onlineState.revealedTarget}</span>
          )}
        </div>
      )}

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
                  disabled={!allowKeyboardClicks}
                  onClick={() => pressKey(k)}
                  className={`${
                    wide ? "px-2.5 sm:px-3 text-[10px] sm:text-xs shrink-0" : "flex-1 min-w-0 max-w-[38px] sm:w-9 sm:flex-none text-xs sm:text-sm"
                  } h-11 sm:h-10 border font-bold flex items-center justify-center ${
                    allowKeyboardClicks ? "cursor-pointer active:scale-95" : "cursor-default"
                  } transition-transform disabled:opacity-50`}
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

      {isRemote && isHost && activeOutcome !== "playing" && (
        <button
          type="button"
          onClick={() => {
            sfx.click();
            clearGuestSecretCheckpoint();
            localSecretRef.current = "";
            localSaltRef.current = "";
            lastEvalKeyRef.current = "";
            prevRowCountRef.current = 0;
            reportedRoundRef.current = 0;
            setCurrent("");
            setErrorMsg(null);
            const next = makeInitialWordCrackOnline(
              onlineState.round + 1,
              onlineState.p1Wins,
              onlineState.p2Wins,
            );
            setOnlineState(next);
            pushState(next);
          }}
          className="px-4 py-2 text-xs font-bold border border-[#22c55e] bg-[#22c55e]/15 text-[#86efac] hover:bg-[#22c55e]/25 cursor-pointer"
        >
          [ NEXT ROUND · SWAP ROLES → ]
        </button>
      )}
    </div>
  );
}
