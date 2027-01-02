import type { Metadata } from "next";
import Link from "next/link";
import { GAMES } from "@/lib/games/registry";

export const metadata: Metadata = {
  title: "Terms of Service — INKWELL ASCII Arcade",
  description: "Terms of Service, MIT License, and Fair Play rules for INKWELL ASCII Arcade.",
};

export default function TermsPage() {
  return (
    <main className="min-h-dvh bg-[#070707] text-[#ededed] font-mono px-4 py-10">
      <div className="max-w-3xl mx-auto border border-[#242424] bg-[#0a0a0a] p-6 sm:p-8 space-y-5 text-xs leading-relaxed text-[#d4d4d4]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#242424] pb-4">
          <h1 className="text-base sm:text-lg font-bold tracking-[0.14em] text-[#f5c451]">
            INKWELL — TERMS OF SERVICE
          </h1>
          <Link
            href="/"
            className="px-3 py-1.5 border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f5c451] hover:border-[#f5c451]"
          >
            [ ← BACK TO ARCADE ]
          </Link>
        </div>

        <p>
          <strong>Effective Date:</strong> January 1, 2027 ·{" "}
          <strong>Contact:</strong>{" "}
          <a href="mailto:shreecode.service@gmail.com" className="text-[#f5c451] underline">
            shreecode.service@gmail.com
          </a>
        </p>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">1. Open-Source License (MIT)</h2>
          <p>
            INKWELL is open-source software licensed under the <strong>MIT License</strong> (&copy; 2026–2027 Shreeprasandh K). The software is provided &ldquo;AS IS&rdquo;, without warranty of any kind. Classic tabletop mechanics across all {GAMES.length} titles are original implementations without third-party assets or trademark affiliation.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">2. Fair Play, Anti-Bot &amp; Cloud Passport Rules</h2>
          <p>
            Inkwell Gems (<code className="text-[#f5c451]">◈</code>) are purely virtual cosmetic tokens with zero cash value and grant zero competitive gameplay advantages. Using automated bots, headless browsers, synthetic input scripts, DevTools memory/DOM tampering, or win-trading loops to farm Gems or leaderboard ranks is strictly prohibited and may result in score voiding or Cloud Passport suspension.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold text-[#f2f2f2]">3. Online Rooms &amp; Conduct</h2>
          <p>
            Online room handles and quick-chat messages are user-chosen. Harassment, impersonation, or automated denial-of-service flooding against public room relays is prohibited. Hosts may kick abusive guests from private lobbies.
          </p>
        </section>

        <div className="pt-4 border-t border-[#242424] flex flex-wrap gap-4 text-[11px] text-[#858585]">
          <Link href="/privacy" className="hover:text-[#f5c451]">
            [ PRIVACY POLICY ]
          </Link>
          <Link href="/" className="hover:text-[#f5c451]">
            [ PLAY INKWELL ]
          </Link>
        </div>
      </div>
    </main>
  );
}
