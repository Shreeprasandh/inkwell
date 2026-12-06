"use client";

import { sfx } from "@/lib/sound/sfx";

interface PrivacyCurtainProps {
  nextPlayerLabel: string;
  accentColor: string;
  onReveal: () => void;
}

export function PrivacyCurtain({ nextPlayerLabel, accentColor, onReveal }: PrivacyCurtainProps) {
  return (
    <div className="border border-[#2b3040] bg-[#07080c]/95 p-8 text-center flex flex-col items-center justify-center min-h-[340px] gap-4">
      <pre className="text-xs leading-tight opacity-70" style={{ color: accentColor }}>
{`╔══════════════════════════════════════╗
║  ▓▓▓▓▓▓  PRIVACY CURTAIN  ▓▓▓▓▓▓     ║
╚══════════════════════════════════════╝`}
      </pre>
      <p className="text-sm text-[#a6adc8] max-w-md">
        Pass the device to <span className="font-bold text-[#f4f1ea]">{nextPlayerLabel}</span>.
        Hidden board &amp; hand are masked so nobody peeks.
      </p>
      <button
        type="button"
        onClick={() => {
          sfx.click();
          onReveal();
        }}
        className="px-5 py-2.5 text-xs font-bold tracking-widest uppercase border transition-colors cursor-pointer hover:bg-white/10"
        style={{ borderColor: accentColor, color: accentColor }}
      >
        [ REVEAL {nextPlayerLabel} SCREEN ]
      </button>
    </div>
  );
}
