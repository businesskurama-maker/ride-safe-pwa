// Deterministic visual separation of markers that share (or nearly share) a GPS position.
// Works purely in CONTAINER pixels so it is correct after panning, and is recomputed on zoom.
// The real coordinates are never modified: callers get display positions only.

export interface OverlapMap {
  getSize(): { x: number; y: number }
  latLngToContainerPoint(latlng: [number, number]): { x: number; y: number }
  containerPointToLatLng(point: { x: number; y: number }): { lat: number; lng: number }
}
export interface OverlapPoint { id: string; lat: number; lng: number }
export interface OverlapResult {
  /** index in the input array -> where to draw the marker */
  positions: Map<number, { lat: number; lng: number }>
  groups: number
  members: number
}

export function spreadOverlappingPins(points: OverlapPoint[], map: OverlapMap, threshold = 56, spacing = 58): OverlapResult {
  const raw = points.map(p => map.latLngToContainerPoint([p.lat, p.lng]))
  const parent = raw.map((_, i) => i)
  const root = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i] } return i }
  for (let i = 0; i < raw.length; i++) for (let j = i + 1; j < raw.length; j++) {
    if (Math.hypot(raw[i].x - raw[j].x, raw[i].y - raw[j].y) < threshold) {
      const a = root(i), b = root(j); if (a !== b) parent[b] = a
    }
  }
  const clusters = new Map<number, number[]>()
  for (let i = 0; i < raw.length; i++) { const k = root(i); clusters.set(k, [...(clusters.get(k) ?? []), i]) }

  const positions = new Map<number, { lat: number; lng: number }>()
  const size = map.getSize()
  let groups = 0, members = 0
  for (const indexes of clusters.values()) {
    if (indexes.length < 2) continue
    const cx0 = indexes.reduce((s, i) => s + raw[i].x, 0) / indexes.length
    const cy0 = indexes.reduce((s, i) => s + raw[i].y, 0) / indexes.length
    if (cx0 < -60 || cx0 > size.x + 60 || cy0 < -60 || cy0 > size.y + 60) continue // off-screen: skip
    const n = indexes.length
    // Radius keeps neighbouring pins at least `spacing` pixels apart on the ring.
    const ideal = n === 2 ? Math.ceil(spacing / 2) + 5 : Math.max(40, Math.ceil(spacing / (2 * Math.sin(Math.PI / n))))
    const radius = Math.min(ideal, Math.max(28, Math.min(size.x, size.y) / 2 - 30))
    const clamp = (v: number, limit: number) => {
      const margin = radius + 28
      return limit < margin * 2 ? limit / 2 : Math.max(margin, Math.min(limit - margin, v))
    }
    const cx = clamp(cx0, size.x), cy = clamp(cy0, size.y)
    // Stable order by id so the same person always takes the same slot.
    const order = [...indexes].sort((a, b) => points[a].id.localeCompare(points[b].id))
    order.forEach((index, k) => {
      const angle = n === 2 ? Math.PI * k : -Math.PI / 2 + (2 * Math.PI * k) / n
      positions.set(index, map.containerPointToLatLng({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }))
    })
    groups++; members += n
  }
  return { positions, groups, members }
}
