import { useState, useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import { Button } from '../components/ui'
import UnlockBar from '../components/UnlockBar'
import BalanceTable from '../components/BalanceTable'
import PositionTable from '../components/PositionTable'
import OrderHistory from '../components/OrderHistory'
import PnLSummary from '../components/PnLSummary'

interface ExchangeBalanceRaw {
  exchange: string
  assets: { asset: string; free: string | number; locked: string | number; total: string | number; usdValue: string | number | null }[]
}

interface FlatBalance { exchange: string; asset: string; free: number; locked: number; total: number; usdValue: number }

function flattenBalances(raw: ExchangeBalanceRaw[]): FlatBalance[] {
  return raw.flatMap(eb =>
    eb.assets.map(a => ({
      exchange: eb.exchange, asset: a.asset,
      free: Number(a.free), locked: Number(a.locked), total: Number(a.total),
      usdValue: a.usdValue != null ? Number(a.usdValue) : 0,
    }))
  )
}

type Tab = 'balances' | 'positions' | 'orders' | 'pnl'
const TAB_KEYS: { key: Tab; labelKey: string }[] = [
  { key: 'balances', labelKey: 'monitoring.balances' },
  { key: 'positions', labelKey: 'monitoring.positions' },
  { key: 'orders', labelKey: 'monitoring.orders' },
  { key: 'pnl', labelKey: 'monitoring.pnl' },
]

export default function Monitoring() {
  const { t } = useTranslation()
  const { addToast } = useToast()

  const [activeTab, setActiveTab] = useState<Tab>('balances')
  const [loading, setLoading] = useState(false)
  const [balances, setBalances] = useState<FlatBalance[]>([])
  const [positions, setPositions] = useState<unknown[]>([])
  const [orders, setOrders] = useState<unknown[]>([])
  const [pnl, setPnl] = useState<unknown>(null)
  const [password, setPassword] = useState('')
  const [unlocked, setUnlocked] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [bots, setBots] = useState<{ id: number; coin: string; status: string }[]>([])
  const [selectedBotId, setSelectedBotId] = useState<number | undefined>(undefined)

  useEffect(() => {
    api.listBots()
      .then((list: { id: number; coin: string; status: string }[]) => { setBots(list); if (list.length > 0) setSelectedBotId(list[0].id) })
      .catch(() => { /* bots unavailable */ })
  }, [])

  const fetchTab = useCallback((tab: Tab) => {
    if ((tab === 'balances' || tab === 'positions') && !unlocked) return
    if ((tab === 'orders' || tab === 'pnl') && selectedBotId == null) return
    setLoading(true)
    const p =
      tab === 'balances' ? api.getBalances(password).then((d: ExchangeBalanceRaw[]) => setBalances(flattenBalances(d))) :
      tab === 'positions' ? api.getPositions(password).then(setPositions) :
      tab === 'orders' ? api.getOrders(selectedBotId).then(setOrders) :
      api.getPnl(selectedBotId).then(setPnl)
    p.catch(() => { /* handled */ }).finally(() => setLoading(false))
  }, [unlocked, password, selectedBotId])

  useEffect(() => { fetchTab(activeTab) }, [activeTab, fetchTab])
  useEffect(() => { const id = setInterval(() => fetchTab(activeTab), 30_000); return () => clearInterval(id) }, [activeTab, fetchTab])

  const handleRefresh = useCallback(() => fetchTab(activeTab), [activeTab, fetchTab])

  function handleUnlock() {
    if (!password) return
    setUnlocking(true)
    api.getBalances(password)
      .then((d: ExchangeBalanceRaw[]) => { setBalances(flattenBalances(d)); setUnlocked(true) })
      .catch((e: Error) => addToast(e?.message || t('monitoring.wrongPassword'), 'monitoring'))
      .finally(() => setUnlocking(false))
  }

  const needsPassword = (activeTab === 'balances' || activeTab === 'positions') && !unlocked

  return (
    <>
      <UnlockBar password={password} setPassword={setPassword} unlocked={unlocked} unlocking={unlocking} onUnlock={handleUnlock} />

      {/* Tab bar */}
      <div className="flex gap-0 rounded-xl border border-border-subtle bg-dark-800 p-1 mb-5 overflow-x-auto">
        {TAB_KEYS.map(tab => (
          <button key={tab.key} onClick={() => setActiveTab(tab.key)}
            className={`flex-1 px-4 py-2.5 text-[13px] font-semibold rounded-lg transition-all whitespace-nowrap ${
              activeTab === tab.key ? 'bg-accent-gold-dim text-gold shadow-sm' : 'text-white/30 hover:text-white/50 hover:bg-dark-700'
            }`}>
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {/* Bot selector for orders/pnl */}
      {(activeTab === 'orders' || activeTab === 'pnl') && (
        <div className="mb-4 flex items-center gap-3">
          <select value={selectedBotId ?? ''} onChange={e => setSelectedBotId(e.target.value ? Number(e.target.value) : undefined)}
            className="rounded-lg border border-border-subtle bg-dark-700 px-3 py-1.5 text-xs font-mono text-white/70 focus:outline-none focus:border-gold/50">
            <option value="">{t('monitoring.noBot')}</option>
            {bots.map(b => <option key={b.id} value={b.id}>#{b.id} {b.coin} ({b.status})</option>)}
          </select>
          <Button variant="secondary" size="sm" onClick={handleRefresh} loading={loading}>{t('monitoring.refresh')}</Button>
        </div>
      )}

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-16"><span className="text-white/30 text-sm">{t('monitoring.refreshing')}</span></div>
      ) : needsPassword ? null : (
        <>
          {activeTab === 'balances' && <BalanceTable data={balances} onRefresh={handleRefresh} loading={loading} />}
          {activeTab === 'positions' && <PositionTable data={positions as never[]} onRefresh={handleRefresh} loading={loading} />}
          {activeTab === 'orders' && <OrderHistory data={orders as never[]} />}
          {activeTab === 'pnl' && <PnLSummary data={pnl as never} />}
        </>
      )}
    </>
  )
}
