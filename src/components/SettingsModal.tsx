"use client";

import { useEffect, useState } from "react";
import {
  buildStatsExportJson,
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
  useInkwellPrefs,
  type ReducedMotionPref,
} from "@/lib/games/stats";
import { audioBus } from "@/lib/sound/audioBus";
import { sfx } from "@/lib/sound/sfx";

interface SettingsModalProps {
  onClose: () => void;
}

function pct(val: number): string {
  return `${Math.round(val * 100)}%`;
}

export function SettingsModal({ onClose }: SettingsModalProps) {
  const prefs = useInkwellPrefs();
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
    try {
      await navigator.clipboard.writeText(`${prefs.playerName} (${prefs.playerId})`);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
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
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center p-3 sm:p-4"
    >
      <div className="w-full max-w-xl border border-[#2b3040] bg-[#080a0f] text-[#e6e4dd] flex flex-col max-h-[90vh] animate-banner-wipe">
        <div className="px-4 py-3 border-b border-[#232734] flex items-center justify-between gap-2">
          <span className="text-xs font-bold tracking-widest text-[#f5c451]">
            ⚙ INKWELL — SETTINGS &amp; PROFILE
          </span>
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

        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 text-xs">
          {/* 1. Player Identity */}
          <section className="border border-[#1d2230] bg-[#0b0d14] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] tracking-[0.18em] text-[#8e95aa] font-bold">
                PLAYER IDENTITY
              </span>
              <span className="text-[10px] text-[#67e8f9] tabular-nums">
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
                className="flex-1 min-w-[160px] px-2.5 py-1.5 bg-[#07080c] border border-[#2b3040] text-xs font-bold text-[#f4f1ea] focus:outline-none focus:border-[#f5c451]"
              />
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setDraftName(null);
                  randomizePlayerName();
                }}
                className="px-2.5 py-1.5 border border-[#2b3040] text-[#9ca3af] hover:text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
              >
                [ ↻ RANDOM ]
              </button>
              <button
                type="button"
                onClick={handleCopyId}
                className="px-2.5 py-1.5 border border-[#2b3040] text-[#67e8f9] hover:border-[#67e8f9] cursor-pointer"
              >
                {copiedId ? "[ ✓ COPIED ]" : "[ COPY TAG ]"}
              </button>
            </div>
            <p className="text-[11px] text-[#8e95aa]">
              Shown on scoreboards, victory banners, and remote 2-player lobbies.
            </p>
          </section>

          {/* 2. Adaptive Audio & Music */}
          <section className="border border-[#1d2230] bg-[#0b0d14] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] tracking-[0.18em] text-[#8e95aa] font-bold">
                ADAPTIVE MUSIC &amp; SFX SYNTH
              </span>
              <button
                type="button"
                onClick={() => {
                  audioBus.unlock();
                  sfx.coin();
                }}
                className="px-2 py-0.5 text-[10px] border border-[#2b3040] text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
              >
                [ TEST CHIME ]
              </button>
            </div>

            <div className="space-y-2.5">
              {/* Master */}
              <div className="flex items-center gap-3">
                <span className="w-28 shrink-0 text-[#cbd5e1]">MASTER GAIN</span>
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
                <span className="w-10 text-right tabular-nums text-[#8e95aa]">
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
                      : "border-[#2b3040] text-[#8e95aa]"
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
                <span className="w-10 text-right tabular-nums text-[#8e95aa]">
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
                      ? "border-[#38bdf8] text-[#38bdf8]"
                      : "border-[#2b3040] text-[#8e95aa]"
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
                  className="flex-1 accent-[#38bdf8] cursor-pointer"
                />
                <span className="w-10 text-right tabular-nums text-[#8e95aa]">
                  {pct(prefs.sfxVolume)}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-[#8e95aa]">
              Procedural Markov synth adapts tempo, scale, and instrument layers to match live game intensity.
            </p>
          </section>

          {/* 3. Visual FX & Comfort */}
          <section className="border border-[#1d2230] bg-[#0b0d14] p-3.5 space-y-3">
            <span className="block text-[10px] tracking-[0.18em] text-[#8e95aa] font-bold">
              VISUAL FX &amp; MOTION
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setFxColorMode(prefs.fxColorMode === "prismatic" ? "theme" : "prismatic");
                }}
                className="px-3 py-2 border border-[#2b3040] text-left flex items-center justify-between hover:border-[#c084fc] cursor-pointer"
              >
                <span className="text-[#cbd5e1]">PARTICLE FX</span>
                <span className="font-bold text-[#c084fc]">
                  {prefs.fxColorMode === "prismatic" ? "PRISMATIC" : "GAME THEME"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setCrtPref(!prefs.crtScanlines);
                }}
                className="px-3 py-2 border border-[#2b3040] text-left flex items-center justify-between hover:border-[#f5c451] cursor-pointer"
              >
                <span className="text-[#cbd5e1]">CRT SCANLINES</span>
                <span className={prefs.crtScanlines ? "font-bold text-[#4ade80]" : "text-[#8e95aa]"}>
                  {prefs.crtScanlines ? "ON" : "OFF"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  setScreenShakePref(!prefs.screenShake);
                }}
                className="px-3 py-2 border border-[#2b3040] text-left flex items-center justify-between hover:border-[#f5c451] cursor-pointer"
              >
                <span className="text-[#cbd5e1]">SCREEN SHAKE</span>
                <span className={prefs.screenShake ? "font-bold text-[#4ade80]" : "text-[#8e95aa]"}>
                  {prefs.screenShake ? "ON" : "OFF"}
                </span>
              </button>

              <div className="px-3 py-2 border border-[#2b3040] flex items-center justify-between gap-2">
                <span className="text-[#cbd5e1]">REDUCED MOTION</span>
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
                          ? "border-[#67e8f9] text-[#67e8f9] font-bold"
                          : "border-[#232734] text-[#8e95aa]"
                      }`}
                    >
                      {opt.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 4. Stats Archive */}
          <section className="border border-[#1d2230] bg-[#0b0d14] p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[10px] tracking-[0.18em] text-[#8e95aa] font-bold">
                ARCADE LEDGER DATA
              </div>
              <p className="text-[11px] text-[#8e95aa]">Saved strictly in local browser storage.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadStats}
                className="px-2.5 py-1.5 border border-[#2b3040] text-[#cbd5e1] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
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
                    className="px-2 py-1.5 border border-[#2b3040] text-[#9ca3af] cursor-pointer"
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
