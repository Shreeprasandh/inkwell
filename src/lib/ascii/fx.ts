export type AsciiFxKind = "capture" | "explosion" | "win" | "lose" | "draw";

export function emitAsciiFx(kind: AsciiFxKind) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("inkwell-fx", { detail: { kind } }));
  }
}
