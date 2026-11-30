// Expose Vite environment variables to client modules
if (typeof window !== 'undefined') {
  (window as any).__HEXSTREAM_ENV__ = {
    VITE_BRIDGE_URL: import.meta.env.VITE_BRIDGE_URL || 'https://hexstream.onrender.com',
    VITE_TIKTOK_BRIDGE_URL: import.meta.env.VITE_TIKTOK_BRIDGE_URL || import.meta.env.VITE_BRIDGE_URL || 'https://hexstream.onrender.com',
  };
}

import head from './shell/head.html?raw'
import views from './shell/views.html?raw'
import tail from './shell/tail.html?raw'

const doc = `${head}${views}${tail}`
const parsed = new DOMParser().parseFromString(doc, 'text/html')
document.documentElement.lang = parsed.documentElement.lang || 'es'

// Copy head elements without removing critical styles
const headElements = Array.from(parsed.head.children)
for (const el of headElements) {
  if (el.tagName === 'TITLE') {
    document.title = el.textContent || document.title
  } else {
    document.head.appendChild(el.cloneNode(true))
  }
}

// In body, preserve existing splash-intro and append app shell into #root
const root = document.getElementById('root') || document.body
const bodyElements = Array.from(parsed.body.children)
for (const el of bodyElements) {
  if (el.id === 'splash-intro') continue
  root.appendChild(el.cloneNode(true))
}

import('/src/../public/static/js/app.js')
