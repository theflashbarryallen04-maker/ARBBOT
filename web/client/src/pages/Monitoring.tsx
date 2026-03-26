import { useState, useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import BalanceTable from '../components/BalanceTable'
import PositionTable from '../components/PositionTable'
import OrderHistory from '../components/OrderHistory'
import PnLSummary from '../components/PnLSummary'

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

  const [activeTab, setActiveTab] = useState<Tab>('balances')
  const [loading, setLoading] = useState(false)
  const [balances, setBalances] = useState<any[]>([])
  const [positions, setPositions] = useState<any[]>([])
  const [orders, setOrders] = useState<any[]>([])
  const [pnl, setPnl] = useState<any>(null)

  const fetchTab = useCallback((tab: Tab) => {
    setLoading(true)
    const fetcher =
      tab === 'balances' ? api.getBalances().then(setBalances) :
      tab === 'positions' ? api.getPositions().then(setPositions) :
      tab === 'orders' ? api.getOrders().then(setOrders) :
      api.getPnl().then(setPnl)
    fetcher
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { fetchTab(activeTab) }, [activeTab, fetchTab])

  // Auto-refresh every 30 seconds
  useEffect(() => {
    const id = setInterval(() => { fetchTab(activeTab) }, 30_000)
    return () => clearInterval(id)
  }, [activeTab, fetchTab])

  const handleRefresh = useCallback(() => { fetchTab(activeTab) }, [activeTab, fetchTab])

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

          {/* Tab content */}
          <div className="bg-[#141414] border border-neutral-800 rounded-lg overflow-hidden w-full">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <span className="text-neutral-500 text-sm">{t('common.loading')}</span>
              </div>
            ) : (
              <>
                {activeTab === 'balances' && <BalanceTable data={balances} />}
                {activeTab === 'positions' && <PositionTable data={positions} />}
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
