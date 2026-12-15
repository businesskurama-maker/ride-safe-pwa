import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { peso, timeAgo } from '../lib/util'
import { Icon } from '../components/Icons'
import { Tabs, useToast } from '../components/ui'

// The admin page talks only to the owner-admin function, which checks the signed-in Google account against the
// admin list on the server. Nothing here can be reached with the public key alone.
const ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/owner-admin`

interface AdminDriver {
  user_id: string; full_name: string; avatar_url: string | null; status: 'pending' | 'verified' | 'rejected' | 'suspended'
  vehicle_type: 'trike' | 'motorcycle'; trike_police_number: string | null; vehicle_desc: string | null; phone: string | null
  submitted_at: string | null; reviewed_by: string | null; rejection_reason: string | null; suspended_until: string | null; ban_permanent: boolean
  access_until?: string | null; free_until?: string | null; promo_used?: boolean; bargain_credits?: number
  rating_avg: number | null; rating_count: number; is_online: boolean
  license_url: string | null; selfie_license_url: string | null; selfie_trike_url: string | null
}
interface AdminDonation {
  id: string; driver_id: string; driver_name: string; amount: number; method: string; reference: string; status: 'pending' | 'approved' | 'rejected'
  note: string | null; purpose?: 'access' | 'bargain'; months_granted?: number | null; credits_granted?: number | null; gives?: string
  created_at: string; reviewed_at: string | null; reviewed_by: string | null; receipt_url: string | null
}
interface AdminReport { id: string; reason: string; details: string | null; status: string; created_at: string; reporter_name: string; driver_name: string }
interface AdminData { admin: string; drivers: AdminDriver[]; donations?: AdminDonation[]; reports: AdminReport[] }

const METHOD: Record<string, string> = { gcash: 'GCash', gotyme: 'GoTyme', instapay: 'InstaPay' }
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' }) : '—')
const BANS: { id: string; label: string; days?: number; permanent?: boolean }[] = [
  { id: '3', label: '3 days', days: 3 }, { id: '7', label: '1 week', days: 7 }, { id: '30', label: '1 month', days: 30 }, { id: '90', label: '3 months', days: 90 },
  { id: '180', label: '6 months', days: 180 }, { id: 'perm', label: 'Permanent ban', permanent: true }, { id: 'hold', label: 'Suspend until lifted' },
]
const httpsOnly = (u?: string | null) => (u && /^https:\/\//.test(u) ? u : null)
const Photo = ({ url, label }: { url?: string | null; label: string }) => httpsOnly(url)
  ? <a className="adm-doc" href={url!} target="_blank" rel="noopener noreferrer"><img src={url!} alt={label} loading="lazy" /><small>{label}</small></a>
  : <span className="adm-doc none"><small>{label} missing</small></span>
const Face = ({ d }: { d: AdminDriver }) => d.avatar_url && /^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/.test(d.avatar_url)
  ? <img className="adm-face" src={d.avatar_url} alt={`Selfie of ${d.full_name}`} referrerPolicy="no-referrer" /> : <span className="adm-face none">No selfie</span>

export function Admin({ session }: { session: Session }) {
  const toast = useToast()
  const [data, setData] = useState<AdminData | null>(null)
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'pay' | 'drivers' | 'reports'>('pay')
  const [notes, setNotes] = useState<Record<string, string>>({}); const [ban, setBan] = useState<Record<string, string>>({})
  const note = (id: string) => notes[id] ?? ''
  const now = Date.now()

  const call = useCallback(async (body: Record<string, unknown>) => {
    const { data: s } = await supabase.auth.getSession()
    let res: Response
    try {
      res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.session?.access_token ?? ''}` }, body: JSON.stringify(body) })
    } catch { throw new Error('The admin service could not be reached. If this page is new, the admin update may not be switched on yet.') }
    const json = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(json.error || 'Something went wrong. Please try again.')
    return json
  }, [])
  const load = useCallback(async (extra: Record<string, unknown> = {}) => {
    try { setData(await call({ action: 'list', ...extra })); setError('') } catch (e) { setError((e as Error).message) }
  }, [call])
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60_000); return () => clearInterval(t) }, [load])

  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true)
    try { await call(body); toast(done); await load() } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }

  const head = (
    <header className="adm-head">
      <img src="/icons/emblem.png" alt="" /><div><h1>RIDE-SAFE Admin</h1><small>{data?.admin ?? session.user.email}</small></div>
      <button className="btn ghost small" onClick={() => load()}><Icon name="clock" size={15} />Refresh</button>
      <a className="btn ghost small" href="/">Open the app</a>
      <button className="btn ghost small danger" onClick={() => supabase.auth.signOut()}><Icon name="logout" size={15} />Sign out</button>
    </header>
  )
  if (!data) return <div className="adm">{head}<div className="card adm-empty">{error
    ? <><Icon name="alert" size={26} /><b>{/not a ride-safe admin/i.test(error) ? 'This account is not a RIDE-SAFE admin' : 'The admin page could not load'}</b><p className="muted">{/not a ride-safe admin/i.test(error) ? `You are signed in as ${session.user.email}. Sign out and sign in with a DinkyKong admin Google account.` : error}</p><button className="btn primary" onClick={() => load()}>Try again</button></>
    : <><div className="spinner" /><p className="muted">Loading…</p></>}</div></div>

  const gifts = data.donations ?? []
  const waiting = gifts.filter(g => g.status === 'pending'), checked = gifts.filter(g => g.status !== 'pending')
  const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0)
  const monthTotal = checked.filter(g => g.status === 'approved' && g.reviewed_at && Date.parse(g.reviewed_at) >= monthStart.getTime()).reduce((n, g) => n + Number(g.amount), 0)
  const toVerify = data.drivers.filter(d => d.status === 'pending'), others = data.drivers.filter(d => d.status !== 'pending')
  const openReports = data.reports.filter(r => r.status === 'open')

  return (
    <div className="adm">
      {head}
      {error && <div className="banner error" role="alert"><Icon name="alert" size={16} />{error}</div>}
      <div className="adm-kpis">
        <div className={waiting.length ? 'hot' : ''}><small>Payments to check</small><b>{waiting.length}</b></div>
        <div><small>Approved this month</small><b>{peso(monthTotal)}</b></div>
        <div className={toVerify.length ? 'hot' : ''}><small>Drivers to verify</small><b>{toVerify.length}</b></div>
        <div><small>Verified drivers</small><b>{data.drivers.filter(d => d.status === 'verified').length}</b></div>
        <div className={openReports.length ? 'hot' : ''}><small>Open reports</small><b>{openReports.length}</b></div>
      </div>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'pay', label: `Payments${waiting.length ? ` (${waiting.length})` : ''}` }, { id: 'drivers', label: `Drivers${toVerify.length ? ` (${toVerify.length})` : ''}` }, { id: 'reports', label: `Reports${openReports.length ? ` (${openReports.length})` : ''}` }]} />

      {tab === 'pay' && <section className="adm-list">
        {data.donations === undefined && <p className="note">Payments appear here after the donations update is applied to the database.</p>}
        {!waiting.length && data.donations !== undefined && <div className="card adm-empty"><Icon name="check" size={24} /><b>No payments waiting</b><p className="muted">New donations from drivers appear here with their receipt.</p></div>}
        {waiting.map(g => (
          <article className="card adm-pay" key={g.id}>
            <Photo url={g.receipt_url} label="Receipt" />
            <div className="adm-main">
              <b>{g.driver_name} · {peso(g.amount)}</b>
              <small>{METHOD[g.method] ?? g.method} · reference <code>{g.reference}</code> · {timeAgo(g.created_at, now)}</small>
              <small>For: <b>{g.purpose === 'bargain' ? 'bargain credits' : 'driving time'}</b> · approving gives <b>{g.gives ?? '1 month'}</b></small>
              <p className="fine">Check the amount and reference number against your GCash or GoTyme history before approving.</p>
              <input placeholder="Note to the driver (needed when rejecting)" maxLength={300} value={note(g.id)} onChange={e => setNotes(n => ({ ...n, [g.id]: e.target.value }))} />
              <div className="row">
                <button className="btn primary small" disabled={busy} onClick={() => act({ action: 'donation', id: g.id, approve: true, note: note(g.id) }, 'Payment approved')}><Icon name="check" size={15} />Approve</button>
                <button className="btn ghost small danger" disabled={busy || !note(g.id).trim()} onClick={() => act({ action: 'donation', id: g.id, approve: false, note: note(g.id) }, 'Payment rejected')}>Reject</button>
              </div>
            </div>
          </article>))}
        {checked.length > 0 && <div className="card adm-table"><h3>Checked payments</h3>
          <table><thead><tr><th>Driver</th><th>Amount</th><th>Paid by</th><th>Reference</th><th>Result</th><th>Checked</th></tr></thead>
            <tbody>{checked.map(g => <tr key={g.id}><td>{g.driver_name}</td><td>{peso(g.amount)}</td><td>{METHOD[g.method] ?? g.method}</td><td><code>{g.reference}</code></td>
              <td className={g.status}>{g.status === 'approved' ? (g.credits_granted ? `${g.credits_granted} credits` : `${g.months_granted ?? 1} month${(g.months_granted ?? 1) > 1 ? 's' : ''}`) : `Rejected${g.note ? `: ${g.note}` : ''}`}</td>
              <td>{day(g.reviewed_at)}<small>{g.reviewed_by}</small></td></tr>)}</tbody></table></div>}
      </section>}

      {tab === 'drivers' && <section className="adm-list">
        {toVerify.map(d => (
          <article className="card adm-driver" key={d.user_id}>
            <Face d={d} />
            <div className="adm-main">
              <b>{d.full_name} <span className="tag">To verify</span></b>
              <small>{d.vehicle_type === 'motorcycle' ? 'Single motorcycle · plate no.' : 'Trike · police no.'} <b>{d.trike_police_number ?? '—'}</b>{d.vehicle_desc ? ` · ${d.vehicle_desc}` : ''} · {d.phone ?? 'no phone'} · sent {timeAgo(d.submitted_at, now)}</small>
              <div className="adm-docs"><Photo url={d.license_url} label="Licence" /><Photo url={d.selfie_license_url} label="Selfie with licence" /><Photo url={d.selfie_trike_url} label="Selfie with vehicle no." /></div>
              <input placeholder="Reason (needed when rejecting)" maxLength={300} value={note(d.user_id)} onChange={e => setNotes(n => ({ ...n, [d.user_id]: e.target.value }))} />
              <div className="row">
                <button className="btn primary small" disabled={busy} onClick={() => act({ action: 'review', driver: d.user_id, decision: 'approve' }, 'Driver verified. Their free month starts now.')}><Icon name="shield" size={15} />Approve</button>
                <button className="btn ghost small danger" disabled={busy || !note(d.user_id).trim()} onClick={() => act({ action: 'review', driver: d.user_id, decision: 'reject', reason: note(d.user_id) }, 'Application rejected')}>Reject</button>
              </div>
            </div>
          </article>))}
        {!data.drivers.length && <div className="card adm-empty"><Icon name="trike" size={24} /><b>No drivers yet</b></div>}
        {others.map(d => { const pick = BANS.find(b => b.id === (ban[d.user_id] ?? '7'))!; return (
          <article className={`card adm-driver st-${d.status}`} key={d.user_id}>
            <Face d={d} />
            <div className="adm-main">
              <b>{d.full_name} <span className={`tag ${d.status}`}>{d.status === 'verified' ? (d.is_online ? 'Verified · online' : 'Verified') : d.status === 'suspended' ? (d.ban_permanent ? 'Banned permanently' : d.suspended_until ? `Banned until ${day(d.suspended_until)}` : 'Suspended') : 'Rejected'}</span></b>
              <small>{d.vehicle_type === 'motorcycle' ? 'Motorcycle' : 'Trike'} <b>{d.trike_police_number ?? '—'}</b> · {d.phone ?? 'no phone'}{d.rating_count ? ` · ★ ${Number(d.rating_avg).toFixed(1)} (${d.rating_count})` : ''}</small>
              {d.status === 'verified' && <small>Active until <b>{day(d.access_until)}</b>{d.access_until && Date.parse(d.access_until) < now ? ' (ended)' : ''}{d.bargain_credits ? ` · ${d.bargain_credits} bargain credits` : ''}{d.promo_used ? ' · promo used' : ''}</small>}
              {d.rejection_reason && d.status !== 'verified' && <small>Reason: {d.rejection_reason}</small>}
              {(d.license_url || d.selfie_license_url || d.selfie_trike_url) && <div className="adm-docs"><Photo url={d.license_url} label="Licence" /><Photo url={d.selfie_license_url} label="Selfie with licence" /><Photo url={d.selfie_trike_url} label="Selfie with vehicle no." /></div>}
              <div className="row wrap">
                {d.status === 'verified' && <>
                  <select aria-label="Ban length" value={pick.id} onChange={e => setBan(b => ({ ...b, [d.user_id]: e.target.value }))}>{BANS.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
                  <input placeholder="Reason" maxLength={300} value={note(d.user_id)} onChange={e => setNotes(n => ({ ...n, [d.user_id]: e.target.value }))} />
                  <button className="btn ghost small danger" disabled={busy || !note(d.user_id).trim()} onClick={() => { if (window.confirm(`${pick.label} for ${d.full_name}?`)) act({ action: 'review', driver: d.user_id, decision: 'ban', days: pick.days ?? null, permanent: !!pick.permanent, reason: note(d.user_id) }, 'Driver banned') }}>Ban</button>
                </>}
                {d.status === 'suspended' && <button className="btn primary small" disabled={busy} onClick={() => act({ action: 'review', driver: d.user_id, decision: 'approve' }, 'Ban lifted')}>Lift ban</button>}
                {d.status !== 'rejected' && !d.license_url && <button className="btn ghost small" disabled={busy} onClick={() => load({ docs: d.user_id })}>Show ID photos</button>}
              </div>
            </div>
          </article>) })}
      </section>}

      {tab === 'reports' && <section className="adm-list">
        {!data.reports.length && <div className="card adm-empty"><Icon name="flag" size={24} /><b>No reports</b></div>}
        {data.reports.map(r => (
          <article className={`card adm-report st-${r.status}`} key={r.id}>
            <div className="adm-main"><b>{r.reason} <span className={`tag ${r.status}`}>{r.status}</span></b>
              <small>About <b>{r.driver_name}</b> · from {r.reporter_name} · {timeAgo(r.created_at, now)}</small>
              {r.details && <p>{r.details}</p>}
              {r.status === 'open' && <div className="row"><button className="btn ghost small" disabled={busy} onClick={() => act({ action: 'resolve_report', id: r.id }, 'Report closed')}>Mark as handled</button></div>}
            </div>
          </article>))}
      </section>}
    </div>
  )
}
