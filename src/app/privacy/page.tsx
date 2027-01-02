import type { Metadata } from "next";
import Link from "next/link";
import { GAMES } from "@/lib/games/registry";

export const metadata: Metadata = {
  title: "Privacy Policy — INKWELL ASCII Arcade",
  description: "Privacy Policy for INKWELL ASCII Arcade, optional Google Cloud Passport, and P2P multiplayer rooms.",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-dvh bg-[#070707] text-[#ededed] font-mono px-4 py-10">
      <div className="max-w-3xl mx-auto border border-[#242424] bg-[#0a0a0a] p-6 sm:p-8 space-y-5 text-xs leading-relaxed text-[#d4d4d4]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242424] pb-4">
          <h1 className="text-base sm:text-lg font-bold tracking-[0.14em] text-[#f5c451]">
            INKWELL — PRIVACY POLICY
          </h1>
          <Link
            href="/"
            className="px-3 py-1.5 border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f5c451] hover:border-[#f5c451]"
          >
            [ ← BACK TO ARCADE ]
          </Link>
        </div>

        <p>
          <strong>Effective Date:</strong> January 1, 2027 · <strong>Operator:</strong> Shreeprasandh K ({" "}
          <a href="mailto:shreecode.service@gmail.com" className="text-[#f5c451] underline">
            shreecode.service@gmail.com
          </a>
          )
        </p>

        <p>
          INKWELL runs {GAMES.length} classic arcade, board, card, mind, paper, and strategy games with{" "}
          <strong>zero third-party advertising SDKs, zero behavioral ad tracking, and zero mandatory sign-up</strong>.
        </p>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">1. Guest Play &amp; Local Storage</h2>
          <p>
            You may play all {GAMES.length} games as an anonymous guest. Your chosen handle, player ID, audio/visual preferences, favorites, and match ledger are stored locally in browser{" "}
            <code className="text-[#f5c451]">localStorage</code> (or OS user-data files in the standalone desktop build). You can export or wipe local data anytime in Settings.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">2. Optional Google Sign-In (Cloud Passport)</h2>
          <p>
            If you explicitly choose <strong>Continue with Google</strong>, INKWELL uses Google OAuth via Supabase Auth to authenticate your session. We store your unique user ID, chosen public handle/signet, unlocked cosmetics, non-monetary Inkwell Gem ledger, mutual friends &amp; duel challenges, Daily streaks, and match receipts in a secured PostgreSQL database protected by strict Row Level Security. We never sell, rent, or share your email address with third parties or display it publicly on leaderboards.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">3. Online Multiplayer Rooms</h2>
          <p>
            When joining <strong>ONLINE P2P</strong> rooms, your chosen player handle, player ID, room code, and in-match moves are relayed ephemerally via WebSockets (Cloudflare Durable Objects) or WebRTC (PeerJS/STUN fallback) strictly to connect opponents in your room.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">4. Anti-Bot Integrity &amp; Security</h2>
          <p>
            When signed in to Cloud Passport, INKWELL verifies match start/completion signatures and minimal input telemetry (event trust flags and action timing jitter) strictly to prevent automated scripts from tampering with leaderboards or non-monetary Gem balances.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">5. Account &amp; Data Deletion</h2>
          <p>
            You may request deletion of your Cloud Passport account and associated game telemetry anytime by emailing{" "}
            <a href="mailto:shreecode.service@gmail.com" className="text-[#f5c451] underline">
              shreecode.service@gmail.com
            </a>{" "}
            with your Passport handle or public tag.
          </p>
        </section>

        <div className="pt-4 border-t border-[#242424] flex flex-wrap gap-4 text-[11px] text-[#858585]">
          <Link href="/terms" className="hover:text-[#f5c451]">
            [ TERMS OF SERVICE ]
          </Link>
          <Link href="/" className="hover:text-[#f5c451]">
            [ PLAY INKWELL ]
          </Link>
        </div>
      </div>
    </main>
  );
}
