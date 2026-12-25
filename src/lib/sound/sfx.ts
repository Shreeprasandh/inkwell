"use client";

import type { SoundPackId } from "@/lib/economy/catalog";
import { getPrefsSnapshot, setSfxPref } from "@/lib/games/stats";
import { audioBus } from "@/lib/sound/audioBus";

interface VoiceOptions {
  freq: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  slideTo?: number;
  offset?: number;
  centsJitter?: number;
  pan?: number;
}

interface NoiseOptions {
  dur: number;
  filterFreq: number;
  filterType?: BiquadFilterType;
  q?: number;
  gain?: number;
  offset?: number;
  pan?: number;
}

// Round-robin scales to ensure UI & event cues stay harmonic and never sound identical twice
const CLICK_SCALE = [480, 520, 560, 510, 588] as const;
const CARD_SLAP_FREQS = [215, 240, 198, 258] as const;
const COIN_PAIRS: readonly [number, number][] = [
  [987.77, 1318.51],
  [1046.5, 1396.91],
  [1174.66, 1567.98],
];
const CAPTURE_VARIANTS: readonly [number, number][] = [
  [240, 520],
  [275, 588],
  [220, 494],
];

class RetroSfx {
  private lastIndices: Record<string, number> = {};
  private packOverride: SoundPackId | null = null;

  private activePack(): SoundPackId {
    return this.packOverride ?? getPrefsSnapshot().soundPack ?? "standard";
  }

  get muted(): boolean {
    return getPrefsSnapshot().sfxMuted;
  }

  set muted(val: boolean) {
    setSfxPref(val);
    audioBus.syncGains();
  }

  syncMutedFromStorage() {
    audioBus.syncGains();
  }

  private nextRoundRobin(key: string, length: number): number {
    if (length <= 1) return 0;
    const prev = this.lastIndices[key] ?? -1;
    let pick = Math.floor(Math.random() * length);
    if (pick === prev) pick = (prev + 1) % length;
    this.lastIndices[key] = pick;
    return pick;
  }

  private playVoice(opts: VoiceOptions) {
    const prefs = getPrefsSnapshot();
    if (prefs.sfxMuted || prefs.masterVolume * prefs.sfxVolume <= 0.005) return;
    const nodes = audioBus.ensureNodes();
    if (!nodes) return;

    const { ctx, sfxGain } = nodes;
    const startAt = ctx.currentTime + (opts.offset ?? 0);
    const dur = Math.max(0.018, opts.dur * (0.94 + Math.random() * 0.12));
    const gainPeak = opts.gain ?? 0.06;

    try {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = opts.type ?? "triangle";
      osc.frequency.setValueAtTime(opts.freq, startAt);

      const jitterCents = opts.centsJitter ?? 24;
      if (jitterCents > 0) {
        osc.detune.setValueAtTime((Math.random() * 2 - 1) * jitterCents, startAt);
      }

      if (opts.slideTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, opts.slideTo), startAt + dur);
      }

      env.gain.setValueAtTime(0.0001, startAt);
      env.gain.linearRampToValueAtTime(gainPeak, startAt + Math.min(0.008, dur * 0.25));
      env.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);

      osc.connect(env);
      if (typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(opts.pan ?? (Math.random() * 2 - 1) * 0.16, startAt);
        env.connect(panner);
        panner.connect(sfxGain);
      } else {
        env.connect(sfxGain);
      }

      osc.start(startAt);
      osc.stop(startAt + dur + 0.015);
    } catch {
      // Safe fallback in restricted audio environments
    }
  }

  private playNoise(opts: NoiseOptions) {
    const prefs = getPrefsSnapshot();
    if (prefs.sfxMuted || prefs.masterVolume * prefs.sfxVolume <= 0.005) return;
    const nodes = audioBus.ensureNodes();
    if (!nodes) return;

    const { ctx, sfxGain, noiseBuffer } = nodes;
    const startAt = ctx.currentTime + (opts.offset ?? 0);
    try {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filterType ?? "bandpass";
      filter.frequency.setValueAtTime(opts.filterFreq * (0.9 + Math.random() * 0.2), startAt);
      filter.Q.setValueAtTime(opts.q ?? 1.4, startAt);

      const env = ctx.createGain();
      const peak = opts.gain ?? 0.05;
      env.gain.setValueAtTime(0.0001, startAt);
      env.gain.linearRampToValueAtTime(peak, startAt + 0.004);
      env.gain.exponentialRampToValueAtTime(0.0008, startAt + opts.dur);

      src.connect(filter);
      filter.connect(env);
      if (typeof ctx.createStereoPanner === "function" && opts.pan !== undefined) {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(opts.pan, startAt);
        env.connect(panner);
        panner.connect(sfxGain);
      } else {
        env.connect(sfxGain);
      }

      src.start(startAt);
      src.stop(startAt + opts.dur + 0.015);
    } catch {
      // Ignore audio errors cleanly
    }
  }

  click() {
    const pack = this.activePack();
    const base = CLICK_SCALE[this.nextRoundRobin("click", CLICK_SCALE.length)];
    if (pack === "mechanical") {
      // Crisp Cherry-style switch transient + low keycap bottom-out
      this.playVoice({ freq: 1420, dur: 0.016, type: "square", gain: 0.036, slideTo: 780, centsJitter: 18 });
      this.playVoice({ freq: 210, dur: 0.028, type: "triangle", gain: 0.055, slideTo: 120, offset: 0.008, centsJitter: 15 });
      this.playNoise({ dur: 0.015, filterFreq: 3400, filterType: "bandpass", q: 2.0, gain: 0.038 });
      return;
    }
    if (pack === "parlor_wood") {
      this.playVoice({ freq: base * 0.62, dur: 0.036, type: "sine", gain: 0.065, slideTo: base * 0.34, centsJitter: 20 });
      this.playNoise({ dur: 0.018, filterFreq: 1350, filterType: "bandpass", q: 1.6, gain: 0.028 });
      return;
    }
    if (pack === "chiptune_8bit") {
      this.playVoice({ freq: base * 1.35, dur: 0.03, type: "square", gain: 0.042, slideTo: base * 1.8, centsJitter: 10 });
      return;
    }
    this.playVoice({ freq: base, dur: 0.044, type: "triangle", gain: 0.05, slideTo: base * 0.62, centsJitter: 30 });
  }

  drop() {
    const base = 330 + Math.random() * 65;
    this.playVoice({ freq: base, dur: 0.09, type: "sine", gain: 0.072, slideTo: base * 0.42, centsJitter: 20 });
    this.playNoise({ dur: 0.04, filterFreq: 900, filterType: "lowpass", gain: 0.028 });
  }

  jump() {
    const base = 225 + Math.random() * 35;
    this.playVoice({ freq: base, dur: 0.135, type: "square", gain: 0.05, slideTo: base * 2.55, centsJitter: 26 });
  }

  coin() {
    const pack = this.activePack();
    const [f1, f2] = COIN_PAIRS[this.nextRoundRobin("coin", COIN_PAIRS.length)];
    if (pack === "parlor_wood") {
      this.playVoice({ freq: f1 * 0.75, dur: 0.075, type: "sine", gain: 0.07, centsJitter: 10 });
      this.playVoice({ freq: f2 * 0.75, dur: 0.17, type: "triangle", gain: 0.068, offset: 0.058, centsJitter: 10 });
      return;
    }
    if (pack === "chiptune_8bit") {
      this.playVoice({ freq: f1, dur: 0.055, type: "square", gain: 0.05, centsJitter: 6 });
      this.playVoice({ freq: f2, dur: 0.18, type: "square", gain: 0.048, offset: 0.048, centsJitter: 6 });
      return;
    }
    if (pack === "mechanical") {
      this.playNoise({ dur: 0.015, filterFreq: 3200, filterType: "highpass", gain: 0.032 });
      this.playVoice({ freq: f1, dur: 0.06, type: "triangle", gain: 0.055, centsJitter: 10 });
      this.playVoice({ freq: f2, dur: 0.14, type: "sine", gain: 0.062, offset: 0.046, centsJitter: 8 });
      return;
    }
    this.playVoice({ freq: f1, dur: 0.058, type: "square", gain: 0.046, centsJitter: 12 });
    this.playVoice({ freq: f2, dur: 0.16, type: "triangle", gain: 0.06, offset: 0.052, centsJitter: 12 });
  }

  clear() {
    const pack = this.activePack();
    const chords = [
      [523.25, 659.25, 783.99],
      [587.33, 739.99, 880],
      [440, 554.37, 659.25],
    ];
    const pick = chords[this.nextRoundRobin("clear", chords.length)];
    const voiceType: OscillatorType =
      pack === "chiptune_8bit" ? "square" : pack === "parlor_wood" ? "sine" : "triangle";
    pick.forEach((n, idx) => {
      this.playVoice({
        freq: pack === "parlor_wood" ? n * 0.75 : n,
        dur: 0.12,
        type: voiceType,
        gain: pack === "chiptune_8bit" ? 0.046 : 0.06,
        offset: idx * 0.064,
        centsJitter: 10,
      });
    });
  }

  /** Play an instant 3-cue shop sampler for any Sound Pack before equipping/buying */
  previewPack(pack: SoundPackId) {
    audioBus.unlock();
    const prev = this.packOverride;
    this.packOverride = pack;
    try {
      this.click();
      setTimeout(() => {
        const prevInner = this.packOverride;
        this.packOverride = pack;
        this.coin();
        this.packOverride = prevInner;
      }, 95);
      setTimeout(() => {
        const prevInner = this.packOverride;
        this.packOverride = pack;
        this.clear();
        this.packOverride = prevInner;
      }, 240);
    } finally {
      this.packOverride = prev;
    }
  }

  error() {
    this.playVoice({ freq: 155, dur: 0.088, type: "sawtooth", gain: 0.055, slideTo: 92, centsJitter: 24 });
    this.playVoice({ freq: 118, dur: 0.12, type: "sawtooth", gain: 0.055, slideTo: 72, offset: 0.07, centsJitter: 24 });
  }

  capture() {
    const [f1, f2] = CAPTURE_VARIANTS[this.nextRoundRobin("capture", CAPTURE_VARIANTS.length)];
    this.playVoice({ freq: f1, dur: 0.082, type: "sawtooth", gain: 0.055, slideTo: f2, centsJitter: 25 });
    this.playNoise({ dur: 0.05, filterFreq: 1800, filterType: "bandpass", gain: 0.032 });
  }

  sonar() {
    this.playVoice({ freq: 880, dur: 0.25, type: "sine", gain: 0.052, slideTo: 855, centsJitter: 16 });
    this.playVoice({ freq: 1320, dur: 0.2, type: "sine", gain: 0.02, offset: 0.09, centsJitter: 18 });
  }

  explosion() {
    this.playVoice({ freq: 128, dur: 0.28, type: "sawtooth", gain: 0.085, slideTo: 36, centsJitter: 45 });
    this.playNoise({ dur: 0.3, filterFreq: 420, filterType: "lowpass", q: 0.9, gain: 0.095 });
  }

  dice() {
    this.playNoise({ dur: 0.04, filterFreq: 1950, gain: 0.045, offset: 0, pan: -0.2 });
    this.playNoise({ dur: 0.04, filterFreq: 2300, gain: 0.04, offset: 0.045, pan: 0.2 });
    this.playNoise({ dur: 0.05, filterFreq: 1700, gain: 0.045, offset: 0.095, pan: 0 });
    this.playVoice({ freq: 590 + Math.random() * 140, dur: 0.03, type: "square", gain: 0.028, slideTo: 380 });
  }

  dieTick(step = 0) {
    const freqs = [392, 440, 493.88, 554.37, 622.25, 466.16];
    const base = freqs[step % freqs.length];
    this.playVoice({ freq: base, dur: 0.024, type: "triangle", gain: 0.03, slideTo: base * 0.65, centsJitter: 36 });
    this.playNoise({ dur: 0.018, filterFreq: 2200, gain: 0.022 });
  }

  dieLand() {
    this.playVoice({ freq: 270, dur: 0.06, type: "sine", gain: 0.072, slideTo: 132, centsJitter: 20 });
    this.playVoice({ freq: 620, dur: 0.055, type: "triangle", gain: 0.04, offset: 0.032, centsJitter: 18 });
    this.playNoise({ dur: 0.045, filterFreq: 1100, filterType: "lowpass", gain: 0.038 });
  }

  diceSix() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      this.playVoice({ freq, dur: 0.13, type: "triangle", gain: 0.06, offset: i * 0.055, centsJitter: 10 });
    });
  }

  cardSlap() {
    const base = CARD_SLAP_FREQS[this.nextRoundRobin("cardSlap", CARD_SLAP_FREQS.length)];
    this.playVoice({ freq: base, dur: 0.055, type: "triangle", gain: 0.068, slideTo: base * 0.45, centsJitter: 28 });
    this.playNoise({ dur: 0.048, filterFreq: 2400, filterType: "bandpass", gain: 0.048 });
  }

  cardFlip() {
    this.playVoice({ freq: 470, dur: 0.038, type: "sine", gain: 0.042, slideTo: 730, centsJitter: 32 });
    this.playNoise({ dur: 0.026, filterFreq: 3200, filterType: "highpass", gain: 0.024 });
  }

  slash() {
    this.playVoice({ freq: 720, dur: 0.11, type: "sawtooth", gain: 0.06, slideTo: 155, centsJitter: 30 });
    this.playNoise({ dur: 0.09, filterFreq: 2800, filterType: "bandpass", q: 1.8, gain: 0.055 });
  }

  combo(tier = 1) {
    const semitones = Math.min(12, Math.max(0, tier - 1)) * 2;
    const freq = 440 * Math.pow(2, semitones / 12);
    this.playVoice({ freq, dur: 0.09, type: "triangle", gain: 0.058, slideTo: freq * 1.25, centsJitter: 15 });
    this.playVoice({ freq: freq * 1.5, dur: 0.13, type: "sine", gain: 0.042, offset: 0.04, centsJitter: 12 });
  }

  powerup() {
    [440, 554.37, 659.25, 880].forEach((n, idx) => {
      this.playVoice({ freq: n, dur: 0.1, type: "triangle", gain: 0.055, offset: idx * 0.048, centsJitter: 12 });
    });
  }

  tickUrgent() {
    this.playVoice({ freq: 987.77, dur: 0.032, type: "square", gain: 0.032, slideTo: 880, centsJitter: 15 });
  }

  bust() {
    this.playVoice({ freq: 210, dur: 0.16, type: "sawtooth", gain: 0.06, slideTo: 92, centsJitter: 22 });
    this.playNoise({ dur: 0.12, filterFreq: 550, filterType: "lowpass", gain: 0.045 });
  }

  levelUp() {
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((n, idx) => {
      this.playVoice({ freq: n, dur: 0.14, type: "triangle", gain: 0.06, offset: idx * 0.065, centsJitter: 8 });
    });
  }

  warp() {
    this.playVoice({ freq: 196, dur: 0.24, type: "sine", gain: 0.058, slideTo: 784, centsJitter: 14 });
    this.playVoice({ freq: 392, dur: 0.18, type: "triangle", gain: 0.035, slideTo: 196, offset: 0.09, centsJitter: 14 });
  }

  banner() {
    this.playVoice({ freq: 440, dur: 0.1, type: "triangle", gain: 0.045, slideTo: 659.25, centsJitter: 16 });
  }

  win() {
    const pack = this.activePack();
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const type: OscillatorType = pack === "chiptune_8bit" ? "square" : pack === "parlor_wood" ? "sine" : "triangle";
    notes.forEach((n, idx) => {
      this.playVoice({
        freq: pack === "parlor_wood" ? n * 0.75 : n,
        dur: 0.15,
        type,
        gain: pack === "chiptune_8bit" ? 0.052 : 0.072,
        offset: idx * 0.085,
        centsJitter: 8,
      });
    });
  }

  lose() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      this.playVoice({ freq: n, dur: 0.16, type: "sawtooth", gain: 0.048, offset: idx * 0.105, centsJitter: 10 });
    });
  }

  cueStrike(power01: number, pan = 0) {
    const p = Math.max(0.15, Math.min(1, power01));
    const clampedPan = Math.max(-0.9, Math.min(0.9, pan));
    this.playVoice({ freq: 168 + p * 42, dur: 0.045, type: "triangle", gain: 0.045 + p * 0.04, slideTo: 72, pan: clampedPan, centsJitter: 14 });
    this.playNoise({ dur: 0.022, filterFreq: 2150, filterType: "bandpass", q: 2.2, gain: 0.03 + p * 0.035, pan: clampedPan });
  }

  bladeWhoosh(speed01 = 0.6, pan = 0) {
    const s = Math.max(0.2, Math.min(1, speed01));
    const p = Math.max(-0.85, Math.min(0.85, pan));
    this.playNoise({
      dur: 0.075 + s * 0.045,
      filterFreq: 1300 + s * 1700,
      filterType: "bandpass",
      q: 1.9,
      gain: 0.024 + s * 0.032,
      pan: p,
    });
  }

  fruitSlice(comboStep = 1, pan = 0) {
    const pentatonic = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const semi = pentatonic[Math.min(pentatonic.length - 1, Math.max(0, comboStep - 1))];
    const freq = 523.25 * Math.pow(2, semi / 12);
    const p = Math.max(-0.85, Math.min(0.85, pan));
    this.playNoise({ dur: 0.06, filterFreq: 3100, filterType: "highpass", gain: 0.038, pan: p });
    this.playVoice({ freq, dur: 0.095, type: "triangle", gain: 0.056, slideTo: freq * 1.18, pan: p, centsJitter: 14 });
  }

  cascade(step = 1, pan = 0) {
    const pentatonic = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const idx = Math.min(pentatonic.length - 1, Math.max(0, step - 1));
    const freq = 523.25 * Math.pow(2, pentatonic[idx] / 12);
    const p = Math.max(-0.75, Math.min(0.75, pan));
    const gain = Math.max(0.034, 0.062 - idx * 0.0024);
    this.playVoice({ freq, dur: 0.11, type: "triangle", gain, slideTo: freq * 1.06, pan: p, centsJitter: 10 });
    this.playVoice({ freq: freq * 1.5, dur: 0.08, type: "sine", gain: gain * 0.55, offset: 0.025, pan: p, centsJitter: 8 });
  }

  coinStreak(streakIdx = 0, pan = 0) {
    const motif = [0, 2, 4, 7, 9, 12];
    const semi = motif[Math.min(motif.length - 1, Math.max(0, streakIdx))];
    const freq = 659.25 * Math.pow(2, semi / 12);
    const p = Math.max(-0.75, Math.min(0.75, pan));
    this.playVoice({ freq, dur: 0.065, type: "sine", gain: 0.046, slideTo: freq * 1.12, pan: p, centsJitter: 8 });
  }

  laneWhoosh(pan = 0) {
    const p = Math.max(-0.75, Math.min(0.75, pan));
    this.playNoise({ dur: 0.065, filterFreq: 1650, filterType: "bandpass", q: 1.4, gain: 0.036, pan: p });
    this.playVoice({ freq: 240, dur: 0.055, type: "sine", gain: 0.028, slideTo: 420, pan: p, centsJitter: 12 });
  }

  nearMiss(pan = 0) {
    const p = Math.max(-0.85, Math.min(0.85, pan));
    this.playNoise({ dur: 0.11, filterFreq: 1900, filterType: "bandpass", q: 2.4, gain: 0.044, pan: p });
    this.playVoice({ freq: 784, dur: 0.085, type: "triangle", gain: 0.048, slideTo: 1174.66, pan: p, centsJitter: 10 });
  }

  tireScreech(intensity = 0.5, pan = 0) {
    const v = Math.max(0.15, Math.min(1, intensity));
    const p = Math.max(-0.7, Math.min(0.7, pan));
    this.playNoise({ dur: 0.085, filterFreq: 1850 + v * 550, filterType: "bandpass", q: 5.2, gain: 0.018 + v * 0.028, pan: p });
  }

  ballClack(impactSpeed: number, pan = 0) {
    const norm = Math.max(0.08, Math.min(1, impactSpeed / 1100));
    const clampedPan = Math.max(-0.9, Math.min(0.9, pan));
    this.playVoice({ freq: 2420, dur: 0.018, type: "sine", gain: 0.018 + norm * 0.055, slideTo: 1850, pan: clampedPan, centsJitter: 18 });
    this.playVoice({ freq: 4180, dur: 0.014, type: "triangle", gain: 0.01 + norm * 0.032, pan: clampedPan, centsJitter: 18 });
  }

  railThud(impactSpeed: number, pan = 0) {
    const norm = Math.max(0.08, Math.min(1, impactSpeed / 950));
    const clampedPan = Math.max(-0.9, Math.min(0.9, pan));
    this.playVoice({ freq: 118, dur: 0.055, type: "sine", gain: 0.018 + norm * 0.045, slideTo: 64, pan: clampedPan, centsJitter: 14 });
    this.playNoise({ dur: 0.032, filterFreq: 320, filterType: "lowpass", gain: 0.015 + norm * 0.03, pan: clampedPan });
  }

  pocketDrop(pan = 0) {
    const clampedPan = Math.max(-0.9, Math.min(0.9, pan));
    this.playVoice({ freq: 215, dur: 0.11, type: "sine", gain: 0.068, slideTo: 92, pan: clampedPan, centsJitter: 12 });
    this.playNoise({ dur: 0.085, filterFreq: 480, filterType: "lowpass", gain: 0.042, offset: 0.035, pan: clampedPan });
  }

  /** Warm polyphonic electric-grand piano note for Ivory Pulse (MIDI note 48..96) */
  pianoNote(midi: number, velocity = 0.85, pan = 0) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const v = Math.max(0.2, Math.min(1, velocity));
    const clampedPan = Math.max(-0.8, Math.min(0.8, pan));
    this.playVoice({ freq, dur: 0.34, type: "triangle", gain: 0.075 * v, pan: clampedPan, centsJitter: 4 });
    this.playVoice({ freq: freq * 2, dur: 0.19, type: "sine", gain: 0.028 * v, pan: clampedPan, centsJitter: 6 });
    this.playVoice({ freq: freq * 0.5, dur: 0.24, type: "sine", gain: 0.022 * v, pan: clampedPan, centsJitter: 4 });
  }

  /** Metallic tungsten pin embed / wood thwack for Rotor Spike */
  pinStick(combo = 1) {
    const pitch = 210 + Math.min(12, combo) * 18;
    this.playVoice({ freq: pitch, dur: 0.07, type: "triangle", gain: 0.07, slideTo: pitch * 0.58, centsJitter: 12 });
    this.playNoise({ dur: 0.028, filterFreq: 2400, filterType: "bandpass", q: 2.2, gain: 0.045 });
  }

  /** Elastic cable snap for Tether Cut */
  tetherSnap() {
    this.playVoice({ freq: 580, dur: 0.075, type: "sine", gain: 0.06, slideTo: 220, centsJitter: 16 });
    this.playNoise({ dur: 0.03, filterFreq: 3200, filterType: "highpass", gain: 0.035 });
  }
}

export const sfx = new RetroSfx();
