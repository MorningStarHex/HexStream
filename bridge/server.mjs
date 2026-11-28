#!/usr/bin/env node
/**
 * HexStream Bridge · puente TikTok Live → WebSocket
 * ------------------------------------------------------------
 * Recibe eventos públicos de un Live con TikTok-Live-Connector
 * (sin iniciar sesión) y los reenvía a la app HexStream por WebSocket.
 *
 *   node bridge/server.mjs
 *   node bridge/server.mjs --port 8787 --demo
 *
 * La app se conecta a:  ws://<ip-de-este-equipo>:8787/?room=@usuario
 * Endpoint de salud:    http://<ip-de-este-equipo>:8787/health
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
const TTL_MS = 3 * 60 * 1000; // cierra sesiones huérfanas

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ============================================================
   Estado global
   ============================================================ */

const state = {
  lastRoom: null,
  sessions: new Map(), // room -> { conn, clients:Set, startedAt, events, demo:boolean }
  totalEvents: 0,
};

/* ============================================================
   Servidor HTTP (salud + info)
   ============================================================ */

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      service: 'hexstream-bridge',
      version: '1.0.0',
      demo: DEMO,
      lastRoom: state.lastRoom,
      sessions: [...state.sessions.keys()],
      clients: [...state.sessions.values()].reduce((n, s) => n + s.clients.size, 0),
      totalEvents: state.totalEvents,
      uptime: Math.round(process.uptime()),
    }));
    return;
  }

  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8">
      <title>HexStream Bridge</title>
      <body style="font-family:system-ui;background:#0a0817;color:#eee;padding:32px;line-height:1.6">
      <h1 style="color:#e879f9">HexStream Bridge</h1>
      <p>Puente activo en el puerto <b>${PORT}</b>${DEMO ? ' · <b>modo demo</b>' : ''}.</p>
      <p>Abre HexStream y pon esta dirección en <b>Ajustes → Dirección del puente</b>:</p>
      <pre style="background:#16122a;padding:14px;border-radius:10px">ws://${req.headers.host || 'localhost:' + PORT}</pre>
      <p>Salud: <a style="color:#38bdf8" href="/health">/health</a></p>
      </body>`);
    return;
  }

  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: false, error: 'not_found' }));
});

/* ============================================================
   WebSocket
   ============================================================ */

const wss = new WebSocketServer({ server, path: undefined });

function send(client, obj) {
  if (client.readyState === 1) {
    try { client.send(JSON.stringify(obj)); } catch (e) { /* noop */ }
  }
}

function broadcast(session, obj) {
  for (const client of session.clients) send(client, obj);
}

function normalizeRoom(raw) {
  if (!raw) return '';
  let v = String(raw).trim();
  const m = v.match(/tiktok\.com\/@([A-Za-z0-9._]+)/i);
  if (m) v = m[1];
  v = v.replace(/^@+/, '').split(/[?#/]/)[0];
  return v.replace(/[^A-Za-z0-9._]/g, '');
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

  log(`cliente conectado · room=${room}`);

  let session = state.sessions.get(room);
  if (!session) {
    session = { room, clients: new Set(), startedAt: Date.now(), events: 0, demo: DEMO, conn: null };
    state.sessions.set(room, session);
    startSession(session).catch((err) => {
      log('error al iniciar sesión:', err.message);
      broadcast(session, { type: 'error', message: err.message });
    });
  }

  session.clients.add(client);
  state.lastRoom = room;

  send(client, {
    type: 'hello',
    room,
    demo: session.demo,
    viewers: session.viewers ?? null,
    startedAt: session.startedAt,
  });

  client.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }
    if (msg.type === 'ping') send(client, { type: 'pong', t: Date.now() });
  });

  client.on('close', () => {
    session.clients.delete(client);
    log(`cliente desconectado · room=${room} · quedan ${session.clients.size}`);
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
   Sesión TikTok
   ============================================================ */

async function startSession(session) {
  if (session.demo) {
    session.demoTimer = setInterval(() => emitDemoEvent(session), 2600);
    session.demoTimer.unref?.();
    session.viewers = 120 + Math.floor(Math.random() * 700);
    broadcast(session, { type: 'viewers', count: session.viewers });
    log(`sesión DEMO iniciada · ${session.room}`);
    return;
  }

  let WebcastPushConnection;
  try {
    ({ WebcastPushConnection } = await import('tiktok-live-connector/legacy'));
  } catch (e) {
    try {
      const mod = await import('tiktok-live-connector');
      WebcastPushConnection = mod.WebcastPushConnection;
    } catch (e2) {
      throw new Error('Falta la dependencia: ejecuta "npm install" dentro de bridge/');
    }
  }

  if (!WebcastPushConnection) {
    throw new Error('TikTok-Live-Connector no está disponible. Ejecuta "npm install" en bridge/.');
  }

  const connection = new WebcastPushConnection(session.room, {
    processInitialData: false,
    enableExtendedGiftInfo: true,
    enableWebsocketUpgrade: true,
    requestPollingIntervalMs: 2000,
  });
  session.conn = connection;

  wireEvents(session, connection);

  try {
    await connection.connect();
  } catch (err) {
    const reason = describeError(err);
    log(`no se pudo conectar a @${session.room}: ${reason}`);
    broadcast(session, { type: 'error', message: reason });
    throw new Error(reason);
  }

  try {
    const info = connection.roomInfo;
    session.viewers = info?.viewerCount ?? info?.roomInfo?.user_count ?? null;
    if (session.viewers !== null) broadcast(session, { type: 'viewers', count: session.viewers });
    const title = info?.title || info?.roomInfo?.title;
    if (title) broadcast(session, { type: 'system', text: `Live: ${title}` });
  } catch (e) { /* datos opcionales */ }

  broadcast(session, { type: 'system', text: `Conectado al Live de @${session.room}` });
  log(`conectado a @${session.room}`);
}

function stopSession(session) {
  try { session.conn?.disconnect?.(); } catch (e) { /* noop */ }
  if (session.demoTimer) clearInterval(session.demoTimer);
  state.sessions.delete(session.room);
  log(`sesión cerrada · ${session.room}`);
}

function describeError(err) {
  const msg = String(err?.message || err || 'error desconocido');
  if (/user is not live|offline|not.*live/i.test(msg)) return 'Ese usuario no está en directo ahora mismo.';
  if (/not found|empty room|no room|InvalidUniqueId/i.test(msg)) return 'No se encontró ese usuario o su Live.';
  if (/premium|api key|signature/i.test(msg)) return 'TikTok rechazó la firma del WebSocket. Actualiza la librería o usa una red distinta.';
  if (/ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) return 'Sin conexión a internet desde el puente.';
  return msg;
}

/* ============================================================
   Normalización de eventos
   ============================================================ */

function wireEvents(session, connection) {
  const push = (evt) => {
    session.events += 1;
    state.totalEvents += 1;
    broadcast(session, evt);
  };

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

  connection.on('gift', (data) => {
    // Los regalos con racha emiten muchos eventos repetidos: solo el último interesa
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

  connection.on('social', (data) => {
    if (data.displayType === 'pm_mt_guidance_share' || /share/i.test(data.label || '')) {
      push({ type: 'share', user: data.uniqueId || 'alguien', ts: Date.now() });
    }
  });

  connection.on('follow', (data) => {
    push({ type: 'follow', user: data.uniqueId || 'alguien', ts: Date.now() });
  });

  connection.on('member', (data) => {
    // Muchos "member" son solo entradas: solo avisamos de seguidores nuevos reales
    if (data.actionId === 1) return;
  });

  connection.on('roomUser', (data) => {
    const count = data.viewerCount ?? data.topViewers?.length;
    if (typeof count === 'number') {
      session.viewers = count;
      push({ type: 'viewers', count });
    }
  });

  connection.on('streamEnd', () => {
    push({ type: 'closed' });
    stopSession(session);
  });

  connection.on('disconnected', () => {
    log(`desconectado de @${session.room}`);
    broadcast(session, { type: 'system', text: 'El puente perdió el Live. Reintentando…' });
  });

  connection.on('error', (err) => {
    log(`error del conector: ${err?.message || err}`);
    broadcast(session, { type: 'error', message: describeError(err) });
  });
}

/* ============================================================
   Demostración del propio puente (verificación sin TikTok)
   ============================================================ */

const DEMO_USERS = ['maria_streamer', 'pedro_99', 'luis_gamer', 'sofy_neon', 'dani_gg', 'vale_ok'];
const DEMO_TEXT = [
  'Hola desde el puente de prueba',
  'Se escucha perfecto la voz',
  'Saludos a todos',
  '¿De qué país nos ven?',
  'Esto funciona de maravilla',
];

function emitDemoEvent(session) {
  const roll = Math.random();
  const user = DEMO_USERS[Math.floor(Math.random() * DEMO_USERS.length)];
  if (roll < 0.68) {
    broadcast(session, { type: 'comment', user, text: DEMO_TEXT[Math.floor(Math.random() * DEMO_TEXT.length)] });
  } else if (roll < 0.86) {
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
   Arranque
   ============================================================ */

server.listen(PORT, HOST, () => {
  log(`HexStream Bridge escuchando en http://${HOST}:${PORT}${DEMO ? ' (demo)' : ''}`);
  if (HOST === '0.0.0.0') {
    import('node:os').then(({ networkInterfaces }) => {
      const nets = networkInterfaces();
      for (const name of Object.keys(nets)) {
        for (const net of nets[name] || []) {
          if (net.family === 'IPv4' && !net.internal) {
            log(`  → usa en el móvil: ws://${net.address}:${PORT}`);
          }
        }
      }
    });
  }
});

const shutdown = () => {
  log('cerrando…');
  for (const s of state.sessions.values()) stopSession(s);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref?.();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
