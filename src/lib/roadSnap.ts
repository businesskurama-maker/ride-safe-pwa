// Puts a driver's pin on the nearest road for display. A phone's GPS often lands a moving vehicle beside the
// road (in a field or a river), which worries the family watching. The stored GPS reading is never changed;
// only where the pin is drawn. Roads come from the map tiles already on screen, so this costs no extra requests.

export interface LngLat { lng: number; lat: number }
type Line = number[][]

/** Nearest point on any of the road lines, if one is within maxM metres. Pure, so it can be tested. */
export function nearestOnRoads(p: LngLat, lines: Line[], maxM: number): LngLat | null {
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180), ky = 110540     // metres per degree here
  let best: LngLat | null = null, bestD = maxM
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) {
      const ax = (line[i][0] - p.lng) * kx, ay = (line[i][1] - p.lat) * ky
      const bx = (line[i + 1][0] - p.lng) * kx, by = (line[i + 1][1] - p.lat) * ky
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
      const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(x, y)
      if (d < bestD) { bestD = d; best = { lng: p.lng + x / kx, lat: p.lat + y / ky } }
    }
  }
  return best
}

/** How far a pin may be moved: further when the GPS reading itself is vague, but never more than 250 m. */
export const snapLimitM = (accuracy: number | null | undefined) => Math.min(250, Math.max(60, accuracy ?? 60))

const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'])

interface TileMap { getZoom(): number; querySourceFeatures(source: string, opts: { sourceLayer: string }): { properties: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } }[] }

/** Road lines near a point from the vector tiles the map has loaded (empty when zoomed far out). */
export function roadsNear(map: TileMap, p: LngLat, radiusM: number): Line[] {
  if (map.getZoom() < 12.5) return []       // small roads are not in the tiles when zoomed out
  const dLat = radiusM / 110540, dLng = radiusM / (111320 * Math.cos((p.lat * Math.PI) / 180))
  const near = (c: number[]) => Math.abs(c[0] - p.lng) <= dLng * 2 && Math.abs(c[1] - p.lat) <= dLat * 2
  const out: Line[] = []
  let feats: ReturnType<TileMap['querySourceFeatures']> = []
  try { feats = map.querySourceFeatures('o', { sourceLayer: 'transportation' }) } catch { return [] }
  for (const f of feats) {
    if (!DRIVABLE.has(String(f.properties?.class ?? ''))) continue
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates as Line] : f.geometry.type === 'MultiLineString' ? (f.geometry.coordinates as Line[]) : []
    for (const l of lines) if (l.some(near)) out.push(l)
  }
  return out
}
