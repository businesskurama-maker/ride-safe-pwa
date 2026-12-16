import { useEffect, useRef, useState } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { spreadOverlappingPins } from '../lib/mapOverlap'
import { nearestOnRoads, roadsNear, snapLimitM } from '../lib/roadSnap'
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
  heading?: number | null   // GPS direction of travel in degrees, when the phone reports one
  state: LocState
  pair?: { name: string; avatarUrl?: string | null }   // rider travelling with this driver: both are shown as one pin
  noInfo?: boolean          // the page shows its own details window for this pin (drivers)
}
export interface MapRoute { coords: [number, number][]; color: string; dashed?: boolean }
export interface MapPin { id: string; lat: number; lng: number; label: string; kind: 'pickup' | 'dest' | 'place'; draggable?: boolean }

interface Props {
  people: MapPerson[]
  pins?: MapPin[]
  route?: MapRoute | null
  selectedId?: string | null
  onSelect?: (id: string) => void
  onMapTap?: (lat: number, lng: number) => void
  onPinDrag?: (id: string, lat: number, lng: number) => void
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

// Trike drivers are drawn as a small trike that faces the way it is moving. Views that exist as artwork are
// listed here; a direction without its own view falls back to the nearest one (add 'ne' / 'nw' when the back
// views are drawn and saved as /icons/trike-ne.png and /icons/trike-nw.png).
const TRIKE_VIEWS = new Set(['se', 'sw'])
function trikeView(east: boolean, north: boolean): string {
  const want = (north ? 'n' : 's') + (east ? 'e' : 'w')
  return TRIKE_VIEWS.has(want) ? want : 's' + (east ? 'e' : 'w')
}
// Trike drivers use the trike artwork; single-motorcycle drivers use a drawn motorcycle. Both face left or right.
const trikeSrc = (view: string, kind: string = 'trike') => (kind === 'motor' ? `/icons/moto-${view}.svg` : `/icons/trike-${view}.png`)
const isVehicle = (kind: string) => kind === 'trike' || kind === 'motor'

function pinElement(p: MapPerson, selected: boolean): HTMLDivElement {
  const el = document.createElement('div')
  const c = PIN[p.kind]
  el.className = `rpin ${p.state} ${selected ? 'selected' : ''}`
  el.style.setProperty('--c', c.color); el.style.setProperty('--d', c.dark)
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', p.pair ? `${p.name}, driver, riding with ${p.pair.name}` : `${p.name}, ${c.label.toLowerCase()}`)
  const face = p.avatarUrl ? `<img src="${escapeHtml(p.avatarUrl)}" alt="" referrerpolicy="no-referrer">` : `<span>${escapeHtml(p.label ?? initials(p.name))}</span>`
  const trikeAt = () => { const h = p.heading; return trikeSrc(h == null ? 'se' : trikeView(h < 180, h < 90 || h > 270), p.kind) }
  const veh = p.kind === 'motor' ? 'moto' : ''
  if (p.pair && isVehicle(p.kind)) {
    // A passenger riding a trike: the trike itself, with the passenger's photo riding on it.
    const mate = p.pair.avatarUrl ? `<img src="${escapeHtml(p.pair.avatarUrl)}" alt="" referrerpolicy="no-referrer">` : `<span>${escapeHtml(initials(p.pair.name))}</span>`
    el.className = `rpin trike-pin riding ${veh} ${p.state} ${selected ? 'selected' : ''}`
    el.innerHTML = `<div class="trike-body"><img class="trike-img" data-kind="${p.kind}" src="${trikeAt()}" alt="" draggable="false"><div class="trike-rider">${mate}</div><i class="rpin-dot"></i></div>` +
      `<div class="trike-label"><b>${escapeHtml(p.pair.name.split(' ')[0])} on board</b></div>`
    return el
  }
  if (p.pair) {
    // Rider and a motorcycle driver travelling together: one capsule with both photos side by side.
    const mate = p.pair.avatarUrl ? `<img src="${escapeHtml(p.pair.avatarUrl)}" alt="" referrerpolicy="no-referrer">` : `<span>${escapeHtml(initials(p.pair.name))}</span>`
    el.className = `rpin ride-pin ${p.state} ${selected ? 'selected' : ''}`
    el.innerHTML =
      `<div class="ride-cap"><div class="ride-face">${face}</div><div class="ride-face mate">${mate}</div><i class="rpin-dot"></i></div>` +
      `<div class="ride-label"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${PIN_GLYPH[p.kind]}</svg><b>On a ride</b></div>` +
      `<div class="ride-tail"></div><div class="rpin-base"></div>`
    return el
  }
  if (isVehicle(p.kind)) {
    el.className = `rpin trike-pin ${veh} ${p.state} ${selected ? 'selected' : ''}`
    el.innerHTML = `<div class="trike-body"><img class="trike-img" data-kind="${p.kind}" src="${trikeAt()}" alt="" draggable="false"><i class="rpin-dot"></i></div><div class="rpin-base"></div>`
    return el
  }
  el.innerHTML =
    `<div class="rpin-body"><div class="rpin-face">${face}</div><i class="rpin-dot"></i>` +
    `<div class="rpin-tag"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round">${PIN_GLYPH[p.kind]}</svg><b>${c.label}</b></div></div>` +
    `<div class="rpin-base"></div>`
  return el
}

export function MapView({ people, pins = [], route = null, selectedId, onSelect, onMapTap, onPinDrag, title, emptyHint, now }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const markers = useRef(new Map<string, { marker: maplibregl.Marker; key: string }>())
  const [infoId, setInfoId] = useState<string | null>(null)
  const infoRef = useRef(setInfoId); infoRef.current = setInfoId
  const snappedRef = useRef(new Set<string>()); const snapSig = useRef('')
  const fitted = useRef(false)
  const tapRef = useRef(onMapTap); tapRef.current = onMapTap
  const dragRef = useRef(onPinDrag); dragRef.current = onPinDrag
  const dragging = useRef<string | null>(null)
  const glides = useRef(new Map<string, number>())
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
        // Phones have 3x screens; drawing the tilted map at full density is what made it lag.
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5), fadeDuration: 0, refreshExpiredTiles: false, maxTileCacheSize: 60,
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
    return () => { ro.disconnect(); markers.current.forEach(m => m.marker.remove()); markers.current.clear(); map.remove(); mapRef.current = null; fitted.current = false; setReady(false) }
  }, [])

  // Everything that affects drawing, so we only redraw when something changed.
  const signature = JSON.stringify([route ? [route.coords.length, route.coords[0], route.coords[route.coords.length - 1], route.color, route.dashed] : null, people.map(p => [p.id, p.lat, p.lng, p.accuracy, p.state, p.updatedAt, p.name, p.avatarUrl?.length, p.kind]), pins, selectedId, Math.floor(now / 30000)])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const snapAll = (list: MapPerson[]) => list.map(p => {
      if (p.kind !== 'trike' && p.kind !== 'motor') return { lat: p.lat, lng: p.lng, snapped: false }
      try {
        const limit = snapLimitM(p.accuracy)
        const s = nearestOnRoads(p, roadsNear(map, p, limit), limit)
        if (s) return { lat: s.lat, lng: s.lng, snapped: true }
      } catch { /* map not ready: show the raw reading */ }
      return { lat: p.lat, lng: p.lng, snapped: false }
    })
    const sigOf = (at: { lat: number; lng: number; snapped: boolean }[]) => at.map(a => (a.snapped ? `${a.lat.toFixed(6)},${a.lng.toFixed(6)}` : '-')).join('|')
    const draw = () => {
      const { people, pins, selectedId, route } = dataRef.current
      ;(map.getSource('route') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: route && route.coords.length > 1 ? [{ type: 'Feature', properties: { color: route.color, dashed: !!route.dashed }, geometry: { type: 'LineString', coordinates: route.coords } }] : [] } as never)
      const box = map.getContainer()
      // Drivers are drawn on the nearest road (display only; the stored GPS reading is untouched).
      const at = snapAll(people)
      snapSig.current = sigOf(at)
      snappedRef.current = new Set(people.filter((_, i) => at[i].snapped).map(p => p.id))
      // Overlap is a screen-space property, so it is measured in pixels of the tilted view.
      const { positions, members } = spreadOverlappingPins(
        people.map((p, i) => ({ id: p.id, lat: at[i].lat, lng: at[i].lng })),
        {
          getSize: () => ({ x: box.clientWidth, y: box.clientHeight }),
          latLngToContainerPoint: ([lat, lng]) => map.project([lng, lat]),
          containerPointToLatLng: pt => { const ll = map.unproject([pt.x, pt.y]); return { lat: ll.lat, lng: ll.lng } },
        }, 70, 76)
      setSpread(prev => (prev === members ? prev : members))

      const acc: unknown[] = [], links: unknown[] = [], real: unknown[] = []
      // Markers are kept and moved, not rebuilt: rebuilding every pin on each GPS update was a main cause of lag.
      const keep = new Set<string>()
      // A person's pin slides to each new GPS position instead of jumping, so a ride looks like continuous movement.
      const glide = (id: string, marker: maplibregl.Marker, to: [number, number]) => {
        const from = marker.getLngLat(), dx = to[0] - from.lng, dy = to[1] - from.lat, far = Math.abs(dx) + Math.abs(dy)
        cancelAnimationFrame(glides.current.get(id) ?? 0)
        if (far < 1e-7) return
        // A trike turns to face the way it is travelling (ignoring GPS jitter of a few metres).
        if (far > 4e-5) { const img = marker.getElement().querySelector<HTMLImageElement>('.trike-img'); const src = trikeSrc(trikeView(dx >= 0, dy > 0), img?.dataset.kind); if (img && !img.src.endsWith(src) && Math.abs(dx) > 1.5e-5) img.src = src }
        if (far > 0.01 || document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { marker.setLngLat(to); return }
        const t0 = performance.now()
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / 1200), e = k * (2 - k)
          marker.setLngLat([from.lng + dx * e, from.lat + dy * e])
          if (k < 1) glides.current.set(id, requestAnimationFrame(step))
        }
        glides.current.set(id, requestAnimationFrame(step))
      }
      const place = (id: string, key: string, lngLat: [number, number], anchor: 'center' | 'bottom', build: () => HTMLElement, drag?: (lat: number, lng: number) => void) => {
        keep.add(id)
        const old = markers.current.get(id)
        if (old && old.key === key) {
          if (dragging.current === id) return
          if (id.startsWith('pin:')) old.marker.setLngLat(lngLat); else glide(id, old.marker, lngLat)      // people glide to their new position
          return
        }
        old?.marker.remove()
        const marker = new maplibregl.Marker({ element: build(), anchor, draggable: !!drag }).setLngLat(lngLat).addTo(map)
        if (drag) {
          marker.on('dragstart', () => { dragging.current = id; marker.getElement().classList.add('dragging') })
          marker.on('dragend', () => { const ll = marker.getLngLat(); marker.getElement().classList.remove('dragging'); dragging.current = null; drag(ll.lat, ll.lng) })
        }
        markers.current.set(id, { key, marker })
      }
      for (const pin of pins) {
        const stop = pin.kind !== 'place'
        place('pin:' + pin.id, `${pin.kind}|${pin.label}|${!!pin.draggable}`, [pin.lng, pin.lat], stop ? 'bottom' : 'center', () => {
          const node = document.createElement('div')
          if (stop) {
            // Teardrop A / B pin; draggable ones show a grab cursor and can be moved to the exact spot.
            node.className = `stop-pin ${pin.kind} ${pin.draggable ? 'can-drag' : ''}`
            node.innerHTML = `<span class="stop-label">${escapeHtml(pin.label)}${pin.draggable ? '<em>drag to move</em>' : ''}</span><i><b>${pin.kind === 'pickup' ? 'A' : 'B'}</b></i>`
          } else {
            node.className = 'place-pin place'
            node.innerHTML = `<b>★</b><span>${escapeHtml(pin.label)}</span>`
          }
          return node
        }, pin.draggable ? (lat, lng) => dragRef.current?.(pin.id, lat, lng) : undefined)
      }
      people.forEach((p, i) => {
        const color = PIN[p.kind].color
        const shown = positions.get(i)
        const here = at[i]
        // A driver placed on the road gets no accuracy ring: the ring around the raw reading is what looked off-road.
        if (!here.snapped && p.accuracy && p.accuracy > 15 && p.accuracy < 5000) acc.push(circlePolygon(p.lat, p.lng, p.accuracy, color))
        if (shown) {
          // Connector from the displayed pin back to the true GPS position (which is never changed).
          links.push({ type: 'Feature', properties: { color }, geometry: { type: 'LineString', coordinates: [[here.lng, here.lat], [shown.lng, shown.lat]] } })
          real.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [here.lng, here.lat] } })
        }
        const sel = p.id === selectedId
        place('p:' + p.id, `${p.kind}|${p.state}|${sel}|${p.name}|${p.label ?? ''}|${p.avatarUrl?.length ?? 0}|${p.pair?.name ?? ''}`, shown ? [shown.lng, shown.lat] : [here.lng, here.lat], 'bottom', () => {
          const node = pinElement(p, sel)
          const choose = (e: Event) => { e.stopPropagation(); selectRef.current?.(p.id); infoRef.current(p.id) }
          node.addEventListener('click', choose)
          node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') choose(e) })
          if (sel) node.style.zIndex = '5'
          return node
        })
      })
      for (const [id, m] of markers.current) if (!keep.has(id)) { m.marker.remove(); markers.current.delete(id) }
      ;(map.getSource('acc') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: acc } as never)
      ;(map.getSource('links') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: links } as never)
      ;(map.getSource('real') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: real } as never)
    }
    draw()
    // Road shapes arrive with the tiles, so place drivers again once the map has finished loading or moving.
    // Redraw only if a driver's road position actually changed, otherwise every redraw would trigger the next.
    const onIdle = () => { if (sigOf(snapAll(dataRef.current.people)) !== snapSig.current) draw() }
    map.on('zoomend', draw); map.on('idle', onIdle)
    if (!fitted.current && people.length + pins.length) { fitted.current = true; fit(false) }
    return () => { map.off('zoomend', draw); map.off('idle', onIdle) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, ready])

  function fit(animate = true) {
    const map = mapRef.current
    const pts: [number, number][] = [...people.map(p => [p.lng, p.lat] as [number, number]), ...pins.map(p => [p.lng, p.lat] as [number, number])]
    if (!map || !pts.length) return
    const bounds = pts.reduce((b, pt) => b.extend(pt), new maplibregl.LngLatBounds(pts[0], pts[0]))
    const box = map.getContainer(), phone = window.innerWidth <= 860 && window.innerHeight > window.innerWidth
    // On phones the pull-up panel covers the lower part of the map, so fit into the part that is visible.
    map.fitBounds(bounds, { padding: phone ? { top: 96, bottom: Math.round(box.clientHeight * 0.5) + 20, left: 44, right: 44 } : { top: 110, bottom: 70, left: 70, right: 70 }, maxZoom: 16.5, pitch: PITCH, bearing: BEARING, duration: animate ? 600 : 0 })
  }

  useEffect(() => {
    const p = people.find(x => x.id === selectedId), map = mapRef.current
    if (selectedId) setInfoId(selectedId)
    if (p && map && ready && !map.getBounds().contains([p.lng, p.lat])) map.easeTo({ center: [p.lng, p.lat], duration: 500 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, ready])

  const info = people.find(x => x.id === infoId && !x.noInfo)
  return (
    <div className="map-frame">
      <div className="map-canvas" ref={el} role="application" aria-label={title} />
      <div className="map-chip top-left"><span className="live-dot" />{title}</div>
      {spread > 0 && <div className="map-chip top-right" role="status">{spread} at the same spot · shown apart</div>}
      {info && <div className="map-info" role="status">
        <button className="map-info-x" aria-label="Close" onClick={() => setInfoId(null)}><Icon name="x" size={14} /></button>
        <b>{info.name}</b><small>{info.subtitle}</small>
        <small className={`st ${info.state}`}>{STATE_LABEL[info.state]} · {timeAgo(info.updatedAt, now)}</small>
        {info.accuracy != null && <small>GPS accuracy about {Math.round(info.accuracy)} m{info.accuracy > 100 ? ' (weak signal)' : ''}</small>}
        {snappedRef.current.has(info.id) && <small>Shown on the nearest road</small>}
      </div>}
      {failed
        ? <div className="map-empty"><Icon name="alert" size={26} /><b>The map cannot be drawn on this device</b><span>This browser does not support the map graphics. Your family list and chat still work.</span></div>
        : people.length + pins.length > 0
          ? <button className="map-btn" onClick={() => fit()}><Icon name="fit" size={16} /> Fit</button>
          : <div className="map-empty"><Icon name="pin" size={26} /><b>No shared locations yet</b><span>{emptyHint}</span></div>}
    </div>
  )
}
