"use client";

import { useSyncExternalStore } from "react";
import type { BurstShape, RGB } from "@/lib/ascii/cellEngine";

export type AsciiFxKind =
  | "capture"
  | "explosion"
  | "win"
  | "lose"
  | "draw"
  | "damage"
  | "stage"
  | "powerup"
  | "combo"
  | "urgency"
  | "dice"
  | "card"
  | "bust"
  | "clear";

export interface AsciiFxPayload {
  kind: AsciiFxKind;
  color?: RGB;
  colors?: readonly RGB[];
  shape?: BurstShape;
  intensity?: number;
  label?: string;
  shake?: boolean;
  durationMs?: number;
}

export interface HudBuff {
  label: string;
  remainingSec: number;
  totalSec: number;
  urgent?: boolean;
}

export interface HudTelemetry {
  intensity: number;
  combo: number;
  buff: HudBuff | null;
  urgent: boolean;
}

const DEFAULT_HUD: HudTelemetry = {
  intensity: 0.35,
  combo: 0,
  buff: null,
  urgent: false,
};

let currentHud: HudTelemetry = DEFAULT_HUD;
const hudListeners = new Set<() => void>();

function notifyHud() {
  hudListeners.forEach((fn) => fn());
}

export function emitAsciiFx(
  kind: AsciiFxKind,
  opts?: Omit<AsciiFxPayload, "kind">,
) {
  if (typeof window !== "undefined") {
    const detail: AsciiFxPayload = { kind, ...opts };
    window.dispatchEvent(new CustomEvent("inkwell-fx", { detail }));
  }
}

export function emitHudState(patch: Partial<HudTelemetry>) {
  const next: HudTelemetry = {
    intensity:
      typeof patch.intensity === "number"
        ? Math.max(0, Math.min(1, patch.intensity))
        : currentHud.intensity,
    combo: typeof patch.combo === "number" ? Math.max(0, patch.combo) : currentHud.combo,
    buff: patch.buff !== undefined ? patch.buff : currentHud.buff,
    urgent: typeof patch.urgent === "boolean" ? patch.urgent : currentHud.urgent,
  };
  if (
    Math.abs(next.intensity - currentHud.intensity) < 0.02 &&
    next.combo === currentHud.combo &&
    next.urgent === currentHud.urgent &&
    ((!next.buff && !currentHud.buff) ||
      (next.buff &&
        currentHud.buff &&
        next.buff.label === currentHud.buff.label &&
        Math.abs(next.buff.remainingSec - currentHud.buff.remainingSec) < 0.2 &&
        next.buff.urgent === currentHud.buff.urgent))
  ) {
    return;
  }
  currentHud = next;
  notifyHud();
}

export function clearHudState() {
  currentHud = DEFAULT_HUD;
  notifyHud();
}

function subscribeHud(cb: () => void): () => void {
  hudListeners.add(cb);
  return () => {
    hudListeners.delete(cb);
  };
}

function getHudSnapshot(): HudTelemetry {
  return currentHud;
}

function getServerHudSnapshot(): HudTelemetry {
  return DEFAULT_HUD;
}

export function useGameFx(): HudTelemetry {
  return useSyncExternalStore(subscribeHud, getHudSnapshot, getServerHudSnapshot);
}
