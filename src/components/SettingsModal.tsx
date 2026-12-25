"use client";

import { useEffect, useState } from "react";
import {
  buildStatsExportJson,
  PLAYER_SIGNETS,
  randomizePlayerName,
  resetAllStats,
  setAudioVolumes,
  setCrtPref,
  setFxColorMode,
  setMusicPref,
  setPlayerName,
  setReducedMotionPref,
  setScreenShakePref,
  setSfxPref,
  setSignetPref,
  useDailyStats,
  useGameStats,
  useInkwellPrefs,
  type FeltTheme,
  type ReducedMotionPref,
} from "@/lib/games/stats";
import { computeEarnedBadges } from "@/lib/games/achievements";
import { equipPassportLoadout } from "@/lib/economy/passportStore";
import { audioBus } from "@/lib/sound/audioBus";
import { copyTextWithFallback } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

interface SettingsModalProps {
  onClose: () => void;
}

function pct(val: number): string {
  return `${Math.round(val * 100)}%`;
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const prefs = useInkwellPrefs();
  const stats = useGameStats();
  const daily = useDailyStats();
  const badges = computeEarnedBadges(stats, daily);
  const unlockedCount = badges.filter((b) => b.unlocked).length;
  const [draftName, setDraftName] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const nameValue = draftName ?? prefs.playerName;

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

  const commitName = (val: string) => {
    setPlayerName(val);
  };

  const handleCopyId = async () => {
    sfx.click();
    const ok = await copyTextWithFallback(`${prefs.playerName} (${prefs.playerId})`);
    if (ok) {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    }
  };

  const handleDownloadStats = () => {
    sfx.click();
    const json = buildStatsExportJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `inkwell-stats-${prefs.playerId.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inkwell Settings"
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center safe-area-modal sm:p-4"
    >
      <div className="w-full max-w-xl border border-[#2e2e2e] bg-[#0a0a0a] text-[#ededed] flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] animate-banner-wipe">
        <div className="px-4 py-3 border-b border-[#242424] flex items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-widest text-[#f5c451] inline-flex items-center gap-1.5">
            <UiIcon kind="settings" className="w-3.5 h-3.5" />
            <span>INKWELL — SETTINGS &amp; PROFILE</span>
          </span>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 text-xs">
          {/* 1. Player Identity */}
          <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] tracking-[0.18em] text-[#858585] font-bold">
                PLAYER IDENTITY
              </span>
              <span className="text-[10px] text-[#a3a3a3] tabular-nums">
                ID: {prefs.playerId}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="inkwell-player-name" className="sr-only">
                Player Name
              </label>
              <input
                id="inkwell-player-name"
                type="text"
                value={nameValue}
                maxLength={18}
                onChange={(e) => {
                  setDraftName(e.target.value);
                  commitName(e.target.value);
                }}
                onBlur={() => {
                  setDraftName(null);
                }}
                placeholder="INK-FOX-482"
                className="flex-1 min-w-[160px] px-2.5 py-1.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs font-bold text-[#f2f2f2] focus:outline-none focus:border-[#f5c451]"
              />
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setDraftName(null);
                  randomizePlayerName();
                }}
                className="px-2.5 py-1.5 border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
              >
                [ ↻ RANDOM ]
              </button>
              <button
                type="button"
                onClick={handleCopyId}
                className="px-2.5 py-1.5 border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
              >
                {copiedId ? "[ ✓ COPIED ]" : "[ COPY TAG ]"}
              </button>
            </div>
            <p className="text-[11px] text-[#858585]">
              Shown on scoreboards, victory banners, and remote 2-player lobbies.
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[10px] text-[#858585] tracking-wider mr-1">SIGNET:</span>
              {PLAYER_SIGNETS.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setSignetPref(g);
                  }}
                  className={`w-7 h-7 border text-xs font-bold cursor-pointer ${
                    prefs.signet === g
                      ? "border-[#f5c451] bg-[#f5c451]/18 text-[#f5c451]"
                      : "border-[#2a2a2a] text-[#9a9a9a] hover:text-[#ededed]"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </section>

          {/* 2. Adaptive Audio & Music */}
          <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] tracking-[0.18em] text-[#858585] font-bold">
                ADAPTIVE MUSIC &amp; SFX SYNTH
              </span>
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  sfx.coin();
                }}
                className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
              >
                [ TEST CHIME ]
              </button>
            </div>

            <div className="space-y-2.5">
              {/* Master */}
              <div className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-[#d4d4d4]">MASTER GAIN</span>
                <input
                  type="range"
                  aria-label="Master Volume"
                  min={0}
                  max={100}
                  value={Math.round(prefs.masterVolume * 100)}
                  onChange={(e) => {
                    audioBus.unlock();
                    setAudioVolumes({ masterVolume: Number(e.target.value) / 100 });
                  }}
                  className="flex-1 accent-[#f5c451] cursor-pointer"
                />
                <span className="w-10 text-right tabular-nums text-[#858585]">
                  {pct(prefs.masterVolume)}
                </span>
              </div>

              {/* Adaptive Music */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    audioBus.unlock();
                    const next = !prefs.musicMuted;
                    setMusicPref(next);
                    sfx.click();
                  }}
                  className={`w-28 shrink-0 text-left px-2 py-1 border text-[11px] cursor-pointer ${
                    !prefs.musicMuted
                      ? "border-[#4ade80] text-[#4ade80]"
                      : "border-[#2e2e2e] text-[#858585]"
                  }`}
                >
                  {prefs.musicMuted ? "MUSIC: OFF" : "MUSIC: ON"}
                </button>
                <input
                  type="range"
                  aria-label="Music Volume"
                  min={0}
                  max={100}
                  value={Math.round(prefs.musicVolume * 100)}
                  onChange={(e) => {
                    audioBus.unlock();
                    setAudioVolumes({ musicVolume: Number(e.target.value) / 100 });
                  }}
                  className="flex-1 accent-[#4ade80] cursor-pointer"
                />
                <span className="w-10 text-right tabular-nums text-[#858585]">
                  {pct(prefs.musicVolume)}
                </span>
              </div>

              {/* SFX Synth */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    audioBus.unlock();
                    const next = !prefs.sfxMuted;
                    sfx.muted = next;
                    setSfxPref(next);
                    if (!next) sfx.click();
                  }}
                  className={`w-28 shrink-0 text-left px-2 py-1 border text-[11px] cursor-pointer ${
                    !prefs.sfxMuted
                      ? "border-[#ededed] text-[#ededed]"
                      : "border-[#2e2e2e] text-[#858585]"
                  }`}
                >
                  {prefs.sfxMuted ? "SFX: OFF" : "SFX: ON"}
                </button>
                <input
                  type="range"
                  aria-label="SFX Volume"
                  min={0}
                  max={100}
                  value={Math.round(prefs.sfxVolume * 100)}
                  onChange={(e) => {
                    audioBus.unlock();
                    setAudioVolumes({ sfxVolume: Number(e.target.value) / 100 });
                  }}
                  className="flex-1 accent-[#f5c451] cursor-pointer"
                />
                <span className="w-10 text-right tabular-nums text-[#858585]">
                  {pct(prefs.sfxVolume)}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-[#858585]">
              Procedural Markov synth adapts tempo, scale, and instrument layers to match live game intensity.
            </p>
          </section>

          {/* 3. Visual FX & Comfort */}
          <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-3">
            <span className="block text-[10px] tracking-[0.18em] text-[#858585] font-bold">
              VISUAL FX &amp; MOTION
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setFxColorMode(prefs.fxColorMode === "prismatic" ? "theme" : "prismatic");
                }}
                className="px-3 py-2 border border-[#2e2e2e] text-left flex items-center justify-between hover:border-[#f5c451] cursor-pointer"
              >
                <span className="text-[#d4d4d4]">PARTICLE FX</span>
                <span className="font-bold text-[#f5c451]">
                  {prefs.fxColorMode === "prismatic" ? "PRISMATIC" : "GAME THEME"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setCrtPref(!prefs.crtScanlines);
                }}
                className="px-3 py-2 border border-[#2e2e2e] text-left flex items-center justify-between hover:border-[#f5c451] cursor-pointer"
              >
                <span className="text-[#d4d4d4]">CRT SCANLINES</span>
                <span className={prefs.crtScanlines ? "font-bold text-[#4ade80]" : "text-[#858585]"}>
                  {prefs.crtScanlines ? "ON" : "OFF"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setScreenShakePref(!prefs.screenShake);
                }}
                className="px-3 py-2 border border-[#2e2e2e] text-left flex items-center justify-between hover:border-[#f5c451] cursor-pointer"
              >
                <span className="text-[#d4d4d4]">SCREEN SHAKE</span>
                <span className={prefs.screenShake ? "font-bold text-[#4ade80]" : "text-[#858585]"}>
                  {prefs.screenShake ? "ON" : "OFF"}
                </span>
              </button>

              <div className="px-3 py-2 border border-[#2e2e2e] flex items-center justify-between gap-2 sm:col-span-2">
                <span className="text-[#d4d4d4]">TABLE FELT</span>
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "obsidian", label: "OBSIDIAN" },
                      { id: "emerald", label: "EMERALD" },
                      { id: "amber", label: "AMBER" },
                      { id: "paper", label: "INK" },
                    ] as readonly { id: FeltTheme; label: string }[]
                  ).map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        void equipPassportLoadout({ felt: ft.id });
                      }}
                      className={`px-2 py-0.5 text-[10px] border cursor-pointer ${
                        prefs.feltTheme === ft.id
                          ? "border-[#f5c451] text-[#f5c451] font-bold"
                          : "border-[#242424] text-[#858585]"
                      }`}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="px-3 py-2 border border-[#2e2e2e] flex items-center justify-between gap-2">
                <span className="text-[#d4d4d4]">REDUCED MOTION</span>
                <div className="flex items-center gap-1">
                  {(["system", "on", "off"] as readonly ReducedMotionPref[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setReducedMotionPref(opt);
                      }}
                      className={`px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                        prefs.reducedMotion === opt
                          ? "border-[#f5c451] text-[#f5c451] font-bold"
                          : "border-[#242424] text-[#858585]"
                      }`}
                    >
                      {opt.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 3B. Milestone Trophy Badges */}
          <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] tracking-[0.18em] text-[#858585] font-bold">
                INKWELL TROPHIES
              </span>
              <span className="text-[10px] font-bold text-[#f5c451] tabular-nums">
                {unlockedCount}/{badges.length} UNLOCKED
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {badges.map((b) => (
                <div
                  key={b.id}
                  title={b.desc}
                  className={`border px-2 py-1.5 text-[10px] ${
                    b.unlocked
                      ? "border-[#f5c451]/60 bg-[#f5c451]/10 text-[#f5c451]"
                      : "border-[#1e1e1e] bg-[#070707] text-[#666666]"
                  }`}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className="inline-flex items-center gap-1">
                      <UiIcon kind={b.unlocked ? "star-filled" : "star"} className="w-3 h-3" />
                      <span className="tabular-nums text-[9px]">{b.progress}</span>
                    </span>
                  </div>
                  <div className="font-bold truncate mt-0.5">{b.title}</div>
                </div>
              ))}
            </div>
          </section>

          {/* 4. Stats Archive */}
          <section className="border border-[#1f1f1f] bg-[#0d0d0d] p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] tracking-[0.18em] text-[#858585] font-bold">
                ARCADE LEDGER DATA
              </div>
              <p className="text-[11px] text-[#858585]">
                Saved locally in browser storage (and <code className="text-[#a3a3a3]">inkwell-data.json</code> on Desktop).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadStats}
                className="px-2.5 py-1.5 border border-[#2e2e2e] text-[#d4d4d4] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
              >
                [ ↓ EXPORT .JSON ]
              </button>
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    setConfirmReset(true);
                  }}
                  className="px-2.5 py-1.5 border border-[#7f1d1d] text-[#f87171] hover:bg-[#7f1d1d]/20 cursor-pointer"
                >
                  [ RESET STATS ]
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      sfx.explosion();
                      resetAllStats();
                      setConfirmReset(false);
                    }}
                    className="px-2.5 py-1.5 border border-[#f87171] bg-[#7f1d1d]/30 text-[#fecaca] font-bold cursor-pointer"
                  >
                    [ CONFIRM? ]
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      setConfirmReset(false);
                    }}
                    className="px-2 py-1.5 border border-[#2e2e2e] text-[#a3a3a3] cursor-pointer"
                  >
                    [ CANCEL ]
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
