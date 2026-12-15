import { useState } from 'react'
import { ShareButton } from '../components/Share'
import { MapView, type MapPerson, type MapPin } from '../components/MapView'
import { useNow } from '../hooks'

// Interface preview at /?preview=map — SAMPLE people only, no account and no real locations.
const C = { lat: 11.2433, lng: 125.004 }
const at = (dLat: number, dLng: number, ageSec: number) => ({ lat: C.lat + dLat, lng: C.lng + dLng, updatedAt: new Date(Date.now() - ageSec * 1000).toISOString() })
const SAMPLE: MapPerson[] = [
  { id: 's1', name: 'Sample Parent', subtitle: 'Parent', kind: 'parent', label: 'P', accuracy: 12, state: 'live', ...at(0, 0, 4) },
  { id: 's2', name: 'Sample Child', subtitle: 'Daughter', kind: 'child', accuracy: 18, state: 'live', ...at(0, 0, 8) },
  { id: 's3', name: 'Sample Sibling', subtitle: 'Sibling', kind: 'sibling', accuracy: 30, state: 'recent', ...at(0, 0, 80) },
  { id: 's4', name: 'Sample Passenger', subtitle: 'Passenger', kind: 'passenger', accuracy: 25, state: 'stale', ...at(0.0042, -0.0035, 900) },
  { id: 's5', name: 'Sample Trike Driver', subtitle: 'Verified driver · trike no. T-0457', kind: 'trike', accuracy: 10, state: 'live', ...at(-0.0028, 0.0034, 5) },
  { id: 's6', name: 'Sample Motor Driver', subtitle: 'Verified driver · plate no. 123-ABC', kind: 'motor', accuracy: 10, state: 'live', ...at(0.0031, 0.0046, 6) },
]

export function Preview() {
  const now = useNow()
  const [selected, setSelected] = useState<string | null>(null)
  // Sample A and B pins, draggable like the ones in the booking screen.
  const [stops, setStops] = useState<MapPin[]>([
    { id: 'pickup', kind: 'pickup', lat: SAMPLE[0].lat + 0.006, lng: SAMPLE[0].lng - 0.006, label: 'Pickup', draggable: true },
    { id: 'dest', kind: 'dest', lat: SAMPLE[0].lat - 0.006, lng: SAMPLE[0].lng + 0.007, label: 'Destination', draggable: true }])
  return (
    <div className="preview">
      <div className="banner install"><ShareButton className="in-preview" /><b>Interface preview.</b>&nbsp;These six pins are sample data, not real people or real locations.<a className="btn primary small" href="/">Open RIDE-SAFE</a></div>
      <div className="preview-map"><MapView people={SAMPLE} pins={stops} onPinDrag={(id, lat, lng) => setStops(list => list.map(p => (p.id === id ? { ...p, lat, lng, label: `${p.kind === 'pickup' ? 'Pickup' : 'Destination'} moved` } : p)))} selectedId={selected} onSelect={setSelected} now={now} title="Sample map" emptyHint="" /></div>
    </div>
  )
}
