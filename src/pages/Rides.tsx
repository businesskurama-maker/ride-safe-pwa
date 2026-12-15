import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { rpc, supabase } from '../lib/supabase'
import { ACTIVE_TRIP, type DriverCard, type SavedPlace } from '../lib/types'
import { distanceM, fmtDistance, NEAR_M } from '../lib/util'
import { PIN, pinKindForRole, vehicleName } from '../lib/roles'
import { tripEnds, useRoute } from '../lib/route'
import { usePlaceSearch, type PlaceHit } from '../lib/places'
import { FARE, suggestFare } from '../lib/fare'
import { peso } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon, type IconName } from '../components/Icons'
import { MapView, type MapPin } from '../components/MapView'
import { DriverModal, MapPage, mapPeople, useAction } from '../components/ui'
import { TripPanel } from './TripPanel'

const PLACE_ICON: Record<SavedPlace['kind'], IconName> = { home: 'home', school: 'school', work: 'pin', other: 'pin' }
interface Point { label: string; lat: number; lng: number; pinned?: boolean }

/** Text box with a drop-down of places: saved and recent ones at once, map search results after a short pause. */
function PlaceInput({ value, onType, onPick, near, local, placeholder, label, picked }: {
  value: string; onType: (v: string) => void; onPick: (p: PlaceHit) => void; near: { lat: number; lng: number }; local: PlaceHit[]; placeholder: string; label: string; picked: boolean
}) {
  const [open, setOpen] = useState(false)
  const { hits, state, typedEnough } = usePlaceSearch(open && !picked ? value : '', near, local)
  const show = open && !picked && (hits.length > 0 || typedEnough)
  return (
    <div className="place-input">
      <input value={value} maxLength={120} placeholder={placeholder} aria-label={label} autoComplete="off" role="combobox" aria-expanded={show} aria-controls={label + '-list'}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} onChange={e => { onType(e.target.value); setOpen(true) }} />
      {show && <ul className="place-menu" id={label + '-list'} role="listbox">
        {hits.map(h => <li key={h.id} role="option" aria-selected="false"><button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { onPick(h); setOpen(false) }}>
          <Icon name={h.saved ? 'star' : 'pin'} size={15} /><span><b>{h.name}</b>{h.detail && <small>{h.detail}</small>}</span></button></li>)}
        {state === 'loading' && <li className="place-hint">Searching…</li>}
        {state === 'error' && <li className="place-hint">Search is not available right now. Tap the map to set the place.</li>}
        {state === 'idle' && typedEnough && !hits.length && <li className="place-hint">No place found nearby. Try another name, or tap the map.</li>}
      </ul>}
    </div>
  )
}

/** Rider side: set pickup and destination, propose a fare, then offer it to one driver or to any verified driver. */
export function Rides({ data, geo, now }: { data: AppData; geo: GeoShare; now: number }) {
  const { busy, run } = useAction()
  const me = data.profile!
  const here = geo.fix
  const [driverId, setDriverId] = useState<string | null>(null)
  const [pickup, setPickup] = useState<Point | null>(null)       // null = use my live location
  const [dest, setDest] = useState<Point | null>(null)
  const [destName, setDestName] = useState(''); const [pickName, setPickName] = useState('')
  const [fare, setFare] = useState(''); const [note, setNote] = useState(''); const [luggage, setLuggage] = useState(false)
  const [tab, setTab] = useState<'book' | 'drivers' | 'records'>('book')
  const [recordId, setRecordId] = useState<string | null>(null)
  const [viewId, setViewId] = useState<string | null>(null); const [saving, setSaving] = useState(false)
  const viewing = data.drivers.find(d => d.user_id === viewId)

  const myTrips = data.trips.filter(t => t.rider_id === me.id)
  const active = myTrips.find(t => ACTIVE_TRIP.includes(t.status))
  const lastDone = myTrips.find(t => t.status === 'completed' && now - new Date(t.ended_at ?? t.created_at).getTime() < 12 * 3600_000)
  const lastFailed = !active && myTrips[0] && ['declined', 'expired'].includes(myTrips[0].status) && now - new Date(myTrips[0].created_at).getTime() < 20 * 60_000 ? myTrips[0] : null

  const near = here ? { lat: here.lat, lng: here.lng } : { lat: 11.2433, lng: 125.004 }
  const localPlaces: PlaceHit[] = useMemo(() => {
    const out: PlaceHit[] = data.places.map(p => ({ id: p.id, name: p.label, detail: 'Saved place', lat: p.latitude, lng: p.longitude, saved: true }))
    for (const t of myTrips) if (!out.some(o => o.name.toLowerCase() === t.dest_label.toLowerCase())) out.push({ id: 'trip-' + t.id, name: t.dest_label, detail: 'Recent destination', lat: t.dest_lat, lng: t.dest_lng })
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.places, data.trips])
  const from: Point | null = pickup ?? (here && !pickName.trim() ? { label: 'My current location', lat: here.lat, lng: here.lng } : null)
  const drivers = useMemo(() => [...data.drivers]
    .map(d => ({ d, dist: from && d.latitude != null && d.longitude != null ? distanceM(from, { lat: d.latitude, lng: d.longitude }) : null }))
    .map(x => ({ ...x, near: x.dist != null && x.dist <= NEAR_M }))
    .filter(x => x.near || x.d.is_trusted)                     // only drivers within 3 km, plus saved trusted drivers
    .sort((a, b) => Number(b.near) - Number(a.near) || Number(b.d.is_trusted) - Number(a.d.is_trusted) || Number(b.d.is_online) - Number(a.d.is_online) || (a.dist ?? 1e12) - (b.dist ?? 1e12)),
    [data.drivers, from?.lat, from?.lng])
  const isNear = (id?: string | null) => drivers.some(x => x.d.user_id === id && x.near)
  // The ride record: finished rides of mine and (for a family) of everyone in the circle, with the driver of each.
  const records = data.trips.filter(t => !!t.driver_id && (t.status === 'completed' || (t.status === 'cancelled' && !!t.accepted_at)))
  const record = records.find(t => t.id === recordId)
  const chosen: DriverCard | undefined = data.drivers.find(d => d.user_id === driverId)
  const onlineCount = drivers.filter(x => x.near && x.d.is_online && !x.d.busy).length
  useEffect(() => { if (driverId && (!chosen || !isNear(driverId))) setDriverId(null) })

  const ends = active ? tripEnds(active, data) : { from: from && dest ? from : null, to: dest, leg: 'preview' as const }
  const line = useRoute(ends.from, ends.to)
  // Suggested fare from the road distance (rates in lib/fare.ts). Only a starting point: the rider can offer another amount.
  const suggested = !active && line && from && dest ? suggestFare(line.distanceM, from, dest, luggage) : null

  const pins: MapPin[] = []
  if (active) {
    if (active.status !== 'in_progress') pins.push({ id: 'pickup', kind: 'pickup', lat: active.pickup_lat, lng: active.pickup_lng, label: active.pickup_label })
    pins.push({ id: 'dest', kind: 'dest', lat: active.dest_lat, lng: active.dest_lng, label: active.dest_label })
  } else {
    if (from) pins.push({ id: 'pickup', kind: 'pickup', lat: from.lat, lng: from.lng, label: pickup ? pickName || pickup.label || 'Pickup' : 'Pickup here', draggable: true })
    if (dest) pins.push({ id: 'dest', kind: 'dest', lat: dest.lat, lng: dest.lng, label: destName || dest.label || 'Destination', draggable: true })
    for (const p of data.places) if (!(dest && p.latitude === dest.lat && p.longitude === dest.lng)) pins.push({ id: p.id, kind: 'place', lat: p.latitude, lng: p.longitude, label: p.label })
  }

  function onMapTap(lat: number, lng: number) {
    if (!from) { setPickup({ label: 'Pinned pickup', lat, lng, pinned: true }); setPickName('Pinned pickup') }
    else { setDest({ label: 'Pinned place', lat, lng, pinned: true }); setDestName(n => (dest?.pinned && n.trim() ? n : 'Pinned place')) }
  }
  // Dragging the A or B pin sets that stop to the exact spot it is dropped on.
  function onPinDrag(id: string, lat: number, lng: number) {
    if (id === 'pickup') { setPickup({ label: 'Pinned pickup', lat, lng, pinned: true }); setPickName(n => (pickup?.pinned && n.trim() ? n : 'Pinned pickup')) }
    else if (id === 'dest') { setDest({ label: 'Pinned place', lat, lng, pinned: true }); setDestName(n => (n.trim() && dest ? n : 'Pinned place')) }
  }
  async function book(e: FormEvent) {
    e.preventDefault()
    if (!from || !dest) return
    const ok = await run(async () => {
      const args = {
        p_driver: chosen?.user_id ?? null, p_pickup_lat: from.lat, p_pickup_lng: from.lng, p_pickup_label: pickup ? pickName.trim() || pickup.label : from.label,
        p_dest_lat: dest.lat, p_dest_lng: dest.lng, p_dest_label: destName.trim() || dest.label || 'Pinned place',
        p_fare: fare ? Number(fare) : suggested ? suggested.amount : null, p_suggested: suggested ? suggested.amount : null, p_note: [luggage ? 'With luggage' : '', note.trim()].filter(Boolean).join(' · ') || null,
      }
      try { await rpc('create_booking', args) }
      catch (err) {
        // A database that has not had the bargaining update yet does not know p_suggested: book without it.
        if (!/p_suggested|find the function|schema cache/i.test((err as Error).message)) throw err
        const { p_suggested: _unused, ...old } = args; void _unused
        await rpc('create_booking', old)
      }
      await data.reload()
    }, chosen ? `Offer sent to ${chosen.full_name}` : 'Booking posted to verified drivers')
    if (ok) { setDriverId(null); setNote(''); setFare(''); setLuggage(false); setDest(null); setDestName(''); setPickup(null); setPickName('') }
  }
  const savePlace = (kind: SavedPlace['kind']) => dest && run(async () => {
    const { error } = await supabase.from('saved_places').insert({ kind, label: destName.trim() || (kind === 'home' ? 'Home' : kind === 'school' ? 'School' : 'Saved place'), latitude: dest.lat, longitude: dest.lng })
    if (error) throw new Error(error.message)
    await data.reload()
  }, 'Place saved')
  const removePlace = (p: SavedPlace) => run(async () => { const { error } = await supabase.from('saved_places').delete().eq('id', p.id); if (error) throw new Error(error.message); await data.reload() })
  const toggleTrust = (d: DriverCard) => run(async () => { await rpc('set_trusted_driver', { p_driver: d.user_id, p_trusted: !d.is_trusted }); await data.reload() }, d.is_trusted ? 'Removed from trusted drivers' : 'Saved as a trusted driver')

  const map = (
    <MapView people={mapPeople(data, now, { drivers: !active, near: from ?? (here ? { lat: here.lat, lng: here.lng } : null) })} pins={pins} now={now}
      route={line ? { coords: line.coords, color: ends.leg === 'pickup' ? '#19B5FE' : '#FF8A1F', dashed: !line.road || ends.leg === 'preview' } : null}
      selectedId={active ? active.driver_id : driverId}
      onSelect={id => { if (data.drivers.some(d => d.user_id === id)) setViewId(id) }}
      onMapTap={active ? undefined : onMapTap} onPinDrag={active ? undefined : onPinDrag}
      title={active ? 'Your ride' : !from ? 'Tap the map to set PICKUP' : dest ? `${onlineCount} verified driver${onlineCount === 1 ? '' : 's'} within 3 km` : 'Tap the map to set your DESTINATION'}
      emptyHint="Allow location to see yourself and nearby verified drivers." />
  )

  return (
    <MapPage map={map} sheetTitle={active ? (active.status === 'in_progress' ? 'On the ride' : active.driver_id ? 'Your driver' : 'Finding a driver') : 'Book a ride'} sheetBadge={active ? undefined : String(onlineCount)} tall={!!active}>
      {active && <TripPanel trip={active} data={data} view="rider" line={line} />}
      {!active && lastDone && <TripPanel trip={lastDone} data={data} view="rider" />}
      {lastFailed && <div className="note error" role="status">{lastFailed.status === 'declined' ? 'The driver declined your last offer.' : 'No driver accepted your last booking in time.'} You can book again.</div>}

      {!active && <>
        <div className="seg tabs">
          <button className={tab === 'book' ? 'on' : ''} onClick={() => setTab('book')}>Booking</button>
          <button className={tab === 'drivers' ? 'on' : ''} onClick={() => setTab('drivers')}>Drivers ({drivers.length})</button>
          <button className={tab === 'records' ? 'on' : ''} onClick={() => { setTab('records'); setRecordId(null) }}>Records{records.length ? ` (${records.length})` : ''}</button>
        </div>

        {tab === 'book' && <form className="book" onSubmit={book}>
          <div className="route-box">
            <div className="stop">
              <span className="dot a">A</span>
              <PlaceInput label="Pickup" value={pickName} picked={!!pickup && (!!pickup.pinned || pickName === pickup.label)} near={near} local={localPlaces}
                placeholder={here ? 'My current location' : 'Type your pickup place'}
                onType={v => { setPickName(v); if (pickup && !(pickup.pinned && v.trim())) setPickup(null) }}
                onPick={h => { setPickup({ label: h.name, lat: h.lat, lng: h.lng }); setPickName(h.name) }} />
              {pickup ? <button type="button" className="icon-btn bare" aria-label="Use my current location as pickup" title="Use my location" onClick={() => { setPickup(null); setPickName('') }}><Icon name="locate" size={17} /></button>
                : !here && <button type="button" className="btn primary small" onClick={geo.start}>Use GPS</button>}
            </div>
            <div className="stop">
              <span className="dot b">B</span>
              <PlaceInput label="Destination" value={destName} picked={!!dest && (!!dest.pinned || destName === dest.label)} near={near} local={localPlaces} placeholder="Where to?"
                onType={v => { setDestName(v); if (dest && !(dest.pinned && v.trim())) setDest(null) }}
                onPick={h => { setDest({ label: h.name, lat: h.lat, lng: h.lng }); setDestName(h.name) }} />
              {dest && <>
                {!data.places.some(p => p.latitude === dest.lat && p.longitude === dest.lng) && <button type="button" className={`icon-btn bare ${saving ? 'on' : ''}`} aria-expanded={saving} aria-label="Save this place" title="Save this place" onClick={() => setSaving(v => !v)}><Icon name="star" size={17} /></button>}
                <button type="button" className="icon-btn bare" aria-label="Clear destination" onClick={() => { setDest(null); setDestName(''); setSaving(false) }}><Icon name="x" size={17} /></button>
              </>}
            </div>
          </div>
          <p className="fine hint">{!dest ? (destName.trim() ? 'Pick the place from the list, or tap it on the map.' : 'Type a place, tap the map, or choose a saved place. You can drag the A and B pins to the exact spot.')
            : !from ? 'Allow location, or type your pickup place and pick it from the list.' : 'Drag the A or B pin on the map to adjust the exact spot.'}</p>
          {saving && dest && <div className="chips">{(['home', 'school', 'other'] as const).map(k =>
            <button type="button" key={k} disabled={busy} onClick={() => { savePlace(k); setSaving(false) }}><Icon name="plus" size={13} />Save as {k === 'other' ? 'place' : k}</button>)}</div>}
          {data.places.length > 0 && <div className="chips scroll">
            {data.places.map(p => <span key={p.id} className={`chip-static ${dest && dest.lat === p.latitude && dest.lng === p.longitude ? 'on' : ''}`}>
              <button type="button" className="chip-main" onClick={() => { setDest({ label: p.label, lat: p.latitude, lng: p.longitude }); setDestName(p.label) }}><Icon name={PLACE_ICON[p.kind]} size={14} />{p.label}</button>
              <button type="button" aria-label={`Delete ${p.label}`} onClick={() => removePlace(p)}><Icon name="x" size={12} /></button></span>)}
          </div>}

          <div className="fare-box">
            <div className="fare-main">
              <small>{suggested ? `Suggested · ${suggested.kind === 'city' ? 'city' : 'intercity'} · ${line!.road ? '' : '~'}${fmtDistance(line!.distanceM)}` : 'Fare (cash)'}</small>
              <b>{suggested ? peso(suggested.amount) : '—'}</b>
            </div>
            <label className="fare-offer"><small>Your offer</small>
              <span><i>₱</i><input inputMode="decimal" value={fare} onChange={e => setFare(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={suggested ? String(suggested.amount) : '0'} aria-label="Your fare offer in pesos" /></span></label>
            <button type="button" className={`toggle-chip ${luggage ? 'on' : ''}`} aria-pressed={luggage} onClick={() => setLuggage(v => !v)}>Luggage<small>+{peso(FARE.luggage)}</small></button>
          </div>
          <input className="note-input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder="Note for the driver (optional), e.g. blue gate" aria-label="Note for the driver" />

          <div className="sendto">
            {chosen ? <>
              <Avatar name={chosen.full_name} url={chosen.avatar_url} color={PIN[pinKindForRole('driver', chosen.vehicle_type)].color} size={36} />
              <div className="stop-main"><small>Offer to this driver</small><b>{chosen.full_name} · {vehicleName(chosen.vehicle_type)} {chosen.trike_police_number ?? ''}</b></div>
              <button type="button" className="icon-btn bare" aria-label="Offer to any driver instead" onClick={() => setDriverId(null)}><Icon name="x" size={17} /></button>
            </> : <>
              <span className="share-icon orange"><Icon name="trike" size={18} /></span>
              <div className="stop-main"><small>Send to</small><b>Any verified driver</b></div>
              <button type="button" className="btn ghost small" onClick={() => setTab('drivers')}>Choose</button>
            </>}
          </div>
          <button className="btn primary big" disabled={busy || !from || !dest || destName.trim().length < 2 || (!!chosen && (!chosen.is_online || chosen.busy))}>
            {chosen && !chosen.is_online ? 'Driver is offline' : chosen?.busy ? 'Driver is on another trip' : busy ? 'Sending…' : `${chosen ? 'Send offer' : 'Post booking'}${from && dest && (fare || suggested) ? ` · ${peso(Number(fare || suggested!.amount))}` : ''}`}
          </button>
          <p className="fine">Cash fare. A driver can accept your offer, or bargain once up to 15% above the suggested fare; you approve or decline.{data.family ? ' Your family is told about this ride.' : ''}</p>
        </form>}

        {tab === 'records' && (record
          ? <TripPanel trip={record} data={data} view={record.rider_id === me.id ? 'rider' : 'family'} onBack={() => setRecordId(null)} />
          : <section className="card records">
            {!records.length && <p className="muted">Finished rides appear here with the driver who took them{data.family ? ', for everyone in your family circle' : ''}. Open one to see the driver's details, call them about something left behind, rate the ride or report a concern.</p>}
            {records.map(t => { const d = data.drivers.find(x => x.user_id === t.driver_id), who = data.people[t.rider_id]; return (
              <button type="button" className="record" key={t.id} onClick={() => setRecordId(t.id)}>
                <Avatar name={d?.full_name ?? data.people[t.driver_id!]?.full_name} url={d?.avatar_url ?? data.people[t.driver_id!]?.avatar_url} color={PIN[pinKindForRole('driver', d?.vehicle_type)].color} size={40} />
                <span className="record-main"><b>{d?.full_name ?? data.people[t.driver_id!]?.full_name ?? 'Driver'}{d?.trike_police_number ? ` · ${d.trike_police_number}` : ''}</b>
                  <small>{t.rider_id === me.id ? 'You' : who?.full_name ?? 'Family member'} → {t.dest_label}</small>
                  <small>{new Date(t.started_at ?? t.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{t.fare != null ? ` · ${peso(t.fare)}` : ''}</small></span>
                <span className={`pill ${t.status === 'completed' ? 'live' : 'off'}`}><i />{t.status === 'completed' ? 'Arrived' : 'Cancelled'}</span>
              </button>) })}
          </section>)}

        {tab === 'drivers' && <section className="card">
          {!drivers.length && <p className="muted">{from ? 'No verified drivers within 3 km right now. You can still post a booking; drivers nearby see it when they go online.' : 'Set your pickup point, or allow location, to see verified drivers within 3 km.'}</p>}
          <div className="member-list">
            {drivers.map(({ d, dist }) => (
              <div key={d.user_id} className={`member-row as-div ${driverId === d.user_id ? 'on' : ''}`}>
                <button className="row-main" onClick={() => setViewId(d.user_id)}>
                  <Avatar name={d.full_name} url={d.avatar_url} color={PIN[pinKindForRole('driver', d.vehicle_type)].color} size={36} />
                  <span className="member-main"><b>{d.full_name}</b>
                    <small>{vehicleName(d.vehicle_type)} · {d.trike_police_number ?? '—'} · {d.rating_count ? `★ ${Number(d.rating_avg).toFixed(1)}` : 'New'}{dist != null ? ` · ${fmtDistance(dist)}` : ''}</small></span>
                  <span className={`pill ${d.busy ? 'recent' : d.is_online ? 'live' : 'off'}`}><i />{d.busy ? 'Busy' : d.is_online ? (isNear(d.user_id) ? 'Free' : 'Far') : 'Offline'}</span>
                </button>
                <button className={`icon-btn star ${d.is_trusted ? 'on' : ''}`} disabled={busy} aria-pressed={d.is_trusted} aria-label={d.is_trusted ? `Remove ${d.full_name} from trusted drivers` : `Save ${d.full_name} as a trusted driver`} onClick={() => toggleTrust(d)}><Icon name="star" size={17} fill={d.is_trusted} /></button>
              </div>
            ))}
          </div>
          <p className="fine">Tap a driver here or on the map to see their vehicle and contact number, and to send your booking straight to them.</p>
        </section>}
      </>}
      {viewing && <DriverModal driver={viewing} onClose={() => setViewId(null)}>
        {!active && <button className="btn primary" disabled={!viewing.is_online || viewing.busy || !isNear(viewing.user_id)} onClick={() => { setDriverId(viewing.user_id); setTab('book'); setViewId(null) }}>
          {viewing.busy ? 'On another trip' : !viewing.is_online ? 'Driver is offline' : isNear(viewing.user_id) ? 'Send my booking to this driver' : from ? 'More than 3 km from your pickup' : 'Set your pickup first'}</button>}
        <button className="btn ghost" disabled={busy} onClick={() => toggleTrust(viewing)}><Icon name="star" size={16} fill={viewing.is_trusted} />{viewing.is_trusted ? 'Remove from trusted drivers' : 'Save as trusted driver'}</button>
      </DriverModal>}
    </MapPage>
  )
}
