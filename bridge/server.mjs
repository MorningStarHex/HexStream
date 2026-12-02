#!/usr/bin/env node
/**
 * HexStream Bridge · Servidor WebSocket + HTTP para TikTok Live
 * ------------------------------------------------------------
 * Conecta con TikTok-Live-Connector usando únicamente el @usuario público
 * y retransmite eventos en tiempo real (espectadores, comentarios, regalos y seguidores)
 * hacia la app HexStream vía WebSocket.
 *
 *   node server.mjs
 *   node server.mjs --port 8787
 *   node server.mjs --demo
 */

import http from 'node:http';
import { WebSocketServer } from 'ws';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const hasFlag = (name) => args.includes(`--${name}`);

const PORT = Number(getArg('port', process.env.PORT || 8787));
const HOST = getArg('host', process.env.HOST || '0.0.0.0');
const DEMO = hasFlag('demo');
const BRIDGE_KEY = process.env.BRIDGE_KEY || getArg('key', '');
// Euler Stream documents this credential as an API key. Keep the primary
// name explicit, but accept the two names commonly used by existing Render
// services so a redeploy does not silently fall back to unsigned requests.
const SIGN_API_KEY = String(
  process.env.SIGN_API_KEY ||
  process.env.EULER_API_KEY ||
  process.env.EULERSTREAM_API_KEY ||
  ''
).trim();
const TTL_MS = 3 * 60 * 1000; // Cierra sesiones sin clientes activos

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ============================================================
   Estado global
   ============================================================ */

export const state = {
  lastRoom: null,
  sessions: new Map(), // room -> { conn, clients: Set, startedAt, events, demo, isLive, viewers, title }
  totalEvents: 0,
};

export function normalizeRoom(raw) {
  if (!raw) return '';
  let v = String(raw).trim();
  try { v = decodeURIComponent(v); } catch (e) {}
  const m = v.match(/tiktok\.com\/@([A-Za-z0-9._]+)/i) ||
            v.match(/tiktok\.com\/([A-Za-z0-9._]+)\/live/i) ||
            v.match(/@([A-Za-z0-9._]+)/i);
  if (m) v = m[1];
  else {
    v = v.replace(/^https?:\/\//i, '').replace(/^(www|m|vm)\./i, '').replace(/^tiktok\.com\/?/i, '');
    v = v.split(/[?#/]/)[0];
  }
  return v.trim().replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '');
}

export function describeError(err) {
  const msg = String(
    err?.exception?.message ||
    err?.message ||
    err?.info ||
    (typeof err === 'string' ? err : '') ||
    'error desconocido'
  );
  if (/Failed to retrieve Room ID|user is not live|user.*not.*online|isn't online|is not online|offline|not.*live|LIVE has ended|empty room|no room/i.test(msg)) {
    return 'Ese usuario no está en directo ahora mismo.';
  }
  if (/not found|InvalidUniqueId/i.test(msg)) {
    return 'No se encontró ese usuario o su perfil es privado.';
  }
  if (/premium|api key|SignError|failed to sign|sign server|signature/i.test(msg)) {
    return 'TikTok rechazó la firma del WebSocket. Reintentando...';
  }
  if (/too many|rate.?limit|429|quota|exceeded|limited/i.test(msg)) {
    return 'Límite de firmas alcanzado (Euler Stream). Esperando un minuto para reintentar…';
  }
  if (/ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) {
    return 'Sin conexión con los servidores de TikTok.';
  }
  return msg === '[object Object]' ? 'Error de conexión con TikTok.' : msg;
}

// TikTok publica estos datos básicos en el HTML del perfil. No sustituye al
// WebSocket del Live, pero permite reconocer al usuario aunque la firma del
// WebSocket esté temporalmente limitada.
export function parseTikTokProfile(html, room = '') {
  const source = String(html || '');
  const marker = '__UNIVERSAL_DATA_FOR_REHYDRATION__';
  const markerIndex = source.indexOf(marker);
  if (markerIndex < 0) return null;
  const start = source.indexOf('>', markerIndex);
  const end = source.indexOf('</script>', start);
  if (start < 0 || end < 0) return null;
  let data;
  try { data = JSON.parse(source.slice(start + 1, end)); } catch (e) { return null; }
  const user = data?.__DEFAULT_SCOPE__?.['webapp.user-detail']?.userInfo?.user;
  if (!user || (!user.uniqueId && !room)) return null;
  const uniqueId = user.uniqueId || room;
  return {
    uniqueId,
    nickname: user.nickname || uniqueId,
    avatarUrl: user.avatarLarger || user.avatarMedium || user.avatarThumb || null,
    verified: Boolean(user.verified),
    profileUrl: `https://www.tiktok.com/@${uniqueId}`,
  };
}

export async function fetchTikTokProfile(room) {
  const cleanRoom = normalizeRoom(room);
  if (!cleanRoom) return null;
  try {
    const response = await fetch(`https://www.tiktok.com/@${encodeURIComponent(cleanRoom)}`, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    return parseTikTokProfile(await response.text(), cleanRoom);
  } catch (e) { return null; }
}

/* ============================================================
   Servidor HTTP (Health check + Status para la app)
   ============================================================ */

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  // Endpoint de Server-Sent Events (SSE): /events?uniqueId=@usuario o /sse?uniqueId=@usuario
  if (url.pathname === '/events' || url.pathname === '/sse') {
    const room = normalizeRoom(url.searchParams.get('uniqueId') || url.searchParams.get('room'));
    if (!room) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Falta parametro ?uniqueId=@usuario o ?room=@usuario' }));
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': ping\n\n');

    let session = state.sessions.get(room);
    if (!session) {
      session = {
        room,
        clients: new Set(),
        sseClients: new Set(),
        startedAt: Date.now(),
        events: 0,
        demo: DEMO,
        isLive: false,
        isConnecting: false,
        conn: null,
        viewers: null,
        title: null,
        profile: null,
        retryTimer: null,
      };
      state.sessions.set(room, session);
    }
    if (!session.sseClients) session.sseClients = new Set();
    session.sseClients.add(res);

    if (session.isLive) {
      res.write('data: ' + JSON.stringify({
        type: 'connected',
        room,
        roomId: session.conn?.roomId || session.roomId || null,
        isLive: true,
        viewers: session.viewers,
        title: session.title,
        startedAt: session.startedAt,
      }) + '\n\n');
    } else {
      res.write('data: ' + JSON.stringify({
        type: 'status',
        status: session.isConnecting ? 'connecting' : 'waiting',
        room,
        message: session.isConnecting ? 'Buscando sala del Live en TikTok...' : ('Esperando que @' + room + ' inicie Live en TikTok...'),
      }) + '\n\n');
      if (!session.isConnecting && !session.isLive) {
        startSession(session).catch(() => {});
      }
    }

    const sseHeartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { clearInterval(sseHeartbeat); }
    }, 15000);

    req.on('close', () => {
      clearInterval(sseHeartbeat);
      session.sseClients.delete(res);
      if (session.clients.size === 0 && session.sseClients.size === 0) {
        setTimeout(() => {
          const s = state.sessions.get(room);
          if (s && s.clients.size === 0 && s.sseClients.size === 0) stopSession(s);
        }, TTL_MS / 3).unref?.();
      }
    });
    return;
  }

  // 1. Health check (para Render.com y verificaciones)
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      service: 'hexstream-bridge',
      version: '1.2.0',
      demo: DEMO,
      signerConfigured: Boolean(SIGN_API_KEY),
      status: 'healthy',
      lastRoom: state.lastRoom,
      sessionsCount: state.sessions.size,
      activeClients: [...state.sessions.values()].reduce((n, s) => n + s.clients.size, 0),
      totalEvents: state.totalEvents,
      uptime: Math.round(process.uptime()),
    }));
    return;
  }

  // 2. Consulta de estado del Live por HTTP: /status?room=@usuario
  if (url.pathname === '/status') {
    const room = normalizeRoom(url.searchParams.get('uniqueId') || url.searchParams.get('room'));
    if (!room) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Falta parámetro ?room=@usuario' }));
      return;
    }
    const session = state.sessions.get(room);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      room,
      live: Boolean(session?.isLive),
      viewers: session?.viewers ?? null,
      title: session?.title ?? null,
      profile: session?.profile ?? null,
      events: session?.events ?? 0,
      startedAt: session?.startedAt ?? null,
    }));
    return;
  }

  // Perfil público de TikTok, sin sesión ni API key.
  if (url.pathname === '/profile') {
    const room = normalizeRoom(url.searchParams.get('uniqueId') || url.searchParams.get('room'));
    if (!room) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Falta parámetro ?room=@usuario' }));
      return;
    }
    const profile = await fetchTikTokProfile(room);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: Boolean(profile), room, profile }));
    return;
  }

  // Búsqueda de sonidos en Myinstants (API remota para APK y Web)
  if (url.pathname === '/myinstants' || url.pathname === '/api/sounds') {
    const query = (url.searchParams.get('query') || url.searchParams.get('q') || url.searchParams.get('name') || '').trim();
    if (!query) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, results: [] }));
      return;
    }
    try {
      const targetUrl = `https://www.myinstants.com/en/search/?name=${encodeURIComponent(query)}`;
      const resp = await fetch(targetUrl, {
        headers: {
          'Accept': 'text/html,application/xhtml+xml',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        },
        signal: AbortSignal.timeout(10000)
      });
      if (!resp.ok) throw new Error(`Myinstants respondió ${resp.status}`);
      const html = await resp.text();
      const results = [];
      const seen = new Set();
      const blocks = html.split('<div class="instant">').slice(1);
      for (const block of blocks) {
        const play = block.match(/<button class="small-button" onclick="play\('([^']+)'[^\"]*\)"/);
        const link = block.match(/<a\b([^>]*)>([^<]+)<\/a>/);
        const href = link?.[1]?.match(/\bhref="([^"]+)"/)?.[1];
        if (!play?.[1] || !href || !link?.[2]) continue;
        const soundUrl = play[1].startsWith('http') ? play[1] : `https://www.myinstants.com${play[1]}`;
        if (seen.has(soundUrl)) continue;
        seen.add(soundUrl);
        const name = link[2].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&').trim();
        results.push({
          id: href.split('/').filter(Boolean).at(-1) || String(results.length),
          name,
          url: soundUrl,
          pageUrl: href.startsWith('http') ? href : `https://www.myinstants.com${href}`
        });
        if (results.length >= 30) break;
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, results, count: results.length }));
    } catch (err) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message, results: [] }));
    }
    return;
  }

  // Servicio TTS enriquecido (Voces TikTok + Fallback Google)
  if (url.pathname === '/tts' || url.pathname === '/api/tts') {
    const text = (url.searchParams.get('text') || '').trim();
    const voice = (url.searchParams.get('voice') || 'es_002').trim();
    if (!text) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Falta parámetro ?text=...' }));
      return;
    }
    try {
      const isTikTokVoice = /^(es_|en_|fr_|de_|jp_|kr_)/.test(voice);
      if (isTikTokVoice) {
        const ttRes = await fetch('https://tiktok-tts.weilnet.workers.dev/api/generation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 300), voice }),
          signal: AbortSignal.timeout(8000)
        });
        if (ttRes.ok) {
          const ttData = await ttRes.json();
          if (ttData?.success && ttData?.data) {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, audio: `data:audio/mp3;base64,${ttData.data}` }));
            return;
          }
        }
      }

      // Fallback a Google TTS
      const lang = voice.includes('en') ? 'en-US' : 'es-ES';
      const gUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=${lang}&client=tw-ob&q=${encodeURIComponent(text.slice(0, 180))}`;
      const gRes = await fetch(gUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(6000)
      });
      if (gRes.ok) {
        const buf = await gRes.arrayBuffer();
        const base64 = Buffer.from(buf).toString('base64');
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, audio: `data:audio/mp3;base64,${base64}` }));
        return;
      }
      throw new Error('No se pudo generar el audio TTS');
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
    return;
  }

  // 3. Página de inicio informativa
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="es"><meta charset="utf-8">
      <title>HexStream Bridge</title>
      <body style="font-family:system-ui,-apple-system,sans-serif;background:#06050d;color:#f4f1ff;padding:36px;line-height:1.6">
      <div style="max-width:540px;margin:0 auto;background:#100d1e;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:28px">
        <h1 style="color:#e879f9;margin-top:0;display:flex;align-items:center;gap:10px">
          <span style="display:inline-block;width:12px;height:12px;border-radius:50%;background:#4ade80"></span>
          HexStream Bridge Activo
        </h1>
        <p>Servidor en la nube para sincronizar eventos públicos de TikTok Live.</p>
        <div style="background:#18132d;padding:12px 16px;border-radius:10px;font-family:monospace;color:#38bdf8;font-size:14px;word-break:break-all">
          wss://${req.headers.host || 'localhost:' + PORT}
        </div>
        <p style="margin-top:20px;font-size:13px;color:#94a3b8">
          Estado: <a style="color:#a855f7" href="/health">/health</a> · Sesiones activas: <b>${state.sessions.size}</b>
        </p>
      </div>
      </body></html>`);
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not_found' }));
});

/* ============================================================
   WebSocket Server
   ============================================================ */

export const wss = new WebSocketServer({ server });

function send(client, obj) {
  if (client.readyState === 1) { // OPEN
    try { client.send(JSON.stringify(obj)); } catch (e) { /* noop */ }
  }
}

export function broadcast(session, obj) {
  if (session.clients) {
    for (const client of session.clients) send(client, obj);
  }
  if (session.sseClients) {
    const raw = "data: " + JSON.stringify(obj) + "\n\n";
    for (const res of session.sseClients) {
      try { res.write(raw); } catch (e) { session.sseClients.delete(res); }
    }
  }
}

wss.on('connection', async (client, req) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const room = normalizeRoom(url.searchParams.get('uniqueId') || url.searchParams.get('room'));
  const key = url.searchParams.get('key') || '';

  if (BRIDGE_KEY && key !== BRIDGE_KEY) {
    send(client, { type: 'error', message: 'Clave del puente incorrecta.' });
    client.close(1008, 'unauthorized');
    return;
  }

  if (!room) {
    send(client, { type: 'error', message: 'Falta el parámetro ?room=@usuario' });
    client.close(1008, 'bad request');
    return;
  }

  log(`cliente conectado · room=@${room}`);

  let session = state.sessions.get(room);
  const isNew = !session;
  if (isNew) {
    session = {
      room,
      clients: new Set(),
      sseClients: new Set(),
      startedAt: Date.now(),
      events: 0,
      demo: DEMO,
      isLive: false,
      isConnecting: false,
      conn: null,
      viewers: null,
      title: null,
      profile: null,
      retryTimer: null,
    };
    state.sessions.set(room, session);
  }

  session.clients.add(client);
  state.lastRoom = room;

  if (!session.profile) {
    session.profile = await fetchTikTokProfile(room);
  }
  if (session.profile) send(client, { type: 'profile', profile: session.profile });

  // Notificar al cliente el estado actual inmediatamente
  if (session.isLive) {
    send(client, {
      type: 'connected',
      room,
      isLive: true,
      roomId: session.conn?.roomId || session.roomId || null,
      viewers: session.viewers,
      title: session.title,
      startedAt: session.startedAt,
    });
  } else if (session.isConnecting) {
    send(client, {
      type: 'status',
      status: 'connecting',
      room,
      demo: session.demo,
      message: 'Buscando sala del Live en TikTok…',
    });
  } else {
    // Si no está en vivo, iniciar búsqueda o reintento de conexión
    startSession(session).catch((err) => {
      log(`error en sesión @${room}:`, err.message);
    });
  }

  client.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
    if (msg.type === 'ping') send(client, { type: 'pong', t: Date.now() });
    if (msg.type === 'connect' || msg.type === 'reconnect') {
      log("cliente solicito verificacion inmediata para @" + session.room);
      if (!session.isLive) {
        if (session.retryTimer) {
          clearTimeout(session.retryTimer);
          session.retryTimer = null;
        }
        session.isConnecting = false;
        startSession(session).catch(() => {});
      }
    }
  });

  client.on('close', () => {
    session.clients.delete(client);
    log(`cliente desconectado · room=@${room} · restantes: ${session.clients.size}`);
    if (session.clients.size === 0) {
      setTimeout(() => {
        const s = state.sessions.get(room);
        if (s && s.clients.size === 0) stopSession(s);
      }, TTL_MS / 3).unref?.();
    }
  });

  client.on('error', () => {});
});

/* ============================================================
   Gestión de la sesión de TikTok Live
   ============================================================ */

// Reintento con backoff exponencial: 5s → 10s → 20s → 40s → 60s (tope).
// Evita quemar la cuota gratuita de firmas de Euler Stream con reintentos agresivos.
function nextRetryDelay(session) {
  session.retryCount = (session.retryCount || 0) + 1;
  return Math.min(5000 * Math.pow(2, session.retryCount - 1), 60000);
}

async function startSession(session) {
  if (session.demo) {
    session.isLive = true;
    session.viewers = 150 + Math.floor(Math.random() * 500);
    broadcast(session, {
      type: 'connected',
      room: session.room,
      isLive: true,
      viewers: session.viewers,
      startedAt: session.startedAt,
    });
    session.demoTimer = setInterval(() => emitDemoEvent(session), 2600);
    session.demoTimer.unref?.();
    log(`sesión DEMO iniciada · @${session.room}`);
    return;
  }

  if (session.isLive || session.isConnecting) return;
  session.isConnecting = true;

  if (!session.profile) {
    session.profile = await fetchTikTokProfile(session.room);
    if (session.profile) broadcast(session, { type: 'profile', profile: session.profile });
  }

  broadcast(session, {
    type: 'status',
    status: 'connecting',
    room: session.room,
    demo: false,
    message: 'Buscando sala del Live en TikTok…',
  });

  try { session.conn?.disconnect?.(); } catch (e) {}
  session.conn = null;

  // Conexión con TikTok: clase moderna (TikTokLiveConnection, v2.x) con fallback a la legacy.
  // La clave se mantiene exclusivamente en el entorno del servidor y eleva
  // el límite de firmas del sign server de Euler Stream.
  let connection;
  let created = false;
  try {
    const mod = await import('tiktok-live-connector');
    const Ctor = mod.TikTokLiveConnection || mod.WebcastPushConnection;
    if (!Ctor) throw new Error('TikTokLiveConnection no disponible');
    connection = new Ctor(session.room, {
      processInitialData: false,
      enableExtendedGiftInfo: false,
      fetchRoomInfoOnConnect: true,
      ...(SIGN_API_KEY ? { signApiKey: SIGN_API_KEY } : {}),
    });
    created = true;
    log(`usando conector moderno para @${session.room}${SIGN_API_KEY ? ' (con API key)' : ''}`);
  } catch (modernErr) {
    log(`conector moderno no disponible (${modernErr?.message || modernErr}), probando legacy…`);
  }

  if (!created) {
    try {
      const legacy = await import('tiktok-live-connector/legacy');
      connection = new legacy.WebcastPushConnection(session.room, {
        processInitialData: false,
        enableExtendedGiftInfo: false,
        enableWebsocketUpgrade: true,
        requestPollingIntervalMs: 2000,
        clientParams: {
          app_language: 'es-ES',
          device_platform: 'web',
        },
      });
    } catch (e2) {
      session.isConnecting = false;
      const err = 'Librería tiktok-live-connector no disponible. Ejecuta npm install en bridge/.';
      broadcast(session, { type: 'error', message: err });
      return;
    }
  }

  session.conn = connection;
  wireEvents(session, connection);

  try {
    // Timeout de conexión: evita quedar bloqueado en 'connecting' para siempre
    await Promise.race([
      connection.connect(),
      new Promise((_, rej) => {
        const t = setTimeout(() => rej(new Error('Tiempo de conexión agotado con TikTok (20 s)')), 20000);
        t.unref?.();
      }),
    ]);
    session.isLive = true;
    session.isConnecting = false;
    session.retryCount = 0;
    if (session.retryTimer) {
      clearTimeout(session.retryTimer);
      session.retryTimer = null;
    }
    try {
      const info = connection.roomInfo;
      session.viewers = info?.viewerCount ?? info?.roomInfo?.user_count ?? null;
      session.title = info?.title || info?.roomInfo?.title || null;
    } catch (e) {}

    broadcast(session, {
      type: 'connected',
      room: session.room,
      isLive: true,
      roomId: session.conn?.roomId || session.roomId || null,
      viewers: session.viewers,
      title: session.title,
      startedAt: session.startedAt,
    });
    broadcast(session, { type: 'system', text: `Conectado al Live de @${session.room}` });
    log(`¡Conectado exitosamente al Live de @${session.room}!`);
  } catch (err) {
    session.isLive = false;
    session.isConnecting = false;
    const msg = String(err?.exception?.message || err?.message || err?.info || err || '');
    const isNotLive = /Failed to retrieve Room ID|user is not live|user.*not.*online|isn't online|is not online|offline|not.*live|LIVE has ended|empty room|no room/i.test(msg);
    if (isNotLive) {
      log(`@${session.room} no está en directo actualmente (reintentando automáticamente)...`);
      broadcast(session, {
        type: 'waiting',
        room: session.room,
        isLive: false,
        message: 'Esperando que inicies Live en TikTok…',
      });
      if (session.clients.size > 0 && !session.retryTimer) {
        session.retryTimer = setTimeout(() => {
          session.retryTimer = null;
          if (session.clients.size > 0 && !session.isLive) {
            startSession(session).catch(() => {});
          }
        }, nextRetryDelay(session));
      }
      return;
    }

    const reason = describeError(err);
    log(`error conectando a @${session.room}: ${reason}`);
    if (/firma|Límite de firmas/i.test(reason)) {
      // Error temporal de firma/cuota: la app lo trata como espera, no como fallo mortal
      broadcast(session, { type: 'waiting', room: session.room, message: reason });
    } else {
      broadcast(session, { type: 'error', message: reason });
    }
    if (session.clients.size > 0 && !session.retryTimer) {
      session.retryTimer = setTimeout(() => {
        session.retryTimer = null;
        if (session.clients.size > 0 && !session.isLive) {
          startSession(session).catch(() => {});
        }
      }, nextRetryDelay(session));
    }
  }
}

export function stopSession(session) {
  if (session.retryTimer) {
    clearTimeout(session.retryTimer);
    session.retryTimer = null;
  }
  try { session.conn?.disconnect?.(); } catch (e) { /* noop */ }
  if (session.demoTimer) clearInterval(session.demoTimer);
  state.sessions.delete(session.room);
  log(`sesión cerrada · @${session.room}`);
}

/* ============================================================
   Eventos de TikTok Normalizados
   ============================================================ */

function wireEvents(session, connection) {
  const push = (evt) => {
    session.events += 1;
    state.totalEvents += 1;
    broadcast(session, evt);
  };

  // 1. Comentarios de chat (soporta v2 legacy y v3 protobuf)
  connection.on('chat', (data) => {
    const user = data.user?.displayId || data.user?.nickname || data.user?.uniqueId || data.uniqueId || data.nickname || 'anónimo';
    const comment = data.content || data.comment || data.text || '';
    const nickname = data.user?.nickname || data.nickname || user;
    const avatarUrl = data.user?.avatarThumb?.urlList?.[0] || data.profilePictureUrl || null;
    push({
      type: 'chat',
      user,
      comment,
      text: comment,
      nickname,
      avatarUrl,
      isFollower: data.isFollower === true || data.followRole === 1,
      followRole: data.followRole ?? null,
      isSubscriber: data.isSubscriber === true || data.isSubscriber === 1,
      isModerator: data.isModerator === true || data.isModerator === 1,
      timestamp: Date.now(),
      ts: Date.now(),
    });
  });

  // 2. Regalos recibidos (soporta v2 legacy y v3 protobuf)
  connection.on('gift', (data) => {
    const user = data.user?.displayId || data.user?.nickname || data.user?.uniqueId || data.uniqueId || 'alguien';
    const count = Number(data.repeatCount || data.comboCount || 1);
    const diamonds = Number(data.diamondCount || data.fanTicketCount || 0);
    const coins = diamonds && count ? diamonds * count : (diamonds || 0);
    const giftName = data.gift?.describe || data.gift?.name || data.giftName || data.giftDetails?.giftName || 'un regalo';
    const avatarUrl = data.user?.avatarThumb?.urlList?.[0] || data.profilePictureUrl || null;
    push({
      type: 'gift',
      user,
      giftName,
      repeatCount: count,
      count,
      diamondCount: diamonds,
      coins,
      isCombo: !data.repeatEnd,
      repeatEnd: Boolean(data.repeatEnd),
      avatarUrl,
      timestamp: Date.now(),
      ts: Date.now(),
    });
  });

  // 3. Me gusta (likes)
  connection.on('like', (data) => {
    const user = data.user?.displayId || data.user?.nickname || data.uniqueId || 'alguien';
    const count = Number(data.count || 1);
    const total = Number(data.total || 0);
    push({
      type: 'like',
      user,
      count,
      total,
      timestamp: Date.now(),
      ts: Date.now(),
    });
  });

  // 4. Compartir el Live
  connection.on('social', (data) => {
    const user = data.user?.displayId || data.user?.nickname || data.uniqueId || 'alguien';
    if (data.displayType === 'pm_mt_guidance_share' || /share/i.test(data.label || '') || data.shareType) {
      push({ type: 'share', user, ts: Date.now() });
    }
  });

  // 5. Nuevos seguidores
  connection.on('follow', (data) => {
    const user = data.user?.displayId || data.user?.nickname || data.uniqueId || 'alguien';
    push({ type: 'follow', user, ts: Date.now() });
  });

  // 6. Contador de espectadores
  connection.on('roomUser', (data) => {
    const count = data.total ?? data.totalUser ?? data.viewerCount ?? data.topViewers?.length;
    if (typeof count === 'number') {
      session.viewers = count;
      push({ type: 'viewers', count, ts: Date.now() });
    }
  });

  // 6. Fin de transmisión
  connection.on('streamEnd', () => {
    session.isLive = false;
    push({ type: 'streamEnd', message: 'El Live ha finalizado.', timestamp: Date.now() });
    push({ type: 'closed', message: 'El Live ha finalizado.', timestamp: Date.now() });
    broadcast(session, {
      type: 'waiting',
      room: session.room,
      message: 'El Live finalizó. Esperando que inicies Live en TikTok…',
    });
    if (session.clients.size > 0 && !session.retryTimer) {
      session.retryTimer = setTimeout(() => {
        session.retryTimer = null;
        if (session.clients.size > 0 && !session.isLive) {
          startSession(session).catch(() => {});
        }
      }, 5000);
    }
  });

  // 7. Desconexión temporal
  connection.on('disconnected', () => {
    session.isLive = false;
    log(`desconectado de @${session.room}`);
    push({ type: 'disconnected', message: 'Live desconectado.', timestamp: Date.now() });
    broadcast(session, {
      type: 'waiting',
      room: session.room,
      message: 'Live desconectado. Esperando que inicies Live en TikTok…',
    });
    if (session.clients.size > 0 && !session.retryTimer) {
      session.retryTimer = setTimeout(() => {
        session.retryTimer = null;
        if (session.clients.size > 0 && !session.isLive) {
          startSession(session).catch(() => {});
        }
      }, 5000);
    }
  });

  // 8. Error del conector
  connection.on('error', (err) => {
    const detalle = err?.message || err?.info || String(err);
    log(`error en socket de TikTok: ${detalle}`);
    const reason = describeError(err);
    broadcast(session, { type: 'error', message: reason });
  });
}

/* ============================================================
   Eventos demo locales
   ============================================================ */

const DEMO_USERS = ['maria_streamer', 'pedro_99', 'luis_gamer', 'sofy_neon', 'dani_gg', 'vale_ok'];
const DEMO_TEXT = [
  'Hola desde el puente en la nube',
  'Se escucha nítida la voz TTS',
  'Saludos a toda la comunidad',
  '¿De qué país transmites?',
  '¡Excelente setup de Live!',
];

function emitDemoEvent(session) {
  const roll = Math.random();
  const user = DEMO_USERS[Math.floor(Math.random() * DEMO_USERS.length)];
  if (roll < 0.65) {
    broadcast(session, { type: 'comment', user, text: DEMO_TEXT[Math.floor(Math.random() * DEMO_TEXT.length)] });
  } else if (roll < 0.85) {
    broadcast(session, { type: 'gift', user, giftName: 'Rosa', count: 1, coins: 1 });
  } else if (roll < 0.95) {
    broadcast(session, { type: 'share', user });
  } else {
    broadcast(session, { type: 'follow', user });
  }
  session.events += 1;
  state.totalEvents += 1;
}

/* ============================================================
   Inicio del servidor
   ============================================================ */

if (process.env.NODE_ENV !== 'test' && !hasFlag('no-listen')) {
  server.listen(PORT, HOST, () => {
    log(`HexStream Bridge escuchando en http://${HOST}:${PORT}${DEMO ? ' (modo demo)' : ''}`);
  });
}

const shutdown = () => {
  log('Cerrando servidor…');
  for (const s of state.sessions.values()) stopSession(s);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
