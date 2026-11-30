/* ============================================================
   HexStream · app.js
   Arranque: estado, TTS, UI, service worker
   ============================================================ */

import { store } from './core/store.js';
import { tts, unlockAudio, isTtsSupported } from './core/audio.js';
import {
  bindUI,
  syncAll,
  goto,
  startUptimeTicker,
  toast,
  autoConnectSession,
  lookupCreatorProfile,
  updateCreatorCard,
} from './ui.js';

function boot() {
  store.load();
  tts.init();

  // Warmup preventivo del servidor Render en segundo plano
  try {
    fetch('https://hexstream.onrender.com/health', { mode: 'cors' }).catch(() => {});
  } catch (e) {
    /* silencioso */
  }

  // Pintar estado inicial antes de enlazar (evita parpadeos)
  syncAll();
  bindUI();
  syncAll();
  startUptimeTicker();

  // Cargar perfil cacheado inmediatamente
  if (store.runtime.profile) {
    updateCreatorCard(store.runtime.profile);
  }

  // Mini animación de entrada / Splash
  const splash = document.getElementById('splash-intro');
  if (splash) {
    const hideSplash = () => splash.classList.add('is-hidden');
    setTimeout(hideSplash, 1400);
    splash.addEventListener('click', hideSplash, { once: true });
  }

  // Vista desde la URL (?view=queue)
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  if (view && ['panel', 'voice', 'alerts', 'queue'].includes(view)) goto(view);

  // El audio móvil requiere un gesto: desbloqueamos al primer toque
  const unlockOnce = () => {
    unlockAudio();
    tts.loadVoices();
    document.removeEventListener('pointerdown', unlockOnce);
    document.removeEventListener('keydown', unlockOnce);
  };
  document.addEventListener('pointerdown', unlockOnce, { passive: true });
  document.addEventListener('keydown', unlockOnce);

  // Re-sincronizar la UI cuando el sistema agregue voces tarde
  if (window.speechSynthesis) {
    setTimeout(() => { tts.loadVoices(); syncAll(); }, 900);
  }

  // Aviso si el navegador no soporta TTS
  if (!isTtsSupported()) {
    toast('Este navegador no soporta lectura por voz. Usa Chrome en Android.', 'error', 7000);
  }

  // Guardar ajustes al salir
  window.addEventListener('pagehide', () => {
    store.save();
    tts.stop();
  });

  // Reconocimiento y auto-conexión del creador
  const savedRoom = (store.settings.room || 'cyberman_o').trim().replace(/^@+/, '');
  if (savedRoom) {
    lookupCreatorProfile(savedRoom);
    if (store.settings.autoConnect !== false) {
      setTimeout(() => {
        autoConnectSession(savedRoom);
      }, 1200);
    }
  }

  store.emit('boot', store.settings);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}

// Service worker (PWA instalable + offline básico)
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/static/sw.js').catch(() => {
      /* silencioso: la app funciona sin caché */
    });
  });
}
