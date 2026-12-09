import { useEffect, useRef, useState } from 'react'

export interface PlaceHit { id: string; name: string; detail: string; lat: number; lng: number; saved?: boolean }

// Place search uses OpenStreetMap's free Nominatim service. Its fair-use rule is at most one request a second
// and no search on every keystroke, so a search only runs after the rider pauses typing, results are cached,
// and requests are spaced out. Results are limited to the area around the rider.
const cache = new Map<string, PlaceHit[]>()
let lastCall = 0

async function searchOsm(q: string, near: { lat: number; lng: number }, signal: AbortSignal): Promise<PlaceHit[]> {
  const key = `${q.toLowerCase()}|${near.lat.toFixed(1)},${near.lng.toFixed(1)}`
  const hit = cache.get(key); if (hit) return hit
  const wait = lastCall + 1100 - Date.now()
  if (wait > 0) await new Promise(r => setTimeout(r, wait))
  if (signal.aborted) return []
  lastCall = Date.now()
  const d = 0.4   // about 45 km each way
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=ph&bounded=1&addressdetails=1' +
    `&viewbox=${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}&q=${encodeURIComponent(q)}`
  const res = await fetch(url, { signal, headers: { 'Accept-Language': 'en' } })
  if (!res.ok) throw new Error('search')
  const rows = (await res.json()) as { place_id: number; lat: string; lon: string; name?: string; display_name: string; address?: Record<string, string> }[]
  const out = rows.map(r => {
    const parts = r.display_name.split(', ')
    const name = r.name || parts[0]
    const a = r.address ?? {}
    const detail = [a.road, a.suburb || a.neighbourhood || a.quarter || a.village, a.city || a.town || a.municipality].filter((x, i, all) => x && x !== name && all.indexOf(x) === i).join(' · ') || parts.slice(1, 3).join(' · ')
    return { id: 'osm-' + r.place_id, name, detail, lat: Number(r.lat), lng: Number(r.lon) }
  })
  cache.set(key, out)
  return out
}

/** Suggestions for what the rider typed: their saved and recent places at once, map results after a short pause. */
export function usePlaceSearch(query: string, near: { lat: number; lng: number }, local: PlaceHit[]) {
  const [remote, setRemote] = useState<PlaceHit[]>([])
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')
  const q = query.trim()
  const nearRef = useRef(near); nearRef.current = near
  useEffect(() => {
    setRemote([])
    if (q.length < 3) { setState('idle'); return }
    setState('loading')
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      searchOsm(q, nearRef.current, ctrl.signal).then(r => { if (!ctrl.signal.aborted) { setRemote(r); setState('idle') } })
        .catch(() => { if (!ctrl.signal.aborted) setState('error') })
    }, 650)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [q])
  const mine = q ? local.filter(p => p.name.toLowerCase().includes(q.toLowerCase())) : local
  const seen = new Set(mine.map(p => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`))
  return { hits: [...mine.slice(0, 5), ...remote.filter(p => !seen.has(`${p.lat.toFixed(4)},${p.lng.toFixed(4)}`))], state, typedEnough: q.length >= 3 }
}
