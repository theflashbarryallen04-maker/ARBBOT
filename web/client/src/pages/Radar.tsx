import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import RadarFilters from '../components/RadarFilters'
import RadarTable from '../components/RadarTable'
import KreackerLogo from '../components/KreackerLogo'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'

export interface RadarPair {
  coin: string
  exchangeA: string
  exchangeB: string
  spread: number
  fundingA: number
  fundingB: number
  intervalA: number
  intervalB: number
  nextFundingA: number
  nextFundingB: number
}

export interface RadarFiltersState {
  exchanges: string[]
  minSpread: number
  maxSpread: number
  interval: 'all' | '4h' | '8h'
  sortBy: 'spread' | 'fundingA' | 'fundingB'
}

const DEFAULT_FILTERS: RadarFiltersState = {
  exchanges: ['binance', 'bybit', 'okx', 'gate', 'mexc'],
  minSpread: 0,
  maxSpread: 100,
  interval: 'all',
  sortBy: 'spread',
}

async function fetchRadarPairs(_filters: RadarFiltersState): Promise<RadarPair[]> {
  // TODO: wire to real API
  return [
    { coin: 'BTC', exchangeA: 'binance', exchangeB: 'bybit', spread: 0.0234, fundingA: 0.0100, fundingB: -0.0134, intervalA: 8, intervalB: 8, nextFundingA: Math.floor(Date.now() / 1000) + 14400, nextFundingB: Math.floor(Date.now() / 1000) + 14400 },
    { coin: 'ETH', exchangeA: 'okx', exchangeB: 'binance', spread: 0.0189, fundingA: 0.0150, fundingB: -0.0039, intervalA: 8, intervalB: 8, nextFundingA: Math.floor(Date.now() / 1000) + 10800, nextFundingB: Math.floor(Date.now() / 1000) + 10800 },
    { coin: 'SOL', exchangeA: 'bybit', exchangeB: 'gate', spread: 0.0312, fundingA: 0.0200, fundingB: -0.0112, intervalA: 8, intervalB: 8, nextFundingA: Math.floor(Date.now() / 1000) + 7200, nextFundingB: Math.floor(Date.now() / 1000) + 7200 },
    { coin: 'DOGE', exchangeA: 'binance', exchangeB: 'mexc', spread: 0.0156, fundingA: 0.0080, fundingB: -0.0076, intervalA: 8, intervalB: 8, nextFundingA: Math.floor(Date.now() / 1000) + 3600, nextFundingB: Math.floor(Date.now() / 1000) + 3600 },
    { coin: 'ARB', exchangeA: 'gate', exchangeB: 'okx', spread: 0.0445, fundingA: 0.0300, fundingB: -0.0145, intervalA: 8, intervalB: 8, nextFundingA: Math.floor(Date.now() / 1000) + 18000, nextFundingB: Math.floor(Date.now() / 1000) + 18000 },
  ]
}

export default function Radar() {
  const navigate = useNavigate()
  const username = getUsername()

  const [pairs, setPairs] = useState<RadarPair[]>([])
  const [filters, setFilters] = useState<RadarFiltersState>(DEFAULT_FILTERS)
  const [loading, setLoading] = useState(false)
  const [lastRefresh, setLastRefresh] = useState<number>(0)
  const filtersRef = useRef(filters)
  filtersRef.current = filters

  const loadPairs = useCallback(async () => {
    setLoading(true)
    try {
      const data = await fetchRadarPairs(filtersRef.current)
      setPairs(data)
      setLastRefresh(Date.now())
    } catch {
      // silently ignore for now
    } finally {
      setLoading(false)
    }
  }, [])

  // Initial load
  useEffect(() => { loadPairs() }, [loadPairs])

  // Re-fetch when filters change
  useEffect(() => { loadPairs() }, [filters, loadPairs])

  // Auto-refresh every 30s
  useEffect(() => {
    const id = setInterval(loadPairs, 30_000)
    return () => clearInterval(id)
  }, [loadPairs])

  function handleSelect(pair: RadarPair) {
    // Future: navigate to Dashboard with pair prefilled
    navigate('/')
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden max-w-full">

      {/* ── Header ─────────────────────────────────────────── */}
      <header className="h-12 flex-shrink-0 border-b border-neutral-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">

        {/* Left: logo */}
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
        </div>

        {/* Center: page title */}
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-neutral-300">Pair Radar</span>
          <span className="text-xs text-neutral-600">Auto-refresh: 30s</span>
          {loading && (
            <span className="w-3 h-3 rounded-full border-2 border-neutral-600 border-t-blue-400 animate-spin flex-shrink-0" />
          )}
        </div>

        {/* Right: user */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => navigate('/')}
            className="text-xs text-neutral-500 hover:text-white transition-colors px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 flex-shrink-0"
          >
            Dashboard
          </button>
          <span className="text-neutral-600 text-xs truncate hidden sm:inline max-w-[120px]">{username}</span>
          <button
            onClick={handleLogout}
            className="text-xs text-neutral-500 hover:text-white transition-colors px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 flex-shrink-0"
          >
            Logout
          </button>
        </div>
      </header>

      {/* ── Body ───────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="p-3 sm:p-4 space-y-3 overflow-hidden">
          <RadarFilters filters={filters} onChange={setFilters} />
          <RadarTable pairs={pairs} onSelect={handleSelect} />

          {pairs.length === 0 && !loading && (
            <div className="text-center py-12">
              <p className="text-neutral-500 text-sm">No pairs found matching your filters.</p>
            </div>
          )}

          {lastRefresh > 0 && (
            <div className="text-right">
              <span className="text-xs text-neutral-700">
                Last updated: {new Date(lastRefresh).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
