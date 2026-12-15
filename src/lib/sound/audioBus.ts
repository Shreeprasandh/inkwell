"use client";

import { getPrefsSnapshot, subscribePrefs } from "@/lib/games/stats";

interface AudioNodes {
  ctx: AudioContext;
  masterGain: GainNode;
  sfxGain: GainNode;
  musicGain: GainNode;
  musicFilter: BiquadFilterNode;
  delaySend: GainNode;
  noiseBuffer: AudioBuffer;
}

class SharedAudioBus {
  private nodes: AudioNodes | null = null;
  private prefsBound = false;
  private gestureBound = false;
  private unlockCallbacks = new Set<() => void>();

  constructor() {
    if (typeof window !== "undefined") {
      this.bindGestureUnlock();
    }
  }

  onFirstGesture(cb: () => void): () => void {
    this.unlockCallbacks.add(cb);
    return () => {
      this.unlockCallbacks.delete(cb);
    };
  }

  private bindGestureUnlock() {
    if (this.gestureBound || typeof window === "undefined") return;
    this.gestureBound = true;
    const handleGesture = () => {
      const n = this.ensureNodes();
      if (n && (n.ctx.state as string) !== "running") {
        n.ctx.resume().catch(() => {});
        // Silent 1-sample prime only while context is suspended/interrupted (avoids per-tap node churn)
        try {
          const buf = n.ctx.createBuffer(1, 1, n.ctx.sampleRate || 44100);
          const src = n.ctx.createBufferSource();
          src.buffer = buf;
          src.connect(n.ctx.destination);
          src.start(0);
        } catch {
          // Ignore unlock buffer failures
        }
      }
      this.syncGains();
      this.unlockCallbacks.forEach((cb) => cb());
    };
    window.addEventListener("pointerdown", handleGesture, { passive: true });
    window.addEventListener("touchend", handleGesture, { passive: true });
    window.addEventListener("keydown", handleGesture, { passive: true });
  }

  private ensurePrefsSync() {
    if (this.prefsBound || typeof window === "undefined") return;
    this.prefsBound = true;
    subscribePrefs(() => {
      this.syncGains();
    });
  }

  syncGains() {
    if (!this.nodes) return;
    const prefs = getPrefsSnapshot();
    const { ctx, masterGain, sfxGain, musicGain } = this.nodes;
    const now = ctx.currentTime;
    const master = prefs.masterVolume;
    const sfx = prefs.sfxMuted ? 0 : prefs.sfxVolume;
    const music = prefs.musicMuted ? 0 : prefs.musicVolume;
    masterGain.gain.setTargetAtTime(master, now, 0.025);
    sfxGain.gain.setTargetAtTime(sfx, now, 0.025);
    musicGain.gain.setTargetAtTime(music, now, 0.04);
  }

  ensureNodes(): AudioNodes | null {
    if (typeof window === "undefined") return null;
    this.ensurePrefsSync();
    if (this.nodes) {
      if ((this.nodes.ctx.state as string) !== "running") {
        this.nodes.ctx.resume().catch(() => {});
      }
      return this.nodes;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.22;
      compressor.connect(ctx.destination);

      const masterGain = ctx.createGain();
      masterGain.connect(compressor);

      const sfxGain = ctx.createGain();
      sfxGain.connect(masterGain);

      const musicFilter = ctx.createBiquadFilter();
      musicFilter.type = "lowpass";
      musicFilter.frequency.value = 1600;
      musicFilter.Q.value = 0.85;

      const musicGain = ctx.createGain();
      musicFilter.connect(musicGain);
      musicGain.connect(masterGain);

      // Warm ping-pong/dotted stereo delay send for ambient music voices
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.27;
      const delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.34;
      const delayFilter = ctx.createBiquadFilter();
      delayFilter.type = "lowpass";
      delayFilter.frequency.value = 1350;
      const delaySend = ctx.createGain();
      delaySend.gain.value = 0.22;

      delaySend.connect(delay);
      delay.connect(delayFilter);
      delayFilter.connect(delayFeedback);
      delayFeedback.connect(delay);
      delayFilter.connect(musicGain);

      // Pre-rendered pink-blended white noise buffer for transient wood/card/percussion SFX
      const sampleRate = ctx.sampleRate || 44100;
      const len = Math.floor(sampleRate * 0.6);
      const noiseBuffer = ctx.createBuffer(1, len, sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.04 * white) / 1.04;
        lastOut = data[i];
        data[i] = data[i] * 2.2 + white * 0.35;
      }

      this.nodes = {
        ctx,
        masterGain,
        sfxGain,
        musicGain,
        musicFilter,
        delaySend,
        noiseBuffer,
      };

      this.syncGains();
      return this.nodes;
    } catch {
      return null;
    }
  }

  unlock() {
    const n = this.ensureNodes();
    if (n && (n.ctx.state as string) !== "running") {
      n.ctx.resume().catch(() => {});
    }
    this.syncGains();
  }

  /**
   * Lifecycle-safe continuous engine voice routed through `sfxGain` (automatically obeys
   * mute/masterVolume and silences immediately on pause/hidden/dispose).
   */
  createContinuousEngineVoice(): {
    update: (rpm01: number, active: boolean) => void;
    dispose: () => void;
  } {
    let oscA: OscillatorNode | null = null;
    let oscB: OscillatorNode | null = null;
    let filter: BiquadFilterNode | null = null;
    let gain: GainNode | null = null;
    let disposed = false;

    const ensureStarted = () => {
      if (disposed || oscA) return;
      const n = this.ensureNodes();
      if (!n || (n.ctx.state as string) !== "running") return;
      try {
        const { ctx, sfxGain } = n;
        oscA = ctx.createOscillator();
        oscB = ctx.createOscillator();
        filter = ctx.createBiquadFilter();
        gain = ctx.createGain();
        oscA.type = "triangle";
        oscB.type = "sawtooth";
        oscA.frequency.value = 52;
        oscB.frequency.value = 104;
        filter.type = "lowpass";
        filter.frequency.value = 260;
        filter.Q.value = 1.4;
        gain.gain.value = 0.0001;
        oscA.connect(filter);
        oscB.connect(filter);
        filter.connect(gain);
        gain.connect(sfxGain);
        oscA.start();
        oscB.start();
      } catch {
        // Ignore audio init errors
      }
    };

    const silence = () => {
      if (!gain || !this.nodes) return;
      try {
        gain.gain.setTargetAtTime(0.0001, this.nodes.ctx.currentTime, 0.04);
      } catch {
        // Ignore
      }
    };

    const onVisibility = () => {
      if (typeof document !== "undefined" && document.hidden) silence();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    return {
      update: (rpm01: number, active: boolean) => {
        if (disposed) return;
        const hidden = typeof document !== "undefined" && document.hidden;
        if (!active || hidden) {
          silence();
          return;
        }
        ensureStarted();
        if (!oscA || !oscB || !filter || !gain || !this.nodes) return;
        const r = Math.max(0, Math.min(1, rpm01));
        const now = this.nodes.ctx.currentTime;
        const baseFreq = 46 + r * 138;
        oscA.frequency.setTargetAtTime(baseFreq, now, 0.05);
        oscB.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.05);
        filter.frequency.setTargetAtTime(210 + r * 620, now, 0.05);
        gain.gain.setTargetAtTime(0.018 + r * 0.022, now, 0.05);
      },
      dispose: () => {
        disposed = true;
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onVisibility);
        }
        try {
          oscA?.stop();
          oscB?.stop();
          oscA?.disconnect();
          oscB?.disconnect();
          filter?.disconnect();
          gain?.disconnect();
        } catch {
          // Ignore teardown errors
        }
        oscA = null;
        oscB = null;
        filter = null;
        gain = null;
      },
    };
  }
}

export const audioBus = new SharedAudioBus();
