import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nearestOnRoads, snapLimitM } from '../src/lib/roadSnap'
import { distanceM } from '../src/lib/util'

const road = [[[125.000, 11.2400], [125.010, 11.2400]]]   // east-west road
test('a pin beside the road is moved onto it', () => {
  const p = { lng: 125.005, lat: 11.2405 }                // about 55 m north of the road
  const s = nearestOnRoads(p, road, 100)!
  assert.ok(Math.abs(s.lat - 11.2400) < 1e-6 && Math.abs(s.lng - 125.005) < 1e-6)
  assert.ok(Math.abs(distanceM(p, s) - 55) < 3)
})
test('a pin far from any road is left alone', () => { assert.equal(nearestOnRoads({ lng: 125.005, lat: 11.2450 }, road, 100), null) })
test('a pin past the end of a road snaps to the road end, not beyond it', () => {
  const s = nearestOnRoads({ lng: 125.0102, lat: 11.2401 }, road, 100)!
  assert.ok(Math.abs(s.lng - 125.010) < 1e-6)
})
test('the nearest of several roads wins', () => {
  const s = nearestOnRoads({ lng: 125.005, lat: 11.2402 }, [...road, [[125.000, 11.2410], [125.010, 11.2410]]], 200)!
  assert.ok(Math.abs(s.lat - 11.2400) < 1e-6)
})
test('snap distance grows with poor GPS accuracy but is capped', () => {
  assert.equal(snapLimitM(10), 60); assert.equal(snapLimitM(120), 120); assert.equal(snapLimitM(900), 250); assert.equal(snapLimitM(null), 60)
})
