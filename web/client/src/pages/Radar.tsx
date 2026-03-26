import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import RadarFilters from '../components/RadarFilters'
import RadarTable from '../components/RadarTable'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'

export interface RadarPair {
  coin: string
  exchangeA: string
  exchangeB: string
  spread: number
  spreadApr?: number
  fundingA: number
  fundingB: number
  intervalA: number
  intervalB: number
  nextFundingA: number
  nextFundingB: number
  trendD?: 'up' | 'down' | 'flat'
  trendW?: 'up' | 'down' | 'flat'
}

export interface RadarFiltersState {
  exchanges: string[]
  minSpread: number
  maxSpread: number
  interval: 'all' | '4h' | '8h'
  sortBy: 'spread' | 'apr' | 'funding'
}

const DEFAULT_FILTERS: RadarFiltersState = {
  exchanges: ['binance', 'bybit', 'okx', 'gate', 'mexc'],
  minSpread: 0,
  maxSpread: 100,
  interval: 'all',
  sortBy: 'spread',
}

export default function Radar() {
  const navigate = useNavigate()
  const username = getUsername()
  const { t } = useTranslation()

  const [pairs, setPairs] = useState<RadarPair[]>([])
  const [filters, setFilters] = useState<RadarFiltersState>(DEFAULT_FILTERS)
  const [loading, setLoading] = useState(false)
  const [lastRefresh, setLastRefresh] = useState<number>(0)
  const [refreshInterval, setRefreshInterval] = useState(5)
  const filtersRef = useRef(filters)
  filtersRef.current = filters

  const loadPairs = useCallback(async () => {
    setLoading(true)
    try {
      const f = filtersRef.current
      const params: Record<string, string> = {}
      if (f.minSpread > 0) params.min_spread = String(f.minSpread)
      if (f.maxSpread < 100) params.max_spread = String(f.maxSpread)
      if (f.exchanges.length > 0) params.exchanges = f.exchanges.join(',')
      if (f.interval !== 'all') params.interval = f.interval
      if (f.sortBy !== 'spread') params.sort_by = f.sortBy
      const data = await api.getRadarPairs(params as any)
      setPairs(data)
      setLastRefresh(Date.now())
    } catch {
      // silently ignore — radar API may not be available yet
    } finally {
      setLoading(false)
    }
  }, [])

  // Initial load
  useEffect(() => { loadPairs() }, [loadPairs])

  // Re-fetch when filters change
  useEffect(() => { loadPairs() }, [filters, loadPairs])

  // Auto-refresh at selected interval
  useEffect(() => {
    const id = setInterval(loadPairs, refreshInterval * 1000)
    return () => clearInterval(id)
  }, [loadPairs, refreshInterval])

  function handleSelect(pair: RadarPair) {
    navigate('/', {
      state: {
        prefillSetup: {
          coin: pair.coin,
          exchange_a: pair.exchangeA,
          action_a: pair.fundingA > pair.fundingB ? 'short' : 'long',
          exchange_b: pair.exchangeB,
          action_b: pair.fundingA > pair.fundingB ? 'long' : 'short',
        }
      }
    })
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

        {/* Center: navigation */}
        <Navigation />

        {/* Right: user */}
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-neutral-600 text-xs truncate hidden sm:inline max-w-[120px]">{username}</span>
          <button
            onClick={handleLogout}
            className="text-xs text-neutral-500 hover:text-white transition-colors px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 flex-shrink-0"
          >
            {t('nav.logout')}
          </button>
        </div>
      </header>

      {/* ── Body ───────────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="p-3 sm:p-4 space-y-3 overflow-hidden">
          {/* Title + interval selector */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold text-white">{t('radar.title')}</h1>
              {loading && (
                <span className="w-3 h-3 rounded-full border-2 border-neutral-600 border-t-blue-400 animate-spin flex-shrink-0" />
              )}
            </div>
            <div className="flex items-center gap-1">
              <span className="text-xs text-neutral-600 mr-1">{t('radar.refresh')}</span>
              {[1, 2, 5, 10].map(s => (
                <button
                  key={s}
                  onClick={() => setRefreshInterval(s)}
                  className={`px-2 py-0.5 rounded text-xs transition-colors ${
                    refreshInterval === s
                      ? 'bg-neutral-700 text-white'
                      : 'text-neutral-500 hover:text-neutral-300'
                  }`}
                >
                  {s}s
                </button>
              ))}
            </div>
          </div>

          <RadarFilters filters={filters} onChange={setFilters} />
          <RadarTable pairs={pairs} onSelect={handleSelect} />

          {pairs.length === 0 && !loading && (
            <div className="text-center py-12">
              <p className="text-neutral-500 text-sm">{t('radar.noPairs')}</p>
            </div>
          )}

          {lastRefresh > 0 && (
            <div className="text-right">
              <span className="text-xs text-neutral-700">
                {t('radar.lastUpdated')} {new Date(lastRefresh).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
