// Procedural Web Audio API ambient winter synth for FROST BLOOM
// Zero external audio files: gentle arctic wind, warm ethereal pad, and crystalline ice chimes.
(function () {
  "use strict";

  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51]; // C5 pentatonic+major sparkle

  class FrostAudio {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.windGain = null;
      this.windFilter = null;
      this.padGain = null;
      this.enabled = false;
      this.windLevel = 0.7;
    }

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.0;
      this.master.connect(this.ctx.destination);

      // Soft pink-ish arctic wind via looped noise buffer -> sweeping bandpass filter
      const len = this.ctx.sampleRate * 4;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.015) * 0.8;
      }
      const windSrc = this.ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;

      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = "bandpass";
      this.windFilter.frequency.value = 340;
      this.windFilter.Q.value = 1.6;

      // Gentle LFO breathing the wind filter frequency
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = 0.085;
      lfoGain.gain.value = 170;
      lfo.connect(lfoGain);
      lfoGain.connect(this.windFilter.frequency);
      lfo.start();

      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.14;
      windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(this.master);
      windSrc.start();

      // Ethereal warm winter pad (quiet fifth chord: C3 + G3 + D4 + E4)
      this.padGain = this.ctx.createGain();
      this.padGain.gain.value = 0.055;
      const padFilter = this.ctx.createBiquadFilter();
      padFilter.type = "lowpass";
      padFilter.frequency.value = 620;
      this.padGain.connect(padFilter);
      padFilter.connect(this.master);

      [130.81, 196.00, 293.66, 329.63].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        osc.type = i % 2 === 0 ? "sine" : "triangle";
        osc.frequency.value = freq;
        osc.detune.value = (i - 1.5) * 4.5;
        og.gain.value = i < 2 ? 0.35 : 0.18;
        osc.connect(og);
        og.connect(this.padGain);
        osc.start();
      });
    }

    toggle() {
      if (!this.ctx) this.init();
      if (!this.ctx) return false;
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      this.enabled = !this.enabled;
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.enabled ? 0.72 : 0.0, now, 0.35);
      return this.enabled;
    }

    setWind(level) {
      this.windLevel = Math.max(0.1, Math.min(2.2, level));
      if (!this.ctx || !this.windGain) return;
      const now = this.ctx.currentTime;
      this.windGain.gain.setTargetAtTime(0.06 + this.windLevel * 0.11, now, 0.2);
      this.windFilter.frequency.setTargetAtTime(220 + this.windLevel * 180, now, 0.25);
    }

    chime(freq, gain = 0.08, dur = 2.6, delay = 0) {
      if (!this.enabled || !this.ctx) return;
      const t = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = "sine";
      osc2.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      osc2.frequency.setValueAtTime(freq * 2.003, t); // icy harmonic overtone
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(gain, t + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const g2 = this.ctx.createGain();
      g2.gain.value = 0.22;
      osc.connect(env);
      osc2.connect(g2);
      g2.connect(env);
      env.connect(this.master);
      osc.start(t); osc2.start(t);
      osc.stop(t + dur + 0.05); osc2.stop(t + dur + 0.05);
    }

    pulse() {
      if (!this.enabled) return;
      const base = SCALE[Math.floor(Math.random() * 4)];
      this.chime(base * 0.5, 0.075, 3.4, 0.0);
      this.chime(base, 0.055, 2.8, 0.06);
      this.chime(base * 1.5, 0.036, 2.4, 0.16);
    }

    ripple() {
      if (!this.enabled) return;
      const f = SCALE[Math.floor(Math.random() * SCALE.length)];
      this.chime(f, 0.055, 2.1, 0.0);
      this.chime(f * 1.25, 0.028, 1.8, 0.08);
    }

    wish() {
      if (!this.enabled) return;
      [0, 1, 2, 3].forEach((i) => {
        this.chime(SCALE[4 + (i % 4)] * (i === 3 ? 1.5 : 1.0), 0.038, 1.6, i * 0.075);
      });
    }
  }

  window.FrostAudio = new FrostAudio();
})();
