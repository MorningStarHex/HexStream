import { TRENDING_SOUNDS, filterLocalSounds, searchMyInstants } from './sounds-catalog.js';
/* ============================================================
   HexStream · audio.js
   · TTS nativo del dispositivo (solo comentarios)
   · Sonidos de alerta sintetizados (WebAudio, cero descargas)
   ============================================================ */

import { store } from './store.js';
import { registerPlugin, Capacitor } from '@capacitor/core';

const NativeTts = registerPlugin('HexstreamTts');

const SpeechRecognitionCtor = null; // reservado: no usamos micrófono

/* ============================================================
   1) Motor TTS
   ============================================================ */


export function isNativePlatform() {
  return typeof Capacitor !== 'undefined' && typeof Capacitor.isNativePlatform === 'function' && Capacitor.isNativePlatform();
}

export function isTtsSupported() {
  if (isNativePlatform()) return true;
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

export const tts = {
  ready: false,
  voices: [],
  spanish: [],
  current: null,
  nativeAvailable: false,
  nativeVoices: [],
  _watchdog: 0,
  _token: 0,

  init() {
    this.ready = isNativePlatform() || !!synth;
    if (isNativePlatform()) {
      this.nativeAvailable = true;
      this.loadNativeVoices();
      [300, 800, 1800, 3500].forEach((ms) => setTimeout(() => this.loadNativeVoices(), ms));
    }
    if (!synth) return true;
    const refresh = () => this.loadVoices({ silent: false });
    refresh();
    if (typeof synth.addEventListener === 'function') synth.addEventListener('voiceschanged', refresh);
    else synth.onvoiceschanged = refresh;
    // Algunos navegadores tardan en poblar la lista
    setTimeout(() => this.loadVoices({ silent: false }), 350);
    setTimeout(() => this.loadVoices({ silent: false }), 1400);
    return true;
  },

  async loadNativeVoices() {
    try {
      const result = await NativeTts.getVoices();
      const voices = Array.isArray(result?.voices) ? result.voices : [];
      this.nativeVoices = voices;
      this.nativeAvailable = true;
      this.ready = true;
      if (voices.length) {
        this.voices = voices;
        this.spanish = voices.filter((v) => /^es(-|_|$)/i.test(v.lang || ''));
        if (!this.spanish.length) this.spanish = voices;
        store.runtime.voices = this.voices;
        store.emit('voices', { all: this.voices, spanish: this.spanish });
      }
    } catch (e) {
      if (isNativePlatform()) {
        this.nativeAvailable = true;
        this.ready = true;
      }
    }
    return this.nativeVoices;
  },

  /**
   * silent=true evita emitir 'voices' (rompe cualquier ciclo de re-entrada
   * con la UI, que a su vez consulta la voz activa).
   */
  loadVoices({ silent = true } = {}) {
    if (!synth) return [];
    if (this._loading) return this.spanish;
    this._loading = true;
    try {
      const all = synth.getVoices() || [];
      this.voices = all;
      const spanish = all.filter((v) => /^es(-|_|$)/i.test(v.lang || ''));
      const ordered = [
        ...spanish.filter((v) => /es-MX/i.test(v.lang)),
        ...spanish.filter((v) => /es-US|es-419/i.test(v.lang)),
        ...spanish.filter((v) => /es-ES/i.test(v.lang)),
        ...spanish.filter((v) => !/es-MX|es-US|es-419|es-ES/i.test(v.lang)),
      ];
      this.spanish = ordered.length ? ordered : all;
      this._loadedAt = Date.now();
      store.runtime.voices = this.voices;
      if (!silent) store.emit('voices', { all, spanish: this.spanish });
      return this.spanish;
    } finally {
      this._loading = false;
    }
  },

  pickVoice(preferredURI) {
    if (!this.spanish.length && !this._loading) this.loadVoices({ silent: true });
    if (preferredURI) {
      const found = this.spanish.find((v) => v.voiceURI === preferredURI);
      if (found) return found;
    }
    const saved = store.settings.tts.voiceURI;
    if (saved) {
      const found = this.spanish.find((v) => v.voiceURI === saved);
      if (found) return found;
    }
    const local = this.spanish.find((v) => v.localService);
    return local || this.spanish[0] || null;
  },

  describeVoice() {
    const v = this.pickVoice();
    if (!v) return { name: 'Voz del dispositivo', lang: 'Sin voces en español' };
    return { name: v.name, lang: `${v.lang} · ${v.localService ? 'local' : 'red'}` };
  },

  /**
   * Habla un texto. Devuelve una promesa que resuelve al terminar
   * (o al fallar), con un watchdog porque algunos Android nunca
   * disparan onend.
   */
  speak(text, { interrupt = false } = {}) {
    if (!text) return Promise.resolve('empty');
    if (interrupt) this.stop();

    const token = ++this._token;
    const voice = this.pickVoice();
    if (this.nativeAvailable) {
      this.current = { native: true };
      store.emit('speak:start', { text });
      return NativeTts.speak({
        text,
        voiceURI: voice?.voiceURI || null,
        lang: voice?.lang || 'es-MX',
        volume: store.settings.tts.volume,
        pitch: store.settings.tts.pitch,
        rate: store.settings.tts.rate,
      }).then(() => {
        if (token === this._token) {
          this.current = null;
          store.runtime.unlocked = true;
          store.emit('speak:end', { reason: 'end' });
        }
        return 'end';
      }).catch(() => {
        if (token === this._token) this.current = null;
        return 'error';
      });
    }
    if (!synth) return Promise.resolve('no-tts');
    const utter = new SpeechSynthesisUtterance(text);
    utter.voice = voice || null;
    utter.lang = (voice && voice.lang) || 'es-MX';
    utter.volume = store.settings.tts.volume;
    utter.pitch = store.settings.tts.pitch;
    utter.rate = store.settings.tts.rate;

    return new Promise((resolve) => {
      let done = false;
      const finish = (reason) => {
        if (done || token !== this._token) return;
        done = true;
        clearTimeout(this._watchdog);
        this.current = null;
        store.emit('speak:end', { reason });
        resolve(reason);
      };

      utter.onend = () => finish('end');
      utter.onerror = (e) => finish(e && e.error ? e.error : 'error');
      utter.onstart = () => {
        store.runtime.unlocked = true;
        store.emit('speak:start', { text });
      };

      // Estimación generosa: ~90 ms por carácter ajustada por velocidad
      const estimate = Math.max(3000, (text.length * 95) / Math.max(0.6, store.settings.tts.rate));
      this._watchdog = setTimeout(() => {
        try { synth.cancel(); } catch (e) { /* noop */ }
        finish('timeout');
      }, estimate + 4000);

      this.current = utter;
      try {
        synth.speak(utter);
        // Chrome Android a veces se queda "pausado" tras cancelaciones
        if (synth.paused) synth.resume();
      } catch (e) {
        finish('exception');
      }
    });
  },

  stop() {
    this._token += 1;
    clearTimeout(this._watchdog);
    if (this.nativeAvailable) NativeTts.stop().catch(() => {});
    if (!synth) return;
    try {
      synth.cancel();
      if (synth.paused) synth.resume();
    } catch (e) { /* noop */ }
    this.current = null;
  },

  pause() {
    if (synth && synth.speaking) {
      try { synth.pause(); } catch (e) { /* noop */ }
      return true;
    }
    return false;
  },

  resume() {
    if (synth) {
      try { synth.resume(); } catch (e) { /* noop */ }
    }
  },
};

/* ============================================================
   2) Sonidos de alerta (sin archivos)
   ============================================================ */

const SoundBank = {
  audioCtx: null,
  master: null,
  noiseBuffer: null,

  ctx() {
    if (this.audioCtx) return this.audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    this.audioCtx = new Ctx({ latencyHint: 'interactive' });
    this.master = this.audioCtx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.audioCtx.destination);
    return this.audioCtx;
  },

  unlock() {
    const ctx = this.ctx();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    store.runtime.unlocked = ctx.state === 'running';
    store.emit('audio:unlocked', store.runtime.unlocked);
    return store.runtime.unlocked;
  },

  tone({ freq, type = 'sine', start = 0, dur = 0.2, gain = 0.25, glideTo = null, filter = null }) {
    const ctx = this.ctx();
    if (!ctx) return;
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), t0 + dur);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), t0 + Math.min(0.02, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    let node = osc;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = filter.type || 'lowpass';
      f.frequency.value = filter.frequency || 1200;
      f.Q.value = filter.q || 0.7;
      node.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  },

  noise({ start = 0, dur = 0.4, gain = 0.12, type = 'bandpass', freq = 1600, q = 0.8, sweep = null }) {
    const ctx = this.ctx();
    if (!ctx) return;
    if (!this.noiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 1.2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;
    }
    const t0 = ctx.currentTime + start;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(80, sweep), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  },
};

export const SOUNDS = {
  gift: { label: 'Campanilla neón' },
  chime: { label: 'Arpegio cristal' },
  share: { label: 'Barrido aire' },
  pop: { label: 'Pop doble' },
  follow: { label: 'Burbuja cálida' },
  coin: { label: 'Moneda retro' },
  laser: { label: 'Láser neón' },
  airhorn: { label: 'Airhorn de Live' },
  applause: { label: 'Aplausos digitales' },
  magic: { label: 'Magia brillante' },
  drumroll: { label: 'Redoble de tensión' },
  notification: { label: 'Notificación futurista' },
  none: { label: 'Sin sonido' },
};

let activeAudioElement = null;

export function stopAudio() {
  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.currentTime = 0;
    } catch (e) {}
    activeAudioElement = null;
    store.emit("audio:stopped");
  }
}

export function playAudioUrl(url, onEnd) {
  stopAudio();
  if (!url) return null;
  try {
    const audio = new Audio(url);
    const vol = store.settings.alerts?.volume ?? 0.8;
    audio.volume = Math.max(0, Math.min(1, Number(vol) || 0.8));
    activeAudioElement = audio;
    store.emit("audio:playing", { url });
    audio.addEventListener("ended", () => {
      if (activeAudioElement === audio) activeAudioElement = null;
      store.emit("audio:stopped", { url });
      if (typeof onEnd === "function") onEnd();
    });
    audio.addEventListener("error", () => {
      if (activeAudioElement === audio) activeAudioElement = null;
      store.emit("audio:stopped", { url });
    });
    audio.play().catch(() => {
      if (activeAudioElement === audio) activeAudioElement = null;
      store.emit("audio:stopped", { url });
    });
    return audio;
  } catch (e) {
    console.warn("Error reproduciendo audio:", e);
    return null;
  }
}

export function getSoundName(id) {
  if (!id || id === "none") return "Sin sonido";
  if (SOUNDS[id]) return SOUNDS[id].label;
  const custom = store.settings.sounds?.custom?.find((s) => s.id === id);
  if (custom) return custom.name;
  const myinstant = (store.settings.sounds?.myinstants || []).find((s) => s.id === id)
    || TRENDING_SOUNDS.find((s) => s.id === id);
  if (myinstant) return myinstant.name;
  return id;
}

export function playSound(name) {
  if (!name || name === "none") return;

  // 1) URL directa
  if (typeof name === "string" && (name.startsWith("http://") || name.startsWith("https://") || name.startsWith("data:audio"))) {
    playAudioUrl(name);
    return;
  }

  // 2) Sonidos subidos por el usuario
  const custom = store.settings.sounds?.custom?.find((s) => s.id === name);
  if (custom?.dataUrl || custom?.url) {
    playAudioUrl(custom.dataUrl || custom.url);
    return;
  }

  // 3) Sonidos de MyInstants o guardados
  const myinstant = (store.settings.sounds?.myinstants || []).find((s) => s.id === name)
    || TRENDING_SOUNDS.find((s) => s.id === name);
  if (myinstant?.url) {
    playAudioUrl(myinstant.url);
    return;
  }

  const ctx = SoundBank.ctx();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});

  switch (name) {
    case 'gift':
      // Campanilla brillante ascendente
      SoundBank.tone({ freq: 880, type: 'triangle', dur: 0.16, gain: 0.22 });
      SoundBank.tone({ freq: 1174.7, type: 'triangle', start: 0.09, dur: 0.2, gain: 0.2 });
      SoundBank.tone({ freq: 1568, type: 'sine', start: 0.2, dur: 0.42, gain: 0.16 });
      SoundBank.tone({ freq: 2349.3, type: 'sine', start: 0.24, dur: 0.3, gain: 0.07 });
      break;

    case 'chime':
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        SoundBank.tone({ freq: f, type: 'sine', start: i * 0.075, dur: 0.5, gain: 0.15 });
      });
      break;

    case 'share':
      // Barrido de aire con brillo
      SoundBank.noise({ dur: 0.45, gain: 0.1, freq: 700, sweep: 5200 });
      SoundBank.tone({ freq: 392, type: 'sine', start: 0.05, dur: 0.28, gain: 0.12, glideTo: 784 });
      SoundBank.tone({ freq: 1046.5, type: 'sine', start: 0.3, dur: 0.22, gain: 0.1 });
      break;

    case 'pop':
      SoundBank.tone({ freq: 520, type: 'sine', dur: 0.1, gain: 0.25, glideTo: 900 });
      SoundBank.tone({ freq: 780, type: 'sine', start: 0.12, dur: 0.12, gain: 0.2, glideTo: 1300 });
      break;

    case 'follow':
      // Burbuja cálida: dos notas suaves
      SoundBank.tone({ freq: 466.16, type: 'sine', dur: 0.22, gain: 0.2, filter: { type: 'lowpass', frequency: 2600 } });
      SoundBank.tone({ freq: 698.46, type: 'sine', start: 0.1, dur: 0.36, gain: 0.16 });
      SoundBank.tone({ freq: 932.33, type: 'triangle', start: 0.2, dur: 0.3, gain: 0.07 });
      break;

    case 'coin':
      SoundBank.tone({ freq: 987.77, type: 'square', dur: 0.08, gain: 0.09 });
      SoundBank.tone({ freq: 1318.5, type: 'square', start: 0.08, dur: 0.3, gain: 0.08 });
      break;

    case 'laser':
      SoundBank.tone({ freq: 1800, type: 'sawtooth', dur: 0.42, gain: 0.12, glideTo: 180 });
      SoundBank.tone({ freq: 2600, type: 'sine', start: 0.05, dur: 0.18, gain: 0.08, glideTo: 700 });
      break;

    case 'airhorn':
      SoundBank.tone({ freq: 180, type: 'sawtooth', dur: 0.46, gain: 0.19, filter: { type: 'lowpass', frequency: 1100 } });
      SoundBank.tone({ freq: 240, type: 'sawtooth', start: 0.03, dur: 0.42, gain: 0.12, filter: { type: 'lowpass', frequency: 1500 } });
      break;

    case 'applause':
      SoundBank.noise({ dur: 0.7, gain: 0.16, type: 'bandpass', freq: 1700, q: 0.5, sweep: 3200 });
      [523.25, 659.25, 783.99].forEach((f, i) => SoundBank.tone({ freq: f, type: 'triangle', start: i * 0.12, dur: 0.22, gain: 0.1 }));
      break;

    case 'magic':
      [783.99, 987.77, 1174.66, 1568].forEach((f, i) => SoundBank.tone({ freq: f, type: 'sine', start: i * 0.1, dur: 0.35, gain: 0.12 }));
      SoundBank.noise({ start: 0.18, dur: 0.42, gain: 0.04, type: 'highpass', freq: 3000, sweep: 7000 });
      break;

    case 'drumroll':
      for (let i = 0; i < 8; i += 1) SoundBank.noise({ start: i * 0.055, dur: 0.08, gain: 0.09 + i * 0.006, type: 'lowpass', freq: 900 + i * 90 });
      SoundBank.tone({ freq: 110, type: 'sine', start: 0.48, dur: 0.34, gain: 0.2, glideTo: 70 });
      break;

    case 'notification':
      SoundBank.tone({ freq: 660, type: 'sine', dur: 0.12, gain: 0.18 });
      SoundBank.tone({ freq: 990, type: 'sine', start: 0.13, dur: 0.2, gain: 0.14 });
      break;

    default:
      SoundBank.tone({ freq: 660, type: 'sine', dur: 0.18, gain: 0.18 });
  }
}

export function resolveGiftSound(coins) {
  const ranges = store.settings.alerts.gift.ranges || [];
  const amount = Math.max(0, Number(coins) || 0);
  const match = ranges.find((r) => amount >= Number(r.min || 0) && (r.max === null || amount <= Number(r.max)));
  return match?.sound || store.settings.alerts.gift.sound;
}

export function playAlert(kind, payload = {}) {
  const cfg = store.settings.alerts[kind];
  if (!cfg || !cfg.enabled) return false;
  const vol = store.settings.alerts.volume;
  if (vol <= 0) return false;
  SoundBank.master.gain.value = vol;
  const sound = kind === 'gift' ? resolveGiftSound(payload.coins) : cfg.sound;
  playSound(sound);
  return true;
}

export function setAlertVolume(v) {
  if (SoundBank.master) SoundBank.master.gain.value = v;
}

export function unlockAudio() {
  return SoundBank.unlock();
}

export function audioState() {
  if (typeof window === 'undefined') return 'sin soporte';
  if (!window.AudioContext && !window.webkitAudioContext) return 'sin soporte';
  const ctx = SoundBank.audioCtx;
  if (!ctx) return 'en espera';
  return ctx.state === 'running' ? 'activo' : 'en espera';
}

export { SpeechRecognitionCtor };

export { TRENDING_SOUNDS, filterLocalSounds, searchMyInstants };
