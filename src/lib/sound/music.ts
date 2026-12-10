"use client";

import type { GameMeta } from "@/lib/ai/types";
import { getPrefsSnapshot, subscribePrefs } from "@/lib/games/stats";
import { audioBus } from "@/lib/sound/audioBus";

export type MusicProfile = "LAUNCHER" | GameMeta["category"];

interface ProfileSpec {
  rootMidi: number;
  bpm: number;
  scale: readonly number[];
  chordProg: readonly number[]; // Semitone root offsets across 4-bar phrase
  swing: number;
  padWave: OscillatorType;
  pluckWave: OscillatorType;
  leadWave: OscillatorType;
}

const PROFILE_SPECS: Record<MusicProfile, ProfileSpec> = {
  LAUNCHER: {
    rootMidi: 54, // F#3 Lydian atmospheric neon lobby
    bpm: 96,
    scale: [0, 2, 4, 6, 7, 9, 11],
    chordProg: [0, 7, 2, 9],
    swing: 0.02,
    padWave: "sine",
    pluckWave: "triangle",
    leadWave: "sine",
  },
  BOARD: {
    rootMidi: 50, // D3 Dorian contemplative wood/felt
    bpm: 84,
    scale: [0, 2, 3, 5, 7, 9, 10],
    chordProg: [0, 5, 3, -2],
    swing: 0.01,
    padWave: "triangle",
    pluckWave: "sine",
    leadWave: "triangle",
  },
  CARD: {
    rootMidi: 48, // C3 Minor Pentatonic smoky lounge swing
    bpm: 92,
    scale: [0, 3, 5, 7, 10],
    chordProg: [0, 5, 7, 3],
    swing: 0.08,
    padWave: "sine",
    pluckWave: "triangle",
    leadWave: "triangle",
  },
  PAPER: {
    rootMidi: 55, // G3 Major Pentatonic tactile pluck
    bpm: 88,
    scale: [0, 2, 4, 7, 9],
    chordProg: [0, 5, -3, 2],
    swing: 0.02,
    padWave: "sine",
    pluckWave: "triangle",
    leadWave: "sine",
  },
  STRATEGY: {
    rootMidi: 52, // E3 Phrygian sonar tension
    bpm: 98,
    scale: [0, 1, 3, 5, 7, 8, 10],
    chordProg: [0, 1, -2, 0],
    swing: 0,
    padWave: "triangle",
    pluckWave: "sine",
    leadWave: "triangle",
  },
  MIND: {
    rootMidi: 57, // A3 Hirajoshi minimalist zen
    bpm: 76,
    scale: [0, 2, 3, 7, 8],
    chordProg: [0, 7, 3, 8],
    swing: 0,
    padWave: "sine",
    pluckWave: "sine",
    leadWave: "sine",
  },
  ARCADE: {
    rootMidi: 52, // E3 Minor Pentatonic driving retro synth
    bpm: 122,
    scale: [0, 3, 5, 7, 10, 12, 15],
    chordProg: [0, 5, 3, 7],
    swing: 0.015,
    padWave: "triangle",
    pluckWave: "square",
    leadWave: "triangle",
  },
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

class AdaptiveMusicEngine {
  private profile: MusicProfile = "LAUNCHER";
  private targetIntensity = 0.25;
  private currentIntensity = 0.25;
  private isPlaying = false;
  private schedulerId: ReturnType<typeof setTimeout> | null = null;
  private nextNoteTime = 0;
  private stepInBar = 0;
  private barIndex = 0;
  private markovIdx = 0;
  private bassMarkovIdx = 0;
  private prefsUnsub: (() => void) | null = null;
  private gestureUnsub: (() => void) | null = null;
  private visBound = false;

  private ensureListeners() {
    if (typeof window === "undefined") return;
    if (!this.prefsUnsub) {
      this.prefsUnsub = subscribePrefs(() => {
        const prefs = getPrefsSnapshot();
        if (prefs.musicMuted || prefs.masterVolume * prefs.musicVolume <= 0.005) {
          this.stopScheduler();
        } else if (!document.hidden) {
          this.tryStart();
        }
      });
    }
    if (!this.gestureUnsub) {
      this.gestureUnsub = audioBus.onFirstGesture(() => {
        if (!document.hidden) this.tryStart();
      });
    }
    if (!this.visBound) {
      this.visBound = true;
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.stopScheduler();
        } else {
          audioBus.unlock();
          this.tryStart();
        }
      });
    }
  }

  setProfile(profile: MusicProfile, initialIntensity?: number) {
    this.ensureListeners();
    const profileChanged = this.profile !== profile;
    this.profile = profile;
    if (typeof initialIntensity === "number") {
      this.targetIntensity = Math.max(0, Math.min(1, initialIntensity));
    }
    if (profileChanged) {
      this.stepInBar = 0;
      this.markovIdx = 0;
      this.bassMarkovIdx = 0;
    }
    this.tryStart();
  }

  setIntensity(intensity: number) {
    this.targetIntensity = Math.max(0, Math.min(1, intensity));
  }

  private tryStart() {
    if (typeof window === "undefined" || typeof document === "undefined" || document.hidden) return;
    const prefs = getPrefsSnapshot();
    if (prefs.musicMuted || prefs.masterVolume * prefs.musicVolume <= 0.005) return;
    const nodes = audioBus.ensureNodes();
    if (!nodes || nodes.ctx.state !== "running") return;
    if (this.isPlaying) return;

    this.isPlaying = true;
    this.nextNoteTime = nodes.ctx.currentTime + 0.06;
    this.scheduleLoop();
  }

  private stopScheduler() {
    this.isPlaying = false;
    if (this.schedulerId !== null) {
      clearTimeout(this.schedulerId);
      this.schedulerId = null;
    }
  }

  // Markov transition selecting next scale degree without fixed repetition
  private advanceMarkov(current: number, scaleLen: number, isPhraseEnd: boolean): number {
    if (isPhraseEnd && Math.random() < 0.72) {
      // Cadential pull toward root (0) or fifth index
      return Math.random() < 0.55 ? 0 : Math.min(scaleLen - 1, Math.floor(scaleLen * 0.6));
    }
    const r = Math.random();
    let delta = 0;
    if (r < 0.34) delta = 1;
    else if (r < 0.66) delta = -1;
    else if (r < 0.8) delta = 2;
    else if (r < 0.92) delta = -2;
    else delta = 0;

    let next = current + delta;
    if (next < 0) next = Math.min(scaleLen - 1, Math.abs(next));
    if (next >= scaleLen) next = Math.max(0, scaleLen - 2 - (next - scaleLen));
    return next;
  }

  private triggerTone(
    when: number,
    freq: number,
    dur: number,
    wave: OscillatorType,
    peakGain: number,
    withDelay: boolean,
    detuneCents = 0,
  ) {
    const nodes = audioBus.ensureNodes();
    if (!nodes || nodes.ctx.state !== "running") return;
    const { ctx, musicFilter, delaySend } = nodes;
    try {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, when);
      if (detuneCents !== 0) {
        osc.detune.setValueAtTime(detuneCents, when);
      }
      env.gain.setValueAtTime(0.0001, when);
      env.gain.linearRampToValueAtTime(peakGain, when + Math.min(0.035, dur * 0.25));
      env.gain.exponentialRampToValueAtTime(0.0006, when + dur);

      osc.connect(env);
      env.connect(musicFilter);
      if (withDelay) {
        env.connect(delaySend);
      }
      osc.start(when);
      osc.stop(when + dur + 0.03);
    } catch {
      // Ignore audio errors
    }
  }

  private triggerDrum(when: number, kind: "kick" | "hat") {
    const nodes = audioBus.ensureNodes();
    if (!nodes || nodes.ctx.state !== "running") return;
    const { ctx, musicFilter, noiseBuffer } = nodes;
    try {
      if (kind === "kick") {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(112, when);
        osc.frequency.exponentialRampToValueAtTime(40, when + 0.09);
        env.gain.setValueAtTime(0.0001, when);
        env.gain.linearRampToValueAtTime(0.08, when + 0.005);
        env.gain.exponentialRampToValueAtTime(0.001, when + 0.11);
        osc.connect(env);
        env.connect(musicFilter);
        osc.start(when);
        osc.stop(when + 0.13);
      } else {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.setValueAtTime(5400, when);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, when);
        env.gain.linearRampToValueAtTime(0.018, when + 0.002);
        env.gain.exponentialRampToValueAtTime(0.0006, when + 0.038);
        src.connect(hp);
        hp.connect(env);
        env.connect(musicFilter);
        src.start(when);
        src.stop(when + 0.05);
      }
    } catch {
      // Ignore audio errors
    }
  }

  private scheduleStep(when: number) {
    const spec = PROFILE_SPECS[this.profile];
    const chordOffset = spec.chordProg[this.barIndex % spec.chordProg.length];
    const beatLen = 60 / spec.bpm;
    const stepLen = beatLen / 4;
    const intens = this.currentIntensity;

    // Smooth vertical filter opening with tension
    const nodes = audioBus.ensureNodes();
    if (nodes) {
      const targetCutoff = 760 + intens * 2700;
      nodes.musicFilter.frequency.setTargetAtTime(targetCutoff, when, 0.08);
    }

    // Layer 1 (Base Pad / Sub Bass): plays on bar beat 0 & softly on beat 2
    if (this.stepInBar === 0) {
      const padRoot = spec.rootMidi + chordOffset;
      this.triggerTone(when, midiToFreq(padRoot - 12), stepLen * 12, spec.padWave, 0.055, false, -5);
      this.triggerTone(when, midiToFreq(padRoot + 7), stepLen * 10, spec.padWave, 0.025, true, 6);
    } else if (this.stepInBar === 8 && intens > 0.2) {
      this.bassMarkovIdx = this.advanceMarkov(this.bassMarkovIdx, Math.min(3, spec.scale.length), false);
      const bassNote = spec.rootMidi + chordOffset + spec.scale[this.bassMarkovIdx] - 12;
      this.triggerTone(when, midiToFreq(bassNote), stepLen * 5, spec.padWave, 0.04, false);
    }

    // Layer 2 (Generative Markov Pluck / Arpeggio): fades in smoothly from intensity >= 0.2
    const arpDensity = 0.25 + intens * 0.55;
    if ((this.stepInBar % 2 === 0 || (this.profile === "ARCADE" && intens > 0.5)) && Math.random() < arpDensity) {
      const phraseEnd = this.barIndex % 4 === 3 && this.stepInBar >= 12;
      this.markovIdx = this.advanceMarkov(this.markovIdx, spec.scale.length, phraseEnd);
      const oct = intens > 0.65 && Math.random() < 0.35 ? 24 : 12;
      const noteMidi = spec.rootMidi + chordOffset + spec.scale[this.markovIdx] + oct;
      const pluckGain = (0.018 + intens * 0.028) * (this.profile === "ARCADE" ? 0.65 : 1);
      this.triggerTone(when, midiToFreq(noteMidi), stepLen * 2.4, spec.pluckWave, pluckGain, true, (Math.random() - 0.5) * 10);
    }

    // Layer 3 (High-intensity Lead + Euclidean Percussion): active when intensity >= 0.52
    if (intens >= 0.52) {
      if (this.stepInBar % 4 === 0 && (this.stepInBar === 0 || Math.random() < intens * 0.7)) {
        this.triggerDrum(when, "kick");
      }
      if (this.stepInBar % 2 === 1 && Math.random() < intens * 0.65) {
        this.triggerDrum(when, "hat");
      }
      if ((this.stepInBar === 4 || this.stepInBar === 10 || this.stepInBar === 14) && Math.random() < (intens - 0.3)) {
        const leadDeg = this.advanceMarkov(this.markovIdx, spec.scale.length, false);
        const leadMidi = spec.rootMidi + chordOffset + spec.scale[leadDeg] + 24;
        this.triggerTone(when, midiToFreq(leadMidi), stepLen * 2.8, spec.leadWave, 0.032 * intens, true, 4);
      }
    }

    this.stepInBar = (this.stepInBar + 1) % 16;
    if (this.stepInBar === 0) {
      this.barIndex++;
    }
  }

  private scheduleLoop = () => {
    if (!this.isPlaying) return;
    const prefs = getPrefsSnapshot();
    if (prefs.musicMuted || prefs.masterVolume * prefs.musicVolume <= 0.005 || document.hidden) {
      this.stopScheduler();
      return;
    }

    const nodes = audioBus.ensureNodes();
    if (!nodes || nodes.ctx.state !== "running") {
      this.stopScheduler();
      return;
    }

    // Smooth intensity ramp toward target
    this.currentIntensity += (this.targetIntensity - this.currentIntensity) * 0.14;

    const spec = PROFILE_SPECS[this.profile];
    // Intensity gently accelerates arcade pulse slightly without pitching audio awkwardly
    const effBpm = spec.bpm * (1 + (this.currentIntensity - 0.25) * 0.09);
    const stepDur = 60 / effBpm / 4;

    // Prevent catch-up floods if main thread paused > 0.5s
    if (nodes.ctx.currentTime - this.nextNoteTime > 0.5) {
      this.nextNoteTime = nodes.ctx.currentTime + 0.05;
    }

    const lookaheadWindow = 0.12;
    while (this.nextNoteTime < nodes.ctx.currentTime + lookaheadWindow) {
      const swingOffset = this.stepInBar % 2 === 1 ? stepDur * spec.swing : 0;
      this.scheduleStep(this.nextNoteTime + swingOffset);
      this.nextNoteTime += stepDur;
    }

    this.schedulerId = setTimeout(this.scheduleLoop, 25);
  };
}

export const music = new AdaptiveMusicEngine();
