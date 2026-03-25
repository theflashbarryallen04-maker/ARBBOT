/** Detect funding interval in hours from rows with `timestamp` (seconds). */
export function detectIntervalHours(rows: { timestamp: number }[]): number {
  if (rows.length < 2) return 8
  const sorted = [...rows].sort((a, b) => a.timestamp - b.timestamp)
  const diffs: number[] = []
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i].timestamp - sorted[i - 1].timestamp
    if (d >= 1800 && d <= 100000) diffs.push(d)
  }
  if (diffs.length === 0) return 8
  diffs.sort((a, b) => a - b)
  const median = diffs[Math.floor(diffs.length / 2)]
  const h = Math.round(median / 3600)
  return h >= 1 && h <= 24 ? h : 8
}
