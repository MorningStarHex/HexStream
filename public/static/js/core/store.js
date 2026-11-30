/* ============================================================
   HexStream · store.js
   Estado persistente + bus de eventos mínimo
   ============================================================ */

const KEY = 'hexstream.settings.v1';

export const DEFAULT_SETTINGS = {
  version: 1,
  room: 'cyberman_o',
  source: 'bridge', // 'bridge' = Live real | 'demo' = pruebas
  bridgeUrl: 'wss://hexstream.onrender.com',
  autoConnect: true,

  tts: {
    enabled: true,
    voiceURI: '',
    audience: 'all',
    volume: 0.9,
    pitch: 1,
    rate: 1,
  },

  filters: {
    spam: true,
    minLength: 2,
    collapseEmoji: true,
    blockLinks: true,
    skipCaps: false,
    blockedWords: [],
    maxQueue: 25,
  },

  sounds: { custom: [], myinstants: [] },

  alerts: {
    gift: {
      enabled: true,
      template: '¡[Usuario] envió [Cantidad] [Regalo]!',
      sound: 'gift',
      readWithTts: true,
      minCoins: 0,
      ranges: [
        { id: 'r1', min: 1, max: 4, sound: 'coin', label: 'Regalo pequeño' },
        { id: 'r2', min: 5, max: 9, sound: 'pop', label: 'Regalo mediano' },
        { id: 'r3', min: 10, max: 19, sound: 'chime', label: 'Regalo grande' },
        { id: 'r4', min: 20, max: 49, sound: 'gift', label: 'Regalo épico' },
        { id: 'r5', min: 50, max: null, sound: 'gift', label: '50+ monedas' },
      ],
    },
    share: {
      enabled: true,
      template: '[Usuario] compartió el Live',
      sound: 'share',
      readWithTts: true,
    },
    follow: {
      enabled: true,
      template: '¡Gracias por seguir, [Usuario]!',
      sound: 'follow',
      readWithTts: true,
    },
    readWithTts: true,
    volume: 0.8,
    onScreen: true,
    cooldown: true,
    haptics: true,
  },

  ui: {
    wakeLock: false,
    eco: false,
  },

  demo: {
    speed: 'normal',
    alerts: true,
  },
};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Merge guardado sobre defaults (tolerante a versiones viejas). */
function hydrate(saved) {
  const base = clone(DEFAULT_SETTINGS);
  if (!saved || typeof saved !== 'object') return base;

  const merged = { ...base, ...saved };
  if (!merged.bridgeUrl || merged.bridgeUrl.includes("hexstream-bridge") || merged.bridgeUrl.includes("localhost") || merged.bridgeUrl.includes("127.0.0.1")) {
    merged.bridgeUrl = "wss://hexstream.onrender.com";
  }
  merged.tts = { ...base.tts, ...(saved.tts || {}) };
  merged.filters = { ...base.filters, ...(saved.filters || {}) };
  merged.ui = { ...base.ui, ...(saved.ui || {}) };
  merged.demo = { ...base.demo, ...(saved.demo || {}) };
  merged.alerts = {
    ...base.alerts,
    ...(saved.alerts || {}),
    gift: { ...base.alerts.gift, ...((saved.alerts && saved.alerts.gift) || {}) },
    share: { ...base.alerts.share, ...((saved.alerts && saved.alerts.share) || {}) },
    follow: { ...base.alerts.follow, ...((saved.alerts && saved.alerts.follow) || {}) },
  };
  merged.sounds = { ...base.sounds, ...(saved.sounds || {}) };
  merged.sounds.custom = Array.isArray(merged.sounds.custom) ? merged.sounds.custom.slice(0, 30) : [];
  merged.sounds.myinstants = Array.isArray(merged.sounds.myinstants) ? merged.sounds.myinstants.slice(0, 50) : [];

  merged.tts.volume = clamp(Number(merged.tts.volume), 0, 1, 0.9);
  merged.tts.pitch = clamp(Number(merged.tts.pitch), 0.5, 1.8, 1);
  merged.tts.rate = clamp(Number(merged.tts.rate), 0.6, 1.9, 1);
  if (!['all', 'followers', 'subscribers', 'moderators'].includes(merged.tts.audience)) merged.tts.audience = 'all';
  const ranges = Array.isArray(merged.alerts.gift.ranges) ? merged.alerts.gift.ranges : base.alerts.gift.ranges;
  merged.alerts.gift.ranges = ranges.map((r, i) => ({ id: r.id || `r${i + 1}`, min: Math.max(0, Number(r.min) || 0), max: r.max === null || r.max === '' || r.max === undefined ? null : Math.max(0, Number(r.max) || 0), sound: r.sound || 'coin', label: r.label || `Rango ${i + 1}` })).slice(0, 20);

  merged.alerts.volume = clamp(Number(merged.alerts.volume), 0, 1, 0.8);
  merged.filters.minLength = clamp(Number(merged.filters.minLength), 0, 12, 2);
  merged.filters.maxQueue = clamp(Number(merged.filters.maxQueue), 5, 60, 25);
  merged.alerts.gift.minCoins = Math.max(0, Number(merged.alerts.gift.minCoins) || 0);

  if (!Array.isArray(merged.filters.blockedWords)) merged.filters.blockedWords = [];
  if (!merged.room) merged.room = '';
  if (merged.source !== 'bridge' && merged.source !== 'demo') merged.source = 'demo';

  return merged;
}

function clamp(n, min, max, fallback) {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* ---------------- Estado en memoria ---------------- */

export const store = {
  settings: clone(DEFAULT_SETTINGS),

  runtime: {
    conn: 'idle', // idle | connecting | live | error | demo
    connLabel: 'Sin conexión',
    room: 'cyberman_o',
    profile: null,
    viewers: null,
    stats: { comments: 0, gifts: 0, shares: 0, follows: 0, read: 0, skipped: 0 },
    startedAt: 0,
    bridge: { state: 'idle', events: 0, ping: null },
    ttsReady: false,
    voices: [],
    unlocked: false,
    paused: false,
  },

  _subs: new Map(),

  on(evt, fn) {
    if (!this._subs.has(evt)) this._subs.set(evt, new Set());
    this._subs.get(evt).add(fn);
    return () => this._subs.get(evt).delete(fn);
  },

  emit(evt, payload) {
    const set = this._subs.get(evt);
    if (set) set.forEach((fn) => { try { fn(payload); } catch (e) { console.error(e); } });
  },

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.settings));
    } catch (e) {
      /* almacenamiento lleno o bloqueado: seguir en memoria */
    }
    this.emit('settings', this.settings);
  },

  load() {
    let saved = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {
      saved = null;
    }
    this.settings = hydrate(saved);
    return this.settings;
  },

  reset() {
    this.settings = clone(DEFAULT_SETTINGS);
    try { localStorage.removeItem(KEY); } catch (e) { /* noop */ }
    this.save();
  },

  /** Acceso por ruta: get('tts.volume') */
  get(path, fallback) {
    let cur = this.settings;
    for (const part of path.split('.')) {
      if (cur == null || typeof cur !== 'object') return fallback;
      cur = cur[part];
    }
    return cur === undefined ? fallback : cur;
  },
};

export function setPath(path, value, { save = true } = {}) {
  const parts = path.split('.');
  let cur = store.settings;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
  if (save) store.save();
}

/* ---------------- Utilidades de formato ---------------- */

export function normalizeRoom(input) {
  if (!input) return '';
  let v = String(input).trim();
  try { v = decodeURIComponent(v); } catch (e) {}

  // Extraer patrones comunes de URL o handles de TikTok:
  // 1. tiktok.com/@usuario... o tiktok.com/usuario/live... o @usuario
  const matchUser = v.match(/tiktok\.com\/@([A-Za-z0-9._]+)/i) ||
                    v.match(/tiktok\.com\/([A-Za-z0-9._]+)\/live/i) ||
                    v.match(/@([A-Za-z0-9._]+)/i);

  if (matchUser) {
    v = matchUser[1];
  } else {
    // Si no tiene @ ni dominio, limpiar prefijos protocolarios si quedaron
    v = v.replace(/^https?:\/\//i, '')
         .replace(/^(www|m|vm)\./i, '')
         .replace(/^tiktok\.com\/?/i, '');
    v = v.split(/[?#/]/)[0];
    v = v.replace(/^@+/, '');
  }

  // Quitar espacios y caracteres inválidos para nombres de usuario de TikTok
  v = v.trim().replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '');
  return v;
}

export function formatNumber(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}K`;
  return `${(n / 1000000).toFixed(1)}M`;
}

export function formatUptime(ms) {
  if (!ms || ms < 0) return '00:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function initials(name) {
  const clean = String(name || '?').replace(/[^A-Za-z0-9._]/g, '');
  const parts = clean.split(/[._]/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (clean.slice(0, 2) || '?').toUpperCase();
}


export function getBridgeBaseUrl() {
  const envUrl =
    (typeof window !== 'undefined' && (window.__HEXSTREAM_ENV__?.VITE_TIKTOK_BRIDGE_URL || window.__HEXSTREAM_ENV__?.VITE_BRIDGE_URL)) ||
    (typeof import.meta !== 'undefined' && (import.meta.env?.VITE_TIKTOK_BRIDGE_URL || import.meta.env?.VITE_BRIDGE_URL));

  let raw = envUrl || store?.settings?.bridgeUrl || 'wss://hexstream.onrender.com';
  let trimmed = String(raw).trim();

  if (!envUrl && (trimmed.includes('hexstream-bridge') || trimmed.includes('localhost') || trimmed.includes('127.0.0.1'))) {
    trimmed = 'wss://hexstream.onrender.com';
  } else if (!trimmed || trimmed.includes('hexstream-bridge')) {
    trimmed = 'wss://hexstream.onrender.com';
  }

  // Si el usuario especificó ruta de eventos SSE (/events o /sse), respetar HTTP/HTTPS
  if (trimmed.includes('/events') || trimmed.includes('/sse')) {
    if (trimmed.startsWith('ws://')) trimmed = trimmed.replace(/^ws:\/\//i, 'http://');
    else if (trimmed.startsWith('wss://')) trimmed = trimmed.replace(/^wss:\/\//i, 'https://');
    else if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      trimmed = `https://${trimmed.replace(/^\/+/, '')}`;
    }
  } else {
    // Normalizar a WebSocket (wss:// o ws://)
    if (trimmed.startsWith('https://')) {
      trimmed = trimmed.replace(/^https:\/\//i, 'wss://');
    } else if (trimmed.startsWith('http://')) {
      trimmed = trimmed.replace(/^http:\/\//i, 'ws://');
    } else if (!trimmed.startsWith('ws://') && !trimmed.startsWith('wss://')) {
      if (typeof location !== 'undefined' && location.protocol === 'https:') {
        trimmed = `wss://${trimmed.replace(/^\/+/, '')}`;
      } else {
        trimmed = `ws://${trimmed.replace(/^\/+/, '')}`;
      }
    }
  }

  return trimmed.replace(/\/+$/, '');
}
