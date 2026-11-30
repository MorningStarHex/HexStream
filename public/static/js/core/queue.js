/* ============================================================
   HexStream · queue.js
   Cola de voz: solo los COMENTARIOS se leen.
   Los avisos (regalo / compartido / seguidor) solo suenan.
   ============================================================ */

import { store, initials } from './store.js';
import { tts, playAlert } from './audio.js';

export const ALERT_KINDS = ['gift', 'share', 'follow'];

let seq = 0;
const items = [];
const recentText = new Map(); // dedupe por usuario
const lastAlertAt = { gift: 0, share: 0, follow: 0 };
let reading = false;
let currentId = null;
let consumeLock = false;
let lastReadAt = 0;

/* ---------------- Filtros ---------------- */

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{1F1E6}-\u{1F1FF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}]/gu;
const LINK_RE = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|ly|me|gg|tv|co|io|link|shop|store)\b)/i;

export function stripEmoji(text) {
  return String(text || '')
    .replace(EMOJI_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function collapseEmojiRuns(text) {
  // 🔥🔥🔥🔥 -> 🔥  (también secuencias variadas de emojis)
  let out = '';
  let run = 0;
  const chars = Array.from(String(text || ''));
  for (const ch of chars) {
    const isEmoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u.test(ch);
    if (isEmoji) {
      run += 1;
      if (run <= 1) out += ch;
      else out += '  '; // espacio para no pegar palabras
    } else {
      run = 0;
      out += ch;
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** Decide si un comentario se lee. Devuelve {ok, reason, text} */
export function filterComment(rawText, user) {
  const f = store.settings.filters;
  let text = String(rawText || '').replace(/\s+/g, ' ').trim();

  if (f.collapseEmoji) text = collapseEmojiRuns(text);
  if (!f.spam) {
    const spoken = stripEmoji(text);
    return { ok: spoken.length > 0, text: spoken || text, reason: 'ok' };
  }

  if (!text) return { ok: false, reason: 'vacío' };

  if (f.blockLinks && LINK_RE.test(text)) return { ok: false, reason: 'enlace' };

  if (f.blockedWords.length) {
    const lower = text.toLowerCase();
    if (f.blockedWords.some((w) => w && lower.includes(w))) return { ok: false, reason: 'palabra bloqueada' };
  }

  const spoken = stripEmoji(text);
  if (spoken.length < (f.minLength || 0)) return { ok: false, reason: 'demasiado corto' };

  // Solo emojis o signos
  if (!/[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ0-9]/.test(spoken)) return { ok: false, reason: 'sin texto' };

  // Gritos
  if (f.skipCaps) {
    const letters = spoken.replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]/g, '');
    if (letters.length > 6 && letters === letters.toUpperCase()) return { ok: false, reason: 'mayúsculas' };
  }

  // Caracteres repetidos: "aaaaaaah" / "jajajajaja" / "!!!!!!!!"
  if (/(.)\1{6,}/u.test(spoken)) return { ok: false, reason: 'repetición' };

  // Duplicados del mismo usuario en los últimos 12 s
  const key = String(user || '').toLowerCase();
  const prev = recentText.get(key);
  const now = Date.now();
  const norm = spoken.toLowerCase();
  if (prev && prev.text === norm && now - prev.at < 12000) return { ok: false, reason: 'duplicado' };
  recentText.set(key, { text: norm, at: now });

  // Anti-spam de mensajes idénticos de usuarios distintos
  const sameCount = items.filter((it) => it.kind === 'comment' && it.norm === norm && now - it.at < 8000).length;
  if (sameCount >= 2) return { ok: false, reason: 'spam repetido' };

  return { ok: true, text: spoken, reason: 'ok' };
}

function audienceAllowed(extra = {}) {
  const audience = store.settings.tts.audience || 'all';
  if (audience === 'all') return true;
  if (audience === 'followers') return extra.isFollower === true || extra.followRole === 1;
  if (audience === 'subscribers') return extra.isSubscriber === true || extra.isSubscriber === 1;
  if (audience === 'moderators') return extra.isModerator === true || extra.isModerator === 1;
  return true;
}

/* ---------------- API de la cola ---------------- */

function trimQueue() {
  const max = store.settings.filters.maxQueue;
  const queued = items.filter((it) => it.status === 'queued');
  if (queued.length <= max) return;
  const excess = queued.slice(0, queued.length - max);
  for (const it of excess) it.status = 'skipped';
}

function push(item) {
  items.push(item);
  if (items.length > 220) items.splice(0, items.length - 220);
  store.emit('queue:change', items);
  return item;
}

export function addComment({ user, text, avatarUrl = null, extra = {} }) {
  const verdict = filterComment(text, user);
  const allowed = audienceAllowed(extra);
  const display = store.settings.filters.collapseEmoji ? collapseEmojiRuns(text) : String(text || '').trim();
  const base = {
    id: `c${++seq}`,
    kind: 'comment',
    user,
    initials: initials(user),
    avatarUrl,
    raw: text,
    // Lo que se ve en la cola (siempre el mensaje original)
    text: display || String(text || '').trim() || '(mensaje vacío)',
    // Lo que se lee en voz alta
    spoken: verdict.text,
    norm: String(verdict.text || '').toLowerCase(),
    status: verdict.ok && allowed ? 'queued' : 'skipped',
    reason: !allowed ? 'audiencia' : verdict.reason,
    at: Date.now(),
    extra,
  };
  const item = push(base);
  if (verdict.ok) {
    trimQueue();
    pump();
    store.runtime.stats.comments += 1;
    store.emit('stats', store.runtime.stats);
  } else {
    store.emit('filtered', { item, reason: verdict.reason });
  }
  return item;
}

const activeGiftCombos = new Map(); // key: user::giftName -> { count, timer, item }

function enqueueAlertTTS(kind, payload, displayText) {
  const alertsCfg = store.settings.alerts;
  if (!alertsCfg || alertsCfg.readWithTts === false || !store.settings.tts.enabled) return;
  if (alertsCfg[kind] && alertsCfg[kind].readWithTts === false) return;

  if (kind === 'gift') {
    const key = `${String(payload.user || '').toLowerCase()}::${String(payload.giftName || 'regalo').toLowerCase()}`;
    const count = Number(payload.count || payload.repeatCount || 1);
    const existing = activeGiftCombos.get(key);

    if (existing) {
      existing.count = Math.max(existing.count, count);
      clearTimeout(existing.timer);

      // Si el ítem ya fue insertado en cola y no ha empezado a hablar, actualizarlo en vivo
      if (existing.item && existing.item.status === 'queued') {
        const updatedDisplay = renderTemplate(alertsCfg.gift.template, {
          ...payload,
          count: existing.count,
        });
        existing.item.text = updatedDisplay;
        existing.item.spoken = updatedDisplay;
        store.emit('queue:change', items);
      }

      if (payload.repeatEnd) {
        activeGiftCombos.delete(key);
      } else {
        existing.timer = setTimeout(() => {
          activeGiftCombos.delete(key);
        }, 1600);
      }
      return;
    }

    const spoken = renderTemplate(alertsCfg.gift.template, {
      ...payload,
      count,
    });

    const item = {
      id: `a_tts_${++seq}`,
      kind: 'alert_tts',
      alertKind: 'gift',
      user: payload.user || 'Alguien',
      initials: initials(payload.user),
      avatarUrl: payload.avatarUrl || null,
      text: spoken,
      spoken,
      norm: spoken.toLowerCase(),
      status: 'queued',
      at: Date.now(),
      extra: payload,
    };

    const comboEntry = {
      count,
      item,
      timer: null,
    };

    if (!payload.repeatEnd && (payload.isCombo || count >= 1)) {
      comboEntry.timer = setTimeout(() => {
        activeGiftCombos.delete(key);
      }, 1600);
    }
    activeGiftCombos.set(key, comboEntry);

    push(item);
    trimQueue();
    pump();
    return;
  }

  // Para follow y share: anti-spam por usuario (20 s)
  const userKey = `${kind}::${String(payload.user || '').toLowerCase()}`;
  const now = Date.now();
  if (recentText.has(userKey) && now - recentText.get(userKey).at < 20000) {
    return;
  }
  recentText.set(userKey, { at: now });

  const spoken = displayText || renderTemplate(alertsCfg[kind]?.template, payload);
  const item = {
    id: `a_tts_${++seq}`,
    kind: 'alert_tts',
    alertKind: kind,
    user: payload.user || 'Alguien',
    initials: initials(payload.user),
    avatarUrl: payload.avatarUrl || null,
    text: spoken,
    spoken,
    norm: spoken.toLowerCase(),
    status: 'queued',
    at: now,
    extra: payload,
  };
  push(item);
  trimQueue();
  pump();
}

/** Alertas: reproducen sonido y pasan al sintetizador TTS de forma limpia. */
export function addAlert(kind, payload = {}) {
  const cfg = store.settings.alerts[kind];
  if (!cfg || !cfg.enabled) {
    return push({
      id: `a${++seq}`,
      kind,
      user: payload.user || 'HexStream',
      initials: initials(payload.user || 'HS'),
      text: 'Aviso desactivado',
      status: 'muted',
      at: Date.now(),
      extra: payload,
    });
  }

  if (kind === 'gift' && cfg.minCoins > 0 && (payload.coins || 0) < cfg.minCoins) {
    return push({
      id: `a${++seq}`,
      kind,
      user: payload.user || '?',
      initials: initials(payload.user),
      text: `${payload.giftName || 'Regalo'} · por debajo del mínimo`,
      status: 'muted',
      reason: 'monedas',
      at: Date.now(),
      extra: payload,
    });
  }

  const now = Date.now();
  if (store.settings.alerts.cooldown && now - lastAlertAt[kind] < 2000) {
    return push({
      id: `a${++seq}`,
      kind,
      user: payload.user || '?',
      initials: initials(payload.user),
      text: renderTemplate(cfg.template, payload),
      status: 'muted',
      reason: 'anti-repetición',
      at: now,
      extra: payload,
    });
  }
  lastAlertAt[kind] = now;

  const display = renderTemplate(cfg.template, payload);
  const item = push({
    id: `a${++seq}`,
    kind,
    user: payload.user || 'HexStream',
    initials: initials(payload.user || 'HS'),
    text: display,
    status: 'alert',
    at: now,
    extra: payload,
  });

  const played = playAlert(kind, payload);
  if (played && store.settings.alerts.haptics && navigator.vibrate) {
    try { navigator.vibrate(kind === 'gift' ? [0, 18, 40, 18] : 14); } catch (e) { /* noop */ }
  }

  store.runtime.stats[kind === 'gift' ? 'gifts' : kind === 'share' ? 'shares' : 'follows'] += 1;
  store.emit('stats', store.runtime.stats);
  store.emit('alert', { kind, item, display, payload });

  // Disparar lectura por voz TTS limpia evitando duplicados de combos
  enqueueAlertTTS(kind, payload, display);

  return item;
}

export function renderTemplate(tpl, payload = {}) {
  const map = {
    '[Usuario]': payload.user || 'Alguien',
    '[Regalo]': payload.giftName || 'un regalo',
    '[Cantidad]': payload.count && payload.count > 1 ? `x${payload.count}` : '',
    '[Monedas]': payload.coins ? String(payload.coins) : '',
  };
  let out = String(tpl || '');
  for (const [k, v] of Object.entries(map)) out = out.split(k).join(v);
  return out.replace(/\s{2,}/g, ' ').trim();
}

/* ---------------- Bucle de lectura ---------------- */

function pump() {
  if (consumeLock) return;
  if (store.runtime.paused) return;
  if (!store.settings.tts.enabled) return;
  if (reading) return;

  const next = items.find((it) => it.status === 'queued' && (it.kind === 'comment' || it.kind === 'alert_tts'));
  if (!next) {
    store.emit('queue:change', items);
    return;
  }
  consume();
}

async function consume() {
  consumeLock = true;
  const next = items.find((it) => it.status === 'queued' && (it.kind === 'comment' || it.kind === 'alert_tts'));
  if (!next) {
    consumeLock = false;
    reading = false;
    return;
  }

  next.status = 'speaking';
  currentId = next.id;
  reading = true;
  store.emit('queue:change', items);
  store.emit('speak:item', next);

  const spoken = next.kind === 'comment'
    ? `@${next.user} dice: ${next.spoken || stripEmoji(next.text)}`
    : `${next.spoken || next.text}`;
  await tts.speak(spoken);

  const stillThere = items.find((it) => it.id === next.id);
  if (stillThere && stillThere.status === 'speaking') {
    stillThere.status = 'read';
    store.runtime.stats.read += 1;
    lastReadAt = Date.now();
    store.emit('stats', store.runtime.stats);
  }
  currentId = null;
  reading = false;
  consumeLock = false;
  store.emit('queue:change', items);

  // Separación mínima entre mensajes para no saturar
  setTimeout(() => pump(), 220);
}

export function skipCurrent() {
  const cur = items.find((it) => it.status === 'speaking');
  if (cur) {
    cur.status = 'skipped';
    cur.reason = 'saltado';
    store.runtime.stats.skipped += 1;
    store.emit('stats', store.runtime.stats);
  }
  const queued = items.filter((it) => it.status === 'queued');
  if (queued.length) {
    queued[0].status = 'skipped';
    queued[0].reason = 'saltado';
    store.runtime.stats.skipped += 1;
  }
  tts.stop();
  reading = false;
  consumeLock = false;
  currentId = null;
  store.emit('queue:change', items);
  store.emit('stats', store.runtime.stats);
  setTimeout(() => pump(), 120);
}

export function setPaused(paused) {
  store.runtime.paused = !!paused;
  if (paused) {
    tts.stop();
    reading = false;
    consumeLock = false;
    const cur = items.find((it) => it.status === 'speaking');
    if (cur) cur.status = 'queued';
  }
  store.emit('paused', store.runtime.paused);
  store.emit('queue:change', items);
  if (!paused) setTimeout(() => pump(), 80);
}

export function pauseAfterCurrent() {
  store.runtime.paused = true;
  store.emit('paused', true);
}

export function resumeQueue() {
  store.runtime.paused = false;
  store.emit('paused', false);
  pump();
}

export function clearRead() {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].status === 'read' || items[i].status === 'skipped' || items[i].status === 'muted' || items[i].status === 'alert') {
      items.splice(i, 1);
    }
  }
  store.emit('queue:change', items);
}

export function clearAll() {
  tts.stop();
  reading = false;
  consumeLock = false;
  currentId = null;
  items.length = 0;
  store.emit('queue:change', items);
}

export function rerun(id) {
  const it = items.find((x) => x.id === id);
  if (!it) return;
  if (it.kind !== 'comment') {
    // Re-emitir el sonido del aviso
    if (ALERT_KINDS.includes(it.kind)) {
      playAlert(it.kind);
      store.emit('alert', { kind: it.kind, item: it, display: it.text, payload: it.extra });
    }
    return;
  }
  it.status = 'queued';
  pump();
}

export function removeItem(id) {
  const idx = items.findIndex((x) => x.id === id);
  if (idx === -1) return;
  const it = items[idx];
  if (it.status === 'speaking') {
    tts.stop();
    reading = false;
    consumeLock = false;
  }
  items.splice(idx, 1);
  store.emit('queue:change', items);
}

export function getItems() {
  return items;
}

export function getCurrentId() {
  return currentId;
}

export function getLastReadAt() {
  return lastReadAt;
}

export function resetQueueOnDisconnect() {
  clearAll();
  for (const k of ALERT_KINDS) lastAlertAt[k] = 0;
  for (const entry of activeGiftCombos.values()) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  activeGiftCombos.clear();
  recentText.clear();
}

export { pump, items };
