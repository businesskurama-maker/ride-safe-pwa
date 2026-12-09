import test from 'node:test'
import assert from 'node:assert/strict'
import { locState, timeAgo, normalizeCode, formatCode, isCompleteCode, shouldPublish, distanceM, initials, escapeHtml, memberColor } from '../src/lib/util.ts'

const now = Date.parse('2026-12-09T12:00:00Z')
const loc = (ageSec: number, extra = {}) => ({ sharing: true, latitude: 11.24, longitude: 125.0, updated_at: new Date(now - ageSec * 1000).toISOString(), ...extra })

test('a stale position is never reported as live', () => {
  assert.equal(locState(loc(5), now), 'live')
  assert.equal(locState(loc(44), now), 'live')
  assert.equal(locState(loc(46), now), 'recent')
  assert.equal(locState(loc(181), now), 'stale')
  assert.equal(locState(loc(86400), now), 'stale')
})
test('no coordinates or sharing off means "off", not live', () => {
  assert.equal(locState(loc(1, { sharing: false }), now), 'off')
  assert.equal(locState(loc(1, { latitude: null }), now), 'off')
  assert.equal(locState(undefined, now), 'off')
  assert.equal(locState(loc(1, { updated_at: 'garbage' }), now), 'off')
})
test('timeAgo', () => {
  assert.equal(timeAgo(null, now), 'No location yet')
  assert.equal(timeAgo(new Date(now - 3000).toISOString(), now), 'just now')
  assert.equal(timeAgo(new Date(now - 125000).toISOString(), now), '2 min ago')
})
test('pairing code input handling', () => {
  assert.equal(normalizeCode(' abcd-efgh jklm_npqr99 '), 'ABCDEFGHJKLMNPQR')
  assert.equal(formatCode('ABCDEFGHJKLMNPQR'), 'ABCD-EFGH-JKLM-NPQR')
  assert.equal(isCompleteCode('ABCD-EFGH-JKLM-NPQR'), true)
  assert.equal(isCompleteCode('ABCD-EFGH-JKLM-NPQ'), false)   // too short
  assert.equal(isCompleteCode('ABCD-EFGH-JKLM-NPQ0'), false)  // 0 is not in the alphabet
})
test('GPS writes are throttled to one per five seconds', () => {
  assert.equal(shouldPublish(0, 1000), false)
  assert.equal(shouldPublish(1000, 5999), false)
  assert.equal(shouldPublish(1000, 6000), true)
})
test('helpers', () => {
  assert.ok(Math.abs(distanceM({ lat: 11.24, lng: 125.0 }, { lat: 11.25, lng: 125.0 }) - 1112) < 5)
  assert.equal(initials('maya  rivera santos'), 'MR')
  assert.equal(initials(''), '?')
  assert.equal(escapeHtml('<img onerror="x">'), '&lt;img onerror=&quot;x&quot;&gt;')
  assert.notEqual(memberColor(0), memberColor(1))
})
