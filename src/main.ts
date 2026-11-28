import head from './shell/head.html?raw'
import views from './shell/views.html?raw'
import tail from './shell/tail.html?raw'

const doc = `${head}${views}${tail}`
const parsed = new DOMParser().parseFromString(doc, 'text/html')
document.documentElement.lang = parsed.documentElement.lang || 'es'
document.head.innerHTML = parsed.head.innerHTML
document.body.innerHTML = parsed.body.innerHTML

import('/src/../public/static/js/app.js')
