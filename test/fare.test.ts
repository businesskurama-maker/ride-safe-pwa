import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestFare } from '../src/lib/fare'

const city = { lat: 11.2433, lng: 125.004 }, city2 = { lat: 11.21, lng: 125.0 }, palo = { lat: 11.158, lng: 124.99 }
// Reference (Maxim) fares for the same trips, before RIDE-SAFE's 10% reduction.
const ref = { min: 10, half: 10 + 0.34 * 49, one: 10 + 0.84 * 49, six: 10 + 0.84 * 49 + 5.6 * 11, inter: 50 + 8 * 14 }

test('city: minimum fare is 1 peso under the reference minimum', () => {
  assert.equal(suggestFare(100, city, city2).amount, 9)
  assert.equal(suggestFare(160, city, city2).amount, 9)
})
test('city: 10% under the reference, rounded down', () => {
  assert.equal(suggestFare(500, city, city2).amount, Math.floor(ref.half * 0.9))   // 23 (reference 27)
  assert.equal(suggestFare(1000, city, city2).amount, Math.floor(ref.one * 0.9))   // 46 (reference 51)
  assert.equal(suggestFare(6600, city, city2).amount, Math.floor(ref.six * 0.9))   // 101 (reference 113)
  assert.equal(suggestFare(6600, city, city2).kind, 'city')
})
test('intercity: 10% under the reference', () => {
  assert.equal(suggestFare(800, city, palo).amount, 45)                             // reference 50
  const s = suggestFare(9000, city, palo)
  assert.equal(s.kind, 'intercity'); assert.equal(s.amount, Math.floor(ref.inter * 0.9))   // 145 (reference 162)
})
test('always cheaper than the reference fare', () => {
  for (const m of [50, 160, 300, 700, 1000, 1500, 3000, 6600, 12000, 25000]) {
    const km = m / 1000, r = Math.round(10 + Math.max(0, Math.min(km, 1) - 0.16) * 49 + Math.max(0, km - 1) * 11)
    assert.ok(suggestFare(m, city, city2).amount < r, `${m} m`)
  }
})
test('luggage is added before the reduction', () => { assert.equal(suggestFare(6600, city, city2, true).amount, Math.floor((ref.six + 20) * 0.9)) })
