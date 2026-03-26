import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import RadarFilters from '../components/RadarFilters'
import RadarTable from '../components/RadarTable'
import RadarStats from '../components/RadarStats'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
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

const REFRESH_OPTIONS = [1, 2, 5, 10] as const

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
      // radar API may not be available yet
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadPairs() }, [loadPairs])
  useEffect(() => { loadPairs() }, [filters, loadPairs])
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
        },
      },
    })
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="flex h-screen max-w-full flex-col overflow-hidden bg-dark-900">
      {/* Header */}
      <header className="flex h-12 flex-shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3 sm:gap-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <KreackerLogo />
        </div>
        <Navigation />
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden max-w-[120px] truncate text-xs text-white/30 sm:inline">{username}</span>
          <button
            onClick={handleLogout}
            className="flex-shrink-0 rounded border border-border-subtle px-2 py-1 text-xs text-white/40 transition-colors hover:border-border-medium hover:text-white"
          >
            {t('nav.logout')}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="space-y-4 p-4 sm:p-6">
          {/* Page title row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <h1 className="text-xl font-bold tracking-tight text-white">
                <span className="text-gold">R</span>adar Scanner
              </h1>
              {/* Interval selector */}
              <div className="flex gap-0.5 rounded-lg border border-border-subtle bg-dark-500 p-0.5">
                {REFRESH_OPTIONS.map(s => (
                  <button
                    key={s}
                    onClick={() => setRefreshInterval(s)}
                    className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition-all ${
                      refreshInterval === s
                        ? 'bg-gold-dim text-gold'
                        : 'text-white/30 hover:text-white/50'
                    }`}
                  >
                    {s}s
                  </button>
                ))}
              </div>
              {loading && (
                <span className="h-3 w-3 flex-shrink-0 animate-spin rounded-full border-2 border-white/10 border-t-gold" />
              )}
            </div>

            {/* Last updated */}
            {lastRefresh > 0 && (
              <div className="flex items-center gap-1.5 font-mono text-[11px] text-white/30">
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-accent-green" />
                {t('radar.lastUpdated')} {new Date(lastRefresh).toLocaleTimeString()}
              </div>
            )}
          </div>

          {/* Quick Stats */}
          <RadarStats pairs={pairs} loading={loading} />

          {/* Filters */}
          <RadarFilters filters={filters} onChange={setFilters} />

          {/* Table */}
          <RadarTable pairs={pairs} onSelect={handleSelect} />

          {/* Empty state */}
          {pairs.length === 0 && !loading && (
            <div className="py-12 text-center">
              <p className="text-sm text-white/30">{t('radar.noPairs')}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
