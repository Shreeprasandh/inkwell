"use client";

import { useEffect } from "react";
import { isDesktopApp } from "@/lib/platform/device";

const UPDATE_THROTTLE_MS = 5 * 60 * 1000;

export function PwaRegistrar() {
  useEffect(() => {
    if (isDesktopApp()) return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "development") return;

    let registration: ServiceWorkerRegistration | null = null;
    let lastCheck = Date.now();

    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        registration = reg;
      })
      .catch(() => {});

    const onVisibility = () => {
      if (document.hidden || !registration) return;
      const now = Date.now();
      if (now - lastCheck < UPDATE_THROTTLE_MS) return;
      lastCheck = now;
      registration.update().catch(() => {});
    };

    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return null;
}
