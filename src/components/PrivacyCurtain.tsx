"use client";

import { sfx } from "@/lib/sound/sfx";

interface PrivacyCurtainProps {
  nextPlayerLabel: string;
  accentColor: string;
  onReveal: () => void;
}

export function PrivacyCurtain({ nextPlayerLabel, accentColor, onReveal }: PrivacyCurtainProps) {
  return (
    <div className="border border-[#2b3040] bg-[#07080c] p-4 sm:p-8 text-center flex flex-col items-center justify-center min-h-[260px] sm:min-h-[340px] max-w-full overflow-hidden gap-4">
      <pre
        className="text-[9px] sm:text-xs leading-tight opacity-75 max-w-full overflow-hidden select-none"
        style={{ color: accentColor }}
      >
        {`╔════════════════════════════════════╗
║    ▓▓▓▓  PRIVACY CURTAIN  ▓▓▓▓     ║
╚════════════════════════════════════╝`}
      </pre>
      <p className="text-xs sm:text-sm text-[#a6adc8] max-w-md px-1">
        Pass the device to <span className="font-bold text-[#f4f1ea]">{nextPlayerLabel}</span>.
        Hidden board &amp; hand are masked so nobody peeks.
      </p>
      <button
        type="button"
        onClick={() => {
          sfx.click();
          onReveal();
        }}
        className="px-3 sm:px-5 py-2.5 text-[11px] sm:text-xs font-bold tracking-wider sm:tracking-widest uppercase border transition-colors cursor-pointer hover:bg-white/10 active:scale-[0.98] max-w-full break-words text-center"
        style={{ borderColor: accentColor, color: accentColor }}
      >
        [ REVEAL {nextPlayerLabel} SCREEN ]
      </button>
    </div>
  );
}
