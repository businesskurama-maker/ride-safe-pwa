import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestFare } from '../src/lib/fare'

const city = { lat: 11.2433, lng: 125.004 }, city2 = { lat: 11.21, lng: 125.0 }, palo = { lat: 11.158, lng: 124.99 }

test('city: the minimum covers the first 0.16 km', () => {
  assert.equal(suggestFare(100, city, city2).amount, 10)
  assert.equal(suggestFare(160, city, city2).amount, 10)
})
test('city: up to 1 km is charged at 49 per km above the included part', () => {
  assert.equal(suggestFare(500, city, city2).amount, Math.round(10 + 0.34 * 49))   // 27
  assert.equal(suggestFare(1000, city, city2).amount, Math.round(10 + 0.84 * 49))  // 51
})
test('city: after 1 km each km adds 11', () => {
  assert.equal(suggestFare(6600, city, city2).amount, Math.round(10 + 0.84 * 49 + 5.6 * 11))  // 113
  assert.equal(suggestFare(6600, city, city2).kind, 'city')
})
test('intercity: 50 covers 1 km, then 14 per km', () => {
  assert.equal(suggestFare(800, city, palo).amount, 50)
  const s = suggestFare(9000, city, palo)
  assert.equal(s.kind, 'intercity'); assert.equal(s.amount, 50 + 8 * 14)
})
test('luggage adds 20', () => { assert.equal(suggestFare(6600, city, city2, true).amount, 133) })
