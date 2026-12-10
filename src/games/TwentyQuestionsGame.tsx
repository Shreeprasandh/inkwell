"use client";

import { useEffect, useState } from "react";
import type { MatchConfig } from "@/lib/ai/types";
import { askOllama } from "@/lib/ai/ollamaClient";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { sfx } from "@/lib/sound/sfx";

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
}: {
  config: MatchConfig;
  onStatusChange: (s: string) => void;
  onCommentary: (t: string) => void;
  onMatchEnd?: (outcome: { kind: "win" | "lose" | "draw"; score?: number }) => void;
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

  useEffect(() => {
    const id = setInterval(() => setPulseIdx((i) => (i + 1) % PULSE_FRAMES.length), 360);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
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
