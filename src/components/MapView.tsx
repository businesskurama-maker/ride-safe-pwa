import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import 'maplibre-gl/dist/maplibre-gl.css'
import '@maplibre/maplibre-gl-leaflet'
import { DARK_MAP_STYLE, MAP_ATTRIBUTION } from '../lib/mapStyle'
import { spreadOverlappingPins } from '../lib/mapOverlap'
import { escapeHtml, initials, STATE_LABEL, timeAgo, type LocState } from '../lib/util'
import { Icon } from './Icons'

export interface MapPerson {
  id: string; name: string; subtitle: string
  label?: string            // fixed marker text, e.g. "P" for the parent
  avatarUrl?: string | null
  color: string
  kind: 'member' | 'driver' | 'rider'
  lat: number; lng: number; accuracy: number | null; updatedAt: string | null
  state: LocState
}
export interface MapPin { id: string; lat: number; lng: number; label: string; kind: 'pickup' | 'dest' | 'place' }

interface Props {
  people: MapPerson[]
  pins?: MapPin[]
  selectedId?: string | null
  onSelect?: (id: string) => void
  onMapTap?: (lat: number, lng: number) => void
  title: string
  emptyHint: string
  now: number
}

const TRIKE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="17" r="2.500"/><circle cx="18" cy="17" r="2.500"/><path d="M8.500 17H15.500M4 14V9l3-3h7l2 5h3l1 3M7 6v5h9"/></svg>'

export function MapView({ people, pins = [], selectedId, onSelect, onMapTap, title, emptyHint, now }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  const fitted = useRef(false)
  const tapRef = useRef(onMapTap); tapRef.current = onMapTap
  const selectRef = useRef(onSelect); selectRef.current = onSelect
  const [spread, setSpread] = useState(0)

  useEffect(() => {
    if (!el.current || mapRef.current) return
    const map = L.map(el.current, { zoomControl: false, attributionControl: true }).setView([11.2433, 125.0040], 12)
    try {
      // Dark vector basemap drawn by MapLibre inside Leaflet: streets, street names and barangay names only.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(L as any).maplibreGL({ style: DARK_MAP_STYLE, attribution: MAP_ATTRIBUTION }).addTo(map)
    } catch {
      // Devices without WebGL fall back to standard OpenStreetMap tiles.
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      }).addTo(map)
    }
    L.control.zoom({ position: 'bottomright' }).addTo(map)
    map.on('click', e => tapRef.current?.(e.latlng.lat, e.latlng.lng))
    mapRef.current = map
    layerRef.current = L.layerGroup().addTo(map)
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el.current)
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; layerRef.current = null; fitted.current = false }
  }, [])

  // Signature of everything that affects drawing, so we only redraw when something changed.
  const signature = JSON.stringify([people.map(p => [p.id, p.lat, p.lng, p.accuracy, p.state, p.updatedAt, p.name, p.avatarUrl?.length, p.color]), pins, selectedId, Math.floor(now / 30000)])

  useEffect(() => {
    const map = mapRef.current, layer = layerRef.current
    if (!map || !layer) return
    const draw = () => {
      layer.clearLayers()
      const { positions, members } = spreadOverlappingPins(people.map(p => ({ id: p.id, lat: p.lat, lng: p.lng })), map)
      setSpread(prev => (prev === members ? prev : members))
      for (const pin of pins) {
        L.marker([pin.lat, pin.lng], {
          interactive: false, keyboard: false,
          icon: L.divIcon({ className: 'pin-wrap', html: `<div class="place-pin ${pin.kind}"><b>${pin.kind === 'pickup' ? 'A' : pin.kind === 'dest' ? 'B' : '★'}</b><span>${escapeHtml(pin.label)}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 15] }),
        }).addTo(layer)
      }
      people.forEach((p, i) => {
        const real = L.latLng(p.lat, p.lng)
        const shown = positions.get(i)
        const at = shown ? L.latLng(shown.lat, shown.lng) : real
        if (p.accuracy && p.accuracy > 15 && p.accuracy < 5000)
          L.circle(real, { radius: p.accuracy, color: p.color, weight: 1, fillOpacity: 0.07, interactive: false }).addTo(layer)
        if (shown) {
          // Connector from the displayed avatar back to the true GPS position.
          L.polyline([real, at], { color: p.color, weight: 2, dashArray: '4 5', opacity: 0.95, interactive: false }).addTo(layer)
          L.circleMarker(real, { radius: 4, color: '#0B1622', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(layer)
        }
        const inner = p.kind === 'driver' ? TRIKE_SVG
          : p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="" referrerpolicy="no-referrer">`
          : `<span>${escapeHtml(p.label ?? initials(p.name))}</span>`
        const icon = L.divIcon({
          className: 'pin-wrap',
          html: `<div class="person-pin ${p.kind} ${p.state} ${p.id === selectedId ? 'selected' : ''}" style="--c:${p.color}">${inner}<i></i></div>`,
          iconSize: [46, 46], iconAnchor: [23, 23], popupAnchor: [0, -24],
        })
        const marker = L.marker(at, { icon, keyboard: true, title: p.name, alt: p.name, zIndexOffset: p.id === selectedId ? 500 : 0 }).addTo(layer)
        marker.bindPopup(
          `<div class="map-popup"><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.subtitle)}</small>` +
          `<small class="st ${p.state}">${STATE_LABEL[p.state]} · ${escapeHtml(timeAgo(p.updatedAt, Date.now()))}</small>` +
          (p.accuracy != null ? `<small>GPS accuracy about ${Math.round(p.accuracy)} m</small>` : '') +
          (shown ? '<small>Shown slightly apart from others here. The dashed line points to the reported position.</small>' : '') + '</div>',
          { autoPan: false, closeButton: false })
        marker.on('click', () => selectRef.current?.(p.id))
        if (p.id === selectedId) marker.openPopup()
      })
    }
    draw()
    map.on('zoomend', draw); map.on('moveend', draw)   // overlap is a screen-space property: recompute
    if (!fitted.current && people.length) { fitted.current = true; fit(false) }
    return () => { map.off('zoomend', draw); map.off('moveend', draw) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  function fit(animate = true) {
    const map = mapRef.current
    const pts: [number, number][] = [...people.map(p => [p.lat, p.lng] as [number, number]), ...pins.map(p => [p.lat, p.lng] as [number, number])]
    if (!map || !pts.length) return
    map.fitBounds(L.latLngBounds(pts), { padding: [56, 56], maxZoom: 16, animate })
  }

  useEffect(() => {
    const p = people.find(x => x.id === selectedId)
    if (p && mapRef.current && !mapRef.current.getBounds().pad(-0.15).contains([p.lat, p.lng])) mapRef.current.panTo([p.lat, p.lng])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  return (
    <div className="map-frame">
      <div className="map-canvas" ref={el} role="application" aria-label={title} />
      <div className="map-chip top-left"><span className="live-dot" />{title}</div>
      {spread > 0 && <div className="map-chip top-right" role="status">{spread} at the same spot · shown apart</div>}
      {people.length > 0
        ? <button className="map-btn" onClick={() => fit()}><Icon name="fit" size={16} /> Fit Family</button>
        : <div className="map-empty"><Icon name="pin" size={26} /><b>No shared locations yet</b><span>{emptyHint}</span></div>}
    </div>
  )
}
