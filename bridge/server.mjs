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
  if (/premium|api key|signature/i.test(msg)) {
    return 'TikTok rechazó la firma del WebSocket. Reintentando...';
  }
  if (/ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) {
    return 'Sin conexión con los servidores de TikTok.';
  }
  return msg === '[object Object]' ? 'Error de conexión con TikTok.' : msg;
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

  // 1. Health check (para Render.com y verificaciones)
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      service: 'hexstream-bridge',
      version: '1.2.0',
      demo: DEMO,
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
    const room = normalizeRoom(url.searchParams.get('room'));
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
      events: session?.events ?? 0,
      startedAt: session?.startedAt ?? null,
    }));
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
  for (const client of session.clients) send(client, obj);
}

wss.on('connection', (client, req) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const room = normalizeRoom(url.searchParams.get('room'));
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
      startedAt: Date.now(),
      events: 0,
      demo: DEMO,
      isLive: false,
      isConnecting: false,
      conn: null,
      viewers: null,
      title: null,
      retryTimer: null,
    };
    state.sessions.set(room, session);
  }

  session.clients.add(client);
  state.lastRoom = room;

  // Notificar al cliente el estado actual inmediatamente
  if (session.isLive) {
    send(client, {
      type: 'connected',
      room,
      isLive: true,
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

  broadcast(session, {
    type: 'status',
    status: 'connecting',
    room: session.room,
    demo: false,
    message: 'Buscando sala del Live en TikTok…',
  });

  try { session.conn?.disconnect?.(); } catch (e) {}
  session.conn = null;

  let WebcastPushConnection;
  try {
    ({ WebcastPushConnection } = await import('tiktok-live-connector/legacy'));
  } catch (e) {
    try {
      const mod = await import('tiktok-live-connector');
      WebcastPushConnection = mod.WebcastPushConnection;
    } catch (e2) {
      log('tiktok-live-connector no disponible');
    }
  }

  if (!WebcastPushConnection) {
    session.isConnecting = false;
    const err = 'Librería tiktok-live-connector no disponible. Ejecuta npm install en bridge/.';
    broadcast(session, { type: 'error', message: err });
    return;
  }

  let connection;
  try {
    connection = new WebcastPushConnection(session.room, {
      processInitialData: false,
      enableExtendedGiftInfo: true,
      enableWebsocketUpgrade: true,
      requestPollingIntervalMs: 2000,
      clientParams: {
        app_language: 'es-ES',
        device_platform: 'web',
      },
    });
  } catch (initErr) {
    session.isConnecting = false;
    log(`error al instanciar conector: ${initErr.message}`);
    broadcast(session, { type: 'error', message: describeError(initErr) });
    return;
  }

  session.conn = connection;
  wireEvents(session, connection);

  try {
    await connection.connect();
    session.isLive = true;
    session.isConnecting = false;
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
        }, 5000);
      }
      return;
    }

    const reason = describeError(err);
    log(`error conectando a @${session.room}: ${reason}`);
    broadcast(session, { type: 'error', message: reason });
    if (session.clients.size > 0 && !session.retryTimer) {
      session.retryTimer = setTimeout(() => {
        session.retryTimer = null;
        if (session.clients.size > 0 && !session.isLive) {
          startSession(session).catch(() => {});
        }
      }, 7000);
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

  // 1. Comentarios de chat
  connection.on('chat', (data) => {
    push({
      type: 'comment',
      user: data.uniqueId || data.nickname || 'anónimo',
      nickname: data.nickname || null,
      text: data.comment || '',
      avatarUrl: data.profilePictureUrl || null,
      isFollower: data.isFollower === true || data.followRole === 1,
      followRole: data.followRole ?? null,
      isSubscriber: data.isSubscriber === true || data.isSubscriber === 1,
      isModerator: data.isModerator === true || data.isModerator === 1,
      ts: Date.now(),
    });
  });

  // 2. Regalos recibidos
  connection.on('gift', (data) => {
    if (data.giftType === 1 && !data.repeatEnd) return;
    const coins = data.diamondCount && data.repeatCount
      ? data.diamondCount * data.repeatCount
      : (data.diamondCount || 0);
    push({
      type: 'gift',
      user: data.uniqueId || 'alguien',
      giftName: data.giftName || data.giftDetails?.giftName || 'un regalo',
      count: data.repeatCount || 1,
      coins,
      avatarUrl: data.profilePictureUrl || null,
      ts: Date.now(),
    });
  });

  // 3. Compartir el Live
  connection.on('social', (data) => {
    if (data.displayType === 'pm_mt_guidance_share' || /share/i.test(data.label || '')) {
      push({ type: 'share', user: data.uniqueId || 'alguien', ts: Date.now() });
    }
  });

  // 4. Nuevos seguidores
  connection.on('follow', (data) => {
    push({ type: 'follow', user: data.uniqueId || 'alguien', ts: Date.now() });
  });

  // 5. Contador de espectadores
  connection.on('roomUser', (data) => {
    const count = data.viewerCount ?? data.topViewers?.length;
    if (typeof count === 'number') {
      session.viewers = count;
      push({ type: 'viewers', count, ts: Date.now() });
    }
  });

  // 6. Fin de transmisión
  connection.on('streamEnd', () => {
    session.isLive = false;
    push({ type: 'closed', message: 'El Live ha finalizado.' });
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
    log(`error en socket de TikTok: ${err?.message || err}`);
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
