"use client";

import { useEffect } from "react";
import { GAMES } from "@/lib/games/registry";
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
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center safe-area-modal sm:p-4"
    >
      <div className="w-full max-w-2xl border border-[#2e2e2e] bg-[#0a0a0a] text-[#ededed] flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] animate-banner-wipe">
        <div className="px-4 py-3 border-b border-[#242424] flex items-center justify-between gap-2">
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
                  : "border-[#242424] text-[#858585]"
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
                  : "border-[#242424] text-[#858585]"
              }`}
            >
              TERMS &amp; COPYRIGHT
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            Close
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs leading-relaxed text-[#d4d4d4]">
          {tab === "privacy" ? (
            <>
              <h2 className="text-sm font-bold text-[#f5c451]">INKWELL — PRIVACY POLICY</h2>
              <p>
                Effective Date: January 1, 2027 · Operator: Shreeprasandh K (
                <a href="mailto:shreecode.service@gmail.com" className="text-[#f5c451] underline">
                  shreecode.service@gmail.com
                </a>
                ). INKWELL runs {GAMES.length} classic games with{" "}
                <strong>
                  zero third-party advertising SDKs, zero behavioral ad tracking, and zero mandatory
                  sign-up
                </strong>
                . Solo AI and Pass &amp; Play run locally on your device.
              </p>
              <div className="space-y-2">
                <p className="font-bold text-[#f2f2f2]">1. Guest Play &amp; Local Storage</p>
                <p>
                  You may play all {GAMES.length} games as an anonymous guest. Your player handle,
                  generated player ID, audio/visual preferences, saved favorites, and match ledger
                  are stored locally in browser{" "}
                  <code className="text-[#f5c451]">localStorage</code> and, in the desktop app, in
                  your OS user-data file (<code className="text-[#f5c451]">inkwell-data.json</code>{" "}
                  under macOS Application Support / Windows AppData). You can export or reset this
                  data anytime in Settings. Pass &amp; Play Privacy Curtains mask hidden hands on
                  your screen without network transmission.
                </p>
                <p className="font-bold text-[#f2f2f2]">2. Optional Google Sign-In (Cloud Passport)</p>
                <p>
                  If you explicitly choose <strong>Continue with Google</strong>, INKWELL uses
                  Google OAuth via Supabase Auth to authenticate your session. We store your unique
                  user ID, chosen public handle/signet, unlocked cosmetics, non-monetary Inkwell Gem
                  ledger, mutual friends &amp; duel challenges, Daily streaks, and match receipts in
                  a secured PostgreSQL database protected by strict Row Level Security. We never
                  sell, rent, or share your email address with third parties or display it publicly
                  on leaderboards.
                </p>
                <p className="font-bold text-[#f2f2f2]">3. Online Multiplayer Rooms</p>
                <p>
                  When you choose <strong>Online P2P</strong>, your room code, chosen player
                  handle, player ID, and live match state are transmitted only to connect you with
                  your room opponent:
                </p>
                <ul className="list-disc pl-5 space-y-1 text-[#b8b8b8]">
                  <li>
                    <strong>Global WebSocket Relay mode</strong>: messages pass ephemerally through
                    an edge room relay (<code className="text-[#f5c451]">wss://</code>) on
                    Cloudflare Durable Objects in memory without storing match logs or sharing your
                    IP address with opponents.
                  </li>
                  <li>
                    <strong>Direct WebRTC P2P fallback mode</strong>: uses PeerJS signaling (
                    <code className="text-[#f5c451]">0.peerjs.com</code>) and public STUN/TURN
                    servers (<code className="text-[#f5c451]">stun.cloudflare.com</code>,{" "}
                    <code className="text-[#f5c451]">stun.l.google.com</code>) to establish a
                    direct peer connection, which inherently exposes your public IP address and
                    ICE candidates to the connected peer.
                  </li>
                </ul>
                <p className="font-bold text-[#f2f2f2]">4. Anti-Bot Integrity &amp; Security</p>
                <p>
                  When signed in to Cloud Passport, INKWELL verifies match start/completion
                  signatures and minimal input telemetry (event trust flags and action timing
                  jitter) strictly to prevent automated scripts from tampering with leaderboards or
                  non-monetary Gem balances.
                </p>
                <p className="font-bold text-[#f2f2f2]">5. Local Ollama &amp; Procedural Audio</p>
                <p>
                  When Local Ollama mode is active on desktop or localhost, prompts are sent solely
                  to your own machine at <code className="text-[#f5c451]">127.0.0.1:11434</code>.
                  Adaptive music and retro SFX are synthesized live via the Web Audio API with no
                  microphone permission requested.
                </p>
                <p className="font-bold text-[#f2f2f2]">6. Account &amp; Data Deletion</p>
                <p>
                  Request deletion of your Cloud Passport account and associated game telemetry
                  anytime by emailing{" "}
                  <a href="mailto:shreecode.service@gmail.com" className="text-[#f5c451] underline">
                    shreecode.service@gmail.com
                  </a>{" "}
                  with your Passport handle or public tag.
                </p>
              </div>
            </>
          ) : (
            <>
              <h2 className="text-sm font-bold text-[#f5c451]">
                INKWELL — LICENSE, TERMS &amp; ATTRIBUTION
              </h2>
              <p>
                INKWELL is open-source software licensed under the <strong>MIT License</strong>.
              </p>
              <div className="space-y-2">
                <p className="font-bold text-[#f2f2f2]">1. Open-Source License (MIT)</p>
                <p>
                  &copy; 2026–2027 Shreeprasandh K. Permission is granted under the MIT License to
                  use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
                  the Software, subject to retaining the copyright and license notice in{" "}
                  <code className="text-[#f5c451]">LICENSE</code>. THE SOFTWARE IS PROVIDED &ldquo;AS
                  IS&rdquo;, WITHOUT WARRANTY OF ANY KIND.
                </p>
                <p className="font-bold text-[#f2f2f2]">2. Online Rooms Disclaimer</p>
                <p>
                  Online rooms rely on peer participation and third-party edge/signaling networks.
                  Handles displayed in Online mode are user-chosen; do not share sensitive personal
                  information in handles or room codes. Availability of public relays is not
                  guaranteed.
                </p>
                <p className="font-bold text-[#f2f2f2]">3. Original Implementation &amp; Non-Affiliation</p>
                <p>
                  The INKWELL ASCII Cell Engine, procedural audio engine, UI components, and all {GAMES.length}
                  {" "}game implementations are original code by Shreeprasandh K. Classic public-domain
                  and tabletop mechanics are implemented independently without third-party assets or
                  endorsement from any board-game or video-game trademark holder.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
