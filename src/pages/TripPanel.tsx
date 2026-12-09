import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppData } from '../data'
import { rpc, supabase } from '../lib/supabase'
import type { Trip, TripMessage } from '../lib/types'
import { clock, peso } from '../lib/util'
import { PIN, pinKindForRole, vehicleName, vehicleNoLabel } from '../lib/roles'
import type { RouteLine } from '../lib/route'
import { fmtDistance } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { Modal, useAction, useToast } from '../components/ui'

const STATUS_TEXT: Record<Trip['status'], string> = {
  requested: 'Waiting for the driver to answer', accepted: 'Driver accepted · on the way to pickup', in_progress: 'Ride in progress',
  completed: 'Ride completed', declined: 'The driver declined', cancelled: 'Booking cancelled', expired: 'No answer · request expired',
}
const REASONS = ['Unsafe driving', 'Overcharging', 'Rude or threatening behaviour', 'Did not follow the route', 'Not the verified driver', 'Other']

/** One booking: status, people, fare agreed in chat, booking chat and the actions allowed for this viewer. */
export function TripPanel({ trip, data, view, line }: { trip: Trip; data: AppData; view: 'rider' | 'driver' | 'family'; line?: RouteLine | null }) {
  const toast = useToast()
  const { busy, run } = useAction()
  const me = data.profile!
  const rider = data.people[trip.rider_id], driver = trip.driver_id ? data.people[trip.driver_id] : undefined
  const waiting = trip.status === 'requested' && !trip.driver_id
  const card = data.drivers.find(d => d.user_id === trip.driver_id)
  const [messages, setMessages] = useState<TripMessage[]>([])
  const [draft, setDraft] = useState(''); const [fare, setFare] = useState('')
  const [rated, setRated] = useState<boolean | null>(null); const [stars, setStars] = useState(5); const [comment, setComment] = useState('')
  const [reporting, setReporting] = useState(false); const [reason, setReason] = useState(REASONS[0]); const [details, setDetails] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const open = ['requested', 'accepted', 'in_progress'].includes(trip.status)
  const canChat = open && view !== 'family' && !!trip.driver_id

  const fetchMessages = useCallback(async () => {
    const { data: rows } = await supabase.from('trip_messages').select('*').eq('trip_id', trip.id).order('created_at')
    if (rows) setMessages(rows as TripMessage[])
  }, [trip.id])

  useEffect(() => {
    fetchMessages()
    const channel = supabase.channel('rs-trip-' + trip.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_messages', filter: 'trip_id=eq.' + trip.id },
        p => setMessages(list => (list.some(m => m.id === p.new.id) ? list : [...list, p.new as TripMessage])))
      .subscribe()
    const poll = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) fetchMessages() }, 10000)
    return () => { clearInterval(poll); supabase.removeChannel(channel) }
  }, [trip.id, fetchMessages])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [messages.length])

  useEffect(() => {
    if (trip.status !== 'completed' || view !== 'rider') return
    supabase.from('driver_ratings').select('trip_id').eq('trip_id', trip.id).maybeSingle().then(({ data: row }) => setRated(!!row))
  }, [trip.id, trip.status, view])

  const act = (fn: string, ok?: string, args: Record<string, unknown> = {}) => run(async () => { await rpc(fn, { p_trip: trip.id, ...args }); await data.reload() }, ok)
  async function sendMessage() {
    const text = draft.trim(); if (!text) return
    setDraft('')
    try { await rpc('send_trip_message', { p_trip: trip.id, p_body: text }); await fetchMessages() }
    catch (e) { setDraft(text); toast((e as Error).message, 'error') }
  }
  const fareMine = trip.fare_set_by === me.id

  return (
    <section className={`card trip-panel ${trip.status}`}>
      <header className="trip-head">
        <span className={`trip-status ${trip.status}`}><i />{waiting ? 'Waiting for a verified driver to accept' : STATUS_TEXT[trip.status]}</span>
        {view === 'family' && <span className="tag">{rider?.full_name ?? 'Family member'}'s ride</span>}
      </header>

      <div className="trip-people">
        {view !== 'driver' && !waiting && <div className="trip-person">
          <Avatar name={driver?.full_name} url={driver?.avatar_url} color={PIN[pinKindForRole('driver', card?.vehicle_type)].color} size={46} />
          <div><b>{driver?.full_name ?? 'Driver'}<span className="verified"><Icon name="shield" size={13} />Verified</span></b>
            <small>{vehicleName(card?.vehicle_type)} · {vehicleNoLabel(card?.vehicle_type)} <b>{card?.trike_police_number ?? '—'}</b>{card?.vehicle_desc ? ` · ${card.vehicle_desc}` : ''}{card?.rating_count ? ` · ★ ${Number(card.rating_avg).toFixed(1)} (${card.rating_count})` : ''}</small></div>
        </div>}
        {view === 'driver' && <div className="trip-person">
          <Avatar name={rider?.full_name} url={rider?.avatar_url} size={46} />
          <div><b>{rider?.full_name ?? 'Rider'}</b><small>Your rider</small></div>
        </div>}
      </div>

      <ol className="route">
        <li><span className="dot a">A</span><div><small>Pickup</small><b>{trip.pickup_label}</b></div></li>
        <li><span className="dot b">B</span><div><small>Destination</small><b>{trip.dest_label}</b></div></li>
      </ol>
      {line && open && <p className="fine"><Icon name="pin" size={13} /> {trip.status === 'accepted' ? 'Driver to pickup' : trip.status === 'in_progress' ? 'To destination' : 'Pickup to destination'}: about {fmtDistance(line.distanceM)} {line.road ? 'by road' : 'in a straight line'}</p>}
      {trip.note && <p className="note"><Icon name="info" size={15} />{trip.note}</p>}

      <div className="fare-box">
        <div><small>Fare (cash, agreed in chat)</small>
          <b>{peso(trip.fare)}</b>
          {trip.fare != null && <span className={`tag ${trip.fare_confirmed ? 'ok' : ''}`}>{trip.fare_confirmed ? 'Agreed' : fareMine ? 'Waiting for the other person' : 'Offer'}</span>}
        </div>
        {view !== 'family' && ['requested', 'accepted'].includes(trip.status) && <div className="fare-actions">
          {trip.fare != null && !trip.fare_confirmed && !fareMine && <button className="btn primary small" disabled={busy} onClick={() => act('confirm_trip_fare', 'Fare agreed')}>Agree to {peso(trip.fare)}</button>}
          <form onSubmit={e => { e.preventDefault(); if (fare) act('set_trip_fare', 'Fare offer sent', { p_fare: Number(fare) }).then(ok => ok && setFare('')) }}>
            <input inputMode="decimal" aria-label="Fare in pesos" placeholder="₱" value={fare} onChange={e => setFare(e.target.value.replace(/[^0-9.]/g, ''))} />
            <button className="btn ghost small" disabled={busy || !fare}>{trip.fare == null ? 'Offer fare' : 'Change'}</button>
          </form>
        </div>}
      </div>

      {!waiting && <div className="trip-chat">
        <small className="label">Booking chat{view === 'family' ? ' (read only)' : ''}</small>
        <div className="trip-chat-list">
          {!messages.length && <p className="muted">{canChat ? 'Agree on the pickup spot and fare here.' : 'No messages.'}</p>}
          {messages.map(m => <div key={m.id} className={`mini-bubble ${m.sender_id === me.id ? 'mine' : ''}`}>
            {m.sender_id !== me.id && <b>{data.people[m.sender_id]?.full_name ?? 'Member'}</b>}<span>{m.body}</span><time>{clock(m.created_at)}</time></div>)}
          <div ref={end} />
        </div>
        {canChat && <form className="composer" onSubmit={e => { e.preventDefault(); sendMessage() }}>
          <input value={draft} maxLength={500} onChange={e => setDraft(e.target.value)} placeholder={view === 'driver' ? 'Message your rider…' : 'Message the driver…'} aria-label="Booking message" />
          <button className="btn primary icon" aria-label="Send" disabled={!draft.trim()}><Icon name="send" size={18} /></button>
        </form>}
      </div>}

      <div className="trip-actions">
        {view === 'driver' && trip.status === 'requested' && <>
          <button className="btn ghost" disabled={busy} onClick={() => act('respond_trip', 'Request declined', { p_accept: false })}>Decline</button>
          <button className="btn primary" disabled={busy} onClick={() => act('respond_trip', 'Ride accepted', { p_accept: true })}><Icon name="check" size={18} />Accept ride</button>
        </>}
        {view !== 'family' && trip.status === 'accepted' && <button className="btn primary" disabled={busy} onClick={() => act('start_trip', 'Ride started')}><Icon name="trike" size={18} />{view === 'driver' ? 'Rider is on board · start' : "I'm on board · start ride"}</button>}
        {view === 'rider' && trip.status === 'in_progress' && <button className="btn success big" disabled={busy} onClick={() => act('complete_trip', 'Your family was told you arrived safely')}><Icon name="check" size={20} />I arrived safely</button>}
        {view === 'driver' && trip.status === 'in_progress' && <button className="btn ghost" disabled={busy} onClick={() => act('complete_trip', 'Ride finished')}>Finish ride</button>}
        {view !== 'family' && ['requested', 'accepted'].includes(trip.status) && !(view === 'driver' && trip.status === 'requested') &&
          <button className="btn ghost danger" disabled={busy} onClick={() => act('cancel_trip', 'Booking cancelled')}>Cancel booking</button>}
        {view !== 'driver' && !!trip.driver_id && <button className="btn ghost small" onClick={() => setReporting(true)}><Icon name="flag" size={15} />Report driver</button>}
      </div>

      {view === 'rider' && trip.status === 'completed' && rated === false && <div className="rate-box">
        <b>How was your ride with {driver?.full_name ?? 'the driver'}?</b>
        <div className="stars" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}><Icon name="star" size={26} fill={n <= stars} /></button>)}
        </div>
        <input value={comment} maxLength={300} onChange={e => setComment(e.target.value)} placeholder="Add a comment (optional)" aria-label="Comment" />
        <div className="row">
          {card && !card.is_trusted && <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await rpc('set_trusted_driver', { p_driver: trip.driver_id, p_trusted: true }); await data.reload() }, 'Saved to your trusted drivers')}><Icon name="star" size={16} />Save as trusted driver</button>}
          <button className="btn primary" disabled={busy} onClick={() => run(async () => { await rpc('rate_driver', { p_trip: trip.id, p_stars: stars, p_comment: comment }); setRated(true); await data.reload() }, 'Thanks for rating')}>Submit rating</button>
        </div>
      </div>}

      {reporting && <Modal title="Report this driver" onClose={() => setReporting(false)}>
        <p className="muted">Reports go privately to the DinkyKong admins for review. This does not contact police. In an emergency call 911.</p>
        <label>Reason<select value={reason} onChange={e => setReason(e.target.value)}>{REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
        <label>What happened? (optional)<textarea rows={4} maxLength={1000} value={details} onChange={e => setDetails(e.target.value)} /></label>
        <button className="btn danger" disabled={busy} onClick={() => run(async () => { await rpc('report_driver', { p_trip: trip.id, p_reason: reason, p_details: details }); setReporting(false); setDetails('') }, 'Report sent to DinkyKong')}>Send report</button>
      </Modal>}
    </section>
  )
}
