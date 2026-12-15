import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { ACTIVE_TRIP, RELATION_LABEL } from '../lib/types'
import { tripEnds, useRoute } from '../lib/route'
import { fmtDistance, timeAgo } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { MapView, type MapPin } from '../components/MapView'
import { useState } from 'react'
import { circlePeople, DriverModal, mapPeople, MapPage, SharingCard, StatePill } from '../components/ui'

interface Props {
  data: AppData; geo: GeoShare; now: number
  selectedId: string | null; onSelect: (id: string | null) => void
  onStopSharing: () => void; onOpenTrip: () => void; onOpenFamily: () => void
}

export function LiveMap({ data, geo, now, selectedId, onSelect, onStopSharing, onOpenTrip, onOpenFamily }: Props) {
  const me = data.profile!
  const circle = circlePeople(data, now)
  const people = mapPeople(data, now, { drivers: false })
  const [viewId, setViewId] = useState<string | null>(null)
  const viewing = data.drivers.find(d => d.user_id === viewId)
  const live = circle.filter(c => c.state === 'live').length
  const trips = data.trips.filter(t => ACTIVE_TRIP.includes(t.status))
  // The line follows the ride of the selected person, otherwise my own ride, otherwise the first family ride.
  const shown = trips.find(t => t.rider_id === selectedId || t.driver_id === selectedId) ?? trips.find(t => t.rider_id === me.id) ?? trips[0]
  const ends = tripEnds(shown, data)
  const line = useRoute(ends.from, ends.to)
  const pins: MapPin[] = shown ? [
    ...(shown.status === 'in_progress' ? [] : [{ id: 'pickup', kind: 'pickup' as const, lat: shown.pickup_lat, lng: shown.pickup_lng, label: shown.pickup_label }]),
    { id: 'dest', kind: 'dest', lat: shown.dest_lat, lng: shown.dest_lng, label: shown.dest_label },
  ] : []

  const map = (
    <MapView people={people} pins={pins} selectedId={selectedId} onSelect={id => { if (data.drivers.some(d => d.user_id === id)) setViewId(id); else onSelect(id) }} now={now}
      route={line ? { coords: line.coords, color: ends.leg === 'pickup' ? '#19B5FE' : '#FF8A1F', dashed: !line.road || ends.leg === 'preview' } : null}
      title={data.family ? `${data.family.name} · ${live} live` : 'My location'}
      emptyHint={data.family ? 'Family members appear here when they share their location.' : 'Allow location to see yourself here. Join a family circle to see your family.'} />
  )

  return (
    <MapPage map={map} sheetTitle={data.family ? 'Family' : 'My location'} sheetBadge={data.family ? String(circle.length) : undefined}>
      <SharingCard geo={geo} canStop={me.role !== 'child'} onStop={onStopSharing} />

      {trips.map(t => {
        const rider = data.people[t.rider_id], driver = t.driver_id ? data.people[t.driver_id] : undefined
        const mine = t.rider_id === me.id, on = shown?.id === t.id
        return (
          <button key={t.id} className={`card trip-banner ${on ? 'on' : ''}`} onClick={() => (mine ? onOpenTrip() : onSelect(t.rider_id))}>
            <span className="share-icon orange"><Icon name="trike" /></span>
            <div><b>{mine ? 'You are' : `${rider?.full_name ?? 'A family member'} is`} {t.status === 'in_progress' ? 'riding' : t.status === 'accepted' ? 'waiting for pickup' : 'looking for a driver'}</b>
              <small>{driver ? `Driver ${driver.full_name} · ` : ''}to {t.dest_label}{on && line ? ` · ${fmtDistance(line.distanceM)} ${ends.leg === 'pickup' ? 'to pickup' : 'to go'}` : ''}</small></div>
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
      {viewing && <DriverModal driver={viewing} onClose={() => setViewId(null)} />}
    </MapPage>
  )
}
