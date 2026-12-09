import test from 'node:test'
import assert from 'node:assert/strict'
import { spreadOverlappingPins, type OverlapPoint } from '../src/lib/mapOverlap.ts'

const fakeMap = ({ w = 380, h = 510, dx = 200, dy = 260, scale = 10 } = {}) => ({
  getSize: () => ({ x: w, y: h }),
  latLngToContainerPoint: ([lat, lng]: [number, number]) => ({ x: dx + lng * scale, y: dy - lat * scale }),
  containerPointToLatLng: ({ x, y }: { x: number; y: number }) => ({ lat: (dy - y) / scale, lng: (x - dx) / scale }),
})
const P = (id: string, lat = 0, lng = 0): OverlapPoint => ({ id, lat, lng })
const px = (map: ReturnType<typeof fakeMap>, p: { lat: number; lng: number }) => map.latLngToContainerPoint([p.lat, p.lng])
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const allApart = (pts: { x: number; y: number }[], min: number) => {
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) assert.ok(dist(pts[i], pts[j]) >= min, `markers ${i},${j} only ${dist(pts[i], pts[j]).toFixed(1)}px apart`)
}

test('parent and child at identical coordinates get two separate markers', () => {
  const map = fakeMap(), pts = [P('parent'), P('child')], before = structuredClone(pts)
  const r = spreadOverlappingPins(pts, map)
  assert.equal(r.groups, 1); assert.equal(r.members, 2); assert.equal(r.positions.size, 2)
  allApart([...r.positions.values()].map(p => px(map, p)), 58)
  assert.deepEqual(pts, before, 'real GPS coordinates are never modified')
})

test('two children at identical coordinates are separated', () => {
  const map = fakeMap(), r = spreadOverlappingPins([P('kid-a', 3, 3), P('kid-b', 3, 3)], map)
  assert.equal(r.positions.size, 2)
  allApart([...r.positions.values()].map(p => px(map, p)), 58)
})

test('three, five and eight members at one spot form a ring with no overlaps', () => {
  for (const n of [3, 5, 8]) {
    const map = fakeMap({ w: 800, h: 600, dx: 400, dy: 300 })
    const r = spreadOverlappingPins(Array.from({ length: n }, (_, i) => P('m' + i)), map)
    assert.equal(r.positions.size, n); assert.equal(r.members, n)
    allApart([...r.positions.values()].map(p => px(map, p)), 56)
  }
})

test('members standing very close together (a few pixels) are separated too', () => {
  const map = fakeMap(), r = spreadOverlappingPins([P('parent', 0, 0), P('child', 0.4, 0.3), P('sib', -0.3, 0.5)], map)
  assert.equal(r.groups, 1); assert.equal(r.positions.size, 3)
  allApart([...r.positions.values()].map(p => px(map, p)), 56)
})

test('layout is deterministic regardless of input order', () => {
  const map = fakeMap()
  const a = spreadOverlappingPins([P('parent'), P('son'), P('daughter')], map)
  const b = spreadOverlappingPins([P('daughter'), P('parent'), P('son')], map)
  assert.deepEqual(a.positions.get(0), b.positions.get(1)) // parent
  assert.deepEqual(a.positions.get(1), b.positions.get(2)) // son
  assert.deepEqual(a.positions.get(2), b.positions.get(0)) // daughter
})

test('distant members are left exactly where they are', () => {
  const r = spreadOverlappingPins([P('a'), P('b', 12, 0)], fakeMap())
  assert.equal(r.groups, 0); assert.equal(r.positions.size, 0)
})

test('two separate clusters are spread independently; a lone member is untouched', () => {
  const r = spreadOverlappingPins([P('a'), P('b'), P('c', 0, 16), P('d', 0, 16), P('e', 13, 0)], fakeMap())
  assert.equal(r.groups, 2); assert.equal(r.positions.size, 4); assert.equal(r.positions.has(4), false)
})

test('layout is recalculated per zoom level: overlap at low zoom, none at high zoom', () => {
  const pts = [P('parent', 0, 0), P('child', 0, 1)]
  assert.equal(spreadOverlappingPins(pts, fakeMap({ scale: 10 })).positions.size, 2)   // 10px apart -> spread
  assert.equal(spreadOverlappingPins(pts, fakeMap({ scale: 200 })).positions.size, 0)  // 200px apart -> real positions
})

test('a cluster near the map edge stays inside the map', () => {
  const map = fakeMap({ dx: 372, dy: 500 })
  const r = spreadOverlappingPins([P('parent'), P('a'), P('b'), P('c')], map)
  for (const p of [...r.positions.values()].map(q => px(map, q))) {
    assert.ok(p.x >= 0 && p.x <= 380 && p.y >= 0 && p.y <= 510)
  }
})

test('wider spacing for the larger role pins keeps them fully apart', () => {
  for (const n of [2, 3, 6]) {
    const map = fakeMap({ w: 900, h: 700, dx: 450, dy: 350 })
    const r = spreadOverlappingPins(Array.from({ length: n }, (_, i) => P('m' + i)), map, 70, 76)
    assert.equal(r.positions.size, n)
    allApart([...r.positions.values()].map(p => px(map, p)), 74)
  }
})
