"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchConfig, RemoteSession, SeatNumber } from "@/lib/ai/types";
import { askOllama } from "@/lib/ai/ollamaClient";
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

interface TwentyQEntry {
  q: string;
  a: "YES" | "NO" | "MAYBE" | "WRONG GUESS" | "CORRECT!";
  isGuess?: boolean;
}

interface TwentyQOnlineState {
  round: number;
  thinkerSeat: 1 | 2;
  phase: "setting" | "asking" | "answering" | "confirming_guess" | "won" | "lost";
  categoryHint: string;
  commitmentHash: string | null;
  history: TwentyQEntry[];
  pendingQuestion: string | null;
  pendingFinalGuess: string | null;
  revealedSecret: string | null;
  revealSalt: string | null;
  commitVerified: boolean | null;
  p1Wins: number;
  p2Wins: number;
}

type TwentyQIntent =
  | { type: "LOCK_SECRET"; round: number; categoryHint: string; commitmentHash: string }
  | { type: "ASK_QUESTION"; round: number; q: string }
  | { type: "SUBMIT_GUESS"; round: number; guess: string }
  | {
      type: "ANSWER_QUESTION";
      round: number;
      ans: "YES" | "NO" | "MAYBE";
      revealedSecret?: string;
      revealSalt?: string;
    }
  | {
      type: "RESOLVE_GUESS";
      round: number;
      correct: boolean;
      revealedSecret?: string;
      revealSalt?: string;
    };

function makeInitialTwentyQOnline(round: number, p1Wins = 0, p2Wins = 0): TwentyQOnlineState {
  return {
    round,
    thinkerSeat: round % 2 === 1 ? 1 : 2,
    phase: "setting",
    categoryHint: "",
    commitmentHash: null,
    history: [],
    pendingQuestion: null,
    pendingFinalGuess: null,
    revealedSecret: null,
    revealSalt: null,
    commitVerified: null,
    p1Wins,
    p2Wins,
  };
}

interface TreeNode {
  q?: string;
  yes?: TreeNode;
  no?: TreeNode;
  guess?: string;
}

const FALLBACK_TREE: TreeNode = {
  q: "Is it a living creature or organism?",
  yes: {
    q: "Is it an animal (not a plant or fungus)?",
    yes: {
      q: "Does it live primarily in water?",
      yes: {
        q: "Is it a mammal (breathes air, like a dolphin or whale)?",
        yes: { guess: "a Dolphin or Whale" },
        no: { guess: "a Shark, Octopus, or Sea Turtle" },
      },
      no: {
        q: "Can it fly?",
        yes: {
          q: "Is it a bird of prey or nocturnal bird?",
          yes: { guess: "an Eagle or Owl" },
          no: { guess: "a Sparrow, Butterfly, or Bee" },
        },
        no: {
          q: "Is it smaller than a house cat?",
          yes: { guess: "a Frog, Hamster, or Lizard" },
          no: {
            q: "Is it commonly kept as a house pet?",
            yes: { guess: "a Dog or Cat" },
            no: { guess: "a Lion, Elephant, or Bear" },
          },
        },
      },
    },
    no: {
      q: "Does it produce flowers or fruit?",
      yes: { guess: "a Rose, Sunflower, or Apple Tree" },
      no: { guess: "a Pine Tree, Fern, or Mushroom" },
    },
  },
  no: {
    q: "Is it powered by electricity or a battery?",
    yes: {
      q: "Can you carry it easily in one hand?",
      yes: {
        q: "Does it have a touchscreen?",
        yes: { guess: "a Smartphone" },
        no: { guess: "Wireless Earbuds or a Smartwatch" },
      },
      no: {
        q: "Does it have a keyboard or screen you work on?",
        yes: { guess: "a Laptop or Desktop Monitor" },
        no: { guess: "a Microwave, Fridge, or Game Console" },
      },
    },
    no: {
      q: "Can you eat or drink it?",
      yes: {
        q: "Is it a drink?",
        yes: { guess: "Coffee, Tea, or Water" },
        no: { guess: "Pizza, Burger, or Chocolate" },
      },
      no: {
        q: "Is it larger than a bicycle?",
        yes: { guess: "a Car, House, or Mountain" },
        no: {
          q: "Do you read or write with it?",
          yes: { guess: "a Book or Pen" },
          no: { guess: "a Guitar, Wristwatch, or Key" },
        },
      },
    },
  },
};

const PULSE_FRAMES = [
  "·  ·  ◈  ·  ·",
  "·  ◈  ◉  ◈  ·",
  "◈  ◉  *  ◉  ◈",
  "·  ◈  ◉  ◈  ·",
];

const FOLLOWUP_QUESTIONS = [
  "Is it typically found outdoors or in nature?",
  "Is it larger than a backpack?",
  "Does it usually weigh less than 2 kilograms?",
  "Is it commonly used in everyday daily life?",
  "Would most people recognize it by a distinct sound or smell?",
  "Can it fit inside a pocket?",
];

function sanitizeOllamaReply(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\*\*/g, "")
    .trim();
}

function parseGuessReply(clean: string): string | null {
  const m = clean.match(/^\s*GUESS\s*:\s*(.+)$/im);
  return m ? m[1].trim() : null;
}

export function TwentyQuestionsGame({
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
  const [history, setHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [currentQ, setCurrentQ] = useState<string>(FALLBACK_TREE.q ?? "Is it a living creature or organism?");
  const [treeNode, setTreeNode] = useState<TreeNode | null>(FALLBACK_TREE);
  const [followupIdx, setFollowupIdx] = useState(0);
  const [pendingGuess, setPendingGuess] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [finished, setFinished] = useState<string | null>(null);
  const [pulseIdx, setPulseIdx] = useState(0);

  // Friend Pass & Play mode state
  const [secretWord, setSecretWord] = useState("");
  const [secretLocked, setSecretLocked] = useState(false);
  const [curtainOpen, setCurtainOpen] = useState(false);
  const [friendGuess, setFriendGuess] = useState("");
  const [friendClues, setFriendClues] = useState<string[]>([]);
  const [friendOver, setFriendOver] = useState<string | null>(null);

  // Online zero-leak commit-reveal Q&A state
  const [onlineState, setOnlineState] = useState<TwentyQOnlineState>(() =>
    makeInitialTwentyQOnline(roundIndex + 1),
  );
  const [categoryInput, setCategoryInput] = useState("");
  const [questionInput, setQuestionInput] = useState("");
  const [finalGuessInput, setFinalGuessInput] = useState("");
  const [lockingSecret, setLockingSecret] = useState(false);
  const [myLocalSecretDisplay, setMyLocalSecretDisplay] = useState("");

  const localSecretRef = useRef<string>("");
  const localSaltRef = useRef<string>("");
  const reportedRoundRef = useRef<number>(0);
  const prevHistLenRef = useRef<number>(0);
  const guestHandlerRef = useRef<(action: TwentyQIntent, fromSeat: SeatNumber) => void>(() => {});

  const getSnapshot = useCallback(() => onlineState, [onlineState]);

  const applySnapshot = useCallback(
    (snap: TwentyQOnlineState) => {
      setOnlineState(snap);

      if (snap.phase === "setting") {
        reportedRoundRef.current = 0;
        prevHistLenRef.current = 0;
        setQuestionInput("");
        setFinalGuessInput("");
        setMyLocalSecretDisplay("");
      } else {
        if (snap.history.length > prevHistLenRef.current && snap.phase === "asking") {
          sfx.click();
        }
        const mySeat = remote?.localSeat ?? 1;
        if (mySeat === snap.thinkerSeat && !localSecretRef.current && remote?.roomCode) {
          const restored = readGuestSecretCheckpoint(remote.roomCode, "twenty-q", snap.round);
          if (restored) {
            localSecretRef.current = restored.secret;
            localSaltRef.current = restored.salt;
            setMyLocalSecretDisplay(restored.displayLabel || restored.secret);
          }
        }
      }
      prevHistLenRef.current = snap.history.length;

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
          const guesserSeat: 1 | 2 = snap.thinkerSeat === 1 ? 2 : 1;
          const winnerSeat = snap.phase === "won" ? guesserSeat : snap.thinkerSeat;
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
    },
    [remote, onMatchEnd, onScoreChange],
  );

  const { isRemote, isHost, isSpectator, localSeat, pushState, sendIntent } = useRemoteGameSync<
    TwentyQOnlineState,
    TwentyQIntent
  >({
    gameId: "twenty-q",
    remote,
    getSnapshot,
    applySnapshot,
    onGuestIntent: (action, fromSeat) => guestHandlerRef.current(action, fromSeat),
    getHostCheckpoint: () => ({
      onlineState,
      localSecret: localSecretRef.current,
      localSalt: localSaltRef.current,
      displayLabel: myLocalSecretDisplay,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        onlineState: TwentyQOnlineState;
        localSecret: string;
        localSalt: string;
        displayLabel: string;
      };
      localSecretRef.current = cp.localSecret || "";
      localSaltRef.current = cp.localSalt || "";
      setMyLocalSecretDisplay(cp.displayLabel || cp.localSecret || "");
      setOnlineState(cp.onlineState);
    },
  });

  const p1Name = remote?.seats?.[1]?.name || (isRemote ? "HOST" : "P1");
  const p2Name = remote?.seats?.[2]?.name || (isRemote ? "PLAYER 2" : "P2");
  const onlineGuesserSeat: 1 | 2 = onlineState.thinkerSeat === 1 ? 2 : 1;
  const onlineThinkerName = onlineState.thinkerSeat === 1 ? p1Name : p2Name;
  const onlineGuesserName = onlineGuesserSeat === 1 ? p1Name : p2Name;

  const finishOnlineRoundHost = useCallback(
    async (
      state: TwentyQOnlineState,
      nextHist: TwentyQEntry[],
      phaseOutcome: "won" | "lost",
      revealedSecret?: string,
      revealSalt?: string,
    ) => {
      const guesserSeat: 1 | 2 = state.thinkerSeat === 1 ? 2 : 1;
      const candidate = (revealedSecret || "").trim().toUpperCase();
      const salt = revealSalt || "";
      const verified =
        candidate.length > 0 && state.commitmentHash
          ? await verifyCommitment(candidate, salt, state.commitmentHash)
          : false;

      const winnerSeat: 1 | 2 = phaseOutcome === "won" ? guesserSeat : state.thinkerSeat;
      const nextP1Wins = state.p1Wins + (winnerSeat === 1 ? 1 : 0);
      const nextP2Wins = state.p2Wins + (winnerSeat === 2 ? 1 : 0);

      const nextState: TwentyQOnlineState = {
        ...state,
        phase: phaseOutcome,
        history: nextHist,
        pendingQuestion: null,
        pendingFinalGuess: null,
        revealedSecret: candidate || null,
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
        onMatchEnd?.({ kind: "win" });
      } else {
        sfx.lose();
        onMatchEnd?.({ kind: "lose" });
      }
      if (candidate) {
        onCommentary(
          phaseOutcome === "won"
            ? `${onlineGuesserName} guessed "${candidate}" in ${nextHist.length} turns!`
            : `20 questions exhausted — the secret was "${candidate}".`,
        );
      }
    },
    [onCommentary, onMatchEnd, onScoreChange, onlineGuesserName, pushState],
  );

  useEffect(() => {
    guestHandlerRef.current = (action, fromSeat) => {
      if (!isHost) return;
      if (action.type === "LOCK_SECRET") {
        if (
          onlineState.phase !== "setting" ||
          fromSeat !== onlineState.thinkerSeat ||
          action.round !== onlineState.round ||
          !action.commitmentHash
        ) {
          return;
        }
        sfx.click();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          categoryHint: action.categoryHint.trim().slice(0, 60) || "Mystery Subject",
          commitmentHash: action.commitmentHash,
          history: [],
          pendingQuestion: null,
          pendingFinalGuess: null,
          revealedSecret: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "ASK_QUESTION") {
        const guesserSeat: 1 | 2 = onlineState.thinkerSeat === 1 ? 2 : 1;
        const cleanQ = action.q.trim().slice(0, 140);
        if (
          onlineState.phase !== "asking" ||
          fromSeat !== guesserSeat ||
          action.round !== onlineState.round ||
          !cleanQ ||
          onlineState.history.length >= 20
        ) {
          return;
        }
        sfx.click();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "answering",
          pendingQuestion: cleanQ,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "SUBMIT_GUESS") {
        const guesserSeat: 1 | 2 = onlineState.thinkerSeat === 1 ? 2 : 1;
        const cleanG = action.guess.trim().slice(0, 80);
        if (
          onlineState.phase !== "asking" ||
          fromSeat !== guesserSeat ||
          action.round !== onlineState.round ||
          !cleanG ||
          onlineState.history.length >= 20
        ) {
          return;
        }
        sfx.click();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "confirming_guess",
          pendingFinalGuess: cleanG,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "ANSWER_QUESTION") {
        if (
          onlineState.phase !== "answering" ||
          fromSeat !== onlineState.thinkerSeat ||
          action.round !== onlineState.round ||
          !onlineState.pendingQuestion
        ) {
          return;
        }
        const nextHist: TwentyQEntry[] = [
          ...onlineState.history,
          { q: onlineState.pendingQuestion, a: action.ans },
        ];
        if (nextHist.length >= 20) {
          void finishOnlineRoundHost(
            onlineState,
            nextHist,
            "lost",
            action.revealedSecret,
            action.revealSalt,
          );
          return;
        }
        sfx.click();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          history: nextHist,
          pendingQuestion: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (action.type === "RESOLVE_GUESS") {
        if (
          onlineState.phase !== "confirming_guess" ||
          fromSeat !== onlineState.thinkerSeat ||
          action.round !== onlineState.round ||
          !onlineState.pendingFinalGuess
        ) {
          return;
        }
        const nextHist: TwentyQEntry[] = [
          ...onlineState.history,
          {
            q: `GUESS: Is it ${onlineState.pendingFinalGuess}?`,
            a: action.correct ? "CORRECT!" : "WRONG GUESS",
            isGuess: true,
          },
        ];
        if (action.correct) {
          void finishOnlineRoundHost(
            onlineState,
            nextHist,
            "won",
            action.revealedSecret,
            action.revealSalt,
          );
          return;
        }
        if (nextHist.length >= 20) {
          void finishOnlineRoundHost(
            onlineState,
            nextHist,
            "lost",
            action.revealedSecret,
            action.revealSalt,
          );
          return;
        }
        sfx.error();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          history: nextHist,
          pendingFinalGuess: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      }
    };
  }, [isHost, onlineState, finishOnlineRoundHost, pushState]);

  useEffect(() => {
    const id = setInterval(() => setPulseIdx((i) => (i + 1) % PULSE_FRAMES.length), 360);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (isRemote) {
      if (onlineState.phase === "setting") {
        onStatusChange(
          localSeat === onlineState.thinkerSeat
            ? `ROUND ${onlineState.round}: LOCK YOUR SECRET FOR ${onlineGuesserName}`
            : `ROUND ${onlineState.round}: WAITING FOR ${onlineThinkerName} TO THINK OF SOMETHING...`,
        );
      } else if (onlineState.phase === "won") {
        onStatusChange(
          `${onlineGuesserName} GUESSED IT IN ${onlineState.history.length}/20! (${onlineState.revealedSecret ?? ""})`,
        );
      } else if (onlineState.phase === "lost") {
        onStatusChange(
          `20 QUESTIONS USED — ${onlineThinkerName} WINS! (${onlineState.revealedSecret ?? ""})`,
        );
      } else if (onlineState.phase === "answering") {
        onStatusChange(
          localSeat === onlineState.thinkerSeat
            ? `ANSWER Q#${onlineState.history.length + 1} FROM ${onlineGuesserName}`
            : `WAITING FOR ${onlineThinkerName} TO ANSWER Q#${onlineState.history.length + 1}...`,
        );
      } else if (onlineState.phase === "confirming_guess") {
        onStatusChange(
          localSeat === onlineState.thinkerSeat
            ? `CONFIRM FINAL GUESS FROM ${onlineGuesserName}!`
            : `${onlineThinkerName} CHECKING FINAL GUESS...`,
        );
      } else {
        onStatusChange(
          isSpectator
            ? `SPECTATING · Q${Math.min(20, onlineState.history.length + 1)}/20`
            : localSeat === onlineGuesserSeat
              ? `Q${Math.min(20, onlineState.history.length + 1)}/20 · ASK ${onlineThinkerName} OR GUESS`
              : `${onlineGuesserName} FORMING Q${Math.min(20, onlineState.history.length + 1)}/20...`,
        );
      }
      return;
    }

    if (config.opponent === "friend") {
      if (friendOver) onStatusChange(friendOver);
      else
        onStatusChange(
          secretLocked
            ? `PASS & PLAY · ${20 - friendClues.length} QUESTIONS LEFT`
            : "PLAYER 1: ENTER SECRET WORD (HIDE SCREEN)",
        );
    } else if (finished) {
      onStatusChange(finished);
    } else if (pendingGuess) {
      onStatusChange("CONFIRM MY GUESS!");
    } else {
      onStatusChange(`QUESTION ${Math.min(20, history.length + 1)} / 20 · MIND-READER`);
    }
  }, [
    isRemote,
    onlineState.phase,
    onlineState.round,
    onlineState.thinkerSeat,
    onlineState.history.length,
    onlineState.revealedSecret,
    localSeat,
    onlineGuesserName,
    onlineThinkerName,
    onlineGuesserSeat,
    isSpectator,
    config.opponent,
    secretLocked,
    friendClues.length,
    friendOver,
    finished,
    pendingGuess,
    history.length,
    onStatusChange,
  ]);

  const handleOllamaResponse = (rawReply: string | null, nextHist: Array<{ q: string; a: string }>) => {
    if (!rawReply) return false;
    const clean = sanitizeOllamaReply(rawReply);
    if (!clean) return false;
    const guessedItem = parseGuessReply(clean);
    if (guessedItem) {
      setPendingGuess(`Is it ${guessedItem.replace(/^\s*is it\s+/i, "").replace(/\?+$/, "")}?`);
      return true;
    }
    if (nextHist.length >= 20) {
      setFinished("20 QUESTIONS USED — YOU STUMPED ME!");
      sfx.win();
      onMatchEnd?.({ kind: "win" });
      return true;
    }
    setCurrentQ(clean);
    return true;
  };

  const askNextViaOllama = async (hist: Array<{ q: string; a: string }>) => {
    setThinking(true);
    const transcript = hist.map((h, i) => `Q${i + 1}: ${h.q} -> ${h.a}`).join("\n");
    const prompt = `We are playing 20 Questions. Here is the Q&A so far:\n${transcript}\nAsk ONE sharp yes/no question to narrow it down, OR if you are >=80% sure (or at Q20), make your final guess starting with "GUESS: ". Keep it under 18 words.`;
    const reply = await askOllama(
      config.ollamaModel || "llama3.2:3b",
      "You are an expert 20 Questions mind-reader. Reply directly with either one yes/no question or 'GUESS: <item>'.",
      prompt,
    );
    setThinking(false);
    return reply;
  };

  const advanceOfflineStep = (ans: "YES" | "NO" | "MAYBE", nextHist: Array<{ q: string; a: string }>) => {
    if (nextHist.length >= 20) {
      sfx.win();
      setFinished("20 QUESTIONS USED — YOU STUMPED ME!");
      onMatchEnd?.({ kind: "win" });
      return;
    }
    if (treeNode) {
      const branch =
        ans === "NO"
          ? treeNode.no
          : ans === "MAYBE" && treeNode.no?.q
            ? treeNode.no
            : treeNode.yes;
      if (branch?.guess) {
        setTreeNode(null);
        setPendingGuess(`Is it ${branch.guess}?`);
        return;
      }
      if (branch?.q) {
        setTreeNode(branch);
        setCurrentQ(branch.q);
        return;
      }
    }
    setTreeNode(null);
    if (followupIdx < FOLLOWUP_QUESTIONS.length) {
      setCurrentQ(FOLLOWUP_QUESTIONS[followupIdx]);
      setFollowupIdx((idx) => idx + 1);
    } else {
      sfx.win();
      setFinished("YOU STUMPED THE OFFLINE TREE — YOU WIN! (TRY LOCAL OLLAMA FOR OPEN-ENDED PLAY)");
      onMatchEnd?.({ kind: "win" });
    }
  };

  const answerAi = async (ans: "YES" | "NO" | "MAYBE") => {
    if (thinking || finished || pendingGuess) return;
    sfx.click();
    const nextHist = [...history, { q: currentQ, a: ans }];
    setHistory(nextHist);

    if (config.opponent === "ollama") {
      const reply = await askNextViaOllama(nextHist);
      if (handleOllamaResponse(reply, nextHist)) return;
      onCommentary("Ollama did not reply in time — switched to local tree.");
    }

    advanceOfflineStep(ans, nextHist);
  };

  const submitFriendGuess = () => {
    if (friendOver || !friendGuess.trim() || friendClues.length >= 20) return;
    const guess = friendGuess.trim();
    if (guess.toLowerCase() === secretWord.trim().toLowerCase()) {
      sfx.win();
      setFriendClues((p) => [...p, `${guess} -> CORRECT!`]);
      setFriendOver(`PLAYER 2 CRACKED IT IN ${friendClues.length + 1} QUESTIONS! (${secretWord})`);
      onMatchEnd?.({ kind: "win" });
    } else {
      const nextCount = friendClues.length + 1;
      setFriendClues((p) => [...p, guess]);
      if (nextCount >= 20) {
        sfx.lose();
        setFriendOver(`OUT OF QUESTIONS! PLAYER 1 WINS — WORD WAS "${secretWord.toUpperCase()}"`);
        onMatchEnd?.({ kind: "win" });
      } else {
        sfx.click();
      }
    }
    setFriendGuess("");
  };

  const lockOnlineSecret = async () => {
    const clean = secretWord.trim().slice(0, 48);
    if (!clean || lockingSecret) return;
    setLockingSecret(true);
    try {
      const { salt, hash } = await createCommitment(clean);
      localSecretRef.current = clean.toUpperCase();
      localSaltRef.current = salt;
      setMyLocalSecretDisplay(clean.toUpperCase());
      if (remote?.roomCode) {
        saveGuestSecretCheckpoint({
          roomCode: remote.roomCode,
          gameId: "twenty-q",
          round: onlineState.round,
          secret: clean.toUpperCase(),
          salt,
          displayLabel: clean.toUpperCase(),
        });
      }
      setSecretWord("");
      const hintText = categoryInput.trim().slice(0, 60) || "Mystery Subject";
      setCategoryInput("");
      sfx.click();

      if (isHost && onlineState.thinkerSeat === 1) {
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          categoryHint: hintText,
          commitmentHash: hash,
          history: [],
          pendingQuestion: null,
          pendingFinalGuess: null,
          revealedSecret: null,
          revealSalt: null,
          commitVerified: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      } else if (!isHost && localSeat === onlineState.thinkerSeat) {
        sendIntent({
          type: "LOCK_SECRET",
          round: onlineState.round,
          categoryHint: hintText,
          commitmentHash: hash,
        });
      }
    } finally {
      setLockingSecret(false);
    }
  };

  const askOnlineQuestion = () => {
    const cleanQ = questionInput.trim().slice(0, 140);
    if (
      !cleanQ ||
      isSpectator ||
      localSeat !== onlineGuesserSeat ||
      onlineState.phase !== "asking" ||
      onlineState.history.length >= 20
    ) {
      return;
    }
    setQuestionInput("");
    sfx.click();
    if (isHost) {
      const nextState: TwentyQOnlineState = {
        ...onlineState,
        phase: "answering",
        pendingQuestion: cleanQ,
      };
      setOnlineState(nextState);
      pushState(nextState);
    } else {
      sendIntent({ type: "ASK_QUESTION", round: onlineState.round, q: cleanQ });
    }
  };

  const submitOnlineFinalGuess = () => {
    const cleanG = finalGuessInput.trim().slice(0, 80);
    if (
      !cleanG ||
      isSpectator ||
      localSeat !== onlineGuesserSeat ||
      onlineState.phase !== "asking" ||
      onlineState.history.length >= 20
    ) {
      return;
    }
    setFinalGuessInput("");
    sfx.click();
    if (isHost) {
      const nextState: TwentyQOnlineState = {
        ...onlineState,
        phase: "confirming_guess",
        pendingFinalGuess: cleanG,
      };
      setOnlineState(nextState);
      pushState(nextState);
    } else {
      sendIntent({ type: "SUBMIT_GUESS", round: onlineState.round, guess: cleanG });
    }
  };

  const answerOnlineQuestion = (ans: "YES" | "NO" | "MAYBE") => {
    if (
      isSpectator ||
      localSeat !== onlineState.thinkerSeat ||
      onlineState.phase !== "answering" ||
      !onlineState.pendingQuestion
    ) {
      return;
    }
    const nextLen = onlineState.history.length + 1;
    const isFinalQ = nextLen >= 20;
    if (isHost) {
      const nextHist: TwentyQEntry[] = [
        ...onlineState.history,
        { q: onlineState.pendingQuestion, a: ans },
      ];
      if (isFinalQ) {
        void finishOnlineRoundHost(
          onlineState,
          nextHist,
          "lost",
          localSecretRef.current,
          localSaltRef.current,
        );
      } else {
        sfx.click();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          history: nextHist,
          pendingQuestion: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      }
    } else {
      sfx.click();
      sendIntent({
        type: "ANSWER_QUESTION",
        round: onlineState.round,
        ans,
        ...(isFinalQ
          ? { revealedSecret: localSecretRef.current, revealSalt: localSaltRef.current }
          : {}),
      });
    }
  };

  const resolveOnlineFinalGuess = (correct: boolean) => {
    if (
      isSpectator ||
      localSeat !== onlineState.thinkerSeat ||
      onlineState.phase !== "confirming_guess" ||
      !onlineState.pendingFinalGuess
    ) {
      return;
    }
    const nextLen = onlineState.history.length + 1;
    const endsRound = correct || nextLen >= 20;
    if (isHost) {
      const nextHist: TwentyQEntry[] = [
        ...onlineState.history,
        {
          q: `GUESS: Is it ${onlineState.pendingFinalGuess}?`,
          a: correct ? "CORRECT!" : "WRONG GUESS",
          isGuess: true,
        },
      ];
      if (endsRound) {
        void finishOnlineRoundHost(
          onlineState,
          nextHist,
          correct ? "won" : "lost",
          localSecretRef.current,
          localSaltRef.current,
        );
      } else {
        sfx.error();
        const nextState: TwentyQOnlineState = {
          ...onlineState,
          phase: "asking",
          history: nextHist,
          pendingFinalGuess: null,
        };
        setOnlineState(nextState);
        pushState(nextState);
      }
    } else {
      if (correct) sfx.win();
      else sfx.error();
      sendIntent({
        type: "RESOLVE_GUESS",
        round: onlineState.round,
        correct,
        ...(endsRound
          ? { revealedSecret: localSecretRef.current, revealSalt: localSaltRef.current }
          : {}),
      });
    }
  };

  if (isRemote) {
    if (onlineState.phase === "setting") {
      if (!isSpectator && localSeat === onlineState.thinkerSeat) {
        return (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void lockOnlineSecret();
            }}
            className="flex flex-col items-center gap-4 py-6 max-w-md mx-auto"
          >
            <div className="text-[11px] tracking-[0.2em] text-[#2dd4bf]">
              ROUND {onlineState.round} · YOU ARE THINKER · {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
            </div>
            <p className="text-xs text-[#a7f3d0] text-center">
              Think of a person, place, animal, or object for {onlineGuesserName} to deduce in 20 yes/no questions. Stored only in your browser (SHA-256 committed).
            </p>
            <input
              type="text"
              autoComplete="off"
              enterKeyHint="next"
              maxLength={48}
              value={secretWord}
              onChange={(e) => setSecretWord(e.target.value)}
              placeholder="Secret thing..."
              className="w-full max-w-xs bg-[#070707] border border-[#14b8a6] px-4 py-2 text-base sm:text-sm text-[#ededed] outline-none"
            />
            <input
              type="text"
              autoComplete="off"
              enterKeyHint="done"
              maxLength={60}
              value={categoryInput}
              onChange={(e) => setCategoryInput(e.target.value)}
              placeholder="Optional category hint (e.g. Animal, Film, Food)..."
              className="w-full max-w-xs bg-[#070707] border border-[#242424] px-4 py-2 text-base sm:text-xs text-[#ededed] outline-none"
            />
            <button
              type="submit"
              disabled={!secretWord.trim() || lockingSecret}
              className="px-5 py-2 text-xs font-bold border border-[#a7f3d0] text-[#a7f3d0] disabled:opacity-30 cursor-pointer"
            >
              {lockingSecret ? "[ COMMITTING HASH... ]" : `[ LOCK SECRET FOR ${onlineGuesserName} ]`}
            </button>
          </form>
        );
      }
      return (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <div className="text-[11px] tracking-[0.2em] text-[#2dd4bf]">
            ROUND {onlineState.round} · {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
          </div>
          <div className="border border-[#134e4a] bg-[#050a0b] px-6 py-5 text-xs text-[#a7f3d0]">
            WAITING FOR {onlineThinkerName} TO THINK OF A SECRET...
          </div>
        </div>
      );
    }

    const questionsRemaining = Math.max(0, 20 - onlineState.history.length);
    const roundDone = onlineState.phase === "won" || onlineState.phase === "lost";

    return (
      <div className="flex flex-col items-center gap-4 max-w-xl mx-auto w-full">
        <div className="flex flex-wrap items-center justify-center gap-3 text-[11px] tracking-wider">
          <span className="text-[#2dd4bf] font-bold">ROUND {onlineState.round}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#a3a3a3]">THINKER: {onlineThinkerName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#a7f3d0]">GUESSER: {onlineGuesserName}</span>
          <span className="text-[#52525b]">|</span>
          <span className="text-[#4ade80] font-bold">
            {p1Name} {onlineState.p1Wins} – {onlineState.p2Wins} {p2Name}
          </span>
        </div>

        <div className="w-full border-2 border-[#134e4a] bg-[#050a0b] p-4 sm:p-5 text-center space-y-2">
          <div className="text-[10px] tracking-[0.25em] text-[#14b8a6]">
            CATEGORY: {onlineState.categoryHint.toUpperCase()} · {questionsRemaining} LEFT
          </div>

          {!isSpectator && localSeat === onlineState.thinkerSeat && myLocalSecretDisplay && !roundDone && (
            <div className="text-[11px] text-[#fde047]">
              YOUR PRIVATE SECRET: <span className="font-bold">{myLocalSecretDisplay}</span>
            </div>
          )}

          {onlineState.phase === "answering" && (
            <p className="text-sm sm:text-base font-bold text-[#a7f3d0]">
              Q#{onlineState.history.length + 1}: &ldquo;{onlineState.pendingQuestion}&rdquo;
            </p>
          )}
          {onlineState.phase === "confirming_guess" && (
            <p className="text-sm sm:text-base font-bold text-[#fde047]">
              FINAL GUESS #{onlineState.history.length + 1}: &ldquo;Is it {onlineState.pendingFinalGuess}?&rdquo;
            </p>
          )}
          {onlineState.phase === "asking" && (
            <p className="text-xs sm:text-sm text-[#a7f3d0]">
              {localSeat === onlineGuesserSeat
                ? `Ask ${onlineThinkerName} a yes/no question or submit your final guess.`
                : `Waiting for ${onlineGuesserName} (Question ${onlineState.history.length + 1}/20)...`}
            </p>
          )}
          {roundDone && (
            <p className="text-sm sm:text-base font-bold text-[#a7f3d0]">
              {onlineState.phase === "won"
                ? `${onlineGuesserName} SOLVED "${onlineState.revealedSecret ?? ""}" IN ${onlineState.history.length} TURNS!`
                : `20 QUESTIONS USED — ${onlineThinkerName} WINS! SECRET: "${onlineState.revealedSecret ?? ""}"`}
            </p>
          )}

          {onlineState.commitmentHash && (
            <div className="text-[10px] text-[#71717a] font-mono pt-1">
              SHA256: {onlineState.commitmentHash.slice(0, 12)}...
              {onlineState.commitVerified === true && <span className="text-[#4ade80] ml-2">[VERIFIED]</span>}
              {onlineState.commitVerified === false && <span className="text-[#f43f5e] ml-2">[HASH MISMATCH]</span>}
            </div>
          )}
        </div>

        {/* Guesser Controls */}
        {!isSpectator && localSeat === onlineGuesserSeat && onlineState.phase === "asking" && (
          <div className="w-full space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={140}
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") askOnlineQuestion();
                }}
                placeholder="Ask a yes/no question..."
                className="flex-1 min-w-0 bg-[#070707] border border-[#14b8a6] px-3 py-2 text-base sm:text-xs text-[#ededed] outline-none"
              />
              <button
                type="button"
                disabled={!questionInput.trim()}
                onClick={askOnlineQuestion}
                className="shrink-0 px-4 py-2 text-xs font-bold border border-[#2dd4bf] text-[#a7f3d0] hover:bg-teal-500/15 disabled:opacity-35 cursor-pointer"
              >
                [ ASK Q#{onlineState.history.length + 1} ]
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={80}
                value={finalGuessInput}
                onChange={(e) => setFinalGuessInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submitOnlineFinalGuess();
                }}
                placeholder="Or make a Final Guess (e.g. Penguin)..."
                className="flex-1 min-w-0 bg-[#070707] border border-[#eab308]/50 px-3 py-2 text-base sm:text-xs text-[#ededed] outline-none"
              />
              <button
                type="button"
                disabled={!finalGuessInput.trim()}
                onClick={submitOnlineFinalGuess}
                className="shrink-0 px-4 py-2 text-xs font-bold border border-[#fde047] text-[#fde047] hover:bg-yellow-500/10 disabled:opacity-35 cursor-pointer"
              >
                [ FINAL GUESS ]
              </button>
            </div>
          </div>
        )}

        {/* Thinker Answer Controls */}
        {!isSpectator && localSeat === onlineState.thinkerSeat && onlineState.phase === "answering" && (
          <div className="flex items-center gap-3">
            {(["YES", "NO", "MAYBE"] as const).map((ans) => (
              <button
                key={ans}
                type="button"
                onClick={() => answerOnlineQuestion(ans)}
                className="px-5 py-2.5 text-xs font-bold border border-[#2dd4bf] text-[#a7f3d0] hover:bg-teal-500/15 cursor-pointer"
              >
                [ {ans} ]
              </button>
            ))}
          </div>
        )}

        {/* Thinker Guess Confirmation Controls */}
        {!isSpectator && localSeat === onlineState.thinkerSeat && onlineState.phase === "confirming_guess" && (
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => resolveOnlineFinalGuess(true)}
              className="px-4 py-2.5 text-xs font-bold border border-[#34d399] text-[#34d399] hover:bg-emerald-500/10 cursor-pointer"
            >
              [ YES, CRACKED IT! ]
            </button>
            <button
              type="button"
              onClick={() => resolveOnlineFinalGuess(false)}
              className="px-4 py-2.5 text-xs font-bold border border-[#fb7185] text-[#fb7185] hover:bg-rose-500/10 cursor-pointer"
            >
              [ NO, WRONG GUESS ]
            </button>
          </div>
        )}

        {onlineState.history.length > 0 && (
          <div className="w-full border border-[#1a2e2e] bg-[#070707] p-3 max-h-48 overflow-y-auto text-[11px] space-y-1 text-[#a3a3a3]">
            {onlineState.history.map((h, i) => (
              <div key={i}>
                <span className="text-[#14b8a6]">#{i + 1}:</span> {h.q} →{" "}
                <span
                  className="font-bold"
                  style={{
                    color: h.a === "CORRECT!" ? "#4ade80" : h.a === "WRONG GUESS" ? "#fb7185" : "#ededed",
                  }}
                >
                  {h.a}
                </span>
              </div>
            ))}
          </div>
        )}

        {isHost && roundDone && (
          <button
            type="button"
            onClick={() => {
              sfx.click();
              clearGuestSecretCheckpoint();
              localSecretRef.current = "";
              localSaltRef.current = "";
              reportedRoundRef.current = 0;
              prevHistLenRef.current = 0;
              setMyLocalSecretDisplay("");
              setSecretWord("");
              setCategoryInput("");
              setQuestionInput("");
              setFinalGuessInput("");
              const next = makeInitialTwentyQOnline(
                onlineState.round + 1,
                onlineState.p1Wins,
                onlineState.p2Wins,
              );
              setOnlineState(next);
              pushState(next);
            }}
            className="px-4 py-2 text-xs font-bold border border-[#2dd4bf] bg-[#2dd4bf]/15 text-[#a7f3d0] hover:bg-[#2dd4bf]/25 cursor-pointer"
          >
            [ NEXT ROUND · SWAP ROLES → ]
          </button>
        )}
      </div>
    );
  }

  if (config.opponent === "friend") {
    if (!secretLocked) {
      return (
        <div className="flex flex-col items-center gap-4 py-6">
          <p className="text-xs text-[#a7f3d0]">
            PLAYER 1: Type a secret word, lock it, then pass to Player 2.
          </p>
          <input
            type="password"
            autoComplete="off"
            enterKeyHint="done"
            value={secretWord}
            onChange={(e) => setSecretWord(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && secretWord.trim()) {
                sfx.click();
                setSecretLocked(true);
                setCurtainOpen(false);
              }
            }}
            placeholder="Secret word..."
            className="w-full max-w-xs bg-[#070707] border border-[#14b8a6] px-4 py-2 text-base sm:text-sm text-[#ededed] outline-none"
          />
          <button
            type="button"
            disabled={!secretWord.trim()}
            onClick={() => {
              sfx.click();
              setSecretLocked(true);
              setCurtainOpen(false);
            }}
            className="px-5 py-2 text-xs font-bold border border-[#a7f3d0] text-[#a7f3d0] disabled:opacity-30 cursor-pointer"
          >
            [ LOCK SECRET &amp; PASS TO P2 ]
          </button>
        </div>
      );
    }

    if (!curtainOpen) {
      return (
        <PrivacyCurtain
          nextPlayerLabel="PLAYER 2 (GUESSER)"
          accentColor="#a7f3d0"
          onReveal={() => setCurtainOpen(true)}
        />
      );
    }

    return (
      <div className="flex flex-col items-center gap-4 max-w-lg mx-auto">
        <div className="w-full border border-[#14b8a6]/40 bg-[#050a0b] p-4 space-y-2">
          <div className="text-xs text-[#7a7a7a]">P2 QUESTIONS / GUESS LOG:</div>
          {friendClues.length === 0 ? (
            <div className="text-xs text-[#7a7a7a] opacity-60">
              Ask Player 1 verbally or enter guesses below.
            </div>
          ) : (
            friendClues.map((c, i) => (
              <div key={i} className="text-xs text-[#a7f3d0]">
                #{i + 1}: {c}
              </div>
            ))
          )}
        </div>
        {!friendOver && (
          <div className="flex gap-2 w-full">
            <input
              type="text"
              value={friendGuess}
              onChange={(e) => setFriendGuess(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitFriendGuess();
              }}
              placeholder="Log a question or type final guess..."
              className="flex-1 min-w-0 bg-[#070707] border border-[#242424] px-3 py-2 text-base sm:text-xs outline-none"
            />
            <button
              type="button"
              onClick={submitFriendGuess}
              className="shrink-0 px-4 py-2 text-xs font-bold border border-[#a7f3d0] text-[#a7f3d0] cursor-pointer"
            >
              [ SUBMIT ]
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-6 max-w-xl mx-auto">
      <div className="w-full border-2 border-[#134e4a] bg-[#050a0b] p-6 text-center space-y-4">
        <div className="text-xs tracking-[0.35em] text-[#2dd4bf] opacity-80">
          {PULSE_FRAMES[pulseIdx]}
        </div>
        <div className="text-[11px] tracking-widest text-[#14b8a6]">
          ◈ {config.opponent === "ollama" ? `OLLAMA (${config.ollamaModel})` : "LUNA DECISION ENGINE"}
        </div>
        <p className="text-base sm:text-lg font-bold text-[#a7f3d0]">
          {thinking ? "THINKING..." : finished ?? pendingGuess ?? currentQ}
        </p>
      </div>

      {!finished && pendingGuess && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              sfx.lose();
              setFinished(`MIND READ IN ${history.length} QUESTIONS: ${pendingGuess}`);
              setPendingGuess(null);
              onMatchEnd?.({ kind: "lose" });
            }}
            className="px-4 py-2.5 text-xs font-bold border border-[#34d399] text-[#34d399] hover:bg-emerald-500/10 cursor-pointer"
          >
            [ YES, YOU GOT IT! ]
          </button>
          <button
            type="button"
            onClick={async () => {
              sfx.click();
              const nextHist = [...history, { q: pendingGuess, a: "NO (wrong guess)" }];
              setHistory(nextHist);
              setPendingGuess(null);
              if (nextHist.length >= 20) {
                sfx.win();
                setFinished("20 QUESTIONS USED — YOU WIN!");
                onMatchEnd?.({ kind: "win" });
                return;
              }
              if (config.opponent === "ollama") {
                const reply = await askNextViaOllama(nextHist);
                if (handleOllamaResponse(reply, nextHist)) return;
                onCommentary("Ollama unavailable — continuing locally.");
              }
              advanceOfflineStep("NO", nextHist);
            }}
            className="px-4 py-2.5 text-xs font-bold border border-[#fb7185] text-[#fb7185] hover:bg-rose-500/10 cursor-pointer"
          >
            [ NO, KEEP ASKING ]
          </button>
        </div>
      )}

      {!finished && !pendingGuess && (
        <div className="flex items-center gap-3">
          {(["YES", "NO", "MAYBE"] as const).map((ans) => (
            <button
              key={ans}
              type="button"
              disabled={thinking}
              onClick={() => answerAi(ans)}
              className="px-5 py-2.5 text-xs font-bold border border-[#2dd4bf] text-[#a7f3d0] hover:bg-teal-500/15 disabled:opacity-40 cursor-pointer"
            >
              [ {ans} ]
            </button>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div className="w-full border border-[#1a2e2e] bg-[#070707] p-3 max-h-40 overflow-y-auto text-[11px] space-y-1 text-[#a3a3a3]">
          {history.map((h, i) => (
            <div key={i}>
              <span className="text-[#14b8a6]">Q{i + 1}:</span> {h.q} →{" "}
              <span className="text-[#ededed] font-bold">{h.a}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
