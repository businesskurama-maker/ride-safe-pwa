import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppData } from '../data'
import { rpc, supabase } from '../lib/supabase'
import type { Trip, TripMessage } from '../lib/types'
import { clock, peso } from '../lib/util'
import { PIN, pinKindForRole, vehicleName, vehicleNoLabel } from '../lib/roles'
import type { RouteLine } from '../lib/route'
import { fmtDistance } from '../lib/util'
import { driverFareCap } from '../lib/fare'
import { bargainAllowance } from '../lib/pay'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { ZoomAvatar, Modal, useAction, useToast } from '../components/ui'

const STATUS_TEXT: Record<Trip['status'], string> = {
  requested: 'Waiting for the driver to answer', accepted: 'Driver accepted · on the way to pickup', in_progress: 'Ride in progress',
  completed: 'Ride completed', declined: 'The driver declined', cancelled: 'Booking cancelled', expired: 'No answer · request expired',
}
// One-tap messages, so a driver never has to type while on the road.
const DRIVER_QUICK = ['On my way', 'I am at the pickup point', 'Arriving in 2 minutes', 'Please wait, heavy traffic', 'I cannot find you, please wave', 'OK po', 'Please confirm the fare']
const DRIVER_ASK = ['Where exactly is the pickup?', 'How many passengers?', 'Any luggage?', 'I can be there in 5 minutes', 'Can you add a little to the fare?']
const RIDER_QUICK = ['I am at the pickup point', 'Coming, please wait', 'Where are you now?', 'OK po', 'Please hurry', 'Thank you!']
const REASONS = ['Lost or left belongings', 'Arrived late', 'Unsafe driving', 'Overcharging', 'Rude or threatening behaviour', 'Did not follow the route', 'Not the verified driver', 'Other']

/** One booking: status, people, fare agreed in chat, booking chat and the actions allowed for this viewer. */
export function TripPanel({ trip, data, view, line, onBack }: { trip: Trip; data: AppData; view: 'rider' | 'driver' | 'family'; line?: RouteLine | null; onBack?: () => void }) {
  const toast = useToast()
  const { busy, run } = useAction()
  const me = data.profile!
  const rider = data.people[trip.rider_id], driver = trip.driver_id ? data.people[trip.driver_id] : undefined
  const waiting = trip.status === 'requested' && !trip.driver_id
  const card = data.drivers.find(d => d.user_id === trip.driver_id)
  const [messages, setMessages] = useState<TripMessage[]>([])
  const [draft, setDraft] = useState(''); const [fare, setFare] = useState(''); const [fareOpen, setFareOpen] = useState(false)
  const [rated, setRated] = useState<boolean | null>(null); const [stars, setStars] = useState(5); const [comment, setComment] = useState('')
  const [reporting, setReporting] = useState(false); const [reason, setReason] = useState(REASONS[0]); const [details, setDetails] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const open = ['requested', 'accepted', 'in_progress'].includes(trip.status)
  // The rider rates the ride, and so can a parent of the rider (the parent's rating needs the database records update).
  const canRate = view === 'rider' || (view === 'family' && me.role === 'parent' && data.drivers.some(d => d.safe_rides !== undefined))
  const hm = (ts: string | null) => (ts ? clock(ts) : null)
  // Chat is open before a driver is assigned too, so a driver can ask about the booking before accepting it.
  // (The database update that allows this adds trips.suggested_fare; until it is applied the old rule holds.)
  const preChat = trip.suggested_fare !== undefined
  const canChat = open && view !== 'family' && (!!trip.driver_id || preChat)
  const offer = view === 'driver' && trip.status === 'requested'          // the driver is still deciding
  const cap = driverFareCap(trip.suggested_fare)
  // Bargaining: a driver may ask a higher fare once per booking, at most 15% above the suggested fare. The booking
  // stays open meanwhile. (data.bargains is null until the database update for this is applied.)
  const riderFare = trip.fare != null ? Number(trip.fare) : null
  const top = cap ?? (riderFare != null ? Math.ceil(riderFare * 1.15) : null)
  const asks = riderFare == null || top == null ? [] : [...new Set([Math.ceil(riderFare * 1.05), Math.ceil(riderFare * 1.1), top])].filter(v => v > riderFare && v <= top).sort((a, b) => a - b)
  const [ask, setAsk] = useState<number | null>(null)
  const myBid = data.bargains?.find(b => b.trip_id === trip.id && b.driver_id === me.id)
  const bids = (data.bargains ?? []).filter(b => b.trip_id === trip.id && b.status === 'pending')
  const allowance = bargainAllowance(data.bargains, me.id, data.driverProfile?.bargain_credits, Date.now())
  const answer = (id: string, approve: boolean) => run(async () => { await rpc('answer_bargain', { p_bargain: id, p_approve: approve }); await data.reload() }, approve ? 'Fare agreed. Your driver is on the way.' : 'Offer declined. Your booking stays open.')
  const nameOf = (id: string) => (id === trip.rider_id ? rider?.full_name : data.people[id]?.full_name ?? data.drivers.find(d => d.user_id === id)?.full_name) ?? (id === trip.rider_id ? 'Rider' : 'Driver')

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
  // Scroll only the message list itself; scrollIntoView also dragged the whole panel down on phones.
  useEffect(() => { const list = end.current?.parentElement; if (list) list.scrollTop = list.scrollHeight }, [messages.length])

  useEffect(() => {
    if (trip.status !== 'completed' || !canRate) return
    supabase.from('driver_ratings').select('trip_id').eq('trip_id', trip.id).maybeSingle().then(({ data: row }) => setRated(!!row))
  }, [trip.id, trip.status, canRate])

  const act = (fn: string, ok?: string, args: Record<string, unknown> = {}) => run(async () => { await rpc(fn, { p_trip: trip.id, ...args }); await data.reload() }, ok)
  async function sendMessage() {
    const text = draft.trim(); if (!text) return
    setDraft('')
    try { await rpc('send_trip_message', { p_trip: trip.id, p_body: text }); await fetchMessages() }
    catch (e) { setDraft(text); toast((e as Error).message, 'error') }
  }
  const fareMine = trip.fare_set_by === me.id

  const canFare = view !== 'family' && ['requested', 'accepted'].includes(trip.status)
  const person = view === 'driver' ? rider : driver
  const leg = line && open ? `${fmtDistance(line.distanceM)} ${trip.status === 'accepted' ? 'to pickup' : trip.status === 'in_progress' ? 'to go' : 'trip'}` : ''
  const send = async (text: string) => {
    try { await rpc('send_trip_message', { p_trip: trip.id, p_body: text }); await fetchMessages() } catch (e) { toast((e as Error).message, 'error') }
  }

  return (
    <section className={`card trip-panel ${trip.status}`}>
      <header className="trip-head">
        {onBack && <button type="button" className="icon-btn back" aria-label="Back to all bookings" onClick={onBack}><Icon name="chevron" size={16} /></button>}
        <span className={`trip-status ${trip.status}`}><i />{offer ? (trip.driver_id ? 'Offered to you' : 'Open booking') : waiting ? 'Waiting for a verified driver' : STATUS_TEXT[trip.status]}</span>
        {view === 'family' && <span className="tag">{rider?.full_name ?? 'Family member'}'s ride</span>}
      </header>

      <div className="trip-top">
        {!(waiting && view !== 'driver') && <div className="trip-person">
          {view === 'driver' ? <Avatar name={person?.full_name} url={person?.avatar_url} size={44} /> : <ZoomAvatar name={person?.full_name} url={person?.avatar_url} color={PIN[pinKindForRole('driver', card?.vehicle_type)].color} size={48} />}
          <div>{view === 'driver'
            ? <><b>{rider?.full_name ?? 'Rider'}</b><small>{offer ? `Booked ${clock(trip.created_at)}` : 'Your rider'}</small></>
            : <><b>{driver?.full_name ?? 'Driver'}<span className="verified"><Icon name="shield" size={13} />Verified</span></b>
              <small>{vehicleName(card?.vehicle_type)} · {vehicleNoLabel(card?.vehicle_type)} <b>{card?.trike_police_number ?? '—'}</b>{card?.vehicle_desc ? ` · ${card.vehicle_desc}` : ''}{card?.rating_count ? ` · ★ ${Number(card.rating_avg).toFixed(1)}` : ''}</small></>}</div>
        </div>}
        {view !== 'driver' && card?.phone && <a className="icon-btn" href={`tel:${card.phone.replace(/[^0-9+]/g, '')}`} aria-label={`Call ${driver?.full_name ?? 'the driver'}`} title={`Call ${card.phone}`}><Icon name="phone" size={17} /></a>}
        <button type="button" className="fare-pill" disabled={!canFare || offer} onClick={() => setFareOpen(o => !o)} aria-expanded={fareOpen} title={canFare ? 'Change the fare' : undefined}>
          <b>{trip.fare != null ? peso(trip.fare) : 'No fare yet'}</b>
          <small className={trip.fare_confirmed ? 'ok' : ''}>{trip.fare == null ? 'cash' : trip.fare_confirmed ? 'Agreed · cash' : fareMine ? 'Waiting for reply' : offer ? "Rider's offer" : 'Offer'}</small>
        </button>
      </div>

      <div className="trip-route">
        <span className="dot a">A</span><span className="tr-name">{trip.pickup_label}</span><Icon name="chevron" size={14} />
        <span className="dot b">B</span><span className="tr-name">{trip.dest_label}</span>{leg && <span className="tr-leg">{leg}</span>}
      </div>
      {trip.note && <p className="trip-note"><Icon name="info" size={14} />{trip.note}</p>}
      {!open && trip.accepted_at && <p className="trip-times"><Icon name="clock" size={14} />Booked {hm(trip.created_at)} · accepted {hm(trip.accepted_at)}{trip.started_at ? ` · picked up ${hm(trip.started_at)}` : ''}{trip.ended_at ? ` · ${trip.status === 'completed' ? 'arrived' : 'ended'} ${hm(trip.ended_at)}` : ''}</p>}

      {canFare && !offer && trip.fare != null && !trip.fare_confirmed && !fareMine && <button className="btn primary small" disabled={busy} onClick={() => act('confirm_trip_fare', 'Fare agreed')}><Icon name="check" size={15} />Agree to {peso(trip.fare)}</button>}
      {offer && data.bargains !== null && riderFare != null && <div className="bargain">
        {!myBid && asks.length > 0 && (allowance.left + allowance.credits > 0 ? <>
          <small><b>Bargain once</b> · ask up to {peso(top)}{cap ? ` (15% above the suggested ${peso(trip.suggested_fare)})` : ''} · {allowance.left} of {allowance.perDay} left today{allowance.credits ? ` + ${allowance.credits} credits` : ''}</small>
          <div className="seg">{asks.map(v => <button type="button" key={v} className={ask === v ? 'on' : ''} aria-pressed={ask === v} onClick={() => setAsk(ask === v ? null : v)}>{peso(v)}{v === top ? ' · max' : ''}</button>)}</div>
          {ask != null && <button type="button" className="btn ghost" disabled={busy} onClick={() => act('offer_bargain', 'Bargain sent. The rider will approve or decline.', { p_fare: ask }).then(ok => { if (ok) setAsk(null) })}><Icon name="chat" size={16} />Send my one bargain offer: {peso(ask)}</button>}
        </> : <small>You have used your {allowance.perDay} bargain offers for today. Get 50 bargain credits from the Drive screen, or accept the rider's offer.</small>)}
        {!myBid && asks.length === 0 && <small>The rider already offers the highest fare allowed for this trip, so there is nothing to bargain.</small>}
        {myBid?.status === 'pending' && <p className="bid-state wait"><Icon name="clock" size={15} /><span>You asked <b>{peso(myBid.fare)}</b>. Waiting for the rider to approve. You can still accept {peso(riderFare)} now, and another driver may take it first.</span></p>}
        {myBid?.status === 'declined' && <p className="bid-state no"><Icon name="info" size={15} /><span>The rider did not approve {peso(myBid.fare)}. Take the rider's offer of <b>{peso(riderFare)}</b>, or leave this booking.</span></p>}
      </div>}
      {view !== 'driver' && trip.status === 'requested' && bids.length > 0 && <div className="bids">
        {bids.map(b => { const d = data.drivers.find(x => x.user_id === b.driver_id); return (
          <div className="bid" key={b.id}>
            <ZoomAvatar name={d?.full_name} url={d?.avatar_url} color={PIN[pinKindForRole('driver', d?.vehicle_type)].color} size={42} />
            <div className="bid-main"><b>{d?.full_name ?? 'A verified driver'} asks {peso(b.fare)}</b>
              <small>{d ? `${vehicleName(d.vehicle_type)} ${d.trike_police_number ?? ''}${d.rating_count ? ` · ★ ${Number(d.rating_avg).toFixed(1)}` : ''} · ` : ''}your offer is {peso(riderFare)}</small></div>
            {view === 'rider' && <><button type="button" className="btn primary small" disabled={busy} onClick={() => answer(b.id, true)}>Approve</button>
              <button type="button" className="btn ghost small" disabled={busy} onClick={() => answer(b.id, false)}>Decline</button></>}
          </div>) })}
      </div>}
      {canFare && !offer && (fareOpen || trip.fare == null) && <form className="fare-edit" onSubmit={e => { e.preventDefault(); if (fare) act('set_trip_fare', 'Fare offer sent', { p_fare: Number(fare) }).then(ok => { if (ok) { setFare(''); setFareOpen(false) } }) }}>
        <input inputMode="decimal" aria-label="Fare in pesos" placeholder={view === 'driver' && trip.fare != null ? 'Lower fare in ₱' : 'New fare in ₱'} value={fare} onChange={e => setFare(e.target.value.replace(/[^0-9.]/g, ''))} />
        <button className="btn ghost small" disabled={busy || !fare}>{trip.fare == null ? 'Offer fare' : 'Send new offer'}</button>
      </form>}

      <div className="trip-actions">
        {view === 'driver' && trip.status === 'requested' && <>
          <button className="btn primary" disabled={busy} onClick={() => act('accept_booking', 'Booking accepted')}><Icon name="check" size={18} />{trip.fare != null ? `Accept ${peso(trip.fare)}` : 'Accept ride'}</button>
          {trip.driver_id && <button className="btn ghost" disabled={busy} onClick={() => act('respond_trip', 'Offer declined', { p_accept: false })}>Decline</button>}
        </>}
        {view !== 'family' && trip.status === 'accepted' && <button className="btn primary" disabled={busy} onClick={() => act('start_trip', 'Ride started')}><Icon name="trike" size={18} />{view === 'driver' ? 'Rider on board · start' : "I'm on board · start"}</button>}
        {view === 'rider' && trip.status === 'in_progress' && <button className="btn success" disabled={busy} onClick={() => act('complete_trip', 'Your family was told you arrived safely')}><Icon name="check" size={20} />I arrived safely</button>}
        {view === 'driver' && trip.status === 'in_progress' && <button className="btn primary" disabled={busy} onClick={() => act('complete_trip', 'Ride finished')}><Icon name="check" size={18} />Finish ride</button>}
        {view !== 'family' && ['requested', 'accepted'].includes(trip.status) && !(view === 'driver' && trip.status === 'requested') &&
          <button className="btn ghost danger" disabled={busy} onClick={() => act('cancel_trip', 'Booking cancelled')}>Cancel</button>}
        {view !== 'driver' && !!trip.driver_id && (open
          ? <button className="icon-btn" aria-label="Report driver" title="Report driver" onClick={() => setReporting(true)}><Icon name="flag" size={17} /></button>
          : <button className="btn ghost small" onClick={() => setReporting(true)}><Icon name="flag" size={15} />Report a concern</button>)}
      </div>

      {(canChat || messages.length > 0) && <div className="trip-chat">
        <div className="chat-head"><Icon name="chat" size={15} />
          <b>{view === 'family' ? 'Ride chat' : waiting ? 'Chat with drivers' : `Chat with ${(view === 'driver' ? rider?.full_name : driver?.full_name)?.split(' ')[0] ?? (view === 'driver' ? 'your rider' : 'your driver')}`}</b>
          <small>{canChat ? 'Seen only by the rider, the driver and the rider\'s family' : 'Chat closed'}</small></div>
        <div className="trip-chat-list">
          {!messages.length && <p className="chat-empty">No messages yet. Tap a quick message or type below.</p>}
          {messages.map((m, i) => { const mine = m.sender_id === me.id, first = i === 0 || messages[i - 1].sender_id !== m.sender_id; return (
            <div key={m.id} className={`mini-bubble ${mine ? 'mine' : ''} ${first ? 'first' : ''}`}>
              {!mine && first && <b>{nameOf(m.sender_id).split(' ')[0]}</b>}<span>{m.body}</span><time>{clock(m.created_at)}</time></div>) })}
          <div ref={end} />
        </div>
        {canChat && <>
          <div className="quick-row" role="group" aria-label="Quick messages">
            {(offer ? DRIVER_ASK : view === 'driver' ? DRIVER_QUICK : RIDER_QUICK).map(q => <button type="button" key={q} onClick={() => send(q)}>{q}</button>)}
          </div>
          <form className="composer" onSubmit={e => { e.preventDefault(); sendMessage() }}>
            <input value={draft} maxLength={500} onChange={e => setDraft(e.target.value)} placeholder={offer ? 'Ask the rider before accepting…' : view === 'driver' ? 'Message your rider…' : waiting ? 'Message drivers looking at your booking…' : 'Message the driver…'} aria-label="Booking message" />
            <button className="btn primary icon" aria-label="Send" disabled={!draft.trim()}><Icon name="send" size={18} /></button>
          </form>
        </>}
      </div>}

      {canRate && trip.status === 'completed' && rated === false && <div className="rate-box">
        <b>{view === 'rider' ? 'How was your ride' : `How was ${rider?.full_name?.split(' ')[0] ?? 'the'}'s ride`} with {driver?.full_name ?? 'the driver'}?</b>
        <div className="stars" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} className={n <= stars ? 'on' : ''} onClick={() => setStars(n)}><Icon name="star" size={26} fill={n <= stars} /></button>)}
        </div>
        <input value={comment} maxLength={300} onChange={e => setComment(e.target.value)} placeholder="Add a comment (optional)" aria-label="Comment" />
        <div className="row">
          {card && !card.is_trusted && <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await rpc('set_trusted_driver', { p_driver: trip.driver_id, p_trusted: true }); await data.reload() }, 'Saved to your trusted drivers')}><Icon name="star" size={16} />Save as trusted driver</button>}
          <button className="btn primary" disabled={busy} onClick={() => run(async () => { await rpc('rate_driver', { p_trip: trip.id, p_stars: stars, p_comment: comment }); setRated(true); await data.reload() }, 'Thanks for rating')}>Submit rating</button>
        </div>
      </div>}

      {reporting && <Modal title="Report a concern about this ride" onClose={() => setReporting(false)}>
        <p className="muted">Reports go privately to the DinkyKong admins for review. This does not contact police. In an emergency call 911.</p>
        <label>Reason<select value={reason} onChange={e => setReason(e.target.value)}>{REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
        <label>What happened? (optional)<textarea rows={4} maxLength={1000} value={details} onChange={e => setDetails(e.target.value)} /></label>
        <button className="btn danger" disabled={busy} onClick={() => run(async () => { await rpc('report_driver', { p_trip: trip.id, p_reason: reason, p_details: details }); setReporting(false); setDetails('') }, 'Report sent to DinkyKong')}>Send report</button>
      </Modal>}
    </section>
  )
}
