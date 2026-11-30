
let statusWatchdogTimer = null;
function startStatusWatchdog(room) {
  stopStatusWatchdog();
  if (!room) return;
  statusWatchdogTimer = setInterval(async () => {
    if (connector.manualClose || store.runtime.conn !== 'waiting') {
      stopStatusWatchdog();
      return;
    }
    try {
      const bUrl = store.settings.bridgeUrl || 'wss://hexstream.onrender.com';
      const httpBase = bUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
      const url = `${httpBase}/status?room=${encodeURIComponent(room)}`;
      const resp = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.live) {
          stopStatusWatchdog();
          connectBridge(bUrl, room);
        }
      }
    } catch (e) {
      // silencioso
    }
  }, 10000);
}

function stopStatusWatchdog() {
  if (statusWatchdogTimer) {
    clearInterval(statusWatchdogTimer);
    statusWatchdogTimer = null;
  }
}


function startNativeLive(room) {
  try {
    if (window.Capacitor?.Plugins?.HexstreamLive) {
      window.Capacitor.Plugins.HexstreamLive.startLiveService({ username: room });
    }
  } catch (e) {}
}

function stopNativeLive() {
  try {
    if (window.Capacitor?.Plugins?.HexstreamLive) {
      window.Capacitor.Plugins.HexstreamLive.stopLiveService();
    }
  } catch (e) {}
}

/* ============================================================
   HexStream · connector.js
   Fuentes de eventos:
     · bridge  → WebSocket al puente Node (TikTok-Live-Connector)
     · demo    → generador local para probar sin Live
   El conector NO inicia sesión: solo recibe eventos públicos.
   ============================================================ */

import { store, normalizeRoom, getBridgeBaseUrl } from './store.js';
import { addComment, addAlert, resetQueueOnDisconnect } from './queue.js';

/* ============================================================
   Demo
   ============================================================ */

const DEMO_USERS = [
  'maria_streamer', 'pedro_99', 'luis_gamer', 'sofy_neon', 'el_tiketudo',
  'dani_gg', 'vale_ok', 'wilo_black', 'ana_vibes', 'juanpro_23',
  'cami_star', 'memo_tv', 'karla_fit', 'diego.exe', 'nicole_ar',
];

const DEMO_COMMENTS = [
  'Hola desde Monterrey, saludos',
  'Qué buen stream hoy',
  'Se escucha súper bien la voz',
  '¿De qué país eres?',
  'Jajaja me encantó eso',
  'Primera vez en tu live',
  'Sube el volumen un poquito',
  'Enseña el setup porfa',
  'Voy a compartir el live',
  '🔥🔥🔥🔥',
  'Sígueme y te sigo',
  'Buena música la de ahora',
  '¿Qué juego es el de atrás?',
  'Saludos a todos los del chat',
  'Ya te di like en los tres videos',
  'Este panel está increíble',
  '¿Cómo se llama la app?',
  'Modo nocturno se ve muy bien',
  'gg wp',
  'jajajajajajajajaja',
  'Te mando un regalo ahora',
  'Estoy desde el trabajo viendo jaja',
  '¿Cuántas horas llevas en vivo?',
  'La mejor comunidad de TikTok',
  'Saludos desde Bogotá',
  '¿Haces stream mañana?',
  'Muy buena la explicación',
  'Apoyo con un regalito',
  'Se ve pro ese hexágono',
  'Primera vez que uso esto',
];

const DEMO_GIFTS = [
  { name: 'Rosa', coins: 1 },
  { name: 'TikTok', coins: 1 },
  { name: 'Helado', coins: 5 },
  { name: 'Corazón', coins: 10 },
  { name: 'Rosa GG', coins: 20 },
  { name: 'Galaxia', coins: 1000 },
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/* ============================================================
   Estado del conector
   ============================================================ */

export const connector = {
  mode: null, // 'demo' | 'bridge'
  room: '',
  socket: null,
  demoTimers: [],
  retry: 0,
  retryTimer: 0,
  pingTimer: 0,
  lastPing: 0,
  startedAt: 0,
  manualClose: false,
  bridgeEvents: 0,

  isConnected() {
    return store.runtime.conn === 'live' || store.runtime.conn === 'demo';
  },
};

function setConn(state, label) {
  store.runtime.conn = state;
  store.runtime.connLabel = label;
  if (state === 'waiting') {
    startStatusWatchdog(connector.room);
  } else if (state === 'live' || state === 'idle' || state === 'error') {
    stopStatusWatchdog();
  }
  store.emit('conn', { state, label });
}

export function setRoom(room) {
  connector.room = normalizeRoom(room);
  store.runtime.room = connector.room;
  store.emit('room', connector.room);
  return connector.room;
}

/* ============================================================
   Eventos entrantes normalizados
   ============================================================ */

export function ingest(event) {
  if (!event || !event.type) return;
  switch (event.type) {
    case 'chat':
    case 'comment':
      addComment({
        user: event.user || event.nickname || 'anónimo',
        text: event.comment || event.text || '',
        avatarUrl: event.avatarUrl || null,
        extra: {
          isFollower: event.isFollower === true,
          followRole: event.followRole,
          isSubscriber: event.isSubscriber === true || event.isSubscriber === 1,
          isModerator: event.isModerator === true || event.isModerator === 1,
        },
      });
      break;
    case 'gift':
      addAlert('gift', {
        user: event.user || 'alguien',
        giftName: event.giftName || 'un regalo',
        count: event.repeatCount || event.count || 1,
        repeatCount: event.repeatCount || event.count || 1,
        coins: event.diamondCount || event.coins || 0,
        diamondCount: event.diamondCount || 0,
        isCombo: event.isCombo,
        repeatEnd: event.repeatEnd,
        avatarUrl: event.avatarUrl || null,
      });
      break;
    case 'share':
      addAlert('share', { user: event.user || 'alguien', avatarUrl: event.avatarUrl || null });
      break;
    case 'follow':
      addAlert('follow', { user: event.user || 'alguien', avatarUrl: event.avatarUrl || null });
      break;
    case 'viewers':
      store.runtime.viewers = Number(event.count) || 0;
      store.emit('viewers', store.runtime.viewers);
      break;
    case 'system':
      store.emit('system', event.text || '');
      break;
    default:
      break;
  }
}

/* ============================================================
   Puente WebSocket
   ============================================================ */

let waitingTimer = 0;

function scheduleWaitingRetry() {
  clearTimeout(waitingTimer);
  if (connector.manualClose) return;
  waitingTimer = setTimeout(() => {
    if (!connector.manualClose && (store.runtime.conn === 'waiting' || store.runtime.conn === 'connecting') && connector.room) {
      const bUrl = store.settings.bridgeUrl || 'wss://hexstream.onrender.com';
      connectBridge(bUrl, connector.room);
    }
  }, 6000);
}

function bridgeUrl(base, room) {
  let cleanBase = String(base || '').trim();
  if (!cleanBase || cleanBase.includes('localhost') || cleanBase.includes('127.0.0.1')) {
    cleanBase = 'wss://hexstream.onrender.com';
  }

  // Soporte directo para endpoints SSE (Server-Sent Events)
  if (cleanBase.includes('/events') || cleanBase.includes('/sse')) {
    if (cleanBase.startsWith('ws://')) cleanBase = cleanBase.replace(/^ws:\/\//i, 'http://');
    else if (cleanBase.startsWith('wss://')) cleanBase = cleanBase.replace(/^wss:\/\//i, 'https://');
    else if (!cleanBase.startsWith('http://') && !cleanBase.startsWith('https://')) {
      cleanBase = `https://${cleanBase.replace(/^\/+/, '')}`;
    }
    const url = new URL(cleanBase);
    url.searchParams.set('room', room);
    url.searchParams.set('uniqueId', room);
    return url.toString();
  }

  // Por defecto, protocolo WebSocket wss:// o ws://
  if (cleanBase.startsWith('https://')) cleanBase = cleanBase.replace(/^https:\/\//i, 'wss://');
  else if (cleanBase.startsWith('http://')) cleanBase = cleanBase.replace(/^http:\/\//i, 'ws://');
  if (!cleanBase.startsWith('ws://') && !cleanBase.startsWith('wss://')) {
    cleanBase = `wss://${cleanBase.replace(/^\/+/, '')}`;
  }
  const url = new URL(cleanBase);
  if (!url.pathname || url.pathname === '/') {
    url.pathname = '/ws';
  }
  url.searchParams.set('room', room);
  url.searchParams.set('uniqueId', room);
  return url.toString();
}

export function handleBridgeMessage(data) {
  if (!data || !data.type) return;

  if (connector.wakeNoticeTimer) {
    clearTimeout(connector.wakeNoticeTimer);
    connector.wakeNoticeTimer = null;
  }

  connector.bridgeEvents += 1;
  store.runtime.bridge.events = connector.bridgeEvents;
  store.runtime.bridge.ping = Date.now();
  store.emit('bridge', store.runtime.bridge);

  if (data.type === 'status') {
    if (data.status === 'connecting') {
      setConn('connecting', data.message || 'Buscando sala del Live en TikTok…');
    } else if (data.status === 'waiting') {
      setConn('waiting', data.message || 'Esperando que inicies Live en TikTok…');
    } else if (data.status === 'live') {
      setConn('live', `@${connector.room}`);
      startNativeLive(connector.room);
    }
    return;
  }
  if (data.type === 'profile') {
    store.runtime.profile = data.profile || null;
    store.emit('profile', store.runtime.profile);
    return;
  }
  if (data.type === 'waiting') {
    setConn('waiting', data.message || 'Esperando que inicies Live en TikTok…');
    return;
  }
  if (data.type === 'connected') {
    if (data.viewers !== undefined) ingest({ type: 'viewers', count: data.viewers });
    if (data.title) store.emit('stream:title', data.title);
    if (data.roomId) store.runtime.roomId = data.roomId;
    setConn('live', `@${connector.room}`);
    startNativeLive(connector.room);
    return;
  }
  if (data.type === 'hello') {
    if (data.viewers !== undefined) ingest({ type: 'viewers', count: data.viewers });
    if (data.title) store.emit('stream:title', data.title);
    if (data.isLive) {
      setConn('live', `@${connector.room}`);
      startNativeLive(connector.room);
    }
    return;
  }
  if (data.type === 'pong' || data.type === 'ping') return;
  if (data.type === 'streamEnd' || data.type === 'closed') {
    setConn('waiting', data.message || 'El Live ha finalizado. Esperando que inicies Live en TikTok…');
    return;
  }
  if (data.type === 'disconnected') {
    setConn('waiting', data.message || 'Live desconectado. Esperando que inicies Live en TikTok…');
    return;
  }
  if (data.type === 'error') {
    const msg = String(data.message || '');
    const isNotLive = /no está en directo|not.*live|offline|no se encontró|room.*not|no conectado|isn't online|is not online|failed to retrieve room id|empty room/i.test(msg);
    if (isNotLive) {
      setConn('waiting', 'Esperando que inicies Live en TikTok…');
      return;
    }
    setConn('error', msg || 'Error de conexión');
    store.emit('conn:error', { message: msg || 'El servidor informó un error.' });
    return;
  }
  ingest(data);
}

export function connectBridge(baseUrl, room) {
  disconnect({ silent: true });
  connector.mode = 'bridge';
  connector.manualClose = false;
  setRoom(room);

  if (!baseUrl) {
    setConn('error', 'Falta la URL del servidor en Render');
    store.emit('conn:error', { message: 'Configura la dirección del servidor en Ajustes o VITE_TIKTOK_BRIDGE_URL.' });
    return;
  }

  let url;
  try {
    url = bridgeUrl(baseUrl, connector.room);
  } catch (e) {
    setConn('error', 'URL inválida');
    store.emit('conn:error', { message: 'La dirección del servidor no es válida. Usa wss:// o https://' });
    return;
  }

  setConn('connecting', 'Conectando con el servidor en Render…');
  store.runtime.bridge.state = 'connecting';
  store.emit('bridge', store.runtime.bridge);

  // Aviso informativo si Render está despertando del estado inactivo
  clearTimeout(connector.wakeNoticeTimer);
  connector.wakeNoticeTimer = setTimeout(() => {
    if (store.runtime.conn === 'connecting') {
      setConn('connecting', 'Conectando… (el servidor en Render puede estar despertando)');
    }
  }, 4500);

  // Conexión por Server-Sent Events (SSE) si la URL apunta a HTTP/HTTPS
  if (url.startsWith('http://') || url.startsWith('https://')) {
    try {
      const es = new EventSource(url);
      connector.eventSource = es;

      es.onopen = () => {
        if (connector.wakeNoticeTimer) {
          clearTimeout(connector.wakeNoticeTimer);
          connector.wakeNoticeTimer = null;
        }
        connector.retry = 0;
        connector.startedAt = Date.now();
        store.runtime.startedAt = connector.startedAt;
        store.runtime.bridge.state = 'open';
        store.runtime.bridge.ping = Date.now();
        store.emit('bridge', store.runtime.bridge);
        setConn('connecting', 'Buscando sala del Live en TikTok…');
      };

      es.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data);
          handleBridgeMessage(data);
        } catch (e) {}
      };

      es.onerror = () => {
        if (connector.manualClose) return;
        store.runtime.bridge.state = 'error';
        store.emit('bridge', store.runtime.bridge);
        if (store.runtime.conn === 'connecting') {
          setConn('connecting', 'Conectando… (esperando que el servidor en Render despierte)');
        }
      };
      return;
    } catch (e) {
      setConn('error', 'Error al conectar vía SSE');
      return;
    }
  }

  // Conexión predeterminada vía WebSocket (wss://)
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (e) {
    setConn('error', 'Error de WebSocket');
    store.emit('conn:error', { message: 'No se pudo abrir el WebSocket con el servidor.' });
    return;
  }

  connector.socket = socket;

  const openTimeout = setTimeout(() => {
    if (socket.readyState !== 1) {
      try { socket.close(); } catch (e) { /* noop */ }
    }
  }, 35000);

  socket.addEventListener('open', () => {
    clearTimeout(openTimeout);
    if (connector.wakeNoticeTimer) {
      clearTimeout(connector.wakeNoticeTimer);
      connector.wakeNoticeTimer = null;
    }
    connector.retry = 0;
    connector.startedAt = Date.now();
    store.runtime.startedAt = connector.startedAt;
    store.runtime.bridge.state = 'open';
    store.runtime.bridge.ping = Date.now();
    store.emit('bridge', store.runtime.bridge);
    setConn('connecting', 'Buscando sala del Live en TikTok…');
    startHeartbeat();
    try {
      socket.send(JSON.stringify({ type: 'connect', room: connector.room, uniqueId: connector.room }));
    } catch (e) {}
  });

  socket.addEventListener('message', (msg) => {
    let data;
    try {
      data = JSON.parse(msg.data);
    } catch (e) {
      return;
    }
    handleBridgeMessage(data);
  });

  socket.addEventListener('close', () => {
    clearTimeout(openTimeout);
    stopHeartbeat();
    connector.socket = null;
    store.runtime.bridge.state = 'closed';
    store.emit('bridge', store.runtime.bridge);
    if (connector.manualClose) {
      setConn('idle', 'Sin conexión');
      return;
    }
    setConn('connecting', 'Reconectando con el servidor en Render…');
    clearTimeout(connector.retryTimer);
    connector.retry = Math.min(connector.retry + 1, 5);
    const retryDelay = Math.min(30000, 3000 * (2 ** Math.max(0, connector.retry - 1)));
    connector.retryTimer = setTimeout(() => {
      if (!connector.manualClose && connector.room) {
        const bUrl = getBridgeBaseUrl();
        connectBridge(bUrl, connector.room);
      }
    }, retryDelay);
  });

  socket.addEventListener('error', () => {
    store.runtime.bridge.state = 'error';
    store.emit('bridge', store.runtime.bridge);
  });
}

function startHeartbeat() {
  stopHeartbeat();
  connector.pingTimer = setInterval(() => {
    const s = connector.socket;
    if (s && s.readyState === 1) {
      try { s.send(JSON.stringify({ type: 'ping', t: Date.now() })); } catch (e) { /* noop */ }
    }
  }, 20000);
}

function stopHeartbeat() {
  clearInterval(connector.pingTimer);
  connector.pingTimer = 0;
}
export function connectDemo(room = 'demo_hex') {
  disconnect({ silent: true });
  connector.mode = 'demo';
  connector.manualClose = false;
  setRoom(room || 'demo_hex');
  setConn('demo', 'Modo demo');
  connector.startedAt = Date.now();
  store.runtime.startedAt = connector.startedAt;
  store.runtime.viewers = 120 + Math.floor(Math.random() * 900);
  store.emit('viewers', store.runtime.viewers);

  const speed = store.settings.demo.speed;
  const base = speed === 'fast' ? 1500 : speed === 'slow' ? 6000 : 3200;
  const jitter = () => base * (0.55 + Math.random() * 0.9);

  const loopComment = () => {
    if (connector.mode !== 'demo') return;
    ingest({ type: 'comment', user: pick(DEMO_USERS), text: pick(DEMO_COMMENTS) });
    connector.demoTimers.push(setTimeout(loopComment, jitter()));
  };
  connector.demoTimers.push(setTimeout(loopComment, 900));

  const loopAlert = () => {
    if (connector.mode !== 'demo') return;
    if (store.settings.demo.alerts) {
      const roll = Math.random();
      if (roll < 0.5) {
        const g = pick(DEMO_GIFTS);
        ingest({
          type: 'gift',
          user: pick(DEMO_USERS),
          giftName: g.name,
          coins: g.coins,
          count: Math.random() < 0.2 ? 3 : 1,
        });
      } else if (roll < 0.8) {
        ingest({ type: 'share', user: pick(DEMO_USERS) });
      } else {
        ingest({ type: 'follow', user: pick(DEMO_USERS) });
      }
    }
    connector.demoTimers.push(setTimeout(loopAlert, base * (2.4 + Math.random() * 2.2)));
  };
  connector.demoTimers.push(setTimeout(loopAlert, 2600));

  // Espectadores fluctuando
  const viewersTimer = setInterval(() => {
    if (connector.mode !== 'demo') return;
    const delta = Math.round((Math.random() - 0.42) * 22);
    store.runtime.viewers = Math.max(40, (store.runtime.viewers || 100) + delta);
    store.emit('viewers', store.runtime.viewers);
  }, 5000);
  connector.demoTimers.push(viewersTimer);
}

/* ============================================================
   Cierre
   ============================================================ */

export function disconnect({ silent = false } = {}) {
  stopStatusWatchdog();
  stopNativeLive();
  connector.manualClose = true;
  clearTimeout(waitingTimer);
  connector.mode = null;
  clearTimeout(connector.retryTimer);
  stopHeartbeat();
  for (const t of connector.demoTimers) {
    clearTimeout(t);
    clearInterval(t);
  }
  connector.demoTimers = [];
  if (connector.socket) {
    try { connector.socket.close(); } catch (e) { /* noop */ }
    connector.socket = null;
  }
  connector.retry = 0;
  connector.startedAt = 0;
  store.runtime.startedAt = 0;
  // Mantener store.runtime.profile para que el avatar y nombre sigan visibles en UI
  store.runtime.viewers = null;
  store.emit('viewers', null);
  resetQueueOnDisconnect();
  if (!silent) setConn('idle', 'Sin conexión');
  else setConn('idle', 'Sin conexión');
}

export function togglePause() {
  // Reservado: la pausa vive en ui.js para no acoplar
  return store.runtime.paused;
}

/* ============================================================
   Simulación de eventos de prueba (TTS y alertas sonoras)
   ============================================================ */

export function simulateTestEvent(kind = 'chat') {
  const user = DEMO_USERS[Math.floor(Math.random() * DEMO_USERS.length)];

  switch (kind) {
    case 'chat': {
      const comments = [
        '¡Hola a todos en el stream!',
        '¡Qué buena música tienes hoy!',
        'Saludos desde México',
        'Tremendo directo crack',
        '¿A qué hora juegas las partidas?',
        'Buenísima la transmisión',
      ];
      const comment = comments[Math.floor(Math.random() * comments.length)];
      ingest({
        type: 'chat',
        user,
        comment,
        text: comment,
        timestamp: Date.now(),
      });
      break;
    }
    case 'gift': {
      const sampleGifts = [
        { name: 'Rosa', count: 1, coins: 1 },
        { name: 'Gorra HexStream', count: 5, coins: 25 },
        { name: 'Corazón Neón', count: 10, coins: 50 },
        { name: 'Universo Galáctico', count: 1, coins: 500 },
      ];
      const g = sampleGifts[Math.floor(Math.random() * sampleGifts.length)];
      ingest({
        type: 'gift',
        user,
        giftName: g.name,
        repeatCount: g.count,
        count: g.count,
        diamondCount: g.coins,
        coins: g.coins,
        repeatEnd: true,
        timestamp: Date.now(),
      });
      break;
    }
    case 'follow': {
      ingest({
        type: 'follow',
        user,
        timestamp: Date.now(),
      });
      break;
    }
    case 'share': {
      ingest({
        type: 'share',
        user,
        timestamp: Date.now(),
      });
      break;
    }
    case 'burst': {
      simulateTestEvent('chat');
      setTimeout(() => simulateTestEvent('follow'), 600);
      setTimeout(() => simulateTestEvent('gift'), 1300);
      setTimeout(() => simulateTestEvent('share'), 2100);
      break;
    }
    default:
      break;
  }
}
