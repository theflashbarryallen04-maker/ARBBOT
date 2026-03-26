import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import WatchlistCard from '../components/WatchlistCard'
import type { WatchlistItem } from '../components/WatchlistCard'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Card } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'

const EXCHANGES = ['Binance', 'Bybit', 'Phemex']

export default function Watchlist() {
  const navigate = useNavigate()
  const username = getUsername()
  const { t } = useTranslation()

  const [items, setItems] = useState<WatchlistItem[]>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [coin, setCoin] = useState('')
  const [exA, setExA] = useState(EXCHANGES[0])
  const [exB, setExB] = useState(EXCHANGES[1])

  useEffect(() => {
    api.getWatchlist()
      .then((rows) =>
        rows.map((r: Record<string, unknown>) => ({
          id: r.id as number,
          coin: r.coin as string,
          exchangeA: (r.exchangeA ?? r.exchange_a ?? '') as string,
          exchangeB: (r.exchangeB ?? r.exchange_b ?? '') as string,
          spread: r.spread as number | undefined,
          fundingA: (r.fundingA ?? r.funding_a) as number | undefined,
          fundingB: (r.fundingB ?? r.funding_b) as number | undefined,
          created_at: r.created_at as string,
        }))
      )
      .then(setItems)
      .catch(() => setItems([]))
      .finally(() => setLoading(false))
  }, [])

  const handleRemove = useCallback((id: number) => {
    api.removeFromWatchlist(id)
      .then(() => setItems(prev => prev.filter(i => i.id !== id)))
      .catch(() => {})
  }, [])

  const handleSelect = useCallback((item: WatchlistItem) => {
    navigate('/', {
      state: {
        prefillSetup: {
          coin: item.coin,
          exchange_a: item.exchangeA,
          action_a: 'short',
          exchange_b: item.exchangeB,
          action_b: 'long',
        }
      }
    })
  }, [navigate])

  function handleAddPair() {
    if (!coin.trim()) return
    api.addToWatchlist({ coin: coin.trim().toUpperCase(), exchangeA: exA, exchangeB: exB })
      .then((r: Record<string, unknown>) => {
        setItems(prev => [...prev, {
          id: r.id as number,
          coin: coin.trim().toUpperCase(),
          exchangeA: exA,
          exchangeB: exB,
          created_at: new Date().toISOString(),
        }])
        setCoin('')
        setModalOpen(false)
      })
      .catch(() => {})
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">
      {/* Header */}
      <header className="h-12 flex-shrink-0 border-b border-border-subtle px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
        </div>
        <Navigation />
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-white/30 text-xs truncate hidden sm:inline max-w-[120px]">{username}</span>
          <button onClick={handleLogout} className="text-xs text-white/40 hover:text-white transition-colors px-2 py-1 rounded border border-border-medium hover:border-border-active flex-shrink-0">
            {t('nav.logout')}
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-4 sm:p-6">
          {/* Page header */}
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-lg font-semibold text-white">{t('nav.watchlist')}</h1>
              {!loading && <Badge variant="default">{items.length} {t('watchlist.pairs', 'pairs')}</Badge>}
            </div>
            <Button size="sm" onClick={() => setModalOpen(true)} icon={<PlusIcon />}>
              {t('watchlist.addPair', 'Add Pair')}
            </Button>
          </div>

          {/* Content */}
          {loading ? (
            <div className="flex items-center justify-center py-24">
              <span className="w-5 h-5 rounded-full border-2 border-white/20 border-t-gold animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <EmptyState message={t('watchlist.empty', 'No pairs in watchlist')} hint={t('watchlist.hint', 'Add pairs to track funding rate spreads.')} />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {items.map(item => (
                <WatchlistCard key={item.id} item={item} onRemove={handleRemove} onSelect={handleSelect} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Add Pair Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setModalOpen(false)}>
          <Card className="w-full max-w-sm mx-4 p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">{t('watchlist.addPairTitle', 'Add Pair to Watchlist')}</h2>
              <button onClick={() => setModalOpen(false)} className="text-white/30 hover:text-white transition-colors">
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" /></svg>
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-white/40 mb-1">{t('watchlist.coin', 'Coin')}</label>
                <Input value={coin} onChange={e => setCoin(e.target.value)} placeholder="BTC, ETH, DOGE..." />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-white/40 mb-1">Exchange A</label>
                  <select value={exA} onChange={e => setExA(e.target.value)} className="h-10 w-full rounded-lg border border-border-medium bg-dark-700 px-3 text-sm text-white focus:border-gold/50 focus:outline-none transition-colors">
                    {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-white/40 mb-1">Exchange B</label>
                  <select value={exB} onChange={e => setExB(e.target.value)} className="h-10 w-full rounded-lg border border-border-medium bg-dark-700 px-3 text-sm text-white focus:border-gold/50 focus:outline-none transition-colors">
                    {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <Button className="w-full" onClick={handleAddPair}>{t('watchlist.addBtn', 'Add to Watchlist')}</Button>
          </Card>
        </div>
      )}
    </div>
  )
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M7 2v10M2 7h10" />
    </svg>
  )
}

function EmptyState({ message, hint }: { message: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-24">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/[0.03] mb-4">
        <svg width="24" height="24" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" className="text-white/20">
          <path d="M3 5l4 4-4 4" /><path d="M15 5l-4 4 4 4" /><path d="M9 2v14" />
        </svg>
      </div>
      <p className="text-sm text-white/50 mb-1">{message}</p>
      <p className="text-xs text-white/25">{hint}</p>
    </div>
  )
}
