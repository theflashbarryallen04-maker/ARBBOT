import { useState, useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import BalanceTable from '../components/BalanceTable'
import PositionTable from '../components/PositionTable'
import OrderHistory from '../components/OrderHistory'
import PnLSummary from '../components/PnLSummary'

interface ExchangeBalanceRaw {
  exchange: string
  label?: string
  assets: { asset: string; free: string | number; locked: string | number; total: string | number; usdValue: string | number | null }[]
}

interface FlatBalance {
  exchange: string
  asset: string
  free: number
  locked: number
  total: number
  usdValue: number
}

/** Flatten nested exchange balance response into a flat array for BalanceTable. */
function flattenBalances(raw: ExchangeBalanceRaw[]): FlatBalance[] {
  const result: FlatBalance[] = []
  for (const eb of raw) {
    for (const a of eb.assets) {
      result.push({
        exchange: eb.exchange,
        asset: a.asset,
        free: Number(a.free),
        locked: Number(a.locked),
        total: Number(a.total),
        usdValue: a.usdValue != null ? Number(a.usdValue) : 0,
      })
    }
  }
  return result
}

type Tab = 'balances' | 'positions' | 'orders' | 'pnl'

const TAB_KEYS: { key: Tab; labelKey: string }[] = [
  { key: 'balances', labelKey: 'monitoring.balances' },
  { key: 'positions', labelKey: 'monitoring.positions' },
  { key: 'orders', labelKey: 'monitoring.orders' },
  { key: 'pnl', labelKey: 'monitoring.pnl' },
]

export default function Monitoring() {
  const navigate = useNavigate()
  const username = getUsername()
  const { t } = useTranslation()
  const { addToast } = useToast()

  const [activeTab, setActiveTab] = useState<Tab>('balances')
  const [loading, setLoading] = useState(false)
  const [balances, setBalances] = useState<any[]>([])
  const [positions, setPositions] = useState<any[]>([])
  const [orders, setOrders] = useState<any[]>([])
  const [pnl, setPnl] = useState<any>(null)

  // Vault password for balances/positions
  const [password, setPassword] = useState('')
  const [unlocked, setUnlocked] = useState(false)
  const [unlocking, setUnlocking] = useState(false)

  // Bot selector for orders/pnl
  const [bots, setBots] = useState<{ id: number; coin: string; status: string }[]>([])
  const [selectedBotId, setSelectedBotId] = useState<number | undefined>(undefined)

  // Load bots list on mount
  useEffect(() => {
    api.listBots()
      .then((list: any[]) => {
        setBots(list)
        if (list.length > 0) setSelectedBotId(list[0].id)
      })
      .catch(() => {})
  }, [])

  const fetchTab = useCallback((tab: Tab) => {
    // balances/positions require password unlock
    if ((tab === 'balances' || tab === 'positions') && !unlocked) return
    // orders/pnl require a selected bot
    if ((tab === 'orders' || tab === 'pnl') && selectedBotId == null) return

    setLoading(true)
    const fetcher =
      tab === 'balances' ? api.getBalances(password).then((d: ExchangeBalanceRaw[]) => setBalances(flattenBalances(d))) :
      tab === 'positions' ? api.getPositions(password).then(setPositions) :
      tab === 'orders' ? api.getOrders(selectedBotId).then(setOrders) :
      api.getPnl(selectedBotId).then(setPnl)
    fetcher
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [unlocked, password, selectedBotId])

  // Fetch when tab changes (or when unlock/bot changes)
  useEffect(() => { fetchTab(activeTab) }, [activeTab, fetchTab])

  // Auto-refresh every 30 seconds
  useEffect(() => {
    const id = setInterval(() => { fetchTab(activeTab) }, 30_000)
    return () => clearInterval(id)
  }, [activeTab, fetchTab])

  const handleRefresh = useCallback(() => { fetchTab(activeTab) }, [activeTab, fetchTab])

  function handleUnlock() {
    if (!password) return
    setUnlocking(true)
    // Try fetching balances to verify password works
    api.getBalances(password)
      .then((data: ExchangeBalanceRaw[]) => {
        setBalances(flattenBalances(data))
        setUnlocked(true)
      })
      .catch((e: any) => addToast(e?.message || t('monitoring.wrongPassword'), 'monitoring'))
      .finally(() => setUnlocking(false))
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">

      {/* -- Header -------------------------------------------------- */}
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

      {/* -- Body ---------------------------------------------------- */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-3 sm:p-6">

          {/* Page title + Refresh */}
          <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-2">
            <h1 className="text-lg sm:text-xl font-semibold text-white">{t('monitoring.title')}</h1>
            <button
              onClick={handleRefresh}
              disabled={loading}
              className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? t('monitoring.refreshing') : t('monitoring.refresh')}
            </button>
          </div>

          {/* Tab bar */}
          <div className="overflow-x-auto -mx-3 px-3 sm:mx-0 sm:px-0 mb-4 sm:mb-6">
            <div className="flex gap-0 border-b border-neutral-800 min-w-max sm:min-w-0">
              {TAB_KEYS.map(tab => (
                <button
                  key={tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`px-3 sm:px-4 py-2 text-sm font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
                    activeTab === tab.key
                      ? 'border-blue-500 text-white'
                      : 'border-transparent text-neutral-500 hover:text-neutral-300'
                  }`}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </div>
          </div>

          {/* Vault password gate (for balances & positions) */}
          {(activeTab === 'balances' || activeTab === 'positions') && !unlocked && (
            <div className="bg-[#141414] border border-neutral-800 rounded-lg p-6 mb-4">
              <p className="text-neutral-400 text-sm mb-3">{t('monitoring.lockedHint')}</p>
              <div className="flex items-center gap-2 max-w-md">
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleUnlock() }}
                  placeholder={t('monitoring.vaultPassword')}
                  className="flex-1 bg-neutral-900 border border-neutral-700 rounded px-3 py-1.5 text-sm text-white placeholder-neutral-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  onClick={handleUnlock}
                  disabled={unlocking || !password}
                  className="px-4 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {unlocking ? t('monitoring.unlocking') : t('monitoring.unlock')}
                </button>
              </div>
            </div>
          )}

          {/* Bot selector (for orders & pnl) */}
          {(activeTab === 'orders' || activeTab === 'pnl') && (
            <div className="mb-4">
              <select
                value={selectedBotId ?? ''}
                onChange={e => {
                  const val = e.target.value
                  setSelectedBotId(val ? Number(val) : undefined)
                }}
                className="bg-neutral-900 border border-neutral-700 rounded px-3 py-1.5 text-sm text-white focus:outline-none focus:border-blue-500"
              >
                <option value="">{t('monitoring.noBot')}</option>
                {bots.map(b => (
                  <option key={b.id} value={b.id}>
                    #{b.id} {b.coin} ({b.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Tab content */}
          <div className="bg-[#141414] border border-neutral-800 rounded-lg overflow-hidden w-full">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <span className="text-neutral-500 text-sm">{t('common.loading')}</span>
              </div>
            ) : (
              <>
                {activeTab === 'balances' && (unlocked ? <BalanceTable data={balances} /> : null)}
                {activeTab === 'positions' && (unlocked ? <PositionTable data={positions} /> : null)}
                {activeTab === 'orders' && <OrderHistory data={orders} />}
                {activeTab === 'pnl' && (
                  <div className="p-6">
                    <PnLSummary data={pnl} />
                  </div>
                )}
              </>
            )}
          </div>

        </div>
      </div>
    </div>
  )
}
