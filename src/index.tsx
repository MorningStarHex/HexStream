import { Hono } from 'hono'
import { cors } from 'hono/cors'

import head from './shell/head.html?raw'
import views from './shell/views.html?raw'
import tail from './shell/tail.html?raw'

const shell = `${head}${views}${tail}`

const app = new Hono()

app.use('/api/*', cors())

app.get('/health', (c) =>
  c.json({
    ok: true,
    app: 'hexstream',
    version: '1.0.0',
    time: new Date().toISOString(),
  })
)

/**
 * Configuración pública de la app (no hay secretos: la conexión al Live
 * ocurre en el dispositivo o mediante el puente local del usuario).
 */
app.get('/api/config', (c) =>
  c.json({
    name: 'HexStream',
    version: '1.0.0',
    tts: 'device-native',
    alerts: ['gift', 'share', 'follow'],
    alertSpeech: false,
    sources: ['demo', 'bridge'],
    bridgeHint: 'ws://<ip-local>:8787',
  })
)

app.get('/', (c) => {
  return c.html(shell, 200, {
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  })
})

// SPA fallback: cualquier ruta desconocida vuelve al panel
app.get('*', (c) => c.html(shell, 200, { 'Cache-Control': 'no-cache' }))

export default app
