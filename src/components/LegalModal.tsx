"use client";

import { useEffect } from "react";
import { sfx } from "@/lib/sound/sfx";

export type LegalTab = "privacy" | "terms";

interface LegalModalProps {
  tab: LegalTab;
  onChangeTab: (tab: LegalTab) => void;
  onClose: () => void;
}

export function LegalModal({ tab, onChangeTab, onClose }: LegalModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        sfx.click();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inkwell Legal Notice"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl border border-[#2b3040] bg-[#080a0f] text-[#e6e4dd] flex flex-col max-h-[85vh]">
        <div className="px-4 py-3 border-b border-[#232734] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                sfx.click();
                onChangeTab("privacy");
              }}
              className={`px-2.5 py-1 text-xs border cursor-pointer ${
                tab === "privacy"
                  ? "border-[#f5c451] text-[#f5c451] font-bold"
                  : "border-[#232734] text-[#8b92a8]"
              }`}
            >
              PRIVACY POLICY
            </button>
            <button
              type="button"
              onClick={() => {
                sfx.click();
                onChangeTab("terms");
              }}
              className={`px-2.5 py-1 text-xs border cursor-pointer ${
                tab === "terms"
                  ? "border-[#f5c451] text-[#f5c451] font-bold"
                  : "border-[#232734] text-[#8b92a8]"
              }`}
            >
              TERMS &amp; CONDITIONS
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2b3040] text-[#9ca3af] hover:text-[#e6e4dd] cursor-pointer"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs leading-relaxed text-[#cbd5e1]">
          {tab === "privacy" ? (
            <>
              <h2 className="text-sm font-bold text-[#f5c451]">INKWELL — PRIVACY POLICY</h2>
              <p>
                Effective Date: December 2026. INKWELL runs 100% locally on your device. No
                telemetry, analytics trackers, advertising cookies, or external cloud accounts are
                used.
              </p>
              <div className="space-y-2">
                <p className="font-bold text-[#f4f1ea]">1. Local Data &amp; Storage</p>
                <p>
                  Your custom player handle, audio/visual preferences, favorites, and match ledger
                  are persisted locally in your browser via <code className="text-[#f5c451]">localStorage</code>{" "}
                  and can be exported or cleared anytime in Settings. Pass &amp; Play Privacy Curtains
                  mask hidden boards on the same device without external telemetry.
                </p>
                <p className="font-bold text-[#f4f1ea]">2. Local Model Connections</p>
                <p>
                  When Local Ollama mode is enabled, prompts are routed solely to your own local
                  machine at <code className="text-[#f5c451]">127.0.0.1:11434</code>. Nothing leaves
                  your workstation.
                </p>
                <p className="font-bold text-[#f4f1ea]">3. Generative Audio Synthesis</p>
                <p>
                  Adaptive music and retro SFX are synthesized live in-browser via the Web Audio
                  API. No audio files are streamed and no microphone permissions are requested.
                </p>
              </div>
            </>
          ) : (
            <>
              <h2 className="text-sm font-bold text-[#f5c451]">
                INKWELL — TERMS, CONDITIONS &amp; COPYRIGHT
              </h2>
              <p>
                By launching and playing INKWELL, you agree to the following local software terms:
              </p>
              <div className="space-y-2">
                <p className="font-bold text-[#f4f1ea]">1. License &amp; Permitted Use</p>
                <p>
                  INKWELL is provided for personal, recreational, and educational use. Local
                  Pass &amp; Play and single-player matches are provided &ldquo;as is&rdquo; without
                  warranty of any kind.
                </p>
                <p className="font-bold text-[#f4f1ea]">2. Local Model Outputs</p>
                <p>
                  When using an optional local Ollama model for opponent commentary or 20 Questions,
                  responses are generated by the model you selected on your own hardware.
                </p>
                <p className="font-bold text-[#f4f1ea]">3. Copyright &amp; Attribution</p>
                <p>
                  &copy; 2026 Shreeprasandh K. All rights reserved. INKWELL ASCII Cell Engine,
                  cartridge UI, and original arcade implementations are authored by Shreeprasandh K.
                  Classic board game rules (Chess, Checkers, Reversi, Mancala, Connect 4,
                  Battleship, Liar&apos;s Dice, Ultimate Tic-Tac-Toe) are implemented cleanly from
                  standard public game rules.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
