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

/**
 * Resolves a PRNG for the current match. Uses window.__INKWELL_TEST__ queues/seeds or ?seed=
 * in the browser; falls back to unbiased Math.random during normal gameplay.
 */
export function getMatchRng(salt?: string): RngFn {
  if (typeof window === "undefined") return Math.random;
  const ctrl = window.__INKWELL_TEST__;
  const seed =
    ctrl?.seed ??
    (window.location?.search ? new URLSearchParams(window.location.search).get("seed") : null);
  const prng = seed !== null && seed !== undefined && seed !== "" ? mulberry32(hashSeed(salt ? `${seed}:${salt}` : seed)) : Math.random;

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
  if (typeof window !== "undefined") {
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
