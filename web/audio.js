// Soundtrack & crystalline interaction chimes for FROST BLOOM
// Plays web/music.mp3 with silky fade-in / fade-out transitions, seamless loop fades,
// and subtle procedural ice chimes on Pulse, Ice Ripple, and Wish interactions.
(function () {
  "use strict";

  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51];
  const SONG_URL = "music.mp3";
  const TARGET_VOL = 0.80;
  const FADE_IN_SEC = 2.6;
  const FADE_OUT_SEC = 1.2;
  const LOOP_FADE_SEC = 3.2;

  class FrostAudio {
    constructor() {
      this.ctx = null;
      this.chimeMaster = null;
      this.music = null;
      this.enabled = false;
      this.userMuted = false;
      this.started = false;
      this.windLevel = 0.7;
      this.vol = 0;
      this.targetVol = 0;
      this.fadeDur = FADE_IN_SEC;
      this.fadeRaf = 0;
      this.startTimer = 0;
      this.lastTick = 0;
      this.onStateChange = null;
      this._initMusic();
    }

    _initMusic() {
      const a = new Audio(SONG_URL);
      a.preload = "auto";
      a.loop = false;
      a.volume = 0;
      a.crossOrigin = "anonymous";
      a.addEventListener("timeupdate", () => this._handleLoopFade());
      a.addEventListener("ended", () => {
        if (!this.enabled) return;
        a.currentTime = 0;
        this.vol = 0;
        a.volume = 0;
        a.play().catch(() => {});
        this._fadeTo(TARGET_VOL, 3.0);
      });
      this.music = a;

      document.addEventListener("visibilitychange", () => {
        if (!this.music) return;
        if (document.hidden && this.enabled) {
          this._fadeTo(0, 0.8);
        } else if (!document.hidden && this.enabled) {
          if (this.music.paused) this.music.play().catch(() => {});
          this._fadeTo(TARGET_VOL, 1.8);
        }
      });
    }

    _initChimes() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.chimeMaster = this.ctx.createGain();
      this.chimeMaster.gain.value = 0.55;
      this.chimeMaster.connect(this.ctx.destination);
    }

    _handleLoopFade() {
      if (!this.enabled || !this.music || !this.music.duration || isNaN(this.music.duration)) return;
      const rem = this.music.duration - this.music.currentTime;
      if (rem <= LOOP_FADE_SEC && rem > 0) {
        const k = Math.max(0, Math.min(1, rem / LOOP_FADE_SEC));
        const eased = k * k * (3 - 2 * k);
        this.vol = TARGET_VOL * eased;
        this.music.volume = Math.max(0, Math.min(1, this.vol));
        if (this.fadeRaf) {
          cancelAnimationFrame(this.fadeRaf);
          this.fadeRaf = 0;
        }
      }
    }

    _fadeTo(target, durationSec, onDone) {
      this.targetVol = Math.max(0, Math.min(1, target));
      this.fadeDur = Math.max(0.05, durationSec);
      if (this.fadeRaf) cancelAnimationFrame(this.fadeRaf);
      this.lastTick = performance.now();
      const startVol = this.vol;
      const startTime = this.lastTick;
      const step = (now) => {
        const t = Math.min(1, (now - startTime) / (this.fadeDur * 1000));
        // Smoothstep S-curve for natural, silky fade-in & fade-out
        const e = t * t * (3 - 2 * t);
        this.vol = startVol + (this.targetVol - startVol) * e;
        if (this.music) this.music.volume = Math.max(0, Math.min(1, this.vol));
        if (t < 1) {
          this.fadeRaf = requestAnimationFrame(step);
        } else {
          this.fadeRaf = 0;
          if (this.targetVol === 0 && !this.enabled && this.music) {
            this.music.pause();
          }
          if (onDone) onDone();
        }
      };
      this.fadeRaf = requestAnimationFrame(step);
    }

    _notify() {
      if (typeof this.onStateChange === "function") this.onStateChange(this.enabled);
    }

    startWithFade(fadeSec = FADE_IN_SEC, delayMs = 2000) {
      if (this.userMuted) return false;
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      if (!this.music) return false;
      if (this.startTimer) clearTimeout(this.startTimer);
      const launch = () => {
        this.startTimer = 0;
        if (this.userMuted || !this.music) return;
        const p = this.music.play();
        if (p && typeof p.then === "function") {
          p.then(() => {
            this.enabled = true;
            this.started = true;
            this._fadeTo(TARGET_VOL, fadeSec);
            this._notify();
          }).catch(() => {
            // Autoplay blocked by browser policy until first gesture
            this.enabled = false;
            this._notify();
          });
        }
      };
      if (delayMs > 0) {
        this.startTimer = setTimeout(launch, delayMs);
      } else {
        launch();
      }
      return this.enabled;
    }

    toggle() {
      if (this.startTimer) { clearTimeout(this.startTimer); this.startTimer = 0; }
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
      if (!this.enabled) {
        this.userMuted = false;
        this.enabled = true;
        this.started = true;
        if (this.music) {
          if (this.music.paused) this.music.play().catch(() => {});
          this._fadeTo(TARGET_VOL, FADE_IN_SEC);
        }
      } else {
        this.userMuted = true;
        this.enabled = false;
        if (this.music) {
          this._fadeTo(0, FADE_OUT_SEC);
        }
      }
      this._notify();
      return this.enabled;
    }

    restartWithFade(delayMs = 2000) {
      if (this.startTimer) { clearTimeout(this.startTimer); this.startTimer = 0; }
      if (!this.enabled || !this.music) return;
      this._fadeTo(0, 0.7, () => {
        if (!this.enabled) return;
        this.music.pause();
        this.music.currentTime = 0;
        this.vol = 0;
        this.music.volume = 0;
        this.startTimer = setTimeout(() => {
          this.startTimer = 0;
          if (!this.enabled || !this.music) return;
          this.music.play().catch(() => {});
          this._fadeTo(TARGET_VOL, 2.6);
        }, Math.max(0, delayMs));
      });
    }

    setWind(level) {
      this.windLevel = Math.max(0.1, Math.min(2.2, level));
    }

    chime(freq, gain = 0.055, dur = 2.4, delay = 0) {
      if (!this.enabled || !this.ctx || !this.chimeMaster) return;
      const t = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = "sine";
      osc2.type = "triangle";
      osc.frequency.setValueAtTime(freq, t);
      osc2.frequency.setValueAtTime(freq * 2.003, t);
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(gain, t + 0.018);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const g2 = this.ctx.createGain();
      g2.gain.value = 0.22;
      osc.connect(env);
      osc2.connect(g2);
      g2.connect(env);
      env.connect(this.chimeMaster);
      osc.start(t); osc2.start(t);
      osc.stop(t + dur + 0.05); osc2.stop(t + dur + 0.05);
    }

    pulse() {
      if (!this.enabled) return;
      const base = SCALE[Math.floor(Math.random() * 4)];
      this.chime(base * 0.5, 0.048, 3.0, 0.0);
      this.chime(base, 0.036, 2.5, 0.06);
      this.chime(base * 1.5, 0.022, 2.1, 0.16);
    }

    ripple() {
      if (!this.enabled) return;
      const f = SCALE[Math.floor(Math.random() * SCALE.length)];
      this.chime(f, 0.034, 1.9, 0.0);
      this.chime(f * 1.25, 0.018, 1.6, 0.08);
    }

    wish() {
      if (!this.enabled) return;
      [0, 1, 2, 3].forEach((i) => {
        this.chime(SCALE[4 + (i % 4)] * (i === 3 ? 1.5 : 1.0), 0.024, 1.4, i * 0.075);
      });
    }
  }

  window.FrostAudio = new FrostAudio();
})();
