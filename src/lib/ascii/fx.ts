import type { RGB } from "@/lib/ascii/cellEngine";

export type AsciiFxKind = "capture" | "explosion" | "win" | "lose" | "draw";

export interface AsciiFxPayload {
  kind: AsciiFxKind;
  color?: RGB;
  intensity?: number;
}

export function emitAsciiFx(kind: AsciiFxKind, opts?: { color?: RGB; intensity?: number }) {
  if (typeof window !== "undefined") {
    const detail: AsciiFxPayload = { kind, ...opts };
    window.dispatchEvent(new CustomEvent("inkwell-fx", { detail }));
  }
}
