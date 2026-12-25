/**
 * Shared PRNG, deterministic test queue, Fisher-Yates shuffle, and unique callout ID helpers.
 */

export type RngFn = () => number;

export interface InkwellTestControl {
  seed?: number | string;
  /** Floats in [0, 1) consumed FIFO before falling back to seeded PRNG / Math.random */
  rngQueue?: number[];
  /** Explicit 1..6 die faces consumed FIFO by rollDieFace() */
  diceQueue?: number[];
}

declare global {
  interface Window {
    __INKWELL_TEST__?: InkwellTestControl;
  }
}

export function hashSeed(input: string | number): number {
  const str = String(input);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): RngFn {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let activeMatchSeed: string | null = null;

export function setActiveMatchSeed(seed: string | null): void {
  const clean = typeof seed === "string" ? seed.trim().slice(0, 48) : "";
  activeMatchSeed = clean.length > 0 ? clean : null;
}

export function getActiveMatchSeed(): string | null {
  return activeMatchSeed;
}

export function generateMatchSeed(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase() + Date.now().toString(36).slice(-3).toUpperCase();
}

const ALLOW_TEST_RNG_HOOK = process.env.NODE_ENV !== "production";

/**
 * Resolves a PRNG for the current match. Uses window.__INKWELL_TEST__ queues/seeds
 * in non-production builds, the active match seed (Daily / Score-Duel), or ?seed= in URL;
 * falls back to unbiased Math.random.
 */
export function getMatchRng(salt?: string): RngFn {
  if (typeof window === "undefined") return Math.random;
  const ctrl = ALLOW_TEST_RNG_HOOK ? window.__INKWELL_TEST__ : undefined;
  const urlSeed =
    ctrl?.seed ??
    activeMatchSeed ??
    (window.location?.search ? new URLSearchParams(window.location.search).get("seed") : null);
  const prng =
    urlSeed !== null && urlSeed !== undefined && urlSeed !== ""
      ? mulberry32(hashSeed(salt ? `${urlSeed}:${salt}` : urlSeed))
      : Math.random;

  if (!ctrl?.rngQueue) return prng;
  return () => {
    const q = window.__INKWELL_TEST__?.rngQueue;
    if (q && q.length > 0) {
      const val = q.shift()!;
      return Math.min(0.999999999, Math.max(0, Number.isFinite(val) ? val : 0));
    }
    return prng();
  };
}

export function shuffleInPlace<T>(items: T[], rng: RngFn = getMatchRng()): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function shuffle<T>(items: readonly T[], rng: RngFn = getMatchRng()): T[] {
  return shuffleInPlace([...items], rng);
}

export function randInt(maxExclusive: number, rng: RngFn = getMatchRng()): number {
  if (maxExclusive <= 1) return 0;
  return Math.floor(rng() * maxExclusive);
}

export function randRange(minInclusive: number, maxInclusive: number, rng: RngFn = getMatchRng()): number {
  return minInclusive + Math.floor(rng() * (maxInclusive - minInclusive + 1));
}

export function pickOne<T>(items: readonly T[], rng: RngFn = getMatchRng()): T {
  return items[Math.floor(rng() * items.length)];
}

export function rollDieFace(rng: RngFn = getMatchRng("dice")): number {
  if (ALLOW_TEST_RNG_HOOK && typeof window !== "undefined") {
    const q = window.__INKWELL_TEST__?.diceQueue;
    if (q && q.length > 0) {
      const face = Math.round(q.shift()!);
      return Math.min(6, Math.max(1, Number.isFinite(face) ? face : 1));
    }
  }
  return 1 + Math.floor(rng() * 6);
}

let calloutCounter = 1;
export function nextCalloutId(): number {
  return calloutCounter++;
}
