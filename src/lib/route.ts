import { useEffect, useRef, useState } from 'react'
import type { AppData } from '../data'
import type { Trip } from './types'
import { distanceM } from './util'

export interface LL { lat: number; lng: number }
export interface RouteLine { coords: [number, number][]; road: boolean; distanceM: number; from: LL; to: LL }

/**
 * Line from a live position to a target. Tries a road route (public OSRM demo server, free, best effort);
 * if that is unreachable it falls back to a straight line, so something truthful is always drawn.
 * Requests are limited to one per ~12 seconds and only after moving about 30 metres.
 */
export function useRoute(from: LL | null, to: LL | null): RouteLine | null {
  const [line, setLine] = useState<RouteLine | null>(null)
  const last = useRef<{ at: number; from: LL; toKey: string } | null>(null)
  const fromKey = from ? `${from.lat.toFixed(4)},${from.lng.toFixed(4)}` : ''
  const toKey = to ? `${to.lat.toFixed(5)},${to.lng.toFixed(5)}` : ''

  useEffect(() => {
    if (!from || !to) { setLine(null); last.current = null; return }
    const straight: RouteLine = { coords: [[from.lng, from.lat], [to.lng, to.lat]], road: false, distanceM: distanceM(from, to), from, to }
    const prev = last.current
    const movedFar = !prev || prev.toKey !== toKey || distanceM(prev.from, from) > 30
    const recently = prev && Date.now() - prev.at < 12000 && prev.toKey === toKey
    if (!movedFar || recently) {
      // keep the previous road shape but move its start to the live position
      setLine(l => (l && l.road && prev?.toKey === toKey ? { ...l, coords: [[from.lng, from.lat], ...l.coords.slice(1)], from } : l ?? straight))
      return
    }
    last.current = { at: Date.now(), from, toKey }
    setLine(l => l ?? straight)
    let cancelled = false
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 6000)
    fetch(`https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`, { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('route'))))
      .then(j => {
        const r = j?.routes?.[0]
        if (cancelled || !r?.geometry?.coordinates?.length) throw new Error('route')
        setLine({ coords: [[from.lng, from.lat], ...r.geometry.coordinates, [to.lng, to.lat]], road: true, distanceM: r.distance, from, to })
      })
      .catch(() => { if (!cancelled) setLine(straight) })
      .finally(() => clearTimeout(timer))
    return () => { cancelled = true; ctrl.abort(); clearTimeout(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromKey, toKey])
  return line
}

/** Which two points the line should join for a trip, from the viewer's data (only positions RLS lets them see). */
export function tripEnds(trip: Trip | undefined | null, data: AppData): { from: LL | null; to: LL | null; leg: 'preview' | 'pickup' | 'ride' } {
  if (!trip) return { from: null, to: null, leg: 'preview' }
  const pos = (id: string | null) => {
    const l = id ? data.locations.find(x => x.user_id === id && x.sharing && x.latitude != null && x.longitude != null) : undefined
    return l ? { lat: l.latitude!, lng: l.longitude! } : null
  }
  const pickup = { lat: trip.pickup_lat, lng: trip.pickup_lng }, dest = { lat: trip.dest_lat, lng: trip.dest_lng }
  if (trip.status === 'in_progress') return { from: pos(trip.rider_id) ?? pos(trip.driver_id) ?? pickup, to: dest, leg: 'ride' }
  if (trip.status === 'accepted') { const d = pos(trip.driver_id); return d ? { from: d, to: pickup, leg: 'pickup' } : { from: pickup, to: dest, leg: 'preview' } }
  return { from: pickup, to: dest, leg: 'preview' }
}
