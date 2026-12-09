import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { ACTIVE_TRIP, RELATION_LABEL } from '../lib/types'
import { timeAgo } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { MapView } from '../components/MapView'
import { circlePeople, mapPeople, SharingCard, StatePill } from '../components/ui'

interface Props {
  data: AppData; geo: GeoShare; now: number
  selectedId: string | null; onSelect: (id: string | null) => void
  onStopSharing: () => void; onOpenTrip: () => void; onOpenFamily: () => void
}

export function LiveMap({ data, geo, now, selectedId, onSelect, onStopSharing, onOpenTrip, onOpenFamily }: Props) {
  const me = data.profile!
  const circle = circlePeople(data, now)
  const people = mapPeople(data, now, { drivers: false })
  const live = circle.filter(c => c.state === 'live').length
  const familyTrips = data.trips.filter(t => ACTIVE_TRIP.includes(t.status) && t.status !== 'requested')

  return (
    <div className="page map-page">
      <div className="map-col">
        <MapView people={people} selectedId={selectedId} onSelect={onSelect} now={now}
          title={data.family ? `${data.family.name} · ${live} live` : 'My location'}
          emptyHint={data.family ? 'Family members appear here when they share their location.' : 'Allow location to see yourself here. Join a family circle to see your family.'} />
      </div>

      <aside className="side-col">
        <SharingCard geo={geo} canStop={me.role !== 'child'} onStop={onStopSharing} />

        {familyTrips.map(t => {
          const rider = data.people[t.rider_id], driver = data.people[t.driver_id]
          return (
            <button key={t.id} className="card trip-banner" onClick={() => (t.rider_id === me.id ? onOpenTrip() : onSelect(t.driver_id))}>
              <span className="share-icon orange"><Icon name="trike" /></span>
              <div><b>{t.rider_id === me.id ? 'You are' : `${rider?.full_name ?? 'A family member'} is`} {t.status === 'in_progress' ? 'riding' : 'waiting for pickup'}</b>
                <small>Driver {driver?.full_name ?? '—'} → {t.dest_label}</small></div>
              <Icon name="chevron" size={18} />
            </button>
          )
        })}

        <section className="card members-card">
          <header><h3>Family members</h3><span className="count">{circle.length}</span></header>
          {!data.family && <p className="muted">You are not in a family circle. <button className="link inline" onClick={onOpenFamily}>Join with a code</button></p>}
          <div className="member-list">
            {circle.map(c => (
              <button key={c.member.user_id} className={`member-row ${selectedId === c.member.user_id ? 'on' : ''}`}
                onClick={() => onSelect(c.member.user_id)} disabled={c.state === 'off'} title={c.state === 'off' ? 'No position shared' : 'Show on map'}>
                <Avatar name={c.name} url={c.member.profile?.avatar_url} label={c.label} color={c.color} size={36} />
                <span className="member-main"><b>{c.name}</b><small>{RELATION_LABEL[c.member.relation]} · {c.state === 'off' ? 'no position' : timeAgo(c.updatedAt, now)}</small></span>
                <StatePill state={c.state} />
              </button>
            ))}
          </div>
        </section>
      </aside>
    </div>
  )
}
