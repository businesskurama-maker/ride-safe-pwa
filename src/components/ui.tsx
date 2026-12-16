import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { distanceM, locState, NEAR_M, STATE_LABEL, type LocState } from '../lib/util'
import { PIN, pinKindForRelation, pinKindForRole, vehicleNoLabel, type PinKind } from '../lib/roles'
import { ACTIVE_TRIP, RELATION_LABEL, type Member } from '../lib/types'
import type { MapPerson } from './MapView'
import { Icon } from './Icons'
import { Avatar } from './Avatar'
import { vehicleName } from '../lib/roles'
import type { DriverCard } from '../lib/types'

// ── Toasts ────────────────────────────────────────────────────────────────
type Toast = { id: number; text: string; tone: 'ok' | 'error' }
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([])
  const push = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random()
    setItems(list => [...list.slice(-2), { id, text, tone }])
    setTimeout(() => setItems(list => list.filter(t => t.id !== id)), tone === 'error' ? 6000 : 3200)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map(t => <div key={t.id} className={`toast ${t.tone}`}><Icon name={t.tone === 'ok' ? 'check' : 'alert'} size={16} />{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  )
}

// ── Modal ─────────────────────────────────────────────────────────────────
export function Modal({ title, onClose, children, tone }: { title: string; onClose: () => void; children: ReactNode; tone?: 'danger' }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="scrim" onClick={onClose}>
      <div className={`card modal ${tone ?? ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <header><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></header>
        {children}
      </div>
    </div>
  )
}

export const StatePill = ({ state }: { state: LocState }) => <span className={`pill ${state}`}><i />{STATE_LABEL[state]}</span>

/** Runs an async action with a busy flag and reports failures as a toast. */
export function useAction() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true)
    try { await fn(); if (okText) toast(okText); return true }
    catch (e) { toast((e as Error).message, 'error'); return false }
    finally { setBusy(false) }
  }, [toast])
  return { busy, run }
}

// ── Page layouts ──────────────────────────────────────────────────────────
/** Map fills the screen. The side panel sits beside it on wide screens and becomes a pull-up sheet on phones. */
export function MapPage({ map, children, sheetTitle, sheetBadge, tall }: { map: ReactNode; children: ReactNode; sheetTitle: string; sheetBadge?: string; tall?: boolean }) {
  const [open, setOpen] = useState(true)
  const [height, setHeight] = useState<number | null>(null)       // set by dragging; null = the normal size
  const page = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null)
  const drag = useRef<{ y: number; h: number; moved: boolean } | null>(null)

  // On phones the panel is a sheet over the map: drag its handle up to the top of the screen or down to close it.
  const isSheet = () => !!side.current && getComputedStyle(side.current).position === 'absolute' && window.innerHeight > window.innerWidth
  const onDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!isSheet()) return
    drag.current = { y: e.clientY, h: side.current!.offsetHeight, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current; if (!d) return
    const dy = d.y - e.clientY
    if (!d.moved && Math.abs(dy) < 6) return
    d.moved = true
    const max = page.current!.clientHeight
    setOpen(true); setHeight(Math.max(46, Math.min(max, d.h + dy)))
  }
  const onUp = () => {
    const d = drag.current; drag.current = null
    if (!d) { setOpen(o => !o); return }               // desktop / landscape: the handle is a plain toggle
    if (!d.moved) { setHeight(null); setOpen(o => !o); return }
    const max = page.current!.clientHeight, h = side.current!.offsetHeight
    if (h < 120) { setHeight(null); setOpen(false) }                 // dragged to the bottom: closed
    else if (h > max * 0.9) setHeight(max)                           // near the top: full screen
  }
  return (
    <div ref={page} className={`map-page ${open ? 'sheet-open' : 'sheet-closed'} ${tall ? 'sheet-tall' : ''} ${height != null && open ? 'sheet-sized' : ''}`}>
      <div className="map-col">{map}</div>
      <aside ref={side} className="side-col" style={height != null && open ? ({ '--sheet-h': `${height}px` } as CSSProperties) : undefined}>
        <button className="sheet-handle" aria-expanded={open} aria-label={`${sheetTitle}. Drag up or down to resize, tap to ${open ? 'close' : 'open'}.`}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setHeight(null); setOpen(o => !o) } }}>
          <i /><b>{sheetTitle}</b>{sheetBadge && <span className="count">{sheetBadge}</span>}<Icon name="chevron" size={18} />
        </button>
        <div className="side-scroll">{children}</div>
      </aside>
    </div>
  )
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string }[] }) {
  return <div className="seg tabs" role="tablist">{items.map(i => <button key={i.id} role="tab" aria-selected={value === i.id} className={value === i.id ? 'on' : ''} onClick={() => onChange(i.id)}>{i.label}</button>)}</div>
}

// ── Location sharing control ──────────────────────────────────────────────
export function SharingCard({ geo, canStop, onStop }: { geo: GeoShare; canStop: boolean; onStop: () => void }) {
  const on = geo.status === 'sharing' || geo.status === 'starting' || geo.status === 'unavailable'
  const blocked = geo.status === 'denied' || geo.status === 'unsupported'
  return (
    <div className={`card share-card ${on ? 'on' : ''} ${blocked ? 'blocked' : ''}`}>
      <span className="share-icon"><Icon name="locate" /></span>
      <div className="share-text">
        <b>{on ? 'Sharing my location' : blocked ? 'Location unavailable' : 'My location is not shared'}</b>
        <small>{geo.message || (on ? 'Updates while this app is open.' : canStop ? 'Let your family see where you are.' : 'Allow location so your family can see you.')}</small>
      </div>
      {!on && !blocked && <button className="btn primary small" onClick={geo.start}>Allow location</button>}
      {blocked && geo.status === 'denied' && <button className="btn ghost small" onClick={geo.start}>Try again</button>}
      {on && canStop && <button className="btn ghost small" onClick={onStop}>Stop</button>}
      {on && !canStop && <span className="pill live"><i />Active</span>}
    </div>
  )
}

// ── Shared derivations ────────────────────────────────────────────────────
export interface CirclePerson { member: Member; name: string; kind: PinKind; color: string; label?: string; state: LocState; updatedAt: string | null; accuracy: number | null }

export function circlePeople(data: AppData, now: number): CirclePerson[] {
  return [...data.members]
    .sort((a, b) => (a.relation === 'parent' ? 0 : 1) - (b.relation === 'parent' ? 0 : 1) || a.joined_at.localeCompare(b.joined_at))
    .map(member => {
      const loc = data.locations.find(l => l.user_id === member.user_id)
      return {
        member, name: member.profile?.full_name ?? 'Family member', kind: pinKindForRelation(member.relation), color: PIN[pinKindForRelation(member.relation)].color,
        label: member.relation === 'parent' ? 'P' : undefined,
        state: locState(loc, now), updatedAt: loc?.latitude != null ? loc.updated_at : null, accuracy: loc?.accuracy_m ?? null,
      }
    })
}

/** Everyone this user may see on the map right now, de-duplicated. */
export function mapPeople(data: AppData, now: number, opts: { drivers: boolean; near?: { lat: number; lng: number } | null }): MapPerson[] {
  const out = new Map<string, MapPerson>()
  const me = data.profile!
  const locOf = (id: string) => data.locations.find(l => l.user_id === id && l.sharing && l.latitude != null && l.longitude != null)
  const add = (p: Omit<MapPerson, 'lat' | 'lng' | 'accuracy' | 'updatedAt' | 'state'>) => {
    const loc = locOf(p.id); if (!loc || out.has(p.id)) return
    out.set(p.id, { ...p, lat: loc.latitude!, lng: loc.longitude!, accuracy: loc.accuracy_m, heading: loc.heading, updatedAt: loc.updated_at, state: locState(loc, now) })
  }
  const driverKind = (id: string): PinKind => pinKindForRole('driver', data.drivers.find(d => d.user_id === id)?.vehicle_type)
  for (const c of circlePeople(data, now))
    add({ id: c.member.user_id, name: c.name, subtitle: RELATION_LABEL[c.member.relation] + (c.member.user_id === me.id ? ' · You' : ''), label: c.label, avatarUrl: c.member.profile?.avatar_url, kind: c.kind })
  if (!data.members.length && me.role !== 'driver')
    add({ id: me.id, name: me.full_name, subtitle: 'You', avatarUrl: me.avatar_url, kind: pinKindForRole(me.role) })
  for (const t of data.trips.filter(t => ACTIVE_TRIP.includes(t.status))) {
    const d = data.people[t.driver_id], r = data.people[t.rider_id]
    if (d && t.driver_id && t.driver_id !== me.id) add({ id: d.id, name: d.full_name, subtitle: `Verified driver · ride for ${r?.full_name ?? 'rider'}`, avatarUrl: d.avatar_url, kind: driverKind(d.id) })
    if (r && t.driver_id === me.id) add({ id: r.id, name: r.full_name, subtitle: 'Your rider', avatarUrl: r.avatar_url, kind: pinKindForRole(r.role) })
  }
  if (me.role === 'driver') add({ id: me.id, name: me.full_name, subtitle: 'You', avatarUrl: me.avatar_url, kind: pinKindForRole('driver', data.driverProfile?.vehicle_type) })
  // Free drivers are shown only within 3 km of the rider (their pickup point or own position).
  const close = (d: DriverCard) => !!opts.near && d.latitude != null && d.longitude != null && distanceM(opts.near, { lat: d.latitude, lng: d.longitude }) <= NEAR_M
  if (opts.drivers) for (const d of data.drivers) if (d.is_online && close(d))
    add({ id: d.user_id, name: d.full_name, subtitle: `Verified driver · ${vehicleNoLabel(d.vehicle_type).toLowerCase()} ${d.trike_police_number ?? 'n/a'}${d.busy ? ' · on a trip' : ''}`, avatarUrl: d.avatar_url, kind: pinKindForRole('driver', d.vehicle_type) })
  // Once the fare is agreed and rider and driver are together, they travel as one pin: the driver's pin with
  // the rider's photo on it. It follows the driver's position; tapping it opens the driver's details.
  for (const t of data.trips) {
    if (!t.driver_id || !(t.status === 'in_progress' || (t.status === 'accepted' && t.fare_confirmed))) continue
    const d = out.get(t.driver_id), r = out.get(t.rider_id)
    if (!d || !r) continue
    if (t.status !== 'in_progress' && distanceM(d, r) > 80) continue      // still apart: the driver is on the way
    const rider = data.people[t.rider_id]
    out.delete(t.rider_id)
    out.set(t.driver_id, { ...d, pair: { name: rider?.full_name ?? r.name, avatarUrl: rider?.avatar_url ?? r.avatarUrl }, subtitle: `On a ride with ${rider?.full_name ?? r.name}` })
  }
  const known = new Set(data.drivers.map(d => d.user_id))
  return [...out.values()].map(p => (known.has(p.id) ? { ...p, noInfo: true } : p))
}

// ── Driver details window (opens when a driver's pin is tapped) ────────────
export function DriverModal({ driver, onClose, children }: { driver: DriverCard; onClose: () => void; children?: ReactNode }) {
  const color = PIN[pinKindForRole('driver', driver.vehicle_type)].color
  const tel = (driver.phone ?? '').replace(/[^0-9+]/g, '')
  return (
    <Modal title="Verified driver" onClose={onClose}>
      <div className="driver-card">
        <ZoomAvatar name={driver.full_name} url={driver.avatar_url} color={color} size={136} />
        <h3>{driver.full_name}<span className="verified"><Icon name="shield" size={14} />Verified</span></h3>
        <span className={`pill ${driver.busy ? 'recent' : driver.is_online ? 'live' : 'off'}`}><i />{driver.busy ? 'On a trip' : driver.is_online ? 'Available now' : 'Offline'}</span>
        <div className="driver-stats">
          <div><b>{driver.safe_rides ?? '—'}</b><small>safe ride{driver.safe_rides === 1 ? '' : 's'} delivered</small></div>
          <div><b>{driver.rating_count ? `★ ${Number(driver.rating_avg).toFixed(1)}` : 'New'}</b><small>{driver.rating_count ? `${driver.rating_count} rating${driver.rating_count === 1 ? '' : 's'}` : 'no ratings yet'}</small></div>
        </div>
        <dl className="kv">
          <dt>Vehicle</dt><dd>{vehicleName(driver.vehicle_type)}</dd>
          <dt>{vehicleNoLabel(driver.vehicle_type)}</dt><dd><b>{driver.trike_police_number ?? '—'}</b></dd>
          <dt>Colour / description</dt><dd>{driver.vehicle_desc || '—'}</dd>
          <dt>Contact number</dt><dd>{tel ? <a href={`tel:${tel}`}>{driver.phone}</a> : '—'}</dd>
        </dl>
        {tel && <a className="btn ghost" href={`tel:${tel}`}><Icon name="phone" size={17} />Call driver</a>}
        {children}
      </div>
    </Modal>
  )
}

/** A photo that opens large when tapped and closes when tapped again. */
export function ZoomAvatar({ name, url, color, size }: { name?: string | null; url?: string | null; color?: string; size: number }) {
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!big) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setBig(false) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [big])
  if (!url) return <Avatar name={name} url={url} color={color} size={size} />
  return <>
    <button type="button" className="zoom-avatar" aria-label={`Enlarge photo of ${name ?? 'driver'}`} onClick={() => setBig(true)}>
      <Avatar name={name} url={url} color={color} size={size} /><span className="zoom-hint"><Icon name="plus" size={12} /></span>
    </button>
    {big && <div className="photo-zoom" role="dialog" aria-modal="true" aria-label={`Photo of ${name ?? 'driver'}`} onClick={() => setBig(false)}>
      <img src={url} alt={name ?? 'Driver'} referrerPolicy="no-referrer" />
      <b>{name}</b><small>Tap anywhere to go back</small>
    </div>}
  </>
}
