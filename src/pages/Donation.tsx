import { useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import { resizeImage, rpc, supabase } from '../lib/supabase'
import { DONATION_DEFAULT, DONATION_MIN, PAY_METHODS } from '../lib/pay'
import type { Donation, DriverProfile } from '../lib/types'
import { peso } from '../lib/util'
import { Icon } from '../components/Icons'
import { useToast } from '../components/ui'

const DAY = 86_400_000
/** Where a driver stands: days left, whether a donation is being checked, and whether they are locked out. */
export function accessState(dp: DriverProfile, donations: Donation[], now: number) {
  const until = dp.access_until ? Date.parse(dp.access_until) : null
  const pending = donations.find(d => d.status === 'pending') ?? null
  const rejected = donations[0]?.status === 'rejected' ? donations[0] : null
  const expired = until != null && until <= now
  const recentReject = donations.some(d => d.status === 'rejected' && d.reviewed_at && now - Date.parse(d.reviewed_at) < 14 * DAY)
  const grace = !!pending && now - Date.parse(pending.created_at) < 2 * DAY && !recentReject     // same rule as the database
  return { until, pending, rejected, expired, locked: expired && !grace, daysLeft: until == null ? null : Math.max(0, Math.ceil((until - now) / DAY)) }
}
export const dateText = (ms: number) => new Date(ms).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' })

/** Donation form: pay by QR, then send the amount, the reference number and a photo of the receipt. */
export function DonationForm({ data, onDone }: { data: AppData; onDone?: () => void }) {
  const toast = useToast()
  const me = data.profile!
  const [missing, setMissing] = useState<string[]>([])                    // QR images that are not on the server
  const methods = PAY_METHODS.filter(m => !missing.includes(m.id))
  const [methodId, setMethodId] = useState(PAY_METHODS[0].id)
  const method = methods.find(m => m.id === methodId) ?? methods[0]
  const [amount, setAmount] = useState(String(DONATION_DEFAULT)); const [reference, setReference] = useState('')
  const [receipt, setReceipt] = useState<File | null>(null); const [busy, setBusy] = useState(false)
  const ref = reference.replace(/\s+/g, '')
  const ok = !!method && Number(amount) >= DONATION_MIN && ref.length >= 6 && !!receipt

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ok || !method || !receipt) return
    setBusy(true)
    try {
      const blob = await resizeImage(receipt, 1280, 180_000)
      const path = `${me.id}/donation-${Date.now()}.${blob.type === 'image/webp' ? 'webp' : 'jpg'}`
      const up = await supabase.storage.from('driver-docs').upload(path, blob, { contentType: blob.type, upsert: true })
      if (up.error) throw new Error(up.error.message)
      await rpc('submit_driver_donation', { p_amount: Number(amount), p_method: method.id, p_reference: ref, p_receipt_path: path })
      toast('Thank you. DinkyKong admins will check your donation.')
      await data.reload(); onDone?.()
    } catch (err) {
      const m = (err as Error).message
      toast(/find the function|schema cache/i.test(m) ? 'Donations are not switched on yet. Please try again later.' : m, 'error')
    } finally { setBusy(false) }
  }

  if (!methods.length) return <p className="note error">Donation QR codes are not set up yet. Please contact dinkykongsupport@gmail.com.</p>
  return (
    <form className="donate" onSubmit={submit}>
      {methods.length > 1 && <div className="seg">{methods.map(m => <button type="button" key={m.id} className={m.id === method.id ? 'on' : ''} onClick={() => setMethodId(m.id)}>{m.label}</button>)}</div>}
      <div className="donate-qr">
        {PAY_METHODS.map(m => <img key={m.id} src={m.img} alt={`${m.label} QR code`} hidden={m.id !== method.id} onError={() => setMissing(x => (x.includes(m.id) ? x : [...x, m.id]))} />)}
        <div><b>1. Scan and send {peso(Number(amount) || DONATION_DEFAULT)}</b><small>{method.hint}</small>
          <a className="link" href={method.img} download={`ride-safe-${method.id}-qr.png`}>Save QR to this phone</a><small>Then open your wallet app and choose “Upload QR”.</small>
          <b>2. Send us the proof</b><small>Type the reference number from your receipt and attach a screenshot or photo of it.</small></div>
      </div>
      <div className="row">
        <label>Amount (₱)<input inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} aria-describedby="don-min" /></label>
        <label>Reference number<input required minLength={6} maxLength={40} value={reference} onChange={e => setReference(e.target.value)} placeholder="From your receipt" autoCapitalize="characters" /></label>
      </div>
      <small id="don-min" className="fine">Minimum {peso(DONATION_MIN)}. One donation covers one month of driving.</small>
      <label className={`doc-card receipt ${receipt ? 'done' : ''}`}>
        <Icon name={receipt ? 'check' : 'camera'} size={20} /><b>{receipt ? 'Receipt attached' : 'Attach receipt'}</b><small>{receipt?.name ?? 'Screenshot or photo showing the amount and reference number.'}</small>
        <input type="file" accept="image/*" hidden onChange={e => setReceipt(e.target.files?.[0] ?? null)} />
      </label>
      <button className="btn primary big" disabled={busy || !ok}>{busy ? 'Sending…' : `Send donation of ${peso(Number(amount) || 0)}`}</button>
    </form>
  )
}

/** Shown instead of the driver screen when the free month or the donated month has ended. */
export function DonationGate({ data, dp, now }: { data: AppData; dp: DriverProfile; now: number }) {
  const a = accessState(dp, data.donations, now)
  return (
    <div className="page center-page"><div className="card donate-card">
      <div><span className="kicker">KEEP DRIVING WITH RIDE-SAFE</span>
        <h1>{a.pending ? 'Your donation is still being checked' : 'Your free month has ended'}</h1></div>
      {a.pending
        ? <p className="muted">We received your donation of {peso(a.pending.amount)} (reference {a.pending.reference}). DinkyKong admins have not confirmed it yet, so driving is paused. This screen opens by itself once it is approved. Questions: dinkykongsupport@gmail.com</p>
        : <>
          <p className="muted">{a.until ? `Your driver access ended on ${dateText(a.until)}. ` : ''}New drivers use RIDE-SAFE free for one month. After that, a donation from {peso(DONATION_MIN)} keeps your driver account running for one more month and helps pay for the app's servers and maps.</p>
          {a.rejected && <div className="note error" role="alert"><b>Your last donation was not approved.</b> {a.rejected.note ?? 'The reference number could not be confirmed.'} Please check it and send again.</div>}
          <DonationForm data={data} />
        </>}
    </div></div>
  )
}
