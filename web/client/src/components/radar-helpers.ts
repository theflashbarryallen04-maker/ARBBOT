/** Shared formatting helpers for Radar components. */

export function formatCountdown(nextTime: number): string {
  const secs = nextTime - Math.floor(Date.now() / 1000)
  if (secs <= 0 && secs > -60) return 'soon'
  if (secs <= -60) return '...'
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  if (m > 0) return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${s}s`
}

export function formatRate(rate: number): string {
  const pct = rate * 100
  const sign = pct >= 0 ? '+' : ''
  return `${sign}${pct.toFixed(4)}%`
}

export function spreadColorClass(spreadPct: number): string {
  if (spreadPct >= 0.1) return 'text-accent-green font-semibold'
  if (spreadPct >= 0.05) return 'text-[#e5c054] font-semibold'
  return 'text-white/40'
}

export function trendBadgeClasses(trend: 'up' | 'down' | 'flat' | undefined): {
  outer: string
  icon: string
} {
  if (trend === 'up') {
    return {
      outer: 'inline-flex items-center gap-0.5 rounded bg-accent-green-dim px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-green',
      icon: '\u2191',
    }
  }
  if (trend === 'down') {
    return {
      outer: 'inline-flex items-center gap-0.5 rounded bg-accent-red-dim px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-red',
      icon: '\u2193',
    }
  }
  return {
    outer: 'inline-flex items-center gap-0.5 rounded bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white/30',
    icon: '\u2192',
  }
}

export function getApr(spread: number, spreadApr: number | undefined, intervalA: number, intervalB: number): number {
  if (spreadApr != null) return spreadApr * 100
  const avgInterval = (intervalA + intervalB) / 2
  return avgInterval > 0 ? spread * (24 / avgInterval) * 365 * 100 : 0
}
