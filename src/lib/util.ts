import type { LocationRow } from './types'

export const APP_VERSION = '1.14.0'

export const initials = (name?: string | null) =>
  (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0] ?? '').join('').toUpperCase() || '?'

export type LocState = 'live' | 'recent' | 'stale' | 'off'
/** A position is only "live" when it was reported in the last 45 seconds. */
export function locState(loc: Pick<LocationRow, 'sharing' | 'latitude' | 'longitude' | 'updated_at'> | undefined | null, now = Date.now()): LocState {
  if (!loc || !loc.sharing || loc.latitude == null || loc.longitude == null) return 'off'
  const age = now - new Date(loc.updated_at).getTime()
  if (!Number.isFinite(age)) return 'off'
  if (age < 45_000) return 'live'
  if (age < 180_000) return 'recent'
  return 'stale'
}
export const STATE_LABEL: Record<LocState, string> = {
  live: 'Live now', recent: 'Seen recently', stale: 'Last known', off: 'Not sharing',
}

export function timeAgo(ts?: string | null, now = Date.now()): string {
  if (!ts) return 'No location yet'
  const s = Math.max(0, Math.floor((now - new Date(ts).getTime()) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`
  return `${Math.floor(s / 86400)} d ago`
}

export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
export const fmtDistance = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)

const MEMBER_COLORS = ['#19B5FE', '#FF8A1F', '#06D7A0', '#F04770', '#FFD167', '#B58CFF', '#4DD0E1', '#FF6FB5']
/** Stable, distinct colour per person (by position in the sorted circle). */
export const memberColor = (index: number) => MEMBER_COLORS[index % MEMBER_COLORS.length]

export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
export const formatCode = (code: string) => normalizeCode(code).replace(/(.{4})(?=.)/g, '$1-')
export const isCompleteCode = (raw: string) => /^[A-HJ-NP-Z2-9]{16}$/.test(normalizeCode(raw))

export const escapeHtml = (text: unknown) =>
  String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** Throttle helper for GPS writes: true when enough time has passed since the last send. */
export const shouldPublish = (lastSentAt: number, now: number, minGapMs = 5000) => now - lastSentAt >= minGapMs

/** Riders and drivers only see each other on the map, and only get each other's bookings, within this distance. */
export const NEAR_M = 3000
export const peso = (n: number | null | undefined) => (n == null ? '—' : `₱${Number(n).toFixed(Number(n) % 1 ? 2 : 0)}`)
export const clock = (ts: string) => new Date(ts).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })
