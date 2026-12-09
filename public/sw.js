// RIDE-SAFE service worker: caches the app shell only.
// Locations, chat, sign-in and map tiles are NEVER cached, so nothing stale can look live.
const CACHE = 'ridesafe-shell-v10'
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/logo.png', '/icons/emblem.png']

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const req = event.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return   // Supabase + OSM go straight to the network
  if (req.mode === 'navigate') {
    if (url.pathname === '/privacy.html') return
    event.respondWith(fetch(req).catch(() => caches.match('/')))
    return
  }
  if (/\.(js|css)$/.test(url.pathname)) {                                    // network first, cached copy when offline
    event.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
      return res
    }).catch(() => caches.match(req)))
    return
  }
  if (/\.(png|webp|svg|woff2?|webmanifest)$/.test(url.pathname)) {
    event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
      return res
    })))
  }
})
