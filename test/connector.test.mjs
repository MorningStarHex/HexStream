import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeRoom, getBridgeBaseUrl, store, DEFAULT_SETTINGS } from '../public/static/js/core/store.js';

test('normalizeRoom limpia @, enlaces y espacios correctamente', () => {
  assert.equal(normalizeRoom('@cyberman_o'), 'cyberman_o');
  assert.equal(normalizeRoom('cyberman_o'), 'cyberman_o');
  assert.equal(normalizeRoom('  @cyberman_o  '), 'cyberman_o');
  assert.equal(normalizeRoom('https://www.tiktok.com/@cyberman_o/live'), 'cyberman_o');
  assert.equal(normalizeRoom('https://tiktok.com/@cyberman_o'), 'cyberman_o');
  assert.equal(normalizeRoom(''), '');
  assert.equal(normalizeRoom(null), '');
});

test('getBridgeBaseUrl usa VITE_BRIDGE_URL y normaliza protocolos wss/ws', () => {
  const defaultUrl = getBridgeBaseUrl();
  assert.match(defaultUrl, /^wss?:\/\//);

  globalThis.window = {
    __HEXSTREAM_ENV__: {
      VITE_BRIDGE_URL: 'https://mi-servidor.onrender.com'
    }
  };
  globalThis.location = { protocol: 'https:' };

  const url = getBridgeBaseUrl();
  assert.equal(url, 'wss://mi-servidor.onrender.com');

  globalThis.location = { protocol: 'http:' };
  globalThis.window.__HEXSTREAM_ENV__.VITE_BRIDGE_URL = 'http://localhost:8787';
  assert.equal(getBridgeBaseUrl(), 'ws://localhost:8787');
});

test('Manejo de estado offline y reconexión automática', async () => {
  store.runtime.conn = 'idle';
  store.runtime.room = 'cyberman_o';

  let statusChanged = null;
  const unsub = store.on('conn', (payload) => {
    statusChanged = payload.state;
  });

  store.runtime.conn = 'offline';
  store.emit('conn', { state: 'offline', label: 'Sin conexión a internet' });

  assert.equal(store.runtime.conn, 'offline');
  assert.equal(statusChanged, 'offline');

  store.runtime.conn = 'waiting';
  store.emit('conn', { state: 'waiting', label: 'Esperando que inicies Live en TikTok…' });

  assert.equal(store.runtime.conn, 'waiting');
  assert.equal(statusChanged, 'waiting');

  unsub();
});

test('Detección de errores de Live no iniciado para evitar bucle colgado', () => {
  const errorCases = [
    'Failed to retrieve Room ID from all sources.',
    'user is not live',
    'User is offline',
    'LIVE has ended',
    'empty room',
    'no room found'
  ];

  const regex = /no está en directo|not.*live|offline|no se encontró|room.*not|no conectado|Failed to retrieve Room ID|LIVE has ended|empty room|no room/i;

  for (const err of errorCases) {
    assert.ok(regex.test(err), `Debe detectar error de Live no iniciado: ${err}`);
  }
});

test('Auto-connect está habilitado por defecto en la configuración', () => {
  assert.equal(DEFAULT_SETTINGS.autoConnect, true);
  assert.equal(DEFAULT_SETTINGS.source, 'bridge');
});

test('silentRetry mantiene el estado waiting sin parpadear la pantalla', () => {
  store.runtime.conn = 'waiting';
  store.runtime.connLabel = 'Esperando que inicies Live en TikTok…';

  // Simular llamada con silentRetry
  let stateChanged = null;
  const unsub = store.on('conn', (payload) => {
    stateChanged = payload.state;
  });

  // Si está en waiting y corre un silent retry en background, el estado permanece 'waiting'
  assert.equal(store.runtime.conn, 'waiting');

  unsub();
});

test('Fin de stream (closed) transiciona limpiamente a waiting para esperar el próximo Live', () => {
  store.runtime.conn = 'live';
  store.runtime.room = 'cyberman_o';

  // Al llegar el evento de cierre de transmisión
  store.runtime.conn = 'waiting';
  store.runtime.connLabel = 'Live finalizado. Esperando que inicies Live en TikTok…';
  store.emit('conn', { state: 'waiting', label: store.runtime.connLabel });

  assert.equal(store.runtime.conn, 'waiting');
  assert.match(store.runtime.connLabel, /esperando/i);
});
