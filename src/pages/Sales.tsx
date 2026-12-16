import { useEffect, useState } from 'react'
import type { AppData } from '../data'
import { rpc } from '../lib/supabase'
import { peso } from '../lib/util'
import { Icon } from '../components/Icons'

interface Report { today: string; all_rides: number; all_total: number; days: { day: string; rides: number; total: number }[] }
const DAY = 86_400_000
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const label = (d: string, opts: Intl.DateTimeFormatOptions) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-PH', { timeZone: 'UTC', ...opts })

/** A driver's own sales: cash fares of completed rides, by day (Philippine days). */
export function Sales({ data }: { data: AppData }) {
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  // Reload whenever a ride of mine is completed.
  const done = data.trips.filter(t => t.status === 'completed').length
  useEffect(() => { rpc<Report>('driver_sales_report').then(r => { setReport(r); setError('') }).catch(e => setError((e as Error).message)) }, [done])

  if (!report) return <div className="page sales-page"><div className="card sales-empty">{error
    ? <><Icon name="alert" size={24} /><b>The sales report could not load</b><p className="muted">{error}</p></>
    : <><div className="spinner" /><p className="muted">Loading your sales…</p></>}</div></div>

  const t0 = Date.parse(report.today + 'T00:00:00Z')
  const by = new Map(report.days.map(d => [d.day, d]))
  const sum = (from: number) => report.days.filter(d => Date.parse(d.day + 'T00:00:00Z') >= from).reduce((a, d) => ({ rides: a.rides + d.rides, total: a.total + Number(d.total) }), { rides: 0, total: 0 })
  const weekStart = t0 - ((new Date(t0).getUTCDay() + 6) % 7) * DAY                     // Monday
  const monthStart = Date.UTC(new Date(t0).getUTCFullYear(), new Date(t0).getUTCMonth(), 1)
  const today = sum(t0), week = sum(weekStart), month = sum(monthStart)
  const last7 = Array.from({ length: 7 }, (_, i) => { const k = key(t0 - (6 - i) * DAY); return { day: k, rides: by.get(k)?.rides ?? 0, total: Number(by.get(k)?.total ?? 0) } })
  const top = Math.max(1, ...last7.map(d => d.total))
  const rides = (n: number) => `${n} ride${n === 1 ? '' : 's'}`

  return (
    <div className="page sales-page">
      <div className="sales-kpis">
        <div className="card hot"><small>Today</small><b>{peso(today.total)}</b><span>{rides(today.rides)}</span></div>
        <div className="card"><small>This week</small><b>{peso(week.total)}</b><span>{rides(week.rides)}</span></div>
        <div className="card"><small>{label(report.today, { month: 'long' })}</small><b>{peso(month.total)}</b><span>{rides(month.rides)}</span></div>
        <div className="card"><small>All time</small><b>{peso(report.all_total)}</b><span>{rides(report.all_rides)}</span></div>
      </div>
      <section className="card sales-chart" aria-label="Sales in the last 7 days">
        <h3><Icon name="chart" size={18} />Last 7 days</h3>
        <div className="bars">{last7.map(d => (
          <div className="bar" key={d.day} title={`${label(d.day, { weekday: 'long', month: 'short', day: 'numeric' })}: ${peso(d.total)}, ${rides(d.rides)}`}>
            <small>{d.total ? peso(d.total) : ''}</small>
            <i style={{ height: `${Math.max(d.total ? 6 : 2, (d.total / top) * 100)}%` }} className={d.day === report.today ? 'now' : ''} />
            <span>{label(d.day, { weekday: 'short' })}</span>
          </div>))}</div>
      </section>
      <section className="card sales-days">
        <h3><Icon name="clock" size={18} />Daily sales</h3>
        {!report.days.length && <p className="muted">No completed rides yet. Each ride you finish is added here with its cash fare.</p>}
        {report.days.length > 0 && <table><thead><tr><th>Day</th><th>Rides</th><th>Sales</th></tr></thead>
          <tbody>{report.days.map(d => <tr key={d.day}><td>{label(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}{d.day === report.today ? ' · today' : ''}</td><td>{d.rides}</td><td>{peso(d.total)}</td></tr>)}</tbody></table>}
        <p className="fine">Cash fares of completed rides, counted on the day each ride ended. The daily list covers the last two months. RIDE-SAFE takes no commission from fares.</p>
      </section>
    </div>
  )
}
