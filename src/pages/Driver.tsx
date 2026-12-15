import { useEffect, useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { blobToDataUrl, resizeImage, rpc, supabase } from '../lib/supabase'
import { vehicleName, vehicleNoLabel } from '../lib/roles'
import { tripEnds, useRoute } from '../lib/route'
import { distanceM, fmtDistance, NEAR_M, peso, timeAgo } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { MapView, type MapPin } from '../components/MapView'
import { MapPage, mapPeople, useAction, useToast } from '../components/ui'
import { TripPanel } from './TripPanel'
import { accessState, DonationForm, DonationGate } from './Donation'
import { bargainAllowance, BARGAIN_CREDIT_PACK } from '../lib/pay'
import { Modal } from '../components/ui'

const DOCS = [
  { key: 'license', title: "Driver's licence", hint: 'Clear photo of the front.' },
  { key: 'selfie_license', title: 'Selfie with licence', hint: 'Face and licence together.' },
  { key: 'selfie_trike', title: 'Selfie with police / plate number', hint: 'Face and the number on your vehicle.' },
] as const
type DocKey = typeof DOCS[number]['key']

/** A verified driver without a selfie must add one before anything else. */
function SelfieGate({ data }: { data: AppData }) {
  const { busy, run } = useAction()
  const toast = useToast()
  const add = async (file?: File) => {
    if (!file) return
    try { const url = await blobToDataUrl(await resizeImage(file, 256, 32_000)); await run(async () => { await rpc('update_my_profile', { p_full_name: data.profile!.full_name, p_avatar_url: url }); await data.reload() }, 'Driver photo saved') }
    catch (e) { toast((e as Error).message, 'error') }
  }
  return (
    <div className="page center-page"><div className="card empty-card">
      <Icon name="camera" size={30} /><h2>One requirement is missing</h2>
      <p className="muted">Every driver needs a selfie as their driver photo. Riders see it on the map and on their trip. You cannot go online or take bookings until you add it.</p>
      <label className={`btn primary ${busy ? 'disabled' : ''}`}><Icon name="camera" size={18} />{busy ? 'Saving…' : 'Take my selfie'}
        <input type="file" accept="image/*" capture="user" hidden disabled={busy} onChange={e => add(e.target.files?.[0])} /></label>
    </div></div>
  )
}

function Verification({ data, missing }: { data: AppData; missing?: boolean }) {
  const toast = useToast()
  const me = data.profile!, dp = data.driverProfile
  const [vtype, setVtype] = useState<'trike' | 'motorcycle'>(dp?.vehicle_type ?? 'trike')
  const [files, setFiles] = useState<Partial<Record<DocKey, File>>>({})
  const [selfie, setSelfie] = useState<File | null>(null); const [selfieUrl, setSelfieUrl] = useState<string | null>(null)
  async function pickSelfie(file?: File) {
    if (!file) return
    try { setSelfieUrl(await blobToDataUrl(await resizeImage(file, 256, 32_000))); setSelfie(file) } catch (e) { toast((e as Error).message, 'error') }
  }
  const [trike, setTrike] = useState(dp?.trike_police_number ?? ''); const [phone, setPhone] = useState(dp?.phone ?? ''); const [vehicle, setVehicle] = useState(dp?.vehicle_desc ?? '')
  const [consent, setConsent] = useState(false); const [busy, setBusy] = useState(false); const [step, setStep] = useState('')
  const [part, setPart] = useState<1 | 2>(1)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!selfie || !selfieUrl) { toast('Please take a selfie for your driver photo.', 'error'); return }
    if (DOCS.some(d => !files[d.key])) { toast('Please add all three ID photos.', 'error'); return }
    setBusy(true)
    try {
      setStep('Saving your driver photo…')
      await rpc('update_my_profile', { p_full_name: me.full_name, p_avatar_url: selfieUrl })   // the selfie becomes the photo riders see
      const paths: Record<string, string> = {}
      for (const d of DOCS) {
        setStep(`Uploading: ${d.title}…`)
        const blob = await resizeImage(files[d.key]!, 1280, 180_000)   // WebP, about 100-180 KB, still readable
        const path = `${me.id}/${d.key}-${Date.now()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`
        const { error } = await supabase.storage.from('driver-docs').upload(path, blob, { contentType: blob.type, upsert: true })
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
    <div className="page center-page"><div className="card empty-card">
      <Icon name="clock" size={30} /><h2>Verification in review</h2>
      <p className="muted">Your documents were sent to the DinkyKong admins. You can go online and receive bookings as soon as you are approved. This page updates by itself.</p>
      <dl className="kv"><dt>Vehicle</dt><dd>{vehicleName(dp.vehicle_type)}</dd><dt>{vehicleNoLabel(dp.vehicle_type)}</dt><dd>{dp.trike_police_number}</dd><dt>Mobile</dt><dd>{dp.phone}</dd></dl>
    </div></div>
  )
  if (dp?.status === 'suspended') {
    const until = dp.suspended_until ? new Date(dp.suspended_until) : null
    return (
      <div className="page center-page"><div className="card empty-card">
        <Icon name="alert" size={30} />
        <h2>{dp.ban_permanent ? 'Permanently banned' : until ? 'Temporarily banned' : 'Account suspended'}</h2>
        {until && !dp.ban_permanent && <p><b>You can drive again on {until.toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short' })}.</b></p>}
        <p className="muted">{dp.rejection_reason ?? 'Your driver account was suspended by DinkyKong admins.'}</p>
        <p className="muted">{dp.ban_permanent ? 'This driver account can no longer take bookings.' : until ? 'The ban ends by itself. You cannot go online or take bookings until then.' : 'You cannot go online or take bookings until DinkyKong admins reinstate you.'} Questions: dinkykongsupport@gmail.com</p>
      </div></div>
    )
  }
  return (
    <div className="page center-page">
      <form className="card verify-card" data-part={part} onSubmit={submit}>
        <div><span className="kicker">DRIVER VERIFICATION <span className="part-no">· STEP {part} OF 2</span></span><h1>Become a verified driver</h1></div>
        {missing && <div className="note error" role="alert"><b>Requirements missing.</b> Some of your documents are no longer on file. Send them again to keep driving; DinkyKong admins will review them.</div>}
        {dp?.status === 'rejected' && <div className="note error" role="alert"><b>Not approved:</b> {dp.rejection_reason} Please correct this and send again.</div>}
        <div className="verify-grid">
          <div className="verify-col">
            <span className="label">What do you drive?</span>
            <div className="choice-grid">
              <button type="button" className={vtype === 'trike' ? 'on' : ''} aria-pressed={vtype === 'trike'} onClick={() => setVtype('trike')}>Trike</button>
              <button type="button" className={vtype === 'motorcycle' ? 'on' : ''} aria-pressed={vtype === 'motorcycle'} onClick={() => setVtype('motorcycle')}>Single motorcycle</button>
            </div>
            <label>{vtype === 'trike' ? 'Trike police number' : 'Motorcycle plate number'}<input required maxLength={20} value={trike} onChange={e => setTrike(e.target.value)} /></label>
            <label>Mobile number (riders can see and call this)<input required type="tel" minLength={7} maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} placeholder="09XX XXX XXXX" /></label>
            <label>Vehicle description (optional)<input maxLength={80} value={vehicle} onChange={e => setVehicle(e.target.value)} placeholder="e.g. Blue Honda TMX" /></label>
          </div>
          <div className="verify-col">
            <span className="label">Your selfie and three ID photos</span>
            <div className="doc-grid">
              <label className={`doc-card selfie ${selfie ? 'done' : ''}`}>
                {selfieUrl ? <img src={selfieUrl} alt="Your selfie" /> : <Icon name="user" size={20} />}
                <b>Selfie (your driver photo)</b><small>{selfie ? 'Riders see this photo on the map.' : 'Face only, clear, no cap or sunglasses.'}</small>
                <input type="file" accept="image/*" capture="user" hidden onChange={e => pickSelfie(e.target.files?.[0])} />
              </label>
              {DOCS.map(d => (
                <label key={d.key} className={`doc-card ${files[d.key] ? 'done' : ''}`}>
                  <Icon name={files[d.key] ? 'check' : 'camera'} size={20} />
                  <b>{d.title}</b><small>{files[d.key]?.name ?? d.hint}</small>
                  <input type="file" accept="image/*" capture={d.key === 'license' ? 'environment' : 'user'} hidden onChange={e => setFiles(f => ({ ...f, [d.key]: e.target.files?.[0] }))} />
                </label>
              ))}
            </div>
            <div className="note"><Icon name="shield" size={16} /><span><b>Your identification is kept in the utmost confidentiality.</b> Used for security purposes only, to confirm a legitimate driver. Only you and the DinkyKong admins can open it; riders never see it; it is deleted if you are rejected or removed.</span></div>
          </div>
        </div>
        <button type="button" className="btn primary part-next" disabled={!trike.trim() || phone.trim().length < 7} onClick={() => setPart(2)}>Next: add photos</button>
        <label className="check part-2"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>I agree to DinkyKong reviewing these photos to verify me as a driver.</span></label>
        <div className="row part-2"><button type="button" className="btn ghost part-back" onClick={() => setPart(1)}>Back</button>
          <button className="btn primary" disabled={busy || !consent}>{busy ? step || 'Please wait…' : 'Send for verification'}</button></div>
      </form>
    </div>
  )
}

/** Driver console: go online, see available bookings and fare offers, accept one, run the trip. */
export function DriverPage({ data, geo, now }: { data: AppData; geo: GeoShare; now: number }) {
  const { busy, run } = useAction()
  const me = data.profile!, dp = data.driverProfile
  const [focusId, setFocusId] = useState<string | null>(null); const [openId, setOpenId] = useState<string | null>(null); const [donating, setDonating] = useState<null | 'access' | 'bargain'>(null)
  const verified = dp?.status === 'verified'
  const banEnds = dp?.status === 'suspended' && !dp.ban_permanent && dp.suspended_until ? Date.parse(dp.suspended_until) : null
  const banOver = banEnds != null && now >= banEnds
  const access = dp ? accessState(dp, data.donations, now) : { until: null, pending: null, rejected: null, expired: false, promo: false, creditsPending: null, locked: false, daysLeft: null }
  const allowance = bargainAllowance(data.bargains, me.id, dp?.bargain_credits, now)
  useEffect(() => {
    if (!access.locked) return
    rpc('refresh_my_driver_status').then(() => data.reload()).catch(() => {})      // takes an expired driver offline on the server too
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [access.locked])
  useEffect(() => {
    if (!banOver) return
    rpc('refresh_my_driver_status').then(() => data.reload()).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [banOver])

  const current = data.trips.find(t => t.driver_id === me.id && ['accepted', 'in_progress'].includes(t.status))
  const here = geo.fix
  const offers = data.trips
    .filter(t => t.status === 'requested' && t.rider_id !== me.id && (t.driver_id === me.id || t.driver_id === null) && now - new Date(t.created_at).getTime() < 20 * 60_000)
    .map(t => ({ t, dist: here ? distanceM({ lat: here.lat, lng: here.lng }, { lat: t.pickup_lat, lng: t.pickup_lng }) : null }))
    .filter(o => o.t.driver_id === me.id || (o.dist != null && o.dist <= NEAR_M))          // only bookings whose pickup is within 3 km
    .sort((a, b) => Number(b.t.driver_id === me.id) - Number(a.t.driver_id === me.id) || (a.dist ?? 1e12) - (b.dist ?? 1e12))
  const focus = current ?? offers.find(o => o.t.id === focusId)?.t ?? offers[0]?.t
  const ends = tripEnds(focus, data)
  const line = useRoute(ends.from, ends.to)

  // Requirements gate: anything missing and the driver cannot use the driver screen at all.
  const missingDocs = verified && (!dp!.license_path || !dp!.selfie_license_path || !dp!.selfie_trike_path || !dp!.phone || !dp!.trike_police_number)
  if (!dp || !verified || missingDocs) return <Verification data={data} missing={!!missingDocs} />
  if (!me.avatar_url) return <SelfieGate data={data} />
  // Free month / donated month over (and no donation being checked): only the donation screen is available.
  if (access.locked && !current) return <DonationGate data={data} dp={dp} now={now} />

  const pins: MapPin[] = focus ? [
    ...(focus.status === 'in_progress' ? [] : [{ id: 'pickup', kind: 'pickup' as const, lat: focus.pickup_lat, lng: focus.pickup_lng, label: focus.pickup_label }]),
    { id: 'dest', kind: 'dest', lat: focus.dest_lat, lng: focus.dest_lng, label: focus.dest_label },
  ] : []
  const goOnline = () => run(async () => { await rpc('set_driver_online', { p_online: true }); geo.start(); await data.reload() }, 'You are online')
  const goOffline = () => run(async () => { await geo.stop(false); await rpc('set_driver_online', { p_online: false }); await data.reload() }, 'You are offline')
  const accept = (id: string) => run(async () => { await rpc('accept_booking', { p_trip: id }); setOpenId(null); await data.reload() }, 'Booking accepted')
  const opened = !current ? offers.find(o => o.t.id === openId)?.t : undefined

  const map = (
    <MapView people={mapPeople(data, now, { drivers: false })} pins={pins} now={now}
      route={line ? { coords: line.coords, color: ends.leg === 'pickup' ? '#19B5FE' : '#FF8A1F', dashed: !line.road || ends.leg === 'preview' } : null}
      title={dp.is_online ? (current ? 'Your trip' : `${offers.length} booking${offers.length === 1 ? '' : 's'} available`) : 'You are offline'}
      emptyHint="Go online and allow location so riders can find you." />
  )
  const sheetTitle = current ? (current.status === 'in_progress' ? 'On the ride' : 'Going to pickup') : opened ? 'Booking details' : dp.is_online ? 'Bookings' : 'You are offline'

  return (
    <MapPage map={map} sheetTitle={sheetTitle} sheetBadge={current || opened || !dp.is_online ? undefined : String(offers.length)} tall={!!current || !!opened}>
      {!current && !opened && <div className={`duty ${dp.is_online ? 'on' : ''}`}>
        <Avatar name={me.full_name} url={me.avatar_url} size={44} />
        <div className="duty-main"><b>{me.full_name}</b>
          <small>{vehicleName(dp.vehicle_type)} {dp.trike_police_number} · {dp.rating_count ? `★ ${Number(dp.rating_avg).toFixed(1)} (${dp.rating_count})` : 'New driver'}</small></div>
        <button type="button" role="switch" aria-checked={dp.is_online} className={`switch ${dp.is_online ? 'on' : ''}`} disabled={busy} onClick={dp.is_online ? goOffline : goOnline}>
          <span>{dp.is_online ? 'Online' : 'Offline'}</span><i /></button>
      </div>}
      {!current && !opened && access.until != null && <div className={`access ${access.pending ? 'pending' : access.daysLeft! <= 5 ? 'soon' : ''}`}>
        <Icon name={access.pending ? 'clock' : 'shield'} size={16} />
        <span>{access.pending ? `Donation of ${peso(access.pending.amount)} is being checked` : access.expired ? 'Your month has ended' : `Active until ${new Date(access.until).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })} · ${access.daysLeft} day${access.daysLeft === 1 ? '' : 's'} left`}</span>
        {!access.pending && <button type="button" className="link" onClick={() => setDonating('access')}>{access.promo ? 'Donate · get 2 months' : access.daysLeft! <= 5 ? 'Donate now' : 'Donate'}</button>}
      </div>}
      {!current && !opened && data.bargains !== null && dp.bargain_credits !== undefined && <div className={`access ${allowance.left + allowance.credits === 0 ? 'soon' : ''}`}>
        <Icon name="chat" size={16} />
        <span>{access.creditsPending ? 'Bargain credits are being checked' : `Bargain offers: ${allowance.left} of ${allowance.perDay} left today${allowance.credits ? ` · ${allowance.credits} credits` : ''}`}</span>
        {!access.creditsPending && <button type="button" className="link" onClick={() => setDonating('bargain')}>Get {BARGAIN_CREDIT_PACK} credits</button>}
      </div>}
      {donating && <Modal title="Donate to RIDE-SAFE" onClose={() => setDonating(null)}>
        <p className="muted">A donation adds driving time to your account, counted from the end of your current month, or gives you {BARGAIN_CREDIT_PACK} bargain credits.</p>
        <DonationForm data={data} purpose={donating} onDone={() => setDonating(null)} />
      </Modal>}
      {dp.is_online && geo.status !== 'sharing' && <div className="note error">{geo.message || 'Your location is not being shared.'} <button className="link inline" onClick={geo.start}>Allow location</button></div>}

      {current && <TripPanel trip={current} data={data} view="driver" line={line} />}
      {opened && <TripPanel trip={opened} data={data} view="driver" line={line} onBack={() => setOpenId(null)} />}

      {!current && !opened && dp.is_online && <>
        {!offers.length && <div className="empty-state"><Icon name="clock" size={26} /><b>No bookings right now</b>
          <small>{here ? 'Bookings with a pickup within 3 km of you appear here. Keep this screen open.' : 'Waiting for your location. Bookings within 3 km appear once your position is known.'}</small></div>}
        <div className="offer-list">
          {offers.map(({ t, dist }) => {
            const rider = data.people[t.rider_id], direct = t.driver_id === me.id
            const bid = data.bargains?.find(b => b.trip_id === t.id && b.driver_id === me.id)
            return (
              <article key={t.id} className={`offer ${focus?.id === t.id ? 'on' : ''} ${direct ? 'direct' : ''}`} onClick={() => setFocusId(t.id)}>
                <header className="offer-top">
                  <Avatar name={rider?.full_name} url={rider?.avatar_url} size={38} />
                  <div className="stop-main"><b>{rider?.full_name ?? 'Rider'}</b>
                    <small>{direct ? 'Offered to you · ' : ''}{timeAgo(t.created_at, now)}{dist != null ? ` · ${fmtDistance(dist)} away` : ''}</small></div>
                  <div className="offer-fare"><b>{t.fare != null ? peso(t.fare) : '—'}</b><small>{t.fare != null ? 'cash offer' : 'no offer yet'}</small></div>
                </header>
                <ol className="offer-stops">
                  <li><span className="dot a">A</span><span>{t.pickup_label}</span></li>
                  <li><span className="dot b">B</span><span>{t.dest_label}</span></li>
                </ol>
                {t.note && <p className="trip-note"><Icon name="info" size={14} />{t.note}</p>}
                {bid && bid.status !== 'approved' && <p className={`bid-state ${bid.status === 'pending' ? 'wait' : 'no'}`}><Icon name={bid.status === 'pending' ? 'clock' : 'info'} size={15} />
                  <span>{bid.status === 'pending' ? <>You asked <b>{peso(bid.fare)}</b>. Waiting for the rider.</> : <>The rider did not approve {peso(bid.fare)}. Take {peso(t.fare)} or leave it.</>}</span></p>}
                <footer className="offer-actions">
                  {(direct || t.suggested_fare !== undefined) && <button className="btn ghost small" onClick={e => { e.stopPropagation(); setFocusId(t.id); setOpenId(t.id) }}><Icon name="chat" size={15} />{data.bargains !== null && t.fare != null && !bid ? 'Chat or bargain' : 'Chat'}</button>}
                  <button className="btn primary small" disabled={busy} onClick={e => { e.stopPropagation(); accept(t.id) }}><Icon name="check" size={15} />Accept{t.fare != null ? ` ${peso(t.fare)}` : ''}</button>
                </footer>
              </article>
            )
          })}
        </div>
      </>}

      {!current && !dp.is_online && <div className="empty-state"><Icon name="trike" size={26} /><b>Go online to receive bookings</b>
        <small>Riders see you on their map only while you are online. Keep the app open so your position stays live.</small></div>}
    </MapPage>
  )
}
