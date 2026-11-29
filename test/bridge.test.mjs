import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeRoom, describeError, server, state } from '../bridge/server.mjs';

test('Bridge normaliza usuarios de TikTok', () => {
  assert.equal(normalizeRoom('@cyberman_o'), 'cyberman_o');
  assert.equal(normalizeRoom('https://www.tiktok.com/@cyberman_o/live'), 'cyberman_o');
  assert.equal(normalizeRoom('   cyberman_o   '), 'cyberman_o');
});

test('Bridge traduce errores de sala no iniciada a mensajes comprensibles', () => {
  const msg1 = describeError(new Error('Failed to retrieve Room ID from all sources.'));
  assert.equal(msg1, 'Ese usuario no está en directo ahora mismo.');

  const msg2 = describeError(new Error('user is not live'));
  assert.equal(msg2, 'Ese usuario no está en directo ahora mismo.');

  const msg3 = describeError(new Error('LIVE has ended'));
  assert.equal(msg3, 'Ese usuario no está en directo ahora mismo.');

  const msg4 = describeError(new Error("The requested user isn't online :("));
  assert.equal(msg4, 'Ese usuario no está en directo ahora mismo.');

  const msg5 = describeError(new Error('User is not online'));
  assert.equal(msg5, 'Ese usuario no está en directo ahora mismo.');

  const msgObj = describeError({
    info: 'Error while connecting',
    exception: new Error("The requested user isn't online :(")
  });
  assert.equal(msgObj, 'Ese usuario no está en directo ahora mismo.');

  const msgGeneric = describeError({ message: 'Algo falló en la red' });
  assert.equal(msgGeneric, 'Algo falló en la red');
  assert.notEqual(describeError({}), '[object Object]');
});

test('Endpoint /status informa correctamente el estado de la sala', async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/status?room=@cyberman_o`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.room, 'cyberman_o');
    assert.equal(typeof body.live, 'boolean');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Servidor HTTP del bridge responde correctamente en /health', async () => {
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'hexstream-bridge');
    assert.equal(body.status, 'healthy');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
