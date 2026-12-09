import { useMemo, useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { rpc, supabase } from '../lib/supabase'
import { ACTIVE_TRIP, type DriverCard, type SavedPlace } from '../lib/types'
import { distanceM, fmtDistance } from '../lib/util'
import { PIN, pinKindForRole, vehicleName, vehicleNoLabel } from '../lib/roles'
import { Avatar } from '../components/Avatar'
import { Icon, type IconName } from '../components/Icons'
import { MapView, type MapPin } from '../components/MapView'
import { mapPeople, useAction } from '../components/ui'
import { TripPanel } from './TripPanel'

const PLACE_ICON: Record<SavedPlace['kind'], IconName> = { home: 'home', school: 'school', work: 'pin', other: 'pin' }
interface Dest { label: string; lat: number | null; lng: number | null }

/** Rider side: choose a verified driver on the map, book, then follow the trip. */
export function Rides({ data, geo, now }: { data: AppData; geo: GeoShare; now: number }) {
  const { busy, run } = useAction()
  const me = data.profile!
  const [driverId, setDriverId] = useState<string | null>(null)
  const [dest, setDest] = useState<Dest>({ label: '', lat: null, lng: null })
  const [note, setNote] = useState('')
  const [tapped, setTapped] = useState<{ lat: number; lng: number } | null>(null)
  const [savingKind, setSavingKind] = useState<SavedPlace['kind'] | null>(null); const [placeLabel, setPlaceLabel] = useState('')

  const myTrips = data.trips.filter(t => t.rider_id === me.id)
  const active = myTrips.find(t => ACTIVE_TRIP.includes(t.status))
  const lastDone = myTrips.find(t => t.status === 'completed' && now - new Date(t.ended_at ?? t.created_at).getTime() < 12 * 3600_000)
  const lastFailed = !active && myTrips[0] && ['declined', 'expired'].includes(myTrips[0].status) && now - new Date(myTrips[0].created_at).getTime() < 15 * 60_000 ? myTrips[0] : null
  const here = geo.fix

  const drivers = useMemo(() => [...data.drivers]
    .map(d => ({ d, dist: here && d.latitude != null && d.longitude != null ? distanceM({ lat: here.lat, lng: here.lng }, { lat: d.latitude, lng: d.longitude }) : null }))
    .sort((a, b) => Number(b.d.is_trusted) - Number(a.d.is_trusted) || Number(b.d.is_online) - Number(a.d.is_online) || (a.dist ?? 1e12) - (b.dist ?? 1e12)),
    [data.drivers, here?.lat, here?.lng])
  const chosen: DriverCard | undefined = data.drivers.find(d => d.user_id === driverId)

  const pins: MapPin[] = []
  if (active) {
    pins.push({ id: 'pickup', kind: 'pickup', lat: active.pickup_lat, lng: active.pickup_lng, label: active.pickup_label })
    if (active.dest_lat != null && active.dest_lng != null) pins.push({ id: 'dest', kind: 'dest', lat: active.dest_lat, lng: active.dest_lng, label: active.dest_label })
  } else {
    if (dest.lat != null && dest.lng != null) pins.push({ id: 'dest', kind: 'dest', lat: dest.lat, lng: dest.lng, label: dest.label || 'Destination' })
    for (const p of data.places) if (!(p.latitude === dest.lat && p.longitude === dest.lng)) pins.push({ id: p.id, kind: 'place', lat: p.latitude, lng: p.longitude, label: p.label })
  }

  async function book(e: FormEvent) {
    e.preventDefault()
    if (!chosen || !here) return
    const ok = await run(async () => {
      await rpc('request_trip', {
        p_driver: chosen.user_id, p_pickup_lat: here.lat, p_pickup_lng: here.lng, p_pickup_label: 'My current location',
        p_dest_lat: dest.lat, p_dest_lng: dest.lng, p_dest_label: dest.label.trim(), p_note: note.trim() || null,
      })
      await data.reload()
    }, 'Request sent to the driver')
    if (ok) { setDriverId(null); setNote('') }
  }
  async function savePlace(e: FormEvent) {
    e.preventDefault()
    const at = tapped ?? (here ? { lat: here.lat, lng: here.lng } : null)
    if (!at || !savingKind) return
    await run(async () => {
      const { error } = await supabase.from('saved_places').insert({ kind: savingKind, label: placeLabel.trim(), latitude: at.lat, longitude: at.lng })
      if (error) throw new Error(error.message)
      setSavingKind(null); setPlaceLabel(''); setTapped(null); await data.reload()
    }, 'Place saved')
  }
  const toggleTrust = (d: DriverCard) => run(async () => { await rpc('set_trusted_driver', { p_driver: d.user_id, p_trusted: !d.is_trusted }); await data.reload() }, d.is_trusted ? 'Removed from trusted drivers' : 'Saved as a trusted driver')

  return (
    <div className="page map-page">
      <div className="map-col">
        <MapView people={mapPeople(data, now, { drivers: !active })} pins={pins} selectedId={active ? active.driver_id : driverId} now={now}
          onSelect={id => { if (!active && data.drivers.some(d => d.user_id === id)) setDriverId(id) }}
          onMapTap={active ? undefined : (lat, lng) => setTapped({ lat, lng })}
          title={active ? 'Your ride' : `${data.drivers.filter(d => d.is_online).length} verified driver${data.drivers.filter(d => d.is_online).length === 1 ? '' : 's'} online`}
          emptyHint="Allow location to see yourself and nearby verified drivers." />
      </div>

      <aside className="side-col">
        {active && <TripPanel trip={active} data={data} view="rider" />}
        {!active && lastDone && <TripPanel trip={lastDone} data={data} view="rider" />}
        {lastFailed && <div className="note error" role="status">{lastFailed.status === 'declined' ? 'The driver declined your last request.' : 'The driver did not answer in time.'} Choose another driver below.</div>}

        {!active && <>
          {!here && <div className="card share-card"><span className="share-icon"><Icon name="locate" /></span>
            <div className="share-text"><b>Turn on your location to book</b><small>{geo.message || 'Your pickup point is your current position.'}</small></div>
            <button className="btn primary small" onClick={geo.start}>Allow location</button></div>}

          {chosen && <form className="card book-card" onSubmit={book}>
            <header><h3>Book this driver</h3><button type="button" className="icon-btn" aria-label="Close" onClick={() => setDriverId(null)}><Icon name="x" /></button></header>
            <div className="trip-person">
              <Avatar name={chosen.full_name} url={chosen.avatar_url} color={PIN[pinKindForRole('driver', chosen.vehicle_type)].color} size={46} />
              <div><b>{chosen.full_name}<span className="verified"><Icon name="shield" size={13} />Verified</span></b>
                <small>{vehicleName(chosen.vehicle_type)} · {vehicleNoLabel(chosen.vehicle_type)} <b>{chosen.trike_police_number ?? '—'}</b>{chosen.vehicle_desc ? ` · ${chosen.vehicle_desc}` : ''}{chosen.rating_count ? ` · ★ ${Number(chosen.rating_avg).toFixed(1)} (${chosen.rating_count})` : ' · New driver'}</small></div>
            </div>
            <span className="label">Where to?</span>
            <div className="chips">
              {data.places.map(p => <button type="button" key={p.id} className={dest.lat === p.latitude && dest.lng === p.longitude ? 'on' : ''} onClick={() => setDest({ label: p.label, lat: p.latitude, lng: p.longitude })}><Icon name={PLACE_ICON[p.kind]} size={15} />{p.label}</button>)}
              {tapped && <button type="button" className={dest.lat === tapped.lat ? 'on' : ''} onClick={() => setDest({ label: dest.label || 'Pinned place', lat: tapped.lat, lng: tapped.lng })}><Icon name="pin" size={15} />Pin on map</button>}
            </div>
            <label>Destination name<input required minLength={2} maxLength={120} value={dest.label} onChange={e => setDest({ ...dest, label: e.target.value })} placeholder="e.g. Home, School gate, Robinsons" /></label>
            <label>Note for the driver (optional)<input maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. I'm at the blue gate" /></label>
            <p className="fine">Pickup is your current location. Agree on the fare in the booking chat and pay in cash. {data.family ? 'Your family circle is told about this ride.' : ''}</p>
            <button className="btn primary" disabled={busy || !here || !chosen.is_online || chosen.busy}>{!chosen.is_online ? 'Driver is offline' : chosen.busy ? 'Driver is on another trip' : busy ? 'Sending…' : 'Send ride request'}</button>
          </form>}

          <section className="card">
            <header><h3>Verified drivers</h3><span className="count">{drivers.length}</span></header>
            {!drivers.length && <p className="muted">No verified drivers are online near you right now. Drivers you save as trusted always appear here.</p>}
            <div className="member-list">
              {drivers.map(({ d, dist }) => (
                <div key={d.user_id} className={`member-row as-div ${driverId === d.user_id ? 'on' : ''}`}>
                  <button className="row-main" onClick={() => setDriverId(d.user_id)}>
                    <Avatar name={d.full_name} url={d.avatar_url} color={PIN[pinKindForRole('driver', d.vehicle_type)].color} size={38} />
                    <span className="member-main"><b>{d.full_name}</b>
                      <small>{vehicleName(d.vehicle_type)} · {d.trike_police_number ?? '—'} · {d.rating_count ? `★ ${Number(d.rating_avg).toFixed(1)}` : 'New'}{dist != null ? ` · ${fmtDistance(dist)}` : ''}</small></span>
                    <span className={`pill ${d.busy ? 'recent' : d.is_online ? 'live' : 'off'}`}><i />{d.busy ? 'On a trip' : d.is_online ? 'Online' : 'Offline'}</span>
                  </button>
                  <button className={`icon-btn star ${d.is_trusted ? 'on' : ''}`} disabled={busy} aria-pressed={d.is_trusted} aria-label={d.is_trusted ? `Remove ${d.full_name} from trusted drivers` : `Save ${d.full_name} as a trusted driver`} onClick={() => toggleTrust(d)}><Icon name="star" size={18} fill={d.is_trusted} /></button>
                </div>
              ))}
            </div>
          </section>

          <section className="card">
            <header><h3>My places</h3></header>
            <div className="chips">
              {data.places.map(p => <span key={p.id} className="chip-static"><Icon name={PLACE_ICON[p.kind]} size={15} />{p.label}
                <button aria-label={`Delete ${p.label}`} onClick={() => run(async () => { const { error } = await supabase.from('saved_places').delete().eq('id', p.id); if (error) throw new Error(error.message); await data.reload() })}><Icon name="x" size={13} /></button></span>)}
            </div>
            {savingKind ? <form className="inline-form" onSubmit={savePlace}>
              <input required minLength={1} maxLength={60} value={placeLabel} onChange={e => setPlaceLabel(e.target.value)} aria-label="Place name" autoFocus />
              <button className="btn primary small" disabled={busy || !(tapped || here)}>Save</button>
              <button type="button" className="btn ghost small" onClick={() => setSavingKind(null)}>Cancel</button>
            </form> : <div className="row wrap">
              {(['home', 'school', 'other'] as const).map(k => <button key={k} className="btn ghost small" disabled={!(tapped || here)} onClick={() => { setSavingKind(k); setPlaceLabel(k === 'home' ? 'Home' : k === 'school' ? 'School' : '') }}><Icon name={PLACE_ICON[k]} size={15} />Save {k === 'other' ? 'a place' : k}</button>)}
            </div>}
            <p className="fine">{tapped ? 'Saving the point you tapped on the map.' : 'Saves where you are now. Tap the map first to save a different point.'}</p>
          </section>
        </>}
      </aside>
    </div>
  )
}
