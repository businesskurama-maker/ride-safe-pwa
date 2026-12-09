import { useEffect, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { spreadOverlappingPins } from '../lib/mapOverlap'
import { DARK_MAP_STYLE } from '../lib/mapStyle'
import { PIN, PIN_GLYPH, type PinKind } from '../lib/roles'
import { escapeHtml, initials, STATE_LABEL, timeAgo, type LocState } from '../lib/util'
import { Icon } from './Icons'

export interface MapPerson {
  id: string; name: string; subtitle: string
  kind: PinKind
  label?: string            // fixed text when there is no photo, e.g. "P" for the parent
  avatarUrl?: string | null
  lat: number; lng: number; accuracy: number | null; updatedAt: string | null
  state: LocState
}
export interface MapRoute { coords: [number, number][]; color: string; dashed?: boolean }
export interface MapPin { id: string; lat: number; lng: number; label: string; kind: 'pickup' | 'dest' | 'place' }

interface Props {
  people: MapPerson[]
  pins?: MapPin[]
  route?: MapRoute | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  onMapTap?: (lat: number, lng: number) => void
  title: string
  emptyHint: string
  now: number
}

// Isometric camera: tilted and turned like a game map. Rotation by the user is off so north stays predictable.
const PITCH = 55, BEARING = -30
type FC = { type: 'FeatureCollection'; features: unknown[] }
const empty = (): FC => ({ type: 'FeatureCollection', features: [] })

/** A circle of `radius` metres as a polygon (for the GPS accuracy area). */
function circlePolygon(lat: number, lng: number, radius: number, color: string) {
  const ring: [number, number][] = []
  const dLat = radius / 111320, dLng = radius / (111320 * Math.cos((lat * Math.PI) / 180))
  for (let i = 0; i <= 40; i++) { const a = (i / 40) * 2 * Math.PI; ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]) }
  return { type: 'Feature', properties: { color }, geometry: { type: 'Polygon', coordinates: [ring] } }
}

function pinElement(p: MapPerson, selected: boolean): HTMLDivElement {
  const el = document.createElement('div')
  const c = PIN[p.kind]
  el.className = `rpin ${p.state} ${selected ? 'selected' : ''}`
  el.style.setProperty('--c', c.color); el.style.setProperty('--d', c.dark)
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', `${p.name}, ${c.label.toLowerCase()}`)
  const face = p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="" referrerpolicy="no-referrer">` : `<span>${escapeHtml(p.label ?? initials(p.name))}</span>`
  el.innerHTML =
    `<div class="rpin-body"><div class="rpin-face">${face}</div><i class="rpin-dot"></i>` +
    `<div class="rpin-tag"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round">${PIN_GLYPH[p.kind]}</svg><b>${c.label}</b></div></div>` +
    `<div class="rpin-base"></div>`
  return el
}

export function MapView({ people, pins = [], route = null, selectedId, onSelect, onMapTap, title, emptyHint, now }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const markers = useRef<maplibregl.Marker[]>([])
  const fitted = useRef(false)
  const tapRef = useRef(onMapTap); tapRef.current = onMapTap
  const selectRef = useRef(onSelect); selectRef.current = onSelect
  const dataRef = useRef({ people, pins, selectedId, route }); dataRef.current = { people, pins, selectedId, route }
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [spread, setSpread] = useState(0)

  useEffect(() => {
    if (!el.current || mapRef.current) return
    let map: maplibregl.Map
    try {
      map = new maplibregl.Map({
        container: el.current, style: DARK_MAP_STYLE as unknown as maplibregl.StyleSpecification,
        center: [125.0040, 11.2433], zoom: 13, maxZoom: 19.5, pitch: PITCH, bearing: BEARING, maxPitch: 60,
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
      })
    } catch { setFailed(true); return }
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right')
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    map.on('click', e => tapRef.current?.(e.lngLat.lat, e.lngLat.lng))
    map.on('load', () => {
      map.addSource('route', { type: 'geojson', data: empty() as never })
      map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#050B12', 'line-width': 8, 'line-opacity': 0.75 } })
      map.addLayer({ id: 'route-solid', type: 'line', source: 'route', filter: ['!', ['get', 'dashed']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } })
      map.addLayer({ id: 'route-dash', type: 'line', source: 'route', filter: ['get', 'dashed'], paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-dasharray': [1.2, 1.4] } })
      map.addSource('acc', { type: 'geojson', data: empty() as never })
      map.addSource('links', { type: 'geojson', data: empty() as never })
      map.addSource('real', { type: 'geojson', data: empty() as never })
      map.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 } })
      map.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': ['get', 'color'], 'line-width': 1, 'line-opacity': 0.7 } })
      map.addLayer({ id: 'links-line', type: 'line', source: 'links', paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [1.5, 1.5] } })
      map.addLayer({ id: 'real-dot', type: 'circle', source: 'real', paint: { 'circle-radius': 4, 'circle-color': '#fff', 'circle-stroke-color': '#0B1622', 'circle-stroke-width': 2 } })
      setReady(true)
    })
    mapRef.current = map
    const ro = new ResizeObserver(() => map.resize())
    ro.observe(el.current)
    return () => { ro.disconnect(); markers.current.forEach(m => m.remove()); markers.current = []; map.remove(); mapRef.current = null; fitted.current = false; setReady(false) }
  }, [])

  // Everything that affects drawing, so we only redraw when something changed.
  const signature = JSON.stringify([route ? [route.coords.length, route.coords[0], route.coords[route.coords.length - 1], route.color, route.dashed] : null, people.map(p => [p.id, p.lat, p.lng, p.accuracy, p.state, p.updatedAt, p.name, p.avatarUrl?.length, p.kind]), pins, selectedId, Math.floor(now / 30000)])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const draw = () => {
      const { people, pins, selectedId, route } = dataRef.current
      ;(map.getSource('route') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: route && route.coords.length > 1 ? [{ type: 'Feature', properties: { color: route.color, dashed: !!route.dashed }, geometry: { type: 'LineString', coordinates: route.coords } }] : [] } as never)
      const box = map.getContainer()
      // Overlap is a screen-space property, so it is measured in pixels of the tilted view.
      const { positions, members } = spreadOverlappingPins(
        people.map(p => ({ id: p.id, lat: p.lat, lng: p.lng })),
        {
          getSize: () => ({ x: box.clientWidth, y: box.clientHeight }),
          latLngToContainerPoint: ([lat, lng]) => map.project([lng, lat]),
          containerPointToLatLng: pt => { const ll = map.unproject([pt.x, pt.y]); return { lat: ll.lat, lng: ll.lng } },
        }, 70, 76)
      setSpread(prev => (prev === members ? prev : members))

      const acc: unknown[] = [], links: unknown[] = [], real: unknown[] = []
      markers.current.forEach(m => m.remove()); markers.current = []
      for (const pin of pins) {
        const node = document.createElement('div')
        node.className = `place-pin ${pin.kind}`
        node.innerHTML = `<b>${pin.kind === 'pickup' ? 'A' : pin.kind === 'dest' ? 'B' : '★'}</b><span>${escapeHtml(pin.label)}</span>`
        markers.current.push(new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat([pin.lng, pin.lat]).addTo(map))
      }
      people.forEach((p, i) => {
        const color = PIN[p.kind].color
        const shown = positions.get(i)
        if (p.accuracy && p.accuracy > 15 && p.accuracy < 5000) acc.push(circlePolygon(p.lat, p.lng, p.accuracy, color))
        if (shown) {
          // Connector from the displayed pin back to the true GPS position (which is never changed).
          links.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: [[p.lng, p.lat], [shown.lng, shown.lat]] } })
          real.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })
        }
        const node = pinElement(p, p.id === selectedId)
        const popup = new maplibregl.Popup({ offset: 74, closeButton: false, maxWidth: '240px' }).setHTML(
          `<div class="map-popup"><b>${escapeHtml(p.name)}</b><small>${escapeHtml(p.subtitle)}</small>` +
          `<small class="st ${p.state}">${STATE_LABEL[p.state]} · ${escapeHtml(timeAgo(p.updatedAt, Date.now()))}</small>` +
          (p.accuracy != null ? `<small>GPS accuracy about ${Math.round(p.accuracy)} m</small>` : '') +
          (shown ? '<small>Shown slightly apart from others here. The dashed line points to the reported position.</small>' : '') + '</div>')
        const marker = new maplibregl.Marker({ element: node, anchor: 'bottom' })
          .setLngLat(shown ? [shown.lng, shown.lat] : [p.lng, p.lat]).setPopup(popup).addTo(map)
        const choose = (e: Event) => { e.stopPropagation(); selectRef.current?.(p.id); if (!popup.isOpen()) marker.togglePopup() }
        node.addEventListener('click', choose)
        node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') choose(e) })
        if (p.id === selectedId) { node.style.zIndex = '5'; marker.togglePopup() }
        markers.current.push(marker)
      })
      ;(map.getSource('acc') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: acc } as never)
      ;(map.getSource('links') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: links } as never)
      ;(map.getSource('real') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: real } as never)
    }
    draw()
    map.on('zoomend', draw); map.on('dragend', draw)
    if (!fitted.current && people.length + pins.length) { fitted.current = true; fit(false) }
    return () => { map.off('zoomend', draw); map.off('dragend', draw) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready])

  function fit(animate = true) {
    const map = mapRef.current
    const pts: [number, number][] = [...people.map(p => [p.lng, p.lat] as [number, number]), ...pins.map(p => [p.lng, p.lat] as [number, number])]
    if (!map || !pts.length) return
    const bounds = pts.reduce((b, pt) => b.extend(pt), new maplibregl.LngLatBounds(pts[0], pts[0]))
    map.fitBounds(bounds, { padding: { top: 110, bottom: 70, left: 70, right: 70 }, maxZoom: 16.5, pitch: PITCH, bearing: BEARING, duration: animate ? 600 : 0 })
  }

  useEffect(() => {
    const p = people.find(x => x.id === selectedId), map = mapRef.current
    if (p && map && ready && !map.getBounds().contains([p.lng, p.lat])) map.easeTo({ center: [p.lng, p.lat], duration: 500 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, ready])

  return (
    <div className="map-frame">
      <div className="map-canvas" ref={el} role="application" aria-label={title} />
      <div className="map-chip top-left"><span className="live-dot" />{title}</div>
      {spread > 0 && <div className="map-chip top-right" role="status">{spread} at the same spot · shown apart</div>}
      {failed
        ? <div className="map-empty"><Icon name="alert" size={26} /><b>The map cannot be drawn on this device</b><span>This browser does not support the map graphics. Your family list and chat still work.</span></div>
        : people.length + pins.length > 0
          ? <button className="map-btn" onClick={() => fit()}><Icon name="fit" size={16} /> Fit</button>
          : <div className="map-empty"><Icon name="pin" size={26} /><b>No shared locations yet</b><span>{emptyHint}</span></div>}
    </div>
  )
}
