import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import WatchlistCard from '../components/WatchlistCard'
import type { WatchlistItem } from '../components/WatchlistCard'

export default function Watchlist() {
  const navigate = useNavigate()
  const username = getUsername()
  const { t } = useTranslation()

  const [items, setItems] = useState<WatchlistItem[]>([])
  const [loading, setLoading] = useState(true)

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

  function handleRemove(id: number) {
    api.removeFromWatchlist(id)
      .then(() => setItems(prev => prev.filter(i => i.id !== id)))
      .catch(() => {})
  }

  function handleSelect(item: WatchlistItem) {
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
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">

      {/* Header */}
      <header className="h-12 flex-shrink-0 border-b border-neutral-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
        </div>

        <Navigation />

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

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto p-3 sm:p-6">
          <h1 className="text-lg sm:text-xl font-semibold text-white mb-4 sm:mb-6">
            {t('nav.watchlist')}
          </h1>

          {loading ? (
            <div className="flex items-center justify-center py-24">
              <span className="w-5 h-5 rounded-full border-2 border-neutral-600 border-t-blue-400 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24">
              <p className="text-neutral-500 mb-2">{t('watchlist.empty')}</p>
              <p className="text-neutral-600 text-xs">{t('watchlist.hint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {items.map(item => (
                <WatchlistCard
                  key={item.id}
                  item={item}
                  onRemove={handleRemove}
                  onSelect={handleSelect}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
