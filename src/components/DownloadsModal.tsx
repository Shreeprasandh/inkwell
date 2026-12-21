"use client";

import { useEffect, useState } from "react";
import {
  copyTextWithFallback,
  useIsDesktopApp,
  usePwaInstallPrompt,
} from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

interface ReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface ReleaseMeta {
  tag: string;
  url: string;
  assets: ReleaseAsset[];
}

interface DownloadsModalProps {
  onClose: () => void;
}

const PUBLIC_WEB_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://playinkwell.vercel.app").replace(/\/$/, "");
const PUBLIC_WEB_HOST = PUBLIC_WEB_URL.replace(/^https?:\/\//, "");
const RELEASES_LATEST_URL = "https://github.com/Shreeprasandh/inkwell/releases/latest";
const RELEASES_API_URL = "https://api.github.com/repos/Shreeprasandh/inkwell/releases/latest";
const MAC_XATTR_CMD = "xattr -cr /Applications/Inkwell.app";

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function DownloadsModal({ onClose }: DownloadsModalProps) {
  const isDesktop = useIsDesktopApp();
  const { canInstallPwa, promptInstall } = usePwaInstallPrompt();
  const [release, setRelease] = useState<ReleaseMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiUnavailable, setApiUnavailable] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedXattr, setCopiedXattr] = useState(false);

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

  useEffect(() => {
    let active = true;
    fetch(RELEASES_API_URL, { headers: { Accept: "application/vnd.github+json" } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          tag_name?: string;
          html_url?: string;
          assets?: ReleaseAsset[];
        };
        if (!active) return;
        setRelease({
          tag: data.tag_name || "latest",
          url: data.html_url || RELEASES_LATEST_URL,
          assets: Array.isArray(data.assets) ? data.assets : [],
        });
      })
      .catch(() => {
        if (!active) return;
        setRelease(null);
        setApiUnavailable(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const assets = release?.assets ?? [];
  const macArmDmg = assets.find((a) => a.name.endsWith("-arm64.dmg"));
  const macArmZip = assets.find((a) => a.name.endsWith("-arm64-mac.zip"));
  const macIntelDmg = assets.find(
    (a) => a.name.endsWith(".dmg") && !a.name.includes("arm64"),
  );
  const macIntelZip = assets.find(
    (a) => a.name.endsWith("-mac.zip") && !a.name.includes("arm64"),
  );
  const winSetup = assets.find(
    (a) => a.name.endsWith(".exe") && a.name.toLowerCase().includes("setup"),
  );
  const winPortable = assets.find(
    (a) => a.name.endsWith(".exe") && !a.name.toLowerCase().includes("setup"),
  );

  const releaseUrl = release?.url ?? RELEASES_LATEST_URL;
  const tagLabel = release?.tag ? release.tag.toUpperCase() : "LATEST";

  const handleCopyUrl = async () => {
    sfx.click();
    if (await copyTextWithFallback(PUBLIC_WEB_URL)) {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Inkwell Downloads and Installers"
      className="fixed inset-0 z-50 bg-black/84 flex items-center justify-center safe-area-modal sm:p-4"
    >
      <div className="w-full max-w-3xl border border-[#2e2e2e] bg-[#0a0a0a] text-[#ededed] flex flex-col max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] animate-banner-wipe">
        <div className="px-4 py-3 border-b border-[#242424] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold tracking-widest text-[#f5c451]">
              INKWELL — DOWNLOADS &amp; INSTALL
            </span>
            <span className="text-[10px] px-1.5 py-0.5 border border-[#2e2e2e] text-[#a3a3a3]">
              {loading ? "SYNCING RELEASE..." : `RELEASE ${tagLabel}`}
            </span>
            {isDesktop && (
              <span className="text-[10px] px-1.5 py-0.5 border border-[#1e3a2e] text-[#4ade80]">
                RUNNING DESKTOP APP
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              sfx.click();
              onClose();
            }}
            className="px-2.5 py-1 text-xs border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed] cursor-pointer shrink-0"
          >
            [ ESC / CLOSE ]
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 text-xs leading-relaxed">
          {!loading && apiUnavailable && (
            <div className="border border-[#854d0e] bg-[#422006]/30 px-3 py-2 text-[11px] text-[#fde047]">
              GITHUB RELEASES API RATE-LIMITED OR OFFLINE — DIRECT FALLBACK LINKS ACTIVE BELOW.
            </div>
          )}
          {/* Desktop Installers Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* macOS */}
            <div className="border border-[#242424] bg-[#070707] p-3.5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold tracking-wider text-[#ededed]">
                    MACOS DESKTOP
                  </span>
                  <span className="text-[10px] text-[#858585] border border-[#242424] px-1.5 py-0.5">
                    DMG + ZIP · OLLAMA READY
                  </span>
                </div>
                <p className="text-[11px] text-[#858585] mt-1">
                  Offline Electron wrapper with Local Ollama AI &amp; disk save file.
                </p>
              </div>

              <div className="space-y-1.5">
                {macArmDmg ? (
                  <a
                    href={macArmDmg.browser_download_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.click()}
                    className="w-full flex items-center justify-between gap-2 border border-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451] text-[#f5c451] hover:text-[#070707] px-3 py-2 font-bold transition-colors"
                  >
                    <span>↓ APPLE SILICON (.DMG)</span>
                    <span className="text-[10px] tabular-nums">{formatSize(macArmDmg.size)}</span>
                  </a>
                ) : (
                  <a
                    href={releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.click()}
                    className="w-full flex items-center justify-between gap-2 border border-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451] text-[#f5c451] hover:text-[#070707] px-3 py-2 font-bold transition-colors"
                  >
                    <span>↓ DOWNLOAD MACOS (.DMG / .ZIP)</span>
                    <UiIcon kind="arrow-ur" className="w-3 h-3" />
                  </a>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {macIntelDmg && (
                    <a
                      href={macIntelDmg.browser_download_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => sfx.click()}
                      className="flex-1 min-w-[130px] flex items-center justify-between gap-2 border border-[#2e2e2e] hover:border-[#ededed] text-[#d4d4d4] px-2.5 py-1.5 text-[11px]"
                    >
                      <span>↓ INTEL MAC (.DMG)</span>
                      <span className="text-[10px] text-[#858585] tabular-nums">
                        {formatSize(macIntelDmg.size)}
                      </span>
                    </a>
                  )}
                  {macArmZip && (
                    <a
                      href={macArmZip.browser_download_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => sfx.click()}
                      className="flex-1 min-w-[120px] flex items-center justify-between gap-2 border border-[#242424] hover:border-[#a3a3a3] text-[#a3a3a3] px-2.5 py-1.5 text-[11px]"
                    >
                      <span>↓ ARM64 (.ZIP)</span>
                      <span className="text-[10px] tabular-nums">{formatSize(macArmZip.size)}</span>
                    </a>
                  )}
                  {macIntelZip && (
                    <a
                      href={macIntelZip.browser_download_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => sfx.click()}
                      className="flex-1 min-w-[120px] flex items-center justify-between gap-2 border border-[#242424] hover:border-[#a3a3a3] text-[#a3a3a3] px-2.5 py-1.5 text-[11px]"
                    >
                      <span>↓ INTEL (.ZIP)</span>
                      <span className="text-[10px] tabular-nums">{formatSize(macIntelZip.size)}</span>
                    </a>
                  )}
                </div>
                <div className="text-[10px] text-[#707070] pt-1.5 space-y-1">
                  <p>
                    macOS Sequoia+: if Gatekeeper blocks unsigned launch, open{" "}
                    <span className="text-[#a3a3a3]">System Settings → Privacy &amp; Security → Open Anyway</span>, or run:
                  </p>
                  <div className="flex items-center justify-between gap-2 border border-[#1f1f1f] bg-[#0a0a0a] px-2 py-1">
                    <code className="text-[10px] text-[#d4d4d4] truncate">{MAC_XATTR_CMD}</code>
                    <button
                      type="button"
                      onClick={async () => {
                        sfx.click();
                        if (await copyTextWithFallback(MAC_XATTR_CMD)) {
                          setCopiedXattr(true);
                          setTimeout(() => setCopiedXattr(false), 1800);
                        }
                      }}
                      className="shrink-0 px-1.5 py-0.5 text-[9px] border border-[#2e2e2e] text-[#a3a3a3] hover:text-[#f5c451] hover:border-[#f5c451] cursor-pointer"
                    >
                      {copiedXattr ? "COPIED" : "COPY"}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Windows */}
            <div className="border border-[#242424] bg-[#070707] p-3.5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold tracking-wider text-[#ededed]">
                    WINDOWS DESKTOP
                  </span>
                  <span className="text-[10px] text-[#858585] border border-[#242424] px-1.5 py-0.5">
                    X64 · INSTALLER + PORTABLE
                  </span>
                </div>
                <p className="text-[11px] text-[#858585] mt-1">
                  Runs standalone on Windows 10/11 with Local Ollama &amp; global relay.
                </p>
              </div>

              <div className="space-y-1.5">
                {winSetup ? (
                  <a
                    href={winSetup.browser_download_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.click()}
                    className="w-full flex items-center justify-between gap-2 border border-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451] text-[#f5c451] hover:text-[#070707] px-3 py-2 font-bold transition-colors"
                  >
                    <span>↓ WINDOWS INSTALLER (.EXE)</span>
                    <span className="text-[10px] tabular-nums">{formatSize(winSetup.size)}</span>
                  </a>
                ) : (
                  <a
                    href={releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.click()}
                    className="w-full flex items-center justify-between gap-2 border border-[#f5c451] bg-[#f5c451]/10 hover:bg-[#f5c451] text-[#f5c451] hover:text-[#070707] px-3 py-2 font-bold transition-colors"
                  >
                    <span>↓ DOWNLOAD WINDOWS (.EXE)</span>
                    <UiIcon kind="arrow-ur" className="w-3 h-3" />
                  </a>
                )}

                {winPortable && (
                  <a
                    href={winPortable.browser_download_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => sfx.click()}
                    className="w-full flex items-center justify-between gap-2 border border-[#2e2e2e] hover:border-[#ededed] text-[#d4d4d4] px-2.5 py-1.5 text-[11px]"
                  >
                    <span>↓ PORTABLE NO-INSTALL (.EXE)</span>
                    <span className="text-[10px] text-[#858585] tabular-nums">
                      {formatSize(winPortable.size)}
                    </span>
                  </a>
                )}
                <p className="text-[10px] text-[#707070] pt-1">
                  SmartScreen prompt: click <span className="text-[#a3a3a3]">More info → Run anyway</span> (for ZIP builds, right-click → Properties → <span className="text-[#a3a3a3]">Unblock</span>).
                </p>
              </div>
            </div>
          </div>

          {/* Mobile & Web PWA Section */}
          <div className="border border-[#242424] bg-[#070707] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold tracking-wider text-[#ededed]">
                  IPHONE, ANDROID &amp; INSTANT WEB APP (PWA)
                </div>
                <p className="text-[11px] text-[#858585] mt-0.5">
                  Zero store downloads — fullscreen arcade with touch gestures &amp; offline cache.
                </p>
              </div>
              {canInstallPwa && (
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    void promptInstall();
                  }}
                  className="px-3 py-1.5 border border-[#f5c451] bg-[#f5c451] text-[#070707] font-bold text-xs cursor-pointer"
                >
                  [ + INSTALL APP NOW ]
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
              <div className="border border-[#1c1c1c] bg-[#0a0a0a] p-2.5">
                <div className="text-[#f5c451] font-bold mb-1">IPHONE &amp; IPAD (SAFARI)</div>
                <p className="text-[#a3a3a3]">
                  Open <span className="text-[#ededed]">{PUBLIC_WEB_HOST}</span> in Safari, tap{" "}
                  <span className="text-[#ededed]">Share (□↑)</span> →{" "}
                  <span className="text-[#ededed]">Add to Home Screen</span>.
                </p>
              </div>
              <div className="border border-[#1c1c1c] bg-[#0a0a0a] p-2.5">
                <div className="text-[#4ade80] font-bold mb-1">ANDROID &amp; CHROME / EDGE</div>
                <p className="text-[#a3a3a3]">
                  Open <span className="text-[#ededed]">{PUBLIC_WEB_HOST}</span> in Chrome, tap{" "}
                  <span className="text-[#ededed]">Menu (⋮)</span> →{" "}
                  <span className="text-[#ededed]">Install app</span>.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1c1c1c]">
              <span className="text-[11px] text-[#858585]">
                WEB URL: <span className="text-[#ededed]">{PUBLIC_WEB_URL}</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="px-2.5 py-1 border border-[#2e2e2e] hover:border-[#f5c451] text-[#ededed] text-[11px] cursor-pointer"
                >
                  {copiedUrl ? "[ ✓ COPIED ]" : "[ COPY WEB LINK ]"}
                </button>
                <a
                  href={releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => sfx.click()}
                  className="px-2.5 py-1 border border-[#242424] hover:border-[#ededed] text-[#a3a3a3] hover:text-[#ededed] text-[11px] inline-flex items-center gap-1"
                >
                  <span>[ ALL GITHUB RELEASES</span>
                  <UiIcon kind="arrow-ur" className="w-3 h-3" />
                  <span>]</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
