"use client";

import { useEffect } from "react";
import { isDesktopApp } from "@/lib/platform/device";

export function PwaRegistrar() {
  useEffect(() => {
    if (isDesktopApp()) return;
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (process.env.NODE_ENV === "development") return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  return null;
}
