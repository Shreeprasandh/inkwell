"use client";

import { useEffect, useSyncExternalStore } from "react";

export function isDesktopApp(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { inkwellDesktop?: { isDesktopApp?: boolean } };
  return Boolean(w.inkwellDesktop?.isDesktopApp);
}

export function isLocalOllamaHost(): boolean {
  if (typeof window === "undefined") return false;
  if (isDesktopApp()) return true;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

const subscribeNoop = () => () => {};

/**
 * Hydration-safe check for whether Inkwell is running inside the Electron Desktop wrapper.
 */
export function useIsDesktopApp(): boolean {
  return useSyncExternalStore(subscribeNoop, isDesktopApp, () => false);
}

/**
 * Hydration-safe check for whether local 127.0.0.1 Ollama can be reached
 * (true on Electron Desktop and localhost dev, false on cloud HTTPS web/PWA).
 */
export function useCanUseLocalOllama(): boolean {
  return useSyncExternalStore(subscribeNoop, isLocalOllamaHost, () => false);
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let installListenerBound = false;
const installListeners = new Set<() => void>();

function notifyInstallListeners() {
  installListeners.forEach((cb) => cb());
}

function ensureInstallListener() {
  if (installListenerBound || typeof window === "undefined") return;
  installListenerBound = true;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    notifyInstallListeners();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    notifyInstallListeners();
  });
}

function subscribeInstall(cb: () => void) {
  ensureInstallListener();
  installListeners.add(cb);
  return () => {
    installListeners.delete(cb);
  };
}

export function usePwaInstallPrompt() {
  const available = useSyncExternalStore(
    subscribeInstall,
    () => Boolean(deferredInstallPrompt),
    () => false,
  );

  const promptInstall = async (): Promise<boolean> => {
    if (!deferredInstallPrompt) return false;
    const evt = deferredInstallPrompt;
    deferredInstallPrompt = null;
    notifyInstallListeners();
    try {
      await evt.prompt();
      const choice = await evt.userChoice;
      return choice.outcome === "accepted";
    } catch {
      return false;
    }
  };

  return { canInstallPwa: available, promptInstall };
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function triggerHaptic(pattern: number | number[] = 10): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore blocked vibration contexts
    }
  }
}

/**
 * Keeps mobile/tablet displays awake during active matches or P2P sessions.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.hidden) return;
      try {
        sentinel = await navigator.wakeLock.request("screen");
      } catch {
        // Battery saver / unsupported browser
      }
    };

    const onVis = () => {
      if (!document.hidden && !sentinel) {
        acquire();
      }
    };

    acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
      sentinel?.release().catch(() => {});
    };
  }, [active]);
}
