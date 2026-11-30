
/* ============================================================
   Tarjeta de Perfil del Creador (TikTok Live)
   ============================================================ */

export function updateCreatorCard(profile) {
  const card = document.getElementById('creator-profile-card');
  const avatarImg = document.getElementById('creator-avatar-img');
  const avatarDot = document.getElementById('creator-avatar-dot');
  const nicknameEl = document.getElementById('creator-nickname');
  const verifiedBadge = document.getElementById('creator-verified-badge');
  const handleEl = document.getElementById('creator-handle');
  const statusPill = document.getElementById('creator-status-pill');
  const statusText = document.getElementById('creator-status-text');
  const statusHint = document.getElementById('creator-status-hint');
  const formField = document.getElementById('field-room-input');

  if (!card) return;

  const currentRoom = normalizeRoom(profile?.uniqueId || store.runtime.room || store.settings.room || '');

  if (!currentRoom) {
    card.style.display = 'none';
    if (formField) formField.style.display = 'block';
    return;
  }

  card.style.display = 'block';

  const nickname = profile?.nickname || store.runtime.profile?.nickname || currentRoom;
  const handle = profile?.uniqueId ? `@${profile.uniqueId}` : `@${currentRoom}`;
  const avatarUrl = profile?.avatarUrl || store.runtime.profile?.avatarUrl || '/static/brand/hexstream-mark.png';
  const verified = Boolean(profile?.verified ?? store.runtime.profile?.verified);

  if (avatarImg) {
    avatarImg.src = avatarUrl;
    avatarImg.onerror = () => { avatarImg.src = '/static/brand/hexstream-mark.png'; };
  }
  if (nicknameEl) nicknameEl.textContent = nickname;
  if (handleEl) handleEl.textContent = handle;
  if (verifiedBadge) verifiedBadge.style.display = verified ? 'inline-grid' : 'none';

  const state = store.runtime.conn;
  if (state === 'live') {
    if (avatarDot) avatarDot.className = 'creator-avatar-dot is-live';
    if (statusPill) statusPill.className = 'creator-status-pill is-live';
    if (statusText) statusText.textContent = 'EN VIVO - CONECTADO';
    if (statusHint) statusHint.textContent = 'Transmitiendo en vivo. Leyendo chat y alertas en tiempo real.';
  } else if (state === 'waiting') {
    if (avatarDot) avatarDot.className = 'creator-avatar-dot is-waiting';
    if (statusPill) statusPill.className = 'creator-status-pill is-waiting';
    if (statusText) statusText.textContent = 'ESPERANDO EL LIVE';
    if (statusHint) statusHint.textContent = 'Inicia tu Live en TikTok y HexStream se conectará automáticamente.';
  } else if (state === 'connecting') {
    if (avatarDot) avatarDot.className = 'creator-avatar-dot is-waiting';
    if (statusPill) statusPill.className = 'creator-status-pill is-waiting';
    if (statusText) statusText.textContent = 'CONECTANDO…';
    if (statusHint) statusHint.textContent = 'Sincronizando con TikTok Live a través del servidor puente…';
  } else {
    if (avatarDot) avatarDot.className = 'creator-avatar-dot is-offline';
    if (statusPill) statusPill.className = 'creator-status-pill is-idle';
    if (statusText) statusText.textContent = 'LISTO PARA CONECTAR';
    if (statusHint) statusHint.textContent = 'Toca «Conectar al live» para sincronizar alertas y voz con tu stream.';
  }
}

let activeProfilePromise = null;
export async function lookupCreatorProfile(rawRoom, force = false) {
  const room = normalizeRoom(rawRoom);
  if (!room || room.length < 2) return null;

  if (!force && store.runtime.profile?.uniqueId?.toLowerCase() === room.toLowerCase()) {
    updateCreatorCard(store.runtime.profile);
    return store.runtime.profile;
  }

  try {
    const bridge = getBridgeBaseUrl();
    const httpBase = bridge.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
    const url = `${httpBase}/profile?room=${encodeURIComponent(room)}`;
    const resp = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data && data.ok && data.profile) {
        store.runtime.profile = data.profile;
        try {
          localStorage.setItem('hexstream.cached_profile', JSON.stringify(data.profile));
        } catch (e) {}
        store.emit('profile', data.profile);
        updateCreatorCard(data.profile);
        return data.profile;
      }
    }
  } catch (err) {
    // Silencioso ante errores de red
  }
  return null;
}

/* ============================================================
   Comprobación y gestión de Permisos de la App
   ============================================================ */

export async function checkPermissions() {
  const isCapacitor = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.Plugins);
  const envText = $('#platform-env-text');
  if (envText) {
    if (isCapacitor) {
      envText.innerHTML = '<b>Modo app nativa móvil (Android/Capacitor):</b> Los permisos de segundo plano, sonido y red están administrados nativamente por el sistema operativo.';
    } else {
      envText.innerHTML = '<b>Modo navegador web:</b> Se utilizan APIs estándar del navegador (WakeLock, Notificaciones, Web Audio). Para segundo plano persistente ilimitado recomendamos instalar como PWA o usar la app Android compilada.';
    }
  }

  // 1. Segundo plano / sesión activa
  const bgBadge = $('#perm-badge-background');
  if (bgBadge) {
    if (isCapacitor) {
      bgBadge.textContent = 'Concedido (Nativo)';
      bgBadge.className = 'perm-badge is-granted';
    } else if ('wakeLock' in navigator) {
      const active = Boolean(wakeLock || store.settings.ui.wakeLock);
      bgBadge.textContent = active ? 'Concedido' : 'Pendiente';
      bgBadge.className = active ? 'perm-badge is-granted' : 'perm-badge is-pending';
    } else {
      bgBadge.textContent = 'No compatible en web';
      bgBadge.className = 'perm-badge is-unsupported';
    }
  }

  // 2. Archivos de audio
  const audioBadge = $('#perm-badge-audio');
  if (audioBadge) {
    audioBadge.textContent = 'Concedido';
    audioBadge.className = 'perm-badge is-granted';
  }

  // 3. Notificaciones y vibración
  const notifBadge = $('#perm-badge-notifications');
  if (notifBadge) {
    if ('Notification' in window) {
      if (Notification.permission === 'granted') {
        notifBadge.textContent = 'Concedido';
        notifBadge.className = 'perm-badge is-granted';
      } else if (Notification.permission === 'denied') {
        notifBadge.textContent = 'Denegado';
        notifBadge.className = 'perm-badge is-denied';
      } else {
        notifBadge.textContent = 'Pendiente';
        notifBadge.className = 'perm-badge is-pending';
      }
    } else {
      notifBadge.textContent = 'No compatible en web';
      notifBadge.className = 'perm-badge is-unsupported';
    }
  }

  // 4. Red e internet
  const netBadge = $('#perm-badge-network');
  if (netBadge) {
    if (navigator.onLine) {
      netBadge.textContent = 'Concedido';
      netBadge.className = 'perm-badge is-granted';
    } else {
      netBadge.textContent = 'Sin conexión';
      netBadge.className = 'perm-badge is-denied';
    }
  }
}

/* ============================================================
   HexStream · ui.js
   Render, enlace de controles, avisos flotantes y ajustes
   ============================================================ */

import { store, setPath, normalizeRoom, formatNumber, formatUptime, initials } from './core/store.js';
import { tts, playSound, playAlert, unlockAudio, audioState, SOUNDS, stopAudio, playAudioUrl, getSoundName, TRENDING_SOUNDS, searchMyInstants, filterLocalSounds } from './core/audio.js';
import {
  addComment, addAlert, skipCurrent, setPaused, getItems, rerun, removeItem,
  clearRead, clearAll, pump,
} from './core/queue.js';
import { connector, connectBridge, connectDemo, disconnect, setRoom, ingest, simulateTestEvent } from './core/connector.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const STATUS_LABEL = {
  queued: 'En cola',
  speaking: 'Leyendo',
  read: 'Leído',
  alert: 'Aviso',
  muted: 'Silenciado',
  skipped: 'Omitido',
};

const KIND_ICON = { gift: 'i-gift', share: 'i-share', follow: 'i-user-plus', comment: 'i-message', system: 'i-info' };

const KIND_LABEL = {
  comment: 'comentario',
  gift: 'regalo',
  share: 'compartido',
  follow: 'seguidor',
  system: 'sistema',
};

let activeFilter = 'all';
let currentView = 'panel';
let wakeLock = null;
let uptimeTimer = 0;
let lastRenderKey = '';

/* ============================================================
   Helpers
   ============================================================ */

export function escapeHTML(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

export function toast(message, kind = 'info', ttl = 3600) {
  const wrap = $('#toasts');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.kind = kind;
  const icon = { ok: 'i-check-circle', warn: 'i-alert', error: 'i-alert', info: 'i-info' }[kind] || 'i-info';
  el.innerHTML = `<svg class="ic"><use href="#${icon}"/></svg><div>${escapeHTML(message)}</div>`;
  wrap.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 280);
  }, ttl);
}

function timeAgo(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return 'ahora';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

/**
 * Sugiere la dirección del puente según cómo se sirvió la app.
 * - En http:// (LAN, dev local) el mismo host del puente es la apuesta segura.
 * - En https:// un ws:// a IP local se bloquea por contenido mixto: hace falta wss://
 */
export function suggestBridgeUrl() {
  const { protocol, hostname } = location;
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  if (protocol === 'http:') return `ws://${hostname}:8787`;
  if (isLocal) return 'ws://localhost:8787';
  return '';
}

function setSliderFill(input) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const val = Number(input.value);
  const pct = ((val - min) / (max - min)) * 100;
  input.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct))}%`);
}

/* ============================================================
   Navegación
   ============================================================ */

export function goto(view) {
  currentView = view;
  $$('.view').forEach((el) => el.classList.toggle('is-active', el.dataset.view === view));
  $$('.tab').forEach((el) => el.classList.toggle('is-active', el.dataset.goto === view));
  $$('.dock button').forEach((el) => el.classList.toggle('is-active', el.dataset.goto === view));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (view === 'queue') renderQueue(true);
  if (view === 'voice') syncVoiceUI();
  store.emit('view', view);
}

/* ============================================================
   Render de la cola
   ============================================================ */

function itemMeta(item) {
  const bits = [];
  bits.push(KIND_LABEL[item.kind] || item.kind);
  if (item.kind === 'gift' && item.extra && item.extra.giftName) {
    const n = item.extra.count > 1 ? ` ×${item.extra.count}` : '';
    bits.push(`${item.extra.giftName}${n}`);
  }
  bits.push(timeAgo(item.at));
  if (item.status === 'skipped' && item.reason) bits.push(item.reason);
  if (item.status === 'muted' && item.reason) bits.push(item.reason);
  return bits.map((b) => escapeHTML(b)).join(' <span class="dotsep">·</span> ');
}

function buildItem(item) {
  const li = document.createElement('li');
  li.className = 'q-item';
  li.dataset.id = item.id;
  li.dataset.kind = item.kind;
  li.dataset.status = item.status;

  const isComment = item.kind === 'comment';
  const avatar = isComment
    ? `<div class="q-avatar">${escapeHTML(item.initials || initials(item.user))}</div>`
    : `<div class="q-avatar"><svg class="ic"><use href="#${KIND_ICON[item.kind] || 'i-info'}"/></svg></div>`;

  li.innerHTML = `
    ${avatar}
    <div class="q-main">
      <div class="q-line">
        <span class="q-user">${escapeHTML(item.user)}</span>
      </div>
      <div class="q-text">${escapeHTML(item.text)}</div>
      <div class="q-meta">${itemMeta(item)}</div>
    </div>
    <span class="q-status">${STATUS_LABEL[item.status] || item.status}</span>
    <button class="q-del" type="button" aria-label="Quitar de la cola" data-del="${item.id}">
      <svg class="ic"><use href="#i-x"/></svg>
    </button>
  `;
  return li;
}

function updateItem(el, item) {
  if (el.dataset.status !== item.status) {
    el.dataset.status = item.status;
    const st = el.querySelector('.q-status');
    if (st) st.textContent = STATUS_LABEL[item.status] || item.status;
  }
  const meta = el.querySelector('.q-meta');
  if (meta) meta.innerHTML = itemMeta(item);
}

export function renderQueue(force = false) {
  const list = $('#queue-list');
  if (!list) return;

  const all = getItems();
  const visible = all
    .filter((it) => {
      if (activeFilter === 'all') return true;
      if (activeFilter === 'queued') return it.status === 'queued' || it.status === 'speaking';
      return it.status === activeFilter;
    })
    .slice(-80)
    .reverse();

  const key = `${activeFilter}|${visible.map((i) => `${i.id}:${i.status}`).join(',')}`;
  if (!force && key === lastRenderKey) {
    renderRecent();
    updateBars();
    return;
  }
  lastRenderKey = key;

  const existing = new Map($$(('.q-item'), list).map((el) => [el.dataset.id, el]));

  if (!visible.length) {
    list.innerHTML = `
      <div class="empty">
        <svg class="ic"><use href="#i-list"/></svg>
        <div>
          <b>La cola está vacía</b>
          <span>Conecta un Live o prueba el modo demo</span>
        </div>
      </div>`;
    renderRecent();
    updateBars();
    return;
  }

  if (list.querySelector('.empty')) list.innerHTML = '';

  // Reutilizar nodos por id (evita re-animar todo)
  const frag = document.createDocumentFragment();
  for (const item of visible) {
    let el = existing.get(item.id);
    if (el) {
      existing.delete(item.id);
      updateItem(el, item);
      frag.appendChild(el);
    } else {
      frag.appendChild(buildItem(item));
    }
  }
  for (const el of existing.values()) el.remove();
  list.appendChild(frag);

  renderRecent();
  updateBars();
}

function renderRecent() {
  const list = $('#recent-list');
  if (!list) return;
  const all = getItems().slice(-4).reverse();
  if (!all.length) {
    list.innerHTML = `
      <div class="empty">
        <svg class="ic"><use href="#i-activity"/></svg>
        <div>
          <b>Sin actividad todavía</b>
          <span>Los comentarios y avisos aparecerán aquí</span>
        </div>
      </div>`;
    return;
  }
  list.innerHTML = all.map((it) => {
    const avatar = it.kind === 'comment'
      ? `<div class="q-avatar">${escapeHTML(it.initials || initials(it.user))}</div>`
      : `<div class="q-avatar"><svg class="ic"><use href="#${KIND_ICON[it.kind] || 'i-info'}"/></svg></div>`;
    return `
      <li class="q-item" data-kind="${it.kind}" data-status="${it.status}" data-id="${it.id}">
        ${avatar}
        <div class="q-main">
          <div class="q-line"><span class="q-user">${escapeHTML(it.user)}</span></div>
          <div class="q-text">${escapeHTML(it.text)}</div>
          <div class="q-meta">${itemMeta(it)}</div>
        </div>
        <span class="q-status">${STATUS_LABEL[it.status] || it.status}</span>
      </li>`;
  }).join('');
}

function updateBars() {
  const all = getItems();
  const queued = all.filter((i) => i.status === 'queued' || i.status === 'speaking').length;
  const badge = $('#dock-badge');
  const tabCount = $('#tab-queue-count');
  if (badge) badge.textContent = queued ? String(queued) : '';
  if (tabCount) tabCount.textContent = queued ? String(queued) : '';
}

function updateMetrics() {
  const s = store.runtime.stats;
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  set('#metric-read', s.read);
  set('#metric-skipped', s.skipped);
  set('#metric-gifts', s.gifts);
  set('#metric-shares', s.shares);
  set('#metric-follows', s.follows);
  set('#stat-comments', s.comments);
  set('#stat-gifts', s.gifts);
  set('#stat-follows', s.follows);
  set('#stat-viewers', formatNumber(store.runtime.viewers));
  if (store.runtime.startedAt) {
    set('#metric-uptime', formatUptime(Date.now() - store.runtime.startedAt));
  } else {
    set('#metric-uptime', '00:00');
  }
}

/* ============================================================
   Estado de conexión en la cabecera / hero
   ============================================================ */

function updateConnUI() {
  const pill = $('#conn-pill');
  const text = $('#conn-pill-text');
  const hero = $('#hero');
  const label = $('#hero-state-label');
  const title = $('#hero-title');
  const meta = $('#hero-meta');
  const btn = $('#btn-connect');
  const btnLabel = $('#btn-connect-label');
  const btnIcon = $('#btn-connect-icon use');
  const dot = $('#conn-indicator-dot');
  const banner = $('#live-status-banner');
  const bannerDot = $('#live-status-dot');
  const bannerTitle = $('#live-status-title');
  const bannerDesc = $('#live-status-desc');

  const state = store.runtime.conn;
  const pillMap = {
    idle: ['idle', 'Sin conexión'],
    connecting: ['connecting', 'Conectando'],
    waiting: ['connecting', 'Esperando Live'],
    offline: ['error', 'Sin red'],
    live: ['live', 'En vivo - Conectado'],
    demo: ['demo', 'Demo'],
    error: ['error', 'Error'],
  };
  const [pState, pText] = pillMap[state] || pillMap.idle;
  if (pill) pill.dataset.state = pState;
  if (text) text.textContent = pText;

  const connected = state === 'live' || state === 'demo';
  const isConnecting = state === 'connecting';
  const isWaiting = state === 'waiting';
  const profile = store.runtime.profile;
  const profileName = profile?.nickname ? escapeHTML(profile.nickname) : '';
  const profileHandle = profile?.uniqueId ? `@${escapeHTML(profile.uniqueId)}` : `@${escapeHTML(store.runtime.room || '')}`;
  if (hero) hero.classList.toggle('is-live', connected);

  if (btn) {
    btn.classList.toggle('is-live', connected);
    btn.classList.toggle('is-waiting', isWaiting);
    btn.classList.toggle('is-connecting', isConnecting);
    btn.disabled = false;
  }

  // Actualizar punto de estado en el hero
  if (dot) {
    dot.className = 'status-indicator-dot';
    if (state === 'live') dot.classList.add('is-live');
    else if (state === 'waiting') dot.classList.add('is-connecting');
    else if (state === 'connecting') dot.classList.add('is-connecting');
    else if (state === 'error') dot.classList.add('is-error');
  }

  if (state === 'live') {
    if (btnLabel) btnLabel.textContent = 'Desconectar del Live';
    if (btnIcon) btnIcon.setAttribute('href', '#i-volume-x');
    if (label) label.textContent = 'Conectado · En vivo';
    if (title) title.innerHTML = `${profileName || profileHandle} <span class="live-badge"><span style="width:5px;height:5px;border-radius:50%;background:#fff"></span>CONECTADO</span>`;
    if (meta) meta.textContent = `${profileHandle} · Comentarios leyéndose en voz alta en tiempo real.`;

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot is-live is-pulsing';
      if (bannerTitle) bannerTitle.textContent = `En vivo - Conectado: @${escapeHTML(store.runtime.room || '')}`;
      if (bannerDesc) bannerDesc.textContent = 'Recibiendo chat, regalos, seguidores y compartidos en tiempo real.';
    }
  } else if (state === 'demo') {
    if (btnLabel) btnLabel.textContent = 'Detener Demo';
    if (btnIcon) btnIcon.setAttribute('href', '#i-volume-x');
    if (label) label.textContent = 'Sesión Demo activa';
    if (title) title.textContent = 'Modo demo en curso';
    if (meta) meta.textContent = 'Simulación de eventos para probar voz y alertas.';

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot is-cyan is-pulsing';
      if (bannerTitle) bannerTitle.textContent = 'Modo Demo en reproducción';
      if (bannerDesc) bannerDesc.textContent = 'Probando sintetizador de voz y sonidos sin Live.';
    }
  } else if (state === 'connecting') {
    if (btnLabel) btnLabel.textContent = 'Conectando… (Cancelar)';
    if (btnIcon) btnIcon.setAttribute('href', '#i-refresh');
    if (label) label.textContent = 'Conectando con TikTok…';
    if (title) title.textContent = `@${escapeHTML(store.runtime.room || '')}`;
    if (meta) meta.textContent = 'Buscando sala del Live y conectando con el chat…';

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot is-pulsing';
      if (bannerTitle) bannerTitle.textContent = `Conectando con @${escapeHTML(store.runtime.room || '')}…`;
      if (bannerDesc) bannerDesc.textContent = store.runtime.connLabel || 'Conectando con el servidor en Render…';
    }
  } else if (state === 'offline') {
    if (btnLabel) btnLabel.textContent = 'Conectar al live';
    if (btnIcon) btnIcon.setAttribute('href', '#i-refresh');
    if (label) label.textContent = 'Sin conexión a internet';
    if (title) title.innerHTML = `@${escapeHTML(store.runtime.room || '')} <span class="live-badge" style="background:#ef4444;display:inline-flex"><span style="width:5px;height:5px;border-radius:50%;background:#fff"></span>OFFLINE</span>`;
    if (meta) meta.textContent = 'Comprueba tu red WiFi o datos. Reintentaremos automáticamente.';

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot';
      if (bannerTitle) bannerTitle.textContent = 'Sin conexión a internet';
      if (bannerDesc) bannerDesc.textContent = 'Reconexión automática en espera de red.';
    }
  } else if (state === 'waiting') {
    if (btnLabel) btnLabel.textContent = 'Esperando el LIVE… (Detener)';
    if (btnIcon) btnIcon.setAttribute('href', '#i-clock');
    if (label) label.textContent = 'Esperando inicio del Live…';
    if (title) title.innerHTML = `${profileName || profileHandle} <span class="live-badge" style="background:#f59e0b;display:inline-flex"><span style="width:5px;height:5px;border-radius:50%;background:#fff"></span>ESPERANDO LIVE</span>`;
    if (meta) meta.textContent = `${profileHandle} · Esperando que inicies tu Live en TikTok… (sincronización activa)`;

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot is-pulsing';
      if (bannerTitle) bannerTitle.textContent = `@${escapeHTML(store.runtime.room || '')} no está en directo aún`;
      if (bannerDesc) bannerDesc.textContent = 'Inicia tu Live en TikTok. HexStream empezará a leer el chat en cuanto empiece.';
    }
  } else if (state === 'error') {
    if (btnLabel) btnLabel.textContent = 'Conectar al live';
    if (btnIcon) btnIcon.setAttribute('href', '#i-refresh');
    if (label) label.textContent = 'Error de conexión';
    if (title) title.textContent = 'No se pudo conectar';
    if (meta) meta.textContent = store.runtime.connLabel || 'Revisa que la cuenta esté en vivo o inténtalo de nuevo.';

    if (banner) {
      banner.style.display = 'block';
      if (bannerDot) bannerDot.className = 'live-status-dot is-error';
      if (bannerTitle) bannerTitle.textContent = 'Fallo al conectar con el Live';
      if (bannerDesc) bannerDesc.textContent = store.runtime.connLabel || 'Verifica que el usuario sea correcto y esté transmitiendo.';
    }
  } else {
    if (btnLabel) btnLabel.textContent = 'Conectar al live';
    if (btnIcon) btnIcon.setAttribute('href', '#i-zap');
    if (label) label.textContent = 'Listo para conectar';
    if (title) title.textContent = profileName ? `${profileName}` : 'Conectar a TikTok Live';
    if (meta) meta.textContent = profileHandle ? `${profileHandle} · Toca «Conectar al live» para sincronizar.` : 'Escribe tu usuario de TikTok o pega el enlace de tu Live.';

    if (banner) banner.style.display = 'none';
  }

  updateCreatorCard(store.runtime.profile);
  updateMetrics();
}

/* ============================================================
   Aviso flotante de alerta
   ============================================================ */

function showAlertCard(kind, display) {
  if (!store.settings.alerts.onScreen) return;
  const layer = $('#alert-layer');
  if (!layer) return;

  while (layer.children.length >= 2) layer.removeChild(layer.firstChild);

  const el = document.createElement('div');
  el.className = 'alert-card';
  el.dataset.kind = kind;
  const label = { gift: 'Regalo recibido', share: 'Live compartido', follow: 'Nuevo seguidor' }[kind] || 'Aviso';
  el.innerHTML = `
    <span class="alert-ic"><svg class="ic"><use href="#${KIND_ICON[kind]}"/></svg></span>
    <div class="alert-copy">
      <b>${escapeHTML(display)}</b>
      <span>${label} · solo sonido</span>
    </div>
    <span class="alert-wave" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
  `;
  layer.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-out');
    setTimeout(() => el.remove(), 320);
  }, 3600);
}

/* ============================================================
   Voz
   ============================================================ */

function formatVoiceLabel(voice) {
  const lang = String(voice?.lang || '').replace('_', '-');
  const [language, region] = lang.split('-');
  const languages = { es: 'Español', en: 'Inglés', fr: 'Francés', de: 'Alemán', it: 'Italiano', pt: 'Portugués', ja: 'Japonés', ko: 'Coreano', zh: 'Chino', ru: 'Ruso' };
  const regions = { ES: 'España', MX: 'México', US: 'Estados Unidos', GB: 'Reino Unido', UK: 'Reino Unido', AR: 'Argentina', CO: 'Colombia', CL: 'Chile', PE: 'Perú', BR: 'Brasil', CA: 'Canadá', AU: 'Australia', DE: 'Alemania', FR: 'Francia', IT: 'Italia' };
  const readable = `${languages[language?.toLowerCase()] || language || 'Idioma'}${region ? ` — ${regions[region.toUpperCase()] || region.toUpperCase()}` : ''}`;
  return `${readable} · ${voice?.name || 'Voz del sistema'}`;
}

function syncVoiceUI() {
  const info = tts.describeVoice();
  const nameEl = $('#voice-name');
  const langEl = $('#voice-lang');
  const selectedVoice = tts.pickVoice();
  if (nameEl) nameEl.textContent = selectedVoice ? formatVoiceLabel(selectedVoice).split(' · ')[0] : info.name;
  if (langEl) langEl.textContent = selectedVoice ? `${selectedVoice.name} · voz del dispositivo` : info.lang;

  const sel = $('#voice-select');
  if (sel) {
    const list = (tts.voices.length ? tts.voices : tts.spanish).slice().sort((a, b) => { const ae = /^es/i.test(a.lang || '') ? 0 : 1; const be = /^es/i.test(b.lang || '') ? 0 : 1; return ae - be || String(a.name).localeCompare(String(b.name)); });
    const current = store.settings.tts.voiceURI;
    if (!list.length) {
      sel.innerHTML = '<option value="">Sin voces disponibles</option>';
    } else {
      sel.innerHTML = list
        .map((v) => `<option value="${escapeHTML(v.voiceURI)}"${v.voiceURI === current ? ' selected' : ''}>${escapeHTML(formatVoiceLabel(v))}</option>`)
        .join('');
      if (!current) sel.selectedIndex = 0;
    }
  }

  const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };
  set('#vol-val', `${Math.round(store.settings.tts.volume * 100)}%`);
  set('#pitch-val', `×${store.settings.tts.pitch.toFixed(2)}`);
  set('#rate-val', `×${store.settings.tts.rate.toFixed(2)}`);

  const vol = $('#vol-range');
  const pitch = $('#pitch-range');
  const rate = $('#rate-range');
  if (vol) { vol.value = String(Math.round(store.settings.tts.volume * 100)); setSliderFill(vol); }
  if (pitch) { pitch.value = String(store.settings.tts.pitch); setSliderFill(pitch); }
  if (rate) { rate.value = String(store.settings.tts.rate); setSliderFill(rate); }

  const ttsToggle = $('#tts-toggle');
  if (ttsToggle) ttsToggle.setAttribute('aria-checked', String(store.settings.tts.enabled));
  const audience = $('#tts-audience');
  if (audience) audience.value = store.settings.tts.audience || 'all';

  // Estado del sistema
  const checkTts = $('#check-tts');
  if (checkTts) checkTts.textContent = tts.ready ? 'Disponible' : 'No soportado';
  const checkVoices = $('#check-voices');
  if (checkVoices) {
    checkVoices.textContent = tts.spanish.length
      ? `${tts.spanish.length} ${tts.spanish.length === 1 ? 'voz' : 'voces'}`
      : (tts.voices.length ? `${tts.voices.length} (otro idioma)` : 'Ninguna');
  }
  const checkAudio = $('#check-audio');
  if (checkAudio) checkAudio.textContent = audioState();
  const voicesCount = $('#voices-count');
  if (voicesCount) voicesCount.textContent = String(tts.voices.length || 0);
}

function syncSwitches() {
  const f = store.settings.filters;
  const map = {
    '#spam-toggle': f.spam,
    '#emoji-toggle': f.collapseEmoji,
    '#link-toggle': f.blockLinks,
    '#caps-toggle': f.skipCaps,
    '#onscreen-toggle': store.settings.alerts.onScreen,
    '#cooldown-toggle': store.settings.alerts.cooldown,
    '#haptic-toggle': store.settings.alerts.haptics,
    '#wake-toggle': store.settings.ui.wakeLock,
    '#panel-wake-toggle': store.settings.ui.wakeLock,
    '#panel-eco-toggle': store.settings.ui.eco,
    '#panel-haptic-toggle': store.settings.alerts.haptics,
    '#eco-toggle': store.settings.ui.eco,
    '#demo-alerts-toggle': store.settings.demo.alerts,
    '#tts-toggle': store.settings.tts.enabled,
    '#panel-tts-toggle': store.settings.tts.enabled,
    '#panel-alerts-toggle': store.settings.alerts.enabled !== false,
  };
  for (const [sel, val] of Object.entries(map)) {
    const el = $(sel);
    if (el) el.setAttribute('aria-checked', String(!!val));
  }

  for (const kind of ['gift', 'share', 'follow']) {
    const rule = $(`#rule-${kind}`);
    if (!rule) continue;
    rule.dataset.enabled = String(!!store.settings.alerts[kind].enabled);
    const sw = rule.querySelector('.switch');
    if (sw) sw.setAttribute('aria-checked', String(!!store.settings.alerts[kind].enabled));
  }

  $$('input[data-path]').forEach((el) => {
    const path = el.dataset.path;
    const val = store.get(path);
    if (document.activeElement === el) return;
    if (el.type === 'checkbox') el.checked = !!val;
    else el.value = val ?? '';
  });

  const minlen = $('#minlen-range');
  if (minlen) { minlen.value = String(f.minLength); setSliderFill(minlen); }
  const minlenVal = $('#minlen-val');
  if (minlenVal) minlenVal.textContent = String(f.minLength);

  const maxq = $('#maxq-range');
  if (maxq) { maxq.value = String(f.maxQueue); setSliderFill(maxq); }
  const maxqVal = $('#maxq-val');
  if (maxqVal) maxqVal.textContent = String(f.maxQueue);

  const alertVol = $('#alert-vol');
  if (alertVol) { alertVol.value = String(Math.round(store.settings.alerts.volume * 100)); setSliderFill(alertVol); }
  const alertVolVal = $('#alert-vol-val');
  if (alertVolVal) alertVolVal.textContent = `${Math.round(store.settings.alerts.volume * 100)}%`;

  const blocked = $('#blocked-input');
  if (blocked && document.activeElement !== blocked) blocked.value = f.blockedWords.join(', ');

  const speed = $('#demo-speed');
  if (speed) speed.value = store.settings.demo.speed;

  const bridgeInput = $('#bridge-input');
  if (bridgeInput && document.activeElement !== bridgeInput) bridgeInput.value = store.settings.bridgeUrl;

  document.body.classList.toggle('eco', !!store.settings.ui.eco);
}

function syncPauseUI() {
  const paused = store.runtime.paused;
  const btn = $('#btn-pause');
  const label = $('#pause-label');
  const icon = $('#pause-icon use');
  const fab = $('#fab-pause');
  const fabIcon = $('#fab-icon use');

  if (btn) btn.classList.toggle('is-live', paused);
  if (label) label.textContent = paused ? 'Reanudar voz' : 'Pausar voz';
  if (icon) icon.setAttribute('href', paused ? '#i-play' : '#i-pause');
  if (fab) { fab.dataset.state = paused ? 'paused' : 'idle'; fab.setAttribute('aria-label', paused ? 'Reanudar la voz' : 'Pausar la voz'); }
  if (fabIcon) fabIcon.setAttribute('href', paused ? '#i-play' : '#i-pause');
}

/* ============================================================
   Sonidos personalizados y rangos de donaciones
   ============================================================ */

function soundOptions(selected) {
  const builtins = Object.entries(SOUNDS).filter(([id]) => id !== 'none');
  const customs = (store.settings.sounds?.custom || []).map((s) => [s.id, s.name]);
  return [['none', 'Sin sonido'], ...builtins, ...customs]
    .map(([id, label]) => `<option value="${escapeHTML(id)}"${id === selected ? ' selected' : ''}>${escapeHTML(label)}</option>`).join('');
}


/* ============================================================
   Selector de sonidos avanzado (Estilo TikOps / MyInstants)
   ============================================================ */

let currentSoundTarget = "gift"; // "gift" | "share" | "follow" | "r..." | "library"
let currentSoundModalTab = "myinstants";
let activePlayingUrl = null;
let activePlayingBtn = null;
let searchDebounceTimer = null;

function soundItemHTML(s) {
  const isPlaying = activePlayingUrl && activePlayingUrl === s.url;
  return `
    <div class="sound-item" data-sound-id="${escapeHTML(s.id)}">
      <button class="sound-item-play${isPlaying ? " is-playing" : ""}" type="button" data-sound-play-url="${escapeHTML(s.url || "")}" data-sound-fallback-id="${escapeHTML(s.id)}" aria-label="Escuchar ${escapeHTML(s.name)}">
        <svg class="ic"><use href="${isPlaying ? "#i-stop" : "#i-play"}"/></svg>
      </button>
      <div class="sound-item-info">
        <span class="sound-item-name">${escapeHTML(s.name)}</span>
        <span class="sound-item-tag">${escapeHTML(s.tag || "MyInstants")}</span>
      </div>
      <button class="btn--sound-use" type="button" data-use-sound="${escapeHTML(s.id)}" data-sound-name="${escapeHTML(s.name)}" data-sound-url="${escapeHTML(s.url || "")}">
        + Usar
      </button>
    </div>
  `;
}

function toggleSoundPreview(btn, url, fallbackId) {
  unlockAudio();
  if (activePlayingBtn === btn) {
    stopAudio();
    activePlayingBtn.classList.remove("is-playing");
    activePlayingBtn.innerHTML = '<svg class="ic"><use href="#i-play"/></svg>';
    activePlayingBtn = null;
    activePlayingUrl = null;
    return;
  }
  if (activePlayingBtn) {
    activePlayingBtn.classList.remove("is-playing");
    activePlayingBtn.innerHTML = '<svg class="ic"><use href="#i-play"/></svg>';
  }
  btn.classList.add("is-playing");
  btn.innerHTML = '<svg class="ic"><use href="#i-stop"/></svg>';
  activePlayingBtn = btn;
  activePlayingUrl = url;

  const onEnd = () => {
    if (activePlayingBtn === btn) {
      btn.classList.remove("is-playing");
      btn.innerHTML = '<svg class="ic"><use href="#i-play"/></svg>';
      activePlayingBtn = null;
      activePlayingUrl = null;
    }
  };

  if (url) {
    playAudioUrl(url, onEnd);
  } else if (fallbackId) {
    playSound(fallbackId);
    setTimeout(onEnd, 1200);
  }
}

async function loadMyInstantsTab(query = "") {
  const container = $("#myinstants-list");
  const header = $("#myinstants-list-header");
  if (!container) return;
  const cleanQ = query.trim();
  if (!cleanQ) {
    if (header) header.textContent = "TRENDING";
    container.innerHTML = TRENDING_SOUNDS.map(soundItemHTML).join("");
    return;
  }
  if (header) header.textContent = `RESULTADOS: «${cleanQ}»`;
  container.innerHTML = '<div class="sounds-loading"><svg class="ic spin" style="width:18px;height:18px"><use href="#i-refresh"/></svg> Buscando en MyInstants…</div>';
  try {
    const list = await searchMyInstants(cleanQ);
    if (!list || !list.length) {
      container.innerHTML = `<div class="sounds-empty">No se encontraron sonidos para «${escapeHTML(cleanQ)}».</div>`;
      return;
    }
    container.innerHTML = list.map(soundItemHTML).join("");
  } catch (e) {
    container.innerHTML = '<div class="sounds-empty">No se pudo cargar MyInstants. Mostrando catálogo local.</div>';
  }
}

function loadYoursTab() {
  const container = $("#yours-list");
  if (!container) return;
  const builtins = Object.entries(SOUNDS).filter(([id]) => id !== "none").map(([id, item]) => ({
    id,
    name: item.label,
    tag: "Sintetizador neón",
    url: "",
  }));
  const myinstants = (store.settings.sounds?.myinstants || []).map((s) => ({
    id: s.id,
    name: s.name,
    tag: "MyInstants guardado",
    url: s.url,
  }));
  const customs = (store.settings.sounds?.custom || []).map((s) => ({
    id: s.id,
    name: s.name,
    tag: "Audio local",
    url: s.dataUrl || s.url || "",
  }));

  const all = [...builtins, ...myinstants, ...customs];
  container.innerHTML = all.map(soundItemHTML).join("");
}

export function openSoundModal(target = "gift", defaultTab = "myinstants") {
  currentSoundTarget = target;
  currentSoundModalTab = defaultTab;
  switchSoundModalTab(defaultTab);
  loadMyInstantsTab("");
  loadYoursTab();
  openModal("modal-sounds");
}

function switchSoundModalTab(tab) {
  currentSoundModalTab = tab;
  $$(".sound-tab-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.soundTab === tab));
  $$(".sound-tab-view").forEach((v) => v.classList.toggle("is-active", v.id === `sound-tab-view-${tab}`));
}

function applySoundChoice(soundId, soundName, soundUrl) {
  stopAudio();
  if (activePlayingBtn) {
    activePlayingBtn.classList.remove("is-playing");
    activePlayingBtn.innerHTML = '<svg class="ic"><use href="#i-play"/></svg>';
    activePlayingBtn = null;
    activePlayingUrl = null;
  }

  // Guardar en favoritos de MyInstants para que esté siempre en "Tus sonidos"
  if (soundUrl && !soundUrl.startsWith("data:")) {
    if (!store.settings.sounds.myinstants) store.settings.sounds.myinstants = [];
    if (!store.settings.sounds.myinstants.some((x) => x.id === soundId)) {
      store.settings.sounds.myinstants.push({ id: soundId, name: soundName, url: soundUrl });
      store.settings.sounds.myinstants = store.settings.sounds.myinstants.slice(-40);
    }
  }

  if (["gift", "share", "follow"].includes(currentSoundTarget)) {
    setPath(`alerts.${currentSoundTarget}.sound`, soundId);
    const hidden = $(`#sound-${currentSoundTarget}`);
    if (hidden) hidden.value = soundId;
    const label = $(`#label-sound-${currentSoundTarget}`);
    if (label) label.textContent = soundName;
  } else if (currentSoundTarget && currentSoundTarget.startsWith("r")) {
    const range = (store.settings.alerts.gift.ranges || []).find((r) => r.id === currentSoundTarget);
    if (range) {
      range.sound = soundId;
      store.save();
      renderGiftRanges();
  syncAlertSoundsLabels();
    }
  }
  store.save();
  closeModal("modal-sounds");
  toast(`Sonido «${soundName}» aplicado`, "ok");
  unlockAudio();
  playSound(soundId);
}

function renderGiftRanges() {
  const list = $('#gift-ranges-list');
  if (!list) return;
  const ranges = store.settings.alerts.gift.ranges || [];
  list.innerHTML = ranges.length ? ranges.map((r, i) => `
    <div class="card range-row" data-range-id="${escapeHTML(r.id)}" style="padding:12px;margin-bottom:10px;border-color:rgba(0,242,254,0.18)">
      <div class="row row--between" style="gap:8px;align-items:center">
        <b style="font-size:13px;color:#f1f5f9">Rango ${i + 1}: ${Number(r.min) || 0} a ${r.max == null ? "∞" : r.max} monedas</b>
        <button class="icon-btn" type="button" data-remove-range="${escapeHTML(r.id)}" aria-label="Eliminar rango"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
      <div class="row mt-12" style="gap:8px;align-items:end">
        <label class="card-sub" style="flex:1">Desde<input class="input" data-range-field="min" type="number" min="0" step="1" value="${Number(r.min) || 0}" /></label>
        <label class="card-sub" style="flex:1">Hasta<input class="input" data-range-field="max" type="number" min="0" step="1" placeholder="Sin límite" value="${r.max == null ? "" : Number(r.max)}" /></label>
      </div>
      <div class="row row--between mt-12" style="gap:8px;align-items:center">
        <div class="sound-chosen-pill" style="flex:1" data-open-range-sound="${escapeHTML(r.id)}" role="button" tabindex="0">
          <span class="sound-pill-icon"><svg class="ic"><use href="#i-volume"/></svg></span>
          <span class="sound-pill-name">${escapeHTML(getSoundName(r.sound))}</span>
        </div>
        <button class="icon-btn sound-play-btn" type="button" data-preview-range="${escapeHTML(r.id)}" aria-label="Probar sonido">
          <svg class="ic"><use href="#i-play"/></svg>
        </button>
        <button class="btn btn--sm btn--neon" type="button" data-open-range-sound="${escapeHTML(r.id)}">
          <svg class="ic"><use href="#i-sparkles"/></svg> MyInstants
        </button>
      </div>
    </div>`).join("") : '<p class="card-sub">Añade un rango para asignar sonidos por cantidad de monedas.</p>';

  const customList = $('#custom-sounds-list');
  if (customList) customList.innerHTML = (store.settings.sounds?.custom || []).map((sound) => `
    <div class="row row--between" style="padding:8px 0;border-top:1px solid rgba(255,255,255,.08)">
      <span class="card-sub">${escapeHTML(sound.name)}</span>
      <span class="row" style="gap:6px"><button class="btn btn--sm btn--ghost" type="button" data-preview-custom="${escapeHTML(sound.id)}">Probar</button><button class="icon-btn" type="button" data-remove-custom="${escapeHTML(sound.id)}" aria-label="Eliminar sonido"><svg class="ic"><use href="#i-trash"/></svg></button></span>
    </div>`).join('');
}

function saveRangeFromElement(row) {
  const id = row.dataset.rangeId;
  const range = (store.settings.alerts.gift.ranges || []).find((r) => r.id === id);
  if (!range) return;
  const field = row.querySelector('[data-range-field="min"]');
  const max = row.querySelector('[data-range-field="max"]');
  const sound = row.querySelector('[data-range-field="sound"]');
  range.min = Math.max(0, Number(field?.value) || 0);
  range.max = max?.value === '' ? null : Math.max(range.min, Number(max.value) || 0);
  range.sound = sound?.value || 'none';
  store.save();
}

function bindGiftRanges() {
  const list = $('#gift-ranges-list');
  if (!list || list.dataset.bound) return;
  list.dataset.bound = '1';
  list.addEventListener('input', (e) => { const row = e.target.closest('[data-range-id]'); if (row) saveRangeFromElement(row); });
  list.addEventListener('change', (e) => { const row = e.target.closest('[data-range-id]'); if (row) { saveRangeFromElement(row); if (e.target.matches('[data-range-field="sound"]')) playSound(e.target.value); } });
  list.addEventListener('click', (e) => {
    const remove = e.target.closest('[data-remove-range]');
    if (remove) { store.settings.alerts.gift.ranges = store.settings.alerts.gift.ranges.filter((r) => r.id !== remove.dataset.removeRange); store.save(); renderGiftRanges();
  syncAlertSoundsLabels(); return; }
    const preview = e.target.closest('[data-preview-range]');
    if (preview) { const r = store.settings.alerts.gift.ranges.find((x) => x.id === preview.dataset.previewRange); if (r) { unlockAudio(); playSound(r.sound); } }
  });
  $('#btn-add-gift-range')?.addEventListener('click', () => {
    const ranges = store.settings.alerts.gift.ranges || [];
    ranges.push({ id: `r${Date.now()}`, min: ranges.length ? (Number(ranges[ranges.length - 1].max) || Number(ranges[ranges.length - 1].min) || 0) + 1 : 1, max: null, sound: 'coin', label: `Rango ${ranges.length + 1}` });
    store.save(); renderGiftRanges();
  syncAlertSoundsLabels();
  });

  $('#custom-sound-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 4 * 1024 * 1024) { toast('El sonido debe pesar menos de 4 MB.', 'warn'); e.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => { const name = $('#custom-sound-name')?.value.trim() || file.name.replace(/\.[^.]+$/, ''); store.settings.sounds.custom.push({ id: `custom-${Date.now()}`, name, dataUrl: reader.result }); store.settings.sounds.custom = store.settings.sounds.custom.slice(-12); store.save(); renderGiftRanges();
  syncAlertSoundsLabels(); toast(`Sonido «${name}» agregado.`, 'ok'); e.target.value = ''; if ($('#custom-sound-name')) $('#custom-sound-name').value = ''; };
    reader.readAsDataURL(file);
  });
  $('#custom-sounds-list')?.addEventListener('click', (e) => {
    const id = e.target.closest('[data-remove-custom]')?.dataset.removeCustom;
    if (id) { store.settings.sounds.custom = store.settings.sounds.custom.filter((x) => x.id !== id); store.save(); renderGiftRanges();
  syncAlertSoundsLabels(); return; }
    const preview = e.target.closest('[data-preview-custom]')?.dataset.previewCustom;
    if (preview) { unlockAudio(); playSound(preview); }
  });
}

/* ============================================================
   Wake lock
   ============================================================ */

async function requestWakeLock() {
  if (!('wakeLock' in navigator)) {
    toast('Este navegador no permite mantener la pantalla activa.', 'warn');
    return;
  }
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch (e) {
    toast('No se pudo mantener la pantalla activa.', 'warn');
  }
}

async function releaseWakeLock() {
  if (wakeLock) {
    try { await wakeLock.release(); } catch (e) { /* noop */ }
    wakeLock = null;
  }
}

/* ============================================================
   Conexión / desconexión
   ============================================================ */

export function startSession() {
  unlockAudio();
  setPath('source', 'bridge');
  store.settings.source = 'bridge';
  const bridge = getBridgeBaseUrl();
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.() || window.Capacitor?.Plugins);
  if (!isNative && bridge.startsWith('ws://') && location.protocol === 'https:') {
    toast('Un navegador web seguro bloquea ws:// a red local. En web usa wss:// o abre la app instalada en Android.', 'warn', 7000);
    return;
  }
  const room = normalizeRoom($('#room-input')?.value || store.settings.room || '');
  if (!room) {
    toast('Escribe tu @usuario de TikTok para sincronizar tu Live.', 'warn');
    $('#room-input')?.focus();
    return;
  }
  setPath('room', room);
  setRoom(room);
  lookupCreatorProfile(room);
  connectBridge(bridge, room);
}

export function autoConnectSession(room) {
  const cleanRoom = normalizeRoom(room || store.settings.room || '');
  if (!cleanRoom) return;

  const roomInput = $('#room-input');
  if (roomInput && !roomInput.value) {
    roomInput.value = cleanRoom;
  }

  setPath('room', cleanRoom);
  setRoom(cleanRoom);
  lookupCreatorProfile(cleanRoom);
  const bridge = getBridgeBaseUrl();
  connectBridge(bridge, cleanRoom, { auto: true });
}

export function stopSession() {
  disconnect();
  toast('Sesión detenida.', 'info');
}

let lastToggleAt = 0;

function toggleSession() {
  const now = Date.now();
  if (now - lastToggleAt < 600) return;
  lastToggleAt = now;

  const state = store.runtime.conn;
  if (state === 'live' || state === 'demo' || state === 'waiting' || state === 'connecting') {
    stopSession();
  } else {
    startSession();
  }
}

/* ============================================================
   Modales
   ============================================================ */

export function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.hidden = false;
  document.body.style.overflow = 'hidden';
}

export function closeModal(el) {
  const target = typeof el === 'string' ? document.getElementById(el) : el;
  if (!target) return;
  target.hidden = true;
  document.body.style.overflow = '';
}

/* ============================================================
   Enlace de eventos
   ============================================================ */

function bindSwitch(el, getter, setter) {
  if (!el) return;
  el.addEventListener('click', () => {
    const next = !getter();
    setter(next);
    el.setAttribute('aria-checked', String(next));
    unlockAudio();
  });
}

function bindRange(el, getter, setter, onInput) {
  if (!el) return;
  setSliderFill(el);
  el.addEventListener('input', () => {
    setSliderFill(el);
    setter(Number(el.value));
    if (onInput) onInput(Number(el.value));
  });
}

export function bindUI() {
  /* --- Tabs y dock --- */
  $$('[data-goto]').forEach((el) => {
    el.addEventListener('click', () => goto(el.dataset.goto));
  });

  /* --- Fuente --- */
  $$('#source-switch button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const source = btn.dataset.source;
      setPath('source', source);
      $$('#source-switch button').forEach((b) => b.classList.toggle('is-active', b === btn));
      const hint = $('#connect-hint');
      if (hint) {
        hint.innerHTML = source === 'demo'
          ? '<svg class="ic"><use href="#i-sparkles"/></svg><span>Demo: eventos falsos para probar la voz sin Live.</span>'
          : '<svg class="ic"><use href="#i-info"/></svg><span>Acepta <b style="color:#d8b4fe">@usuario</b> o el enlace <b style="color:#d8b4fe">tiktok.com/@usuario/live</b></span>';
      }
      const input = $('#room-input');
      if (input) input.placeholder = source === 'demo' ? 'nombre de la sesión demo' : 'tu_usuario_tiktok';
    });
  });

  /* --- Formulario de conexión y extracción inteligente --- */
  const form = $('#connect-form');
  const roomInput = $('#room-input');
  const detectedBadge = $('#detected-user-badge');
  const detectedName = $('#detected-user-name');
  const hintText = $('#connect-hint-text');

  let profileDebounceTimer = null;
  function handleRoomExtraction(rawVal) {
    const val = (rawVal || '').trim();
    const clean = normalizeRoom(val);
    if (clean && (val.includes('tiktok.com') || val.startsWith('@') || clean.length >= 2)) {
      if (detectedBadge) {
        detectedBadge.hidden = false;
        if (detectedName) detectedName.textContent = `@${clean}`;
      }
      if (hintText) hintText.innerHTML = `Listo para conectar a <b style="color:#4ade80">@${clean}</b>`;
      clearTimeout(profileDebounceTimer);
      profileDebounceTimer = setTimeout(() => {
        lookupCreatorProfile(clean);
      }, 380);
    } else {
      if (detectedBadge) detectedBadge.hidden = true;
      if (hintText) hintText.innerHTML = `Acepta <b style="color:#d8b4fe">@usuario</b> o enlace <b style="color:#d8b4fe">tiktok.com/@usuario/live</b>`;
    }
    return clean;
  }

  $('#btn-change-user')?.addEventListener('click', () => {
    const formField = document.getElementById('field-room-input');
    const input = document.getElementById('room-input');
    if (formField) {
      const isHidden = formField.style.display === 'none';
      formField.style.display = isHidden ? 'block' : 'none';
      if (isHidden) {
        input?.focus();
        input?.select();
      }
    }
  });

  $('#btn-lookup-user')?.addEventListener('click', () => {
    const input = document.getElementById('room-input');
    const clean = normalizeRoom(input?.value || '');
    if (clean) {
      lookupCreatorProfile(clean, true);
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    toggleSession();
  });

  $('#btn-connect')?.addEventListener('click', (e) => {
    e.preventDefault();
    toggleSession();
  });

  $('#btn-cancel-conn')?.addEventListener('click', () => {
    stopSession();
  });

  // Simulación de eventos de prueba (Chat, Regalos, Seguidores, Compartidos)
  $('#btn-sim-chat')?.addEventListener('click', () => {
    simulateTestEvent('chat');
    toast('Comentario de prueba enviado al TTS.', 'info');
  });

  $('#btn-sim-gift')?.addEventListener('click', () => {
    simulateTestEvent('gift');
    toast('Regalo de prueba simulado (alerta y TTS).', 'info');
  });

  $('#btn-sim-follow')?.addEventListener('click', () => {
    simulateTestEvent('follow');
    toast('Seguidor de prueba simulado (alerta y TTS).', 'info');
  });

  $('#btn-sim-share')?.addEventListener('click', () => {
    simulateTestEvent('share');
    toast('Compartido de prueba simulado (alerta y TTS).', 'info');
  });

  $('#btn-sim-burst')?.addEventListener('click', () => {
    simulateTestEvent('burst');
    toast('Simulando ráfaga completa de eventos…', 'info');
  });

  roomInput?.addEventListener('input', (e) => {
    const raw = e.target.value;
    const clean = raw.replace(/\s+/g, '').replace(/^@+/, '');
    if (raw !== clean) {
      e.target.value = clean;
    }
    handleRoomExtraction(clean);
    const btnLabel = $('#btn-connect-label');
    if (btnLabel && (store.runtime.conn === 'idle' || store.runtime.conn === 'error')) {
      const hasSaved = Boolean(clean || store.settings.room);
      btnLabel.textContent = 'Conectar al live';
    }
  });

  roomInput?.addEventListener('change', (e) => {
    const clean = handleRoomExtraction(e.target.value);
    if (clean && (e.target.value.includes('tiktok.com') || e.target.value.includes('/'))) {
      e.target.value = clean;
      toast(`Usuario extraído: @${clean}`, 'ok');
    }
  });

  $('#btn-paste')?.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      const room = normalizeRoom(text);
      if (room) {
        if (roomInput) {
          roomInput.value = room;
          handleRoomExtraction(room);
        }
        toast(`Usuario detectado: @${room}`, 'ok');
      } else {
        toast('No se encontró un usuario o enlace de TikTok en el portapapeles.', 'warn');
      }
    } catch (err) {
      toast('Pega el enlace directamente en el campo de texto.', 'info');
    }
  });

  $('#btn-quick-demo')?.addEventListener('click', () => {
    setPath('source', 'demo');
    $$('#source-switch button').forEach((b) => b.classList.toggle('is-active', b.dataset.source === 'demo'));
    unlockAudio();
    connectDemo('demo_hex');
    toast('Modo demo iniciado.', 'ok');
  });

  $('#btn-quick-voice')?.addEventListener('click', () => {
    unlockAudio();
    const ok = tts.speak('Hola, soy HexStream. Así se escucharán los comentarios de tu chat.');
    if (!ok) toast('Este dispositivo no tiene voces disponibles.', 'warn');
    else toast('Reproduciendo muestra de voz.', 'info');
    ok?.then?.((r) => { if (r === 'no-tts') toast('TTS no disponible en este navegador.', 'error'); });
  });

  $('#btn-quick-sounds')?.addEventListener('click', () => {
    unlockAudio();
    openSoundModal('gifts', 'myinstants');
  });

  bindSwitch($('#panel-tts-toggle'),
    () => store.settings.tts.enabled,
    (next) => {
      setPath('tts.enabled', next);
      const ttsToggle = $('#tts-toggle');
      if (ttsToggle) ttsToggle.setAttribute('aria-checked', String(next));
      if (!next) { tts.stop(); toast('Lectura de comentarios desactivada.', 'info'); }
      else { toast('Lectura de comentarios activada.', 'ok'); pump(); }
    });

  bindSwitch($('#panel-alerts-toggle'),
    () => store.settings.alerts.enabled !== false,
    (next) => {
      setPath('alerts.enabled', next);
      toast(next ? 'Alertas de sonido activadas.' : 'Alertas de sonido silenciadas.', 'info');
    });

  /* --- TTS --- */
  bindSwitch($('#tts-toggle'),
    () => store.settings.tts.enabled,
    (next) => {
      setPath('tts.enabled', next);
      if (!next) { tts.stop(); toast('Lectura de comentarios desactivada.', 'info'); }
      else { toast('Lectura de comentarios activada.', 'ok'); pump(); }
    });

  $('#voice-select')?.addEventListener('change', (e) => {
    setPath('tts.voiceURI', e.target.value);
    syncVoiceUI();
  });

  $('#tts-audience')?.addEventListener('change', (e) => {
    setPath('tts.audience', e.target.value);
    toast(`TTS configurado: ${e.target.options[e.target.selectedIndex]?.text || 'Todos los comentarios'}.`, 'ok', 2200);
  });

  $('#btn-voice-preview')?.addEventListener('click', () => {
    unlockAudio();
    tts.speak('Hola, esta es la voz que leerá los comentarios del chat.', { interrupt: true });
  });

  $('#btn-test-voice')?.addEventListener('click', () => {
    unlockAudio();
    const text = $('#test-input')?.value || 'Prueba de voz';
    tts.speak(text, { interrupt: true });
  });

  $('#test-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#btn-test-voice')?.click(); }
  });

  bindRange($('#vol-range'),
    () => store.settings.tts.volume,
    (v) => { setPath('tts.volume', v / 100, { save: false }); $('#vol-val').textContent = `${Math.round(v)}%`; },
    () => store.save());

  bindRange($('#pitch-range'),
    () => store.settings.tts.pitch,
    (v) => { setPath('tts.pitch', v, { save: false }); $('#pitch-val').textContent = `×${v.toFixed(2)}`; },
    () => store.save());

  bindRange($('#rate-range'),
    () => store.settings.tts.rate,
    (v) => { setPath('tts.rate', v, { save: false }); $('#rate-val').textContent = `×${v.toFixed(2)}`; },
    () => store.save());

  $('#btn-voice-reset')?.addEventListener('click', () => {
    setPath('tts.volume', 0.9);
    setPath('tts.pitch', 1);
    setPath('tts.rate', 1);
    syncVoiceUI();
    toast('Ajustes de voz restablecidos.', 'ok');
  });

  /* --- Filtros --- */
  bindSwitch($('#spam-toggle'), () => store.settings.filters.spam, (n) => setPath('filters.spam', n));
  bindSwitch($('#emoji-toggle'), () => store.settings.filters.collapseEmoji, (n) => setPath('filters.collapseEmoji', n));
  bindSwitch($('#link-toggle'), () => store.settings.filters.blockLinks, (n) => setPath('filters.blockLinks', n));
  bindSwitch($('#caps-toggle'), () => store.settings.filters.skipCaps, (n) => setPath('filters.skipCaps', n));

  bindRange($('#minlen-range'),
    () => store.settings.filters.minLength,
    (v) => { setPath('filters.minLength', v, { save: false }); $('#minlen-val').textContent = String(v); },
    () => store.save());

  bindRange($('#maxq-range'),
    () => store.settings.filters.maxQueue,
    (v) => { setPath('filters.maxQueue', v, { save: false }); $('#maxq-val').textContent = String(v); },
    () => store.save());

  $('#blocked-input')?.addEventListener('change', (e) => {
    const words = e.target.value.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
    setPath('filters.blockedWords', words);
    toast(`${words.length} palabra(s) bloqueada(s).`, 'ok');
  });

  /* --- Rangos y sonidos personalizados --- */
  bindGiftRanges();
  bindSoundModal();

  /* --- Reglas de alerta --- */
  $$('.rule').forEach((rule) => {
    const kind = rule.dataset.kind;
    const sw = rule.querySelector('.switch');
    sw?.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = !store.settings.alerts[kind].enabled;
      setPath(`alerts.${kind}.enabled`, next);
      rule.dataset.enabled = String(next);
      sw.setAttribute('aria-checked', String(next));
      unlockAudio();
    });

    rule.querySelector('.rule-head')?.addEventListener('click', (e) => {
      if (e.target.closest('.switch')) return;
      rule.classList.toggle('is-open');
    });
  });

  ['gift', 'share', 'follow'].forEach((kind) => {
    $(`#tpl-${kind}`)?.addEventListener('input', (e) => {
      setPath(`alerts.${kind}.template`, e.target.value, { save: false });
    });
    $(`#tpl-${kind}`)?.addEventListener('change', () => store.save());

    $(`#sound-${kind}`)?.addEventListener('change', (e) => {
      setPath(`alerts.${kind}.sound`, e.target.value);
      unlockAudio();
      playSound(e.target.value);
    });

    $(`[data-preview-sound="${kind}"]`)?.addEventListener('click', () => {
      unlockAudio();
      const sel = $(`#sound-${kind}`);
      const sound = sel ? sel.value : kind;
      playSound(sound);
      toast(SOUNDS[sound]?.label || 'Sonido', 'info', 1600);
    });

    $(`[data-test-alert="${kind}"]`)?.addEventListener('click', () => {
      const user = { gift: 'María_Streamer', share: 'Pedro_99', follow: 'Luis_Gamer' }[kind];
      addAlert(kind, { user, giftName: 'Rosa', count: 3, coins: 3 });
    });
  });

  $('#coins-gift')?.addEventListener('change', (e) => {
    setPath('alerts.gift.minCoins', Math.max(0, Number(e.target.value) || 0));
  });

  // Chips de variables → insertan en la plantilla
  $$('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const targetId = chip.parentElement.dataset.for;
      const input = document.getElementById(targetId);
      if (!input) return;
      const v = chip.dataset.var;
      const kind = targetId.replace('tpl-', '');
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, start) + v + input.value.slice(end);
      input.focus();
      input.setSelectionRange(start + v.length, start + v.length);
      setPath(`alerts.${kind}.template`, input.value);
    });
  });

  bindRange($('#alert-vol'),
    () => store.settings.alerts.volume,
    (v) => {
      setPath('alerts.volume', v / 100, { save: false });
      $('#alert-vol-val').textContent = `${Math.round(v)}%`;
      unlockAudio();
      playSound('chime');
    },
    () => store.save());

  bindSwitch($('#onscreen-toggle'), () => store.settings.alerts.onScreen, (n) => setPath('alerts.onScreen', n));
  bindSwitch($('#cooldown-toggle'), () => store.settings.alerts.cooldown, (n) => setPath('alerts.cooldown', n));

  $('#btn-test-all')?.addEventListener('click', () => {
    unlockAudio();
    ['gift', 'share', 'follow'].forEach((k, i) => {
      setTimeout(() => {
        addAlert(k, { user: 'HexStream', giftName: 'Rosa', count: 1, coins: 1 });
      }, i * 1500);
    });
  });

  /* --- Cola --- */
  $$('.filter-tabs button').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      $$('.filter-tabs button').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderQueue(true);
    });
  });

  $('#btn-pause')?.addEventListener('click', togglePause);
  $('#fab-pause')?.addEventListener('click', togglePause);
  $('#btn-skip')?.addEventListener('click', () => { skipCurrent(); toast('Mensaje saltado.', 'info', 1800); });
  $('#fab-skip')?.addEventListener('click', () => { skipCurrent(); toast('Mensaje saltado.', 'info', 1800); });
  $('#fab-scroll')?.addEventListener('click', () => goto('queue'));

  $('#queue-list')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      removeItem(del.dataset.del);
      renderQueue(true);
      return;
    }
    const item = e.target.closest('.q-item');
    if (item && item.dataset.id) {
      const it = getItems().find((x) => x.id === item.dataset.id);
      if (it && (it.status === 'skipped' || it.status === 'muted' || it.status === 'read')) {
        rerun(it.id);
        if (it.kind !== 'comment') toast('Repitiendo aviso.', 'info', 1500);
      }
    }
  });

  $('#btn-clear-read')?.addEventListener('click', () => { clearRead(); renderQueue(true); toast('Leídos eliminados.', 'ok'); });
  $('#btn-clear-all')?.addEventListener('click', () => { clearAll(); renderQueue(true); toast('Cola vaciada.', 'ok'); });

  /* --- Ajustes --- */
  $('#btn-settings')?.addEventListener('click', () => {
    checkPermissions();
    openModal('modal-settings');
  });

  /* --- Acciones de Permisos de la App --- */
  $('#btn-request-background')?.addEventListener('click', async () => {
    if (window.Capacitor?.isNativePlatform?.()) {
      toast('Servicio nativo en segundo plano activo y optimizado.', 'ok');
    } else if ('wakeLock' in navigator) {
      await requestWakeLock();
      toast('Sesión activa mantenida con WakeLock.', 'ok');
    } else {
      toast('WakeLock no compatible en este navegador. Mantén la pantalla visible.', 'info');
    }
    checkPermissions();
  });

  $('#btn-request-audio')?.addEventListener('click', () => {
    unlockAudio();
    toast('Acceso y reproducción de audio comprobados con éxito.', 'ok');
    checkPermissions();
  });

  $('#btn-request-notifications')?.addEventListener('click', async () => {
    if (!('Notification' in window)) {
      toast('Las notificaciones no están disponibles en este navegador.', 'info');
      return;
    }
    try {
      const res = await Notification.requestPermission();
      if (res === 'granted') {
        toast('Permiso de notificaciones concedido.', 'ok');
      } else {
        toast('Permiso de notificaciones denegado.', 'warn');
      }
    } catch (err) {
      toast('No se pudo solicitar el permiso de notificaciones.', 'warn');
    }
    checkPermissions();
  });

  $('#btn-test-vibrate')?.addEventListener('click', () => {
    if ('vibrate' in navigator) {
      navigator.vibrate([100, 60, 100]);
      toast('Vibración háptica de prueba ejecutada.', 'ok');
    } else {
      toast('Vibración no soportada en este dispositivo o navegador.', 'info');
    }
  });

  $('#btn-check-network')?.addEventListener('click', async () => {
    if (!navigator.onLine) {
      toast('El dispositivo se encuentra sin conexión a internet.', 'warn');
      checkPermissions();
      return;
    }
    try {
      await fetch('/health', { method: 'HEAD', cache: 'no-store' });
      toast('Conexión a internet verificada con éxito.', 'ok');
    } catch (e) {
      toast('Conexión activa pero con latencia.', 'info');
    }
    checkPermissions();
  });
  $$('[data-close-modal]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.closest('.modal')));
  });
  $$('.modal').forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $$('.modal:not([hidden])').forEach((m) => closeModal(m));
  });

  const onWakeChange = async (n) => {
    setPath('ui.wakeLock', n);
    syncSwitches();
    if (n) await requestWakeLock();
    else await releaseWakeLock();
  };
  bindSwitch($('#wake-toggle'), () => store.settings.ui.wakeLock, onWakeChange);
  bindSwitch($('#panel-wake-toggle'), () => store.settings.ui.wakeLock, onWakeChange);

  const onEcoChange = (n) => {
    setPath('ui.eco', n);
    syncSwitches();
    toast(n ? 'Modo ahorro activado.' : 'Modo ahorro desactivado.', 'ok');
  };
  bindSwitch($('#eco-toggle'), () => store.settings.ui.eco, onEcoChange);
  bindSwitch($('#panel-eco-toggle'), () => store.settings.ui.eco, onEcoChange);

  const onHapticChange = (n) => {
    setPath('alerts.haptics', n);
    syncSwitches();
    toast(n ? 'Vibración en avisos activada.' : 'Vibración desactivada.', 'ok');
  };
  bindSwitch($('#haptic-toggle'), () => store.settings.alerts.haptics, onHapticChange);
  bindSwitch($('#panel-haptic-toggle'), () => store.settings.alerts.haptics, onHapticChange);
  bindSwitch($('#demo-alerts-toggle'), () => store.settings.demo.alerts, (n) => setPath('demo.alerts', n));

  $('#demo-speed')?.addEventListener('change', (e) => {
    setPath('demo.speed', e.target.value);
    if (store.runtime.conn === 'demo') {
      connectDemo(store.runtime.room);
      toast('Ritmo de la demo actualizado.', 'info');
    }
  });

  $('#btn-demo-start')?.addEventListener('click', () => {
    closeModal('modal-settings');
    setPath('source', 'demo');
    $$('#source-switch button').forEach((b) => b.classList.toggle('is-active', b.dataset.source === 'demo'));
    unlockAudio();
    connectDemo('demo_hex');
    goto('panel');
    toast('Sesión de prueba iniciada.', 'ok');
  });

  $('#bridge-input')?.addEventListener('input', (e) => {
    if (e.target.dataset.suggested) delete e.target.dataset.suggested;
  });

  $('#bridge-input')?.addEventListener('change', (e) => {
    delete e.target.dataset.suggested;
    setPath('bridgeUrl', e.target.value.trim());
  });

    // Sincronizar puente en panel colapsable avanzado
  const panelBridgeInput = $('#panel-bridge-input');
  if (panelBridgeInput) {
    panelBridgeInput.value = store.settings.bridgeUrl || 'wss://hexstream.onrender.com';
    panelBridgeInput.addEventListener('change', (e) => {
      const val = e.target.value.trim();
      setPath('bridgeUrl', val);
      const modalBridgeInput = $('#bridge-input');
      if (modalBridgeInput) modalBridgeInput.value = val;
      toast('Dirección del puente actualizada.', 'ok');
    });
  }

  $('#btn-panel-bridge-test')?.addEventListener('click', async () => {
    const url = $('#panel-bridge-input')?.value.trim() || store.settings.bridgeUrl;
    setPath('bridgeUrl', url);
    const modalBridgeInput = $('#bridge-input');
    if (modalBridgeInput) modalBridgeInput.value = url;
    const status = $('#panel-bridge-status');
    const modalStatus = $('#bridge-status');
    if (status) status.textContent = 'Probando…';
    if (modalStatus) modalStatus.textContent = 'Probando…';
    const ok = await testBridge(url);
    const msg = ok ? `Conectado${ok.room ? ` · @${ok.room}` : ''}` : 'Sin respuesta';
    if (status) status.textContent = msg;
    if (modalStatus) modalStatus.textContent = msg;
    const checkBridge = $('#check-bridge');
    if (checkBridge) checkBridge.textContent = ok ? 'Conectado' : 'Sin respuesta';
    toast(ok ? 'Puente disponible.' : 'No se pudo contactar con el puente.', ok ? 'ok' : 'warn');
  });

  $('#btn-bridge-test')?.addEventListener('click', async () => {
    const url = $('#bridge-input')?.value.trim() || store.settings.bridgeUrl;
    setPath('bridgeUrl', url);
    const status = $('#bridge-status');
    if (status) status.textContent = 'Probando…';
    const ok = await testBridge(url);
    if (status) status.textContent = ok ? `Conectado${ok.room ? ` · @${ok.room}` : ''}` : 'Sin respuesta';
    const checkBridge = $('#check-bridge');
    if (checkBridge) checkBridge.textContent = ok ? 'Conectado' : 'Sin respuesta';
    toast(ok ? 'Puente disponible.' : 'No se pudo contactar con el puente.', ok ? 'ok' : 'warn');
  });

  $('#btn-floating')?.addEventListener('click', () => openModal('modal-help'));

  $('#btn-install')?.addEventListener('click', async () => {
    if (window.__hexInstallPrompt) {
      window.__hexInstallPrompt.prompt();
      const choice = await window.__hexInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') toast('Instalando HexStream…', 'ok');
      window.__hexInstallPrompt = null;
      return;
    }
    if (window.matchMedia('(display-mode: standalone)').matches) {
      toast('Ya estás usando HexStream como aplicación.', 'ok');
      return;
    }
    toast('Abre el menú ⋮ de Chrome y elige «Instalar aplicación».', 'info', 5200);
  });

  $('#btn-reset')?.addEventListener('click', () => {
    store.reset();
    disconnect();
    tts.stop();
    clearAll();
    syncAll();
    renderQueue(true);
    toast('Ajustes restablecidos.', 'ok');
  });

  /* --- Reacciones del store --- */
  store.on('conn', () => { updateConnUI();
  checkPermissions(); syncPauseUI(); });
  store.on('profile', () => updateConnUI());
  store.on('queue:change', () => { renderQueue(); });
  store.on('stats', () => updateMetrics());
  store.on('viewers', () => updateMetrics());
  store.on('paused', () => syncPauseUI());
  store.on('voices', () => syncVoiceUI());
  store.on('alert', ({ kind, display }) => showAlertCard(kind, display));
  store.on('filtered', ({ item, reason }) => {
    if (reason === 'enlace' || reason === 'palabra bloqueada') {
      /* silencioso para no saturar */
    }
  });
  store.on('conn:error', ({ message }) => {
    if (message) toast(message, 'warn', 5200);
  });
  store.on('bridge', (b) => {
    const isCloud = !b.url || b.url.includes('onrender.com');
    const modeEl = $('#panel-bridge-mode');
    if (modeEl) modeEl.textContent = isCloud ? 'Nube automática' : 'Puente local';

    const ev = $('#bridge-events');
    const pev = $('#panel-bridge-events');
    if (ev) ev.textContent = String(b.events);
    if (pev) pev.textContent = String(b.events);

    const ping = $('#bridge-ping');
    const pping = $('#panel-bridge-ping');
    if (ping && b.ping) ping.textContent = `${Math.max(0, Math.round((Date.now() - b.ping) / 1000))} s`;
    if (pping && b.ping) pping.textContent = `${Math.max(0, Math.round((Date.now() - b.ping) / 1000))} s`;

    const statusText = b.state === 'open' ? 'Conectado' : b.state === 'connecting' ? 'Conectando…' : b.state === 'error' ? 'Error' : 'Desconectado';
    const status = $('#bridge-status');
    const pstatus = $('#panel-bridge-status');
    if (status) status.textContent = statusText;
    if (pstatus) pstatus.textContent = statusText;
  });
  store.on('system', (txt) => { if (txt) toast(txt, 'info'); });

  /* --- Visibilidad: re-adquirir wake lock y pausar pintado --- */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && store.settings.ui.wakeLock && !wakeLock) requestWakeLock();
  });

  /* --- PWA --- */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__hexInstallPrompt = e;
    const hint = $('#install-hint');
    if (hint) hint.textContent = 'Pulsa «Instalar HexStream en Android» para añadirlo a tu pantalla de inicio.';
  });

  window.addEventListener('appinstalled', () => {
    toast('HexStream instalado.', 'ok');
  });
}

function togglePause() {
  const next = !store.runtime.paused;
  setPaused(next);
  unlockAudio();
  toast(next ? 'Voz en pausa. Las alertas siguen sonando.' : 'Voz reanudada.', next ? 'warn' : 'ok', 2400);
}

/* ============================================================
   Prueba del puente
   ============================================================ */

export async function testBridge(baseUrl) {
  if (!baseUrl) return false;
  try {
    const url = new URL(baseUrl);
    const httpUrl = new URL(url.toString());
    httpUrl.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
    httpUrl.pathname = '/health';
    httpUrl.search = '';
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(httpUrl.toString(), { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return { room: data.lastRoom || null, ok: true };
  } catch (e) {
    // Si el health no existe, probamos WebSocket directo
    return new Promise((resolve) => {
      let settled = false;
      let ws;
      try {
        ws = new WebSocket(baseUrl.replace(/\/$/, '') + '?room=__probe__');
      } catch (err) {
        resolve(false);
        return;
      }
      const done = (val) => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch (err) { /* noop */ }
        resolve(val);
      };
      ws.addEventListener('open', () => done({ room: null, ok: true }));
      ws.addEventListener('error', () => done(false));
      setTimeout(() => done(false), 4000);
    });
  }
}

/* ============================================================
   Sincronización global
   ============================================================ */

export function syncAll() {
  $$('#source-switch button').forEach((b) => b.classList.toggle('is-active', b.dataset.source === store.settings.source));
  const roomInput = $('#room-input');
  if (roomInput && document.activeElement !== roomInput) {
    roomInput.value = store.settings.room || '';
    const clean = normalizeRoom(roomInput.value);
    const badge = $('#detected-user-badge');
    const badgeName = $('#detected-user-name');
    const hintText = $('#connect-hint-text');
    if (clean) {
      if (badge) badge.hidden = false;
      if (badgeName) badgeName.textContent = `@${clean}`;
      if (hintText) hintText.innerHTML = `Listo para conectar a <b style="color:#4ade80">@${clean}</b>`;
    }
  }
  const panelBridgeInput = $('#panel-bridge-input');
  if (panelBridgeInput) {
    panelBridgeInput.value = store.settings.bridgeUrl || 'wss://hexstream.onrender.com';
  }
  syncSwitches();
  syncVoiceUI();
  renderGiftRanges();
  syncAlertSoundsLabels();
  syncPauseUI();
  updateConnUI();
  updateMetrics();
  renderQueue(true);
  const checkBridge = $('#check-bridge');
  if (checkBridge) {
    const bUrl = store.settings.bridgeUrl || '';
    checkBridge.textContent = bUrl && !bUrl.includes('onrender.com') ? 'Puente local' : 'Nube automática';
  }

  const bridgeInput = $('#bridge-input');
  if (bridgeInput && !store.settings.bridgeUrl) {
    bridgeInput.value = 'wss://hexstream.onrender.com';
  }
}

export function startUptimeTicker() {
  clearInterval(uptimeTimer);
  uptimeTimer = setInterval(() => {
    if (store.runtime.startedAt) {
      const el = $('#metric-uptime');
      if (el) el.textContent = formatUptime(Date.now() - store.runtime.startedAt);
      const ping = $('#bridge-ping');
      if (ping && store.runtime.bridge.ping) {
        ping.textContent = `${Math.max(0, Math.round((Date.now() - store.runtime.bridge.ping) / 1000))} s`;
      }
    }
    if (currentView === 'queue' || currentView === 'panel') {
      const key = getItems().map((i) => i.id + i.status).join('');
      if (key === lastRenderKey || key === '') { /* nada */ }
      else renderQueue();
    }
  }, 1000);
}

export { $, $$ };


export function syncAlertSoundsLabels() {
  ["gift", "share", "follow"].forEach((k) => {
    const s = store.settings.alerts[k]?.sound || k;
    const label = $(`#label-sound-${k}`);
    if (label) label.textContent = getSoundName(s);
    const hidden = $(`#sound-${k}`);
    if (hidden) hidden.value = s;
  });
}


function bindSoundModal() {
  document.addEventListener("click", (e) => {
    const openBtn = e.target.closest("[data-open-sound-picker]");
    if (openBtn) {
      const target = openBtn.dataset.openSoundPicker || "gift";
      openSoundModal(target, "myinstants");
      return;
    }

    const rangeBtn = e.target.closest("[data-open-range-sound]");
    if (rangeBtn) {
      const target = rangeBtn.dataset.openRangeSound;
      openSoundModal(target, "myinstants");
      return;
    }

    const playBtn = e.target.closest("[data-sound-play-url]");
    if (playBtn) {
      e.stopPropagation();
      const url = playBtn.dataset.soundPlayUrl;
      const fallbackId = playBtn.dataset.soundFallbackId;
      toggleSoundPreview(playBtn, url, fallbackId);
      return;
    }

    const useBtn = e.target.closest("[data-use-sound]");
    if (useBtn) {
      e.stopPropagation();
      const id = useBtn.dataset.useSound;
      const name = useBtn.dataset.soundName || id;
      const url = useBtn.dataset.soundUrl || "";
      applySoundChoice(id, name, url);
      return;
    }

    const tabBtn = e.target.closest("[data-sound-tab]");
    if (tabBtn) {
      switchSoundModalTab(tabBtn.dataset.soundTab);
      return;
    }

    const tagChip = e.target.closest("[data-tag-query]");
    if (tagChip) {
      $$(".sound-tag-chip").forEach((c) => c.classList.toggle("is-active", c === tagChip));
      const q = tagChip.dataset.tagQuery || "";
      const input = $("#myinstants-search-input");
      if (input) input.value = q;
      const clearBtn = $("#myinstants-search-clear");
      if (clearBtn) clearBtn.hidden = !q;
      loadMyInstantsTab(q);
      return;
    }
  });

  const searchInput = $("#myinstants-search-input");
  const searchClear = $("#myinstants-search-clear");

  searchInput?.addEventListener("input", (e) => {
    const val = e.target.value.trim();
    if (searchClear) searchClear.hidden = !val;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      loadMyInstantsTab(val);
    }, 280);
  });

  searchClear?.addEventListener("click", () => {
    if (searchInput) {
      searchInput.value = "";
      searchInput.focus();
    }
    searchClear.hidden = true;
    $$(".sound-tag-chip").forEach((c, i) => c.classList.toggle("is-active", i === 0));
    loadMyInstantsTab("");
  });

  // Modal de Términos y Privacidad
  $('#btn-open-legal')?.addEventListener('click', () => openModal('modal-legal'));

  // Detección de aplicación nativa Android (APK)
  const isNative = window.Capacitor?.isNativePlatform?.() || !!window.Capacitor?.Plugins?.HexstreamLive;
  if (isNative) {
    const badge = $('#native-app-badge');
    if (badge) badge.style.display = 'flex';
    const installCard = $('#install-card-content');
    if (installCard) installCard.style.display = 'none';
  }

  // Escuchar botón Desconectar desde la barra de notificaciones
  if (window.Capacitor?.Plugins?.HexstreamLive) {
    window.Capacitor.Plugins.HexstreamLive.addListener('liveDisconnectRequested', () => {
      disconnect();
      toast('Live desconectado desde la barra de notificaciones.', 'info');
    });
    try {
      window.Capacitor.Plugins.HexstreamLive.checkPermissions?.().then((res) => {
        if (res?.notifications !== 'granted') {
          window.Capacitor.Plugins.HexstreamLive.requestPermissions?.();
        }
      });
    } catch (e) {}
  }

  $("#btn-save-uploaded-sound")?.addEventListener("click", () => {
    const fileInput = $("#upload-sound-file");
    const nameInput = $("#upload-sound-name");
    const file = fileInput?.files?.[0];
    if (!file) {
      toast("Por favor selecciona un archivo de audio.", "warn");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast("El archivo debe pesar menos de 5 MB.", "warn");
      return;
    }
    const name = nameInput?.value.trim() || file.name.replace(/\.[^.]+$/, "");
    const reader = new FileReader();
    reader.onload = () => {
      const soundId = `custom-${Date.now()}`;
      if (!store.settings.sounds.custom) store.settings.sounds.custom = [];
      store.settings.sounds.custom.push({ id: soundId, name, dataUrl: reader.result });
      store.settings.sounds.custom = store.settings.sounds.custom.slice(-25);
      store.save();
      fileInput.value = "";
      if (nameInput) nameInput.value = "";
      applySoundChoice(soundId, name, reader.result);
      toast(`Sonido «${name}» guardado.`, "ok");
    };
    reader.readAsDataURL(file);
  });
}
