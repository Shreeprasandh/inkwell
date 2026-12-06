/**
 * Zero-asset Web Audio API 8-bit retro synthesizer for Inkwell.
 * Includes dynamics compression to prevent rapid multi-voice clipping and persistent mute state.
 */
class RetroSfx {
  private ctx: AudioContext | null = null;
  private outNode: AudioNode | null = null;
  muted = false;

  syncMutedFromStorage() {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("inkwell.prefs.v1");
      if (raw) {
        const parsed = JSON.parse(raw) as { sfxMuted?: boolean };
        if (typeof parsed.sfxMuted === "boolean") this.muted = parsed.sfxMuted;
      }
    } catch {
      // Ignore storage access errors
    }
  }

  private ensure(): AudioContext | null {
    if (this.muted || typeof window === "undefined") return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        const compressor = this.ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.ratio.value = 6;
        compressor.connect(this.ctx.destination);
        this.outNode = compressor;
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType = "square", gainVal = 0.06, slideTo?: number) {
    const ctx = this.ensure();
    if (!ctx || !this.outNode) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), now + dur);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.outNode);
      osc.start(now);
      osc.stop(now + dur);
    } catch {
      // Safe fallback in restricted audio environments
    }
  }

  click() {
    this.tone(520, 0.045, "triangle", 0.05, 320);
  }

  drop() {
    this.tone(360, 0.09, "sine", 0.07, 150);
  }

  jump() {
    this.tone(240, 0.13, "square", 0.055, 620);
  }

  coin() {
    this.tone(987.77, 0.06, "square", 0.05);
    setTimeout(() => this.tone(1318.51, 0.16, "square", 0.05), 55);
  }

  clear() {
    [523.25, 659.25, 783.99].forEach((n, idx) => {
      setTimeout(() => this.tone(n, 0.11, "triangle", 0.06), idx * 70);
    });
  }

  error() {
    this.tone(150, 0.09, "sawtooth", 0.06, 95);
    setTimeout(() => this.tone(115, 0.12, "sawtooth", 0.06, 75), 75);
  }

  capture() {
    this.tone(240, 0.08, "sawtooth", 0.06, 520);
  }

  sonar() {
    this.tone(880, 0.24, "sine", 0.05, 860);
  }

  explosion() {
    this.tone(130, 0.28, "sawtooth", 0.09, 38);
  }

  dice() {
    this.tone(640, 0.03, "square", 0.04, 420);
    setTimeout(() => this.tone(760, 0.03, "square", 0.04, 510), 45);
    setTimeout(() => this.tone(580, 0.04, "square", 0.04, 390), 90);
  }

  dieTick(step = 0) {
    this.tone(420 + (step % 4) * 55, 0.025, "triangle", 0.03, 280);
  }

  dieLand() {
    this.tone(280, 0.06, "sine", 0.07, 140);
    setTimeout(() => this.tone(620, 0.05, "triangle", 0.04), 35);
  }

  cardSlap() {
    this.tone(240, 0.055, "triangle", 0.07, 110);
  }

  cardFlip() {
    this.tone(480, 0.035, "sine", 0.045, 720);
  }

  slash() {
    this.tone(740, 0.11, "sawtooth", 0.07, 160);
  }

  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      setTimeout(() => this.tone(n, 0.14, "triangle", 0.07), idx * 90);
    });
  }

  lose() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((n, idx) => {
      setTimeout(() => this.tone(n, 0.16, "sawtooth", 0.05), idx * 110);
    });
  }
}

export const sfx = new RetroSfx();
