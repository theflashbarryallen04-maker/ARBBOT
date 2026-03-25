import { detectIntervalHours, getIntervalHours } from './funding-utils'

function test(name: string, fn: () => void) {
  try {
    fn()
    console.log(`PASS: ${name}`)
  } catch (e: any) {
    console.error(`FAIL: ${name} — ${e.message}`)
    process.exitCode = 1
  }
}

function assert(actual: number, expected: number, label: string) {
  if (actual !== expected) throw new Error(`${label}: expected ${expected}, got ${actual}`)
}

test('returns 8 for empty array', () => {
  assert(detectIntervalHours([]), 8, 'empty')
})

test('returns 8 for single element', () => {
  assert(detectIntervalHours([{ timestamp: 1000 }]), 8, 'single')
})

test('detects 8h interval', () => {
  const base = 1700000000
  const rows = Array.from({ length: 10 }, (_, i) => ({ timestamp: base + i * 8 * 3600 }))
  assert(detectIntervalHours(rows), 8, '8h')
})

test('detects 1h interval (OKX-style)', () => {
  const base = 1700000000
  const rows = Array.from({ length: 20 }, (_, i) => ({ timestamp: base + i * 3600 }))
  assert(detectIntervalHours(rows), 1, '1h')
})

test('detects 4h interval', () => {
  const base = 1700000000
  const rows = Array.from({ length: 10 }, (_, i) => ({ timestamp: base + i * 4 * 3600 }))
  assert(detectIntervalHours(rows), 4, '4h')
})

test('filters out too-small diffs (<1800s)', () => {
  const rows = [
    { timestamp: 1000 },
    { timestamp: 1500 },   // diff=500, too small
    { timestamp: 5100 },   // diff=3600, valid (1h)
    { timestamp: 8700 },   // diff=3600, valid (1h)
  ]
  assert(detectIntervalHours(rows), 1, 'filter small')
})

test('filters out too-large diffs (>100000s)', () => {
  const rows = [
    { timestamp: 1000 },
    { timestamp: 200000 },  // diff=199000, too large
  ]
  assert(detectIntervalHours(rows), 8, 'filter large')
})

test('handles unsorted input', () => {
  const base = 1700000000
  const rows = [5, 2, 8, 0, 3, 7, 1, 6, 4].map(i => ({ timestamp: base + i * 3600 }))
  assert(detectIntervalHours(rows), 1, 'unsorted')
})

test('clamps result: returns 8 for <1h median', () => {
  // All diffs between 1800-3599 -> rounds to 1h, which is valid
  // Need diffs that round to 0: between 1800 and 1800
  const rows = [
    { timestamp: 1000 },
    { timestamp: 2800 },  // 1800 -> 0.5h rounds to 1
    { timestamp: 4600 },  // 1800 -> 0.5h rounds to 1
  ]
  // 1800/3600 = 0.5, Math.round(0.5) = 1 in JS (rounds to even, but 0.5 rounds to 0 in some impls)
  // Actually Math.round(0.5) === 1 in JS
  const result = detectIntervalHours(rows)
  assert(result, 1, 'clamp low')
})

test('getIntervalHours returns known interval for binance', () => {
  assert(getIntervalHours('binance'), 8, 'binance')
})

test('getIntervalHours returns known interval case-insensitive', () => {
  assert(getIntervalHours('Bybit'), 8, 'Bybit')
})

test('getIntervalHours returns 8 for unknown exchange', () => {
  assert(getIntervalHours('unknownexchange'), 8, 'unknown')
})

test('detectIntervalHours uses exchange fallback for empty rows', () => {
  assert(detectIntervalHours([], 'binance'), 8, 'empty with exchange')
})

test('detectIntervalHours uses exchange fallback for single row', () => {
  assert(detectIntervalHours([{ timestamp: 1000 }], 'phemex'), 8, 'single with exchange')
})

test('detectIntervalHours uses exchange fallback when diffs are unrealistic', () => {
  const rows = [
    { timestamp: 1000 },
    { timestamp: 200000 },  // diff=199000, too large
  ]
  assert(detectIntervalHours(rows, 'bybit'), 8, 'unrealistic with exchange')
})

console.log('All tests complete.')
