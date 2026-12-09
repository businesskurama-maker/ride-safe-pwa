import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}

// An open app never reloads by itself, so phones kept running old versions for hours. Compare the script this
// page is running with the one the server now serves; when they differ, reload the next time the app is opened
// or brought back to the screen (never in the middle of typing).
if (import.meta.env.PROD) {
  const mine = [...document.scripts].map(s => s.getAttribute('src') || '').find(s => /\/assets\/index-.*\.js$/.test(s))
  let stale = false
  const check = async () => {
    if (!mine || !navigator.onLine) return
    try {
      const html = await (await fetch('/?v=' + Date.now(), { cache: 'no-store' })).text()
      const now = (html.match(/\/assets\/index-[^"']+\.js/) || [])[0]
      if (now && now !== mine) stale = true
    } catch { /* offline: try again later */ }
  }
  const typing = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) }
  setInterval(() => { check().then(() => { if (stale && !typing() && document.visibilityState === 'hidden') location.reload() }) }, 5 * 60_000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    check().then(() => { if (stale && !typing()) location.reload() })
  })
}
