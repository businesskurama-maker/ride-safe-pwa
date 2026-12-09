import { useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { resizeImage, rpc, supabase } from '../lib/supabase'
import { vehicleName, vehicleNoLabel } from '../lib/roles'
import { Icon } from '../components/Icons'
import { MapView, type MapPin } from '../components/MapView'
import { mapPeople, useAction, useToast } from '../components/ui'
import { TripPanel } from './TripPanel'

const DOCS = [
  { key: 'license', title: "Driver's licence", hint: 'A clear photo of the front of your licence.' },
  { key: 'selfie_license', title: 'Selfie holding your licence', hint: 'Your face and the licence in the same photo.' },
  { key: 'selfie_trike', title: 'Selfie with your police or plate number', hint: 'Your face and the number on your trike or motorcycle.' },
] as const
type DocKey = typeof DOCS[number]['key']

function Verification({ data }: { data: AppData }) {
  const toast = useToast()
  const me = data.profile!, dp = data.driverProfile
  const [vtype, setVtype] = useState<'trike' | 'motorcycle'>(dp?.vehicle_type ?? 'trike')
  const [files, setFiles] = useState<Partial<Record<DocKey, File>>>({})
  const [trike, setTrike] = useState(dp?.trike_police_number ?? ''); const [phone, setPhone] = useState(dp?.phone ?? ''); const [vehicle, setVehicle] = useState(dp?.vehicle_desc ?? '')
  const [consent, setConsent] = useState(false); const [busy, setBusy] = useState(false); const [step, setStep] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (DOCS.some(d => !files[d.key])) { toast('Please add all three photos.', 'error'); return }
    setBusy(true)
    try {
      const paths: Record<string, string> = {}
      for (const d of DOCS) {
        setStep(`Uploading: ${d.title}…`)
        const blob = await resizeImage(files[d.key]!, 1600, 0.85)
        const path = `${me.id}/${d.key}-${Date.now()}.jpg`
        const { error } = await supabase.storage.from('driver-docs').upload(path, blob, { contentType: 'image/jpeg', upsert: true })
        if (error) throw new Error(error.message)
        paths[d.key] = path
      }
      setStep('Sending for review…')
      await rpc('submit_driver_verification', {
        p_vehicle_type: vtype, p_trike_number: trike.trim(), p_phone: phone.trim(), p_vehicle_desc: vehicle.trim(),
        p_license_path: paths.license, p_selfie_license_path: paths.selfie_license, p_selfie_trike_path: paths.selfie_trike, p_consent: consent,
      })
      toast('Sent. DinkyKong will review your documents.'); await data.reload()
    } catch (err) { toast((err as Error).message, 'error') } finally { setBusy(false); setStep('') }
  }

  if (dp?.status === 'pending') return (
    <div className="page narrow"><div className="card empty-card">
      <Icon name="clock" size={30} /><h2>Verification in review</h2>
      <p className="muted">Your documents were sent to the DinkyKong owner. You can go online and receive bookings as soon as you are approved. This page updates by itself.</p>
      <dl className="kv"><dt>Vehicle</dt><dd>{vehicleName(dp.vehicle_type)}</dd><dt>{vehicleNoLabel(dp.vehicle_type)}</dt><dd>{dp.trike_police_number}</dd><dt>Mobile</dt><dd>{dp.phone}</dd></dl>
    </div></div>
  )
  if (dp?.status === 'suspended') return (
    <div className="page narrow"><div className="card empty-card">
      <Icon name="alert" size={30} /><h2>Account suspended</h2>
      <p className="muted">{dp.rejection_reason ?? 'Your driver account was suspended by DinkyKong.'} Contact dinkykongsupport@gmail.com.</p>
    </div></div>
  )
  return (
    <div className="page narrow">
      <form className="card" onSubmit={submit}>
        <span className="kicker">DRIVER VERIFICATION</span>
        <h1>Become a verified driver</h1>
        <p className="muted">Riders can only book drivers verified by DinkyKong. Upload the three photos below.</p>
        {dp?.status === 'rejected' && <div className="note error" role="alert"><b>Not approved:</b> {dp.rejection_reason} Please correct this and send again.</div>}
        <span className="label">What do you drive?</span>
        <div className="choice-grid">
          <button type="button" className={vtype === 'trike' ? 'on' : ''} aria-pressed={vtype === 'trike'} onClick={() => setVtype('trike')}>Trike</button>
          <button type="button" className={vtype === 'motorcycle' ? 'on' : ''} aria-pressed={vtype === 'motorcycle'} onClick={() => setVtype('motorcycle')}>Single motorcycle</button>
        </div>
        <div className="doc-grid">
          {DOCS.map(d => (
            <label key={d.key} className={`doc-card ${files[d.key] ? 'done' : ''}`}>
              <Icon name={files[d.key] ? 'check' : 'camera'} size={22} />
              <b>{d.title}</b><small>{files[d.key]?.name ?? d.hint}</small>
              <input type="file" accept="image/*" capture={d.key === 'license' ? 'environment' : 'user'} hidden onChange={e => setFiles(f => ({ ...f, [d.key]: e.target.files?.[0] }))} />
            </label>
          ))}
        </div>
        <label>{vtype === 'trike' ? 'Trike police number' : 'Motorcycle plate number'}<input required maxLength={20} value={trike} onChange={e => setTrike(e.target.value)} placeholder={vtype === 'trike' ? 'Number painted on your trike' : 'Plate number of your motorcycle'} /></label>
        <label>Mobile number<input required type="tel" minLength={7} maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} placeholder="09XX XXX XXXX" /></label>
        <label>Vehicle description (optional)<input maxLength={80} value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder="e.g. Blue Honda TMX with white sidecar" /></label>
        <div className="note"><Icon name="shield" size={18} /><span><b>Your identification is kept in the utmost confidentiality.</b> These photos are used for security purposes only, to confirm you are a legitimate driver. They are stored privately, can be opened only by you and the DinkyKong owner, are never shown to riders, and are deleted if your application is rejected or your account is removed.</span></div>
        <label className="check"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>I agree to DinkyKong reviewing these photos to verify me as a driver.</span></label>
        <button className="btn primary" disabled={busy || !consent}>{busy ? step || 'Please wait…' : 'Send for verification'}</button>
      </form>
    </div>
  )
}

/** Driver console: go online, answer requests, run the trip. */
export function DriverPage({ data, geo, now }: { data: AppData; geo: GeoShare; now: number }) {
  const { busy, run } = useAction()
  const me = data.profile!, dp = data.driverProfile
  if (!dp || dp.status !== 'verified') return <Verification data={data} />

  const mine = data.trips.filter(t => t.driver_id === me.id)
  const current = mine.find(t => ['accepted', 'in_progress'].includes(t.status))
  const requests = mine.filter(t => t.status === 'requested' && now - new Date(t.created_at).getTime() < 10 * 60_000)
  const focus = current ?? requests[0]
  const pins: MapPin[] = focus ? [
    { id: 'pickup', kind: 'pickup', lat: focus.pickup_lat, lng: focus.pickup_lng, label: focus.pickup_label },
    ...(focus.dest_lat != null && focus.dest_lng != null ? [{ id: 'dest', kind: 'dest' as const, lat: focus.dest_lat, lng: focus.dest_lng, label: focus.dest_label }] : []),
  ] : []
  const goOnline = () => run(async () => { await rpc('set_driver_online', { p_online: true }); geo.start(); await data.reload() }, 'You are online')
  const goOffline = () => run(async () => { await geo.stop(false); await rpc('set_driver_online', { p_online: false }); await data.reload() }, 'You are offline')

  return (
    <div className="page map-page">
      <div className="map-col">
        <MapView people={mapPeople(data, now, { drivers: false })} pins={pins} now={now}
          title={dp.is_online ? 'You are online' : 'You are offline'} emptyHint="Go online and allow location so riders can find you." />
      </div>
      <aside className="side-col">
        <div className={`card share-card ${dp.is_online ? 'on' : ''}`}>
          <span className="share-icon orange"><Icon name="trike" /></span>
          <div className="share-text"><b>{dp.is_online ? 'Online · riders can book you' : 'Offline'}</b>
            <small>{dp.is_online ? geo.message || 'Keep this app open so your position stays live.' : 'Go online to appear on the riders’ map.'}</small></div>
          {dp.is_online
            ? <button className="btn ghost small" disabled={busy || !!current} onClick={goOffline}>Go offline</button>
            : <button className="btn primary small" disabled={busy} onClick={goOnline}>Go online</button>}
        </div>
        {dp.is_online && geo.status !== 'sharing' && <div className="note error">{geo.message || 'Your location is not being shared.'} <button className="link inline" onClick={geo.start}>Allow location</button></div>}

        {current && <TripPanel trip={current} data={data} view="driver" />}
        {!current && requests.map(t => <TripPanel key={t.id} trip={t} data={data} view="driver" />)}
        {!current && !requests.length && <div className="card empty-card small"><Icon name="clock" size={24} /><b>{dp.is_online ? 'Waiting for ride requests' : 'You will not receive requests while offline'}</b>
          <small className="muted">{vehicleName(dp.vehicle_type)} · {vehicleNoLabel(dp.vehicle_type)} {dp.trike_police_number} · {dp.rating_count ? `★ ${Number(dp.rating_avg).toFixed(1)} from ${dp.rating_count} rating${dp.rating_count === 1 ? '' : 's'}` : 'No ratings yet'}</small></div>}
      </aside>
    </div>
  )
}
