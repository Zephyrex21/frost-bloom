// Soundtrack & crystalline interaction chimes for FROST BLOOM
// Plays web/music.mp3 by default, immediately starting at 3.0s (4th second, skipping the first 3s)
// with silky fade-in / fade-out, seamless loop fades, and gesture-safe autoplay unlocking.
(function () {
  "use strict";

  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51];
  const SONG_URL = "./music.mp3?v=20261227c";
  const START_OFFSET_SEC = 3.0; // skip first 3 seconds -> start cleanly at the 4th second
  const TARGET_VOL = 0.80;
  const FADE_IN_SEC = 2.2;
  const FADE_OUT_SEC = 1.2;
  const LOOP_FADE_SEC = 3.2;

  class FrostAudio {
    constructor() {
      this.ctx = null;
      this.chimeMaster = null;
      this.music = null;
      this.enabled = true;      // ON by default
      this.userMuted = false;   // only true if user explicitly clicks mute
      this.playing = false;     // true once browser actually allows playback
      this.fadedIn = false;
      this.windLevel = 0.7;
      this.vol = 0;
      this.targetVol = 0;
      this.fadeDur = FADE_IN_SEC;
      this.fadeRaf = 0;
      this.onStateChange = null;
      this._initMusic();
    }

    _seekToStart() {
      if (!this.music) return;
      try {
        if (this.music.readyState >= 1) {
          this.music.currentTime = START_OFFSET_SEC;
        }
      } catch (_) {}
    }

    _initMusic() {
      const a = new Audio(SONG_URL);
      a.preload = "auto";
      a.loop = false;
      a.volume = 0;
      a.addEventListener("loadedmetadata", () => {
        if (!this.fadedIn && a.currentTime < START_OFFSET_SEC - 0.1) {
          this._seekToStart();
        }
      });
      a.addEventListener("timeupdate", () => this._handleLoopFade());
      a.addEventListener("ended", () => {
        if (!this.enabled || this.userMuted) return;
        this._seekToStart();
        this.vol = 0;
        a.volume = 0;
        a.play().catch(() => {});
        this._fadeTo(TARGET_VOL, 2.6);
      });
      a.addEventListener("play", () => {
        this.playing = true;
        this._notify();
      });
      a.addEventListener("pause", () => {
        if (!this.enabled) {
          this.playing = false;
          this._notify();
        }
      });
      a.addEventListener("error", (e) => {
        console.warn("FrostAudio: failed to load", SONG_URL, a.error || e);
      });
      this.music = a;

      document.addEventListener("visibilitychange", () => {
        if (!this.music) return;
        if (document.hidden && this.enabled) {
          this._fadeTo(0, 0.8);
        } else if (!document.hidden && this.enabled && !this.userMuted) {
          if (this.music.paused && this.fadedIn) this.music.play().catch(() => {});
          if (this.fadedIn) this._fadeTo(TARGET_VOL, 1.8);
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
      if (!this.enabled || !this.fadedIn || !this.music || !this.music.duration || isNaN(this.music.duration)) return;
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
      const startVol = this.vol;
      const startTime = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - startTime) / (this.fadeDur * 1000));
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
      if (typeof this.onStateChange === "function") this.onStateChange(this.enabled && !this.userMuted);
    }

    // Starts immediately at START_OFFSET_SEC (3.0s) with smooth fade-in (no silent delay!)
    startWithFade(fadeSec = FADE_IN_SEC) {
      if (this.userMuted || !this.music) return false;
      this.enabled = true;
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});

      if (this.playing && !this.music.paused && this.fadedIn) {
        this._notify();
        return true;
      }

      if (!this.fadedIn && this.music.currentTime < START_OFFSET_SEC - 0.1) {
        this._seekToStart();
      }
      this.music.volume = 0;
      this.vol = 0;
      const p = this.music.play();
      const onPlayOk = () => {
        if (!this.fadedIn && this.music.currentTime < START_OFFSET_SEC - 0.1) {
          this._seekToStart();
        }
        this.playing = true;
        this.fadedIn = true;
        this._fadeTo(TARGET_VOL, fadeSec);
        this._notify();
      };

      if (p && typeof p.then === "function") {
        p.then(onPlayOk).catch(() => {
          this.playing = false;
          this._notify();
        });
      }
      return this.enabled;
    }

    unlockIfBlocked() {
      if (this.userMuted || this.playing || !this.music) return;
      this.startWithFade(FADE_IN_SEC);
    }

    toggle() {
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});

      if (this.userMuted || !this.enabled || !this.playing || (this.music && this.music.paused)) {
        this.userMuted = false;
        this.enabled = true;
        if (this.music) {
          if (!this.fadedIn && this.music.currentTime < START_OFFSET_SEC - 0.1) {
            this._seekToStart();
          }
          this.music.play().then(() => {
            if (!this.fadedIn && this.music.currentTime < START_OFFSET_SEC - 0.1) {
              this._seekToStart();
            }
            this.playing = true;
            this.fadedIn = true;
            this._fadeTo(TARGET_VOL, FADE_IN_SEC);
            this._notify();
          }).catch(() => {});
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

    restartWithFade() {
      if (this.userMuted || !this.enabled || !this.music) return;
      this._fadeTo(0, 0.6, () => {
        if (this.userMuted || !this.enabled || !this.music) return;
        this._seekToStart();
        this.vol = 0;
        this.music.volume = 0;
        this.fadedIn = true;
        this.music.play().catch(() => {});
        this._fadeTo(TARGET_VOL, FADE_IN_SEC);
      });
    }

    setWind(level) {
      this.windLevel = Math.max(0.1, Math.min(2.2, level));
    }

    chime(freq, gain = 0.055, dur = 2.4, delay = 0) {
      if (!this.enabled || this.userMuted || !this.ctx || !this.chimeMaster) return;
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
      if (!this.enabled || this.userMuted) return;
      const base = SCALE[Math.floor(Math.random() * 4)];
      this.chime(base * 0.5, 0.048, 3.0, 0.0);
      this.chime(base, 0.036, 2.5, 0.06);
      this.chime(base * 1.5, 0.022, 2.1, 0.16);
    }

    ripple() {
      if (!this.enabled || this.userMuted) return;
      const f = SCALE[Math.floor(Math.random() * SCALE.length)];
      this.chime(f, 0.034, 1.9, 0.0);
      this.chime(f * 1.25, 0.018, 1.6, 0.08);
    }

    wish() {
      if (!this.enabled || this.userMuted) return;
      [0, 1, 2, 3].forEach((i) => {
        this.chime(SCALE[4 + (i % 4)] * (i === 3 ? 1.5 : 1.0), 0.024, 1.4, i * 0.075);
      });
    }
  }

  window.FrostAudio = new FrostAudio();
})();
