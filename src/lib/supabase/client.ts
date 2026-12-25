"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabasePublicConfig } from "@/lib/supabase/config";

let browserClient: SupabaseClient | null = null;

export function getBrowserSupabaseClient(): SupabaseClient | null {
  if (typeof window === "undefined") return null;
  if (browserClient) return browserClient;
  const cfg = getSupabasePublicConfig();
  if (!cfg) return null;
  browserClient = createBrowserClient(cfg.url, cfg.anonKey);
  return browserClient;
}
