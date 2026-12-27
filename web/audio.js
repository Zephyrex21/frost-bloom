// Soundtrack & crystalline interaction chimes for FROST BLOOM
// Plays web/music.mp3 by default, immediately starting at 3.0s (4th second, skipping intro 3s)
// with silky fade-in / fade-out, seamless loop fades, and rock-solid browser autoplay handling.
(function () {
  "use strict";

  const SCALE = [523.25, 587.33, 659.25, 783.99, 880.00, 1046.50, 1174.66, 1318.51];
  const SONG_URL = "./music.mp3?v=20261227c";
  const START_OFFSET_SEC = 3.0; // skip first 3s -> start immediately at the 4th second
  const TARGET_VOL = 0.85;
  const FADE_IN_SEC = 1.8;
  const FADE_OUT_SEC = 1.0;
  const LOOP_FADE_SEC = 3.2;

  class FrostAudio {
    constructor() {
      this.ctx = null;
      this.chimeMaster = null;
      this.music = null;
      this.enabled = true;        // user intent: ON by default
      this.userMuted = false;     // true ONLY if user explicitly clicked mute
      this.playing = false;       // true ONLY when HTMLMediaElement is actually playing
      this.needsSeek = true;      // seek to START_OFFSET_SEC once on initial start / restart
      this.windLevel = 0.7;
      this.vol = 0;
      this.targetVol = 0;
      this.fadeTimer = 0;
      this.onStateChange = null;  // callback(state: "playing" | "blocked" | "muted")
      this._initMusic();
    }

    _seekToStart() {
      if (!this.music) return false;
      try {
        if (this.music.readyState >= 1) {
          this.music.currentTime = START_OFFSET_SEC;
          this.needsSeek = false;
          return true;
        }
      } catch (_) {}
      return false;
    }

    _initMusic() {
      const a = new Audio(SONG_URL);
      a.preload = "auto";
      a.loop = false;
      a.muted = false;
      a.volume = 0;
      a.addEventListener("loadedmetadata", () => {
        if (this.needsSeek) this._seekToStart();
      });
      a.addEventListener("canplay", () => {
        if (this.needsSeek && !this.userMuted) this._seekToStart();
      });
      a.addEventListener("timeupdate", () => this._handleLoopFade());
      a.addEventListener("ended", () => {
        if (!this.enabled || this.userMuted) return;
        this.needsSeek = true;
        this._seekToStart();
        this.vol = 0;
        a.volume = 0;
        a.play().catch(() => {});
        this._fadeTo(TARGET_VOL, 2.4);
      });
      a.addEventListener("playing", () => {
        this.playing = true;
        if (this.needsSeek && a.currentTime < START_OFFSET_SEC - 0.15) {
          this._seekToStart();
        }
        if (!this.userMuted && this.enabled && this.targetVol === 0 && !this.fadeTimer) {
          this._fadeTo(TARGET_VOL, FADE_IN_SEC);
        }
        this._notify();
      });
      a.addEventListener("pause", () => {
        this.playing = false;
        this._notify();
      });
      a.addEventListener("error", (e) => {
        console.warn("FrostAudio: failed to load", SONG_URL, a.error || e);
        this.playing = false;
        this._notify();
      });
      this.music = a;

      document.addEventListener("visibilitychange", () => {
        if (!this.music) return;
        if (document.hidden && this.playing && !this.userMuted) {
          this._fadeTo(0, 0.7);
        } else if (!document.hidden && this.enabled && !this.userMuted) {
          if (this.music.paused) {
            this.music.play().then(() => {
              this._fadeTo(TARGET_VOL, 1.4);
              this._notify();
            }).catch(() => {
              this.playing = false;
              this._notify();
            });
          } else {
            this._fadeTo(TARGET_VOL, 1.4);
          }
        }
      });
    }

    _initChimes() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.chimeMaster = this.ctx.createGain();
      this.chimeMaster.gain.value = 0.50;
      this.chimeMaster.connect(this.ctx.destination);
    }

    getState() {
      if (this.userMuted || !this.enabled) return "muted";
      if (this.music && !this.music.paused) return "playing";
      return "blocked";
    }

    _notify() {
      if (typeof this.onStateChange === "function") this.onStateChange(this.getState());
    }

    _handleLoopFade() {
      if (!this.enabled || this.userMuted || !this.music || !this.music.duration || isNaN(this.music.duration)) return;
      const rem = this.music.duration - this.music.currentTime;
      if (rem <= LOOP_FADE_SEC && rem > 0) {
        const k = Math.max(0, Math.min(1, rem / LOOP_FADE_SEC));
        const eased = k * k * (3 - 2 * k);
        this.vol = TARGET_VOL * eased;
        this.music.volume = Math.max(0, Math.min(1, this.vol));
        this._stopFade();
      }
    }

    _stopFade() {
      if (this.fadeTimer) {
        clearInterval(this.fadeTimer);
        this.fadeTimer = 0;
      }
    }

    // Uses setInterval so fade-in/out ALWAYS completes reliably even if rAF throttles
    _fadeTo(target, durationSec, onDone) {
      this._stopFade();
      this.targetVol = Math.max(0, Math.min(1, target));
      const durMs = Math.max(50, durationSec * 1000);
      const startVol = this.vol;
      const startTime = performance.now();
      this.fadeTimer = setInterval(() => {
        const t = Math.min(1, (performance.now() - startTime) / durMs);
        const e = t * t * (3 - 2 * t);
        this.vol = startVol + (this.targetVol - startVol) * e;
        if (this.music) {
          this.music.muted = false;
          this.music.volume = Math.max(0, Math.min(1, this.vol));
        }
        if (t >= 1) {
          this._stopFade();
          if (this.targetVol === 0 && (this.userMuted || !this.enabled) && this.music) {
            this.music.pause();
          }
          if (onDone) onDone();
        }
      }, 25);
    }

    // Immediately starts at 3.0s (4th second) with smooth fade-in (no delay)
    startWithFade(fadeSec = FADE_IN_SEC) {
      if (this.userMuted || !this.music) return false;
      this.enabled = true;
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});

      if (!this.music.paused) {
        if (this.targetVol < TARGET_VOL) this._fadeTo(TARGET_VOL, fadeSec);
        this._notify();
        return true;
      }

      if (this.needsSeek) this._seekToStart();
      this.music.muted = false;
      this.music.volume = 0;
      this.vol = 0;

      const p = this.music.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (this.needsSeek) this._seekToStart();
          this.playing = true;
          this._fadeTo(TARGET_VOL, fadeSec);
          this._notify();
        }).catch(() => {
          // Autoplay blocked until first user gesture -> show "Click anywhere to enable sound"
          this.playing = false;
          this._notify();
        });
      }
      return true;
    }

    unlockIfBlocked() {
      if (this.userMuted || !this.enabled || !this.music) return;
      if (!this.music.paused) return;
      this.startWithFade(FADE_IN_SEC);
    }

    toggle() {
      this._initChimes();
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume().catch(() => {});

      // If muted OR blocked/paused, a SINGLE click always starts playing cleanly!
      if (this.userMuted || !this.enabled || !this.music || this.music.paused) {
        this.userMuted = false;
        this.enabled = true;
        this.startWithFade(FADE_IN_SEC);
      } else {
        this.userMuted = true;
        this.enabled = false;
        this._fadeTo(0, FADE_OUT_SEC);
      }
      this._notify();
      return this.enabled;
    }

    restartWithFade() {
      if (this.userMuted || !this.enabled || !this.music) return;
      this.needsSeek = true;
      this._fadeTo(0, 0.55, () => {
        if (this.userMuted || !this.enabled || !this.music) return;
        this._seekToStart();
        this.vol = 0;
        this.music.volume = 0;
        this.music.play().catch(() => {});
        this._fadeTo(TARGET_VOL, FADE_IN_SEC);
      });
    }

    setWind(level) {
      this.windLevel = Math.max(0.1, Math.min(2.2, level));
    }

    chime(freq, gain = 0.055, dur = 2.4, delay = 0) {
      if (!this.enabled || this.userMuted || !this.playing || !this.ctx || !this.chimeMaster) return;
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
