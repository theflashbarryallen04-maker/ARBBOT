import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { useWebSocket } from '../hooks/useWebSocket'
import { useToast } from '../hooks/useToast'
import { useTranslation } from 'react-i18next'
import { Card } from '../components/ui'
import SetupPanel from '../components/SetupPanel'
import SpreadChart from '../components/SpreadChart'
import FundingChart from '../components/FundingChart'
import EntryPanel from '../components/EntryPanel'

interface DataPoint { time: number; value: number }

export default function Dashboard() {
  const location = useLocation()
  const { addToast } = useToast()
  const { t } = useTranslation()
  const prefillSetup = (location.state as Record<string, unknown>)?.prefillSetup ?? null

  const [setup, setSetup] = useState<Record<string, unknown> | null>(null)
  const [confirmedSpread, setConfirmedSpread] = useState<number | null>(null)
  const [entryHistory, setEntryHistory] = useState<DataPoint[]>([])
  const [exitHistory, setExitHistory] = useState<DataPoint[]>([])
  const [fundingA, setFundingA] = useState<DataPoint[]>([])
  const [fundingB, setFundingB] = useState<DataPoint[]>([])
  const [nextFundingA, setNextFundingA] = useState<number | null>(null)
  const [nextFundingB, setNextFundingB] = useState<number | null>(null)
  const [intervalHoursA, setIntervalHoursA] = useState(8), [intervalHoursB, setIntervalHoursB] = useState(8)
  const [liveEntry, setLiveEntry] = useState<number | null>(null), [liveExit, setLiveExit] = useState<number | null>(null)
  const [livePriceA, setLivePriceA] = useState<number | null>(null), [livePriceB, setLivePriceB] = useState<number | null>(null)
  const [backfilling, setBackfilling] = useState(false), lastHistoryUpdateRef = useRef(0)

  useEffect(() => {
    api.getSetup().then((data: Record<string, unknown> | null) => { if (data) loadSetupData(data) }).catch((e: Error) => addToast(e?.message || 'Failed to load setup'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const handleWsMessage = useCallback((msg: any) => {
    const now = Math.floor(Date.now() / 1000)
    if (msg.type === 'spread_update') {
      setLiveEntry(msg.entrySpread); setLiveExit(msg.exitSpread)
      if (now - lastHistoryUpdateRef.current >= 2) {
        lastHistoryUpdateRef.current = now
        setEntryHistory(prev => [...prev.slice(-5000), { time: now, value: msg.entrySpread }])
        setExitHistory(prev => [...prev.slice(-5000), { time: now, value: msg.exitSpread }])
      } }
    if (msg.type === 'price_update') {
      const mid = (msg.bid + msg.ask) / 2
      if (msg.exchange === (setup as any)?.exchange_a) setLivePriceA(mid)
      if (msg.exchange === (setup as any)?.exchange_b) setLivePriceB(mid)
    }
    if (msg.type === 'funding_update') {
      const point: DataPoint = { time: now, value: msg.rate }
      if (msg.exchange === (setup as any)?.exchange_a) {
        setFundingA(prev => [...prev.filter(p => Math.abs(p.time - point.time) > 60), point].slice(-500).sort((a, b) => a.time - b.time))
        if (msg.nextTime) setNextFundingA(msg.nextTime)
        if (msg.intervalHours) setIntervalHoursA(msg.intervalHours)
      }
      if (msg.exchange === (setup as any)?.exchange_b) {
        setFundingB(prev => [...prev.filter(p => Math.abs(p.time - point.time) > 60), point].slice(-500).sort((a, b) => a.time - b.time))
        if (msg.nextTime) setNextFundingB(msg.nextTime)
        if (msg.intervalHours) setIntervalHoursB(msg.intervalHours)
      }
    }
    if (msg.type === 'backfill_done') {
      api.getSetup().then((data: any) => { if (data) loadSetupData(data) }).catch((e: Error) => addToast(e?.message || 'Failed to reload after backfill'))
      setBackfilling(false); }
    if (msg.type === 'error_event') addToast(msg.message, msg.source)
  }, [setup, addToast])

  const { connected, send, reconnectCount } = useWebSocket(handleWsMessage)

  function loadSetupData(data: any) {
    if (!data) return
    setSetup(data.setup)
    if (data.setup?.entry_spread) setConfirmedSpread(data.setup.entry_spread)
    const mapHist = (arr: any[], key: string) => arr?.length ? arr.map((p: any) => ({ time: p.timestamp, value: p[key] })) : []
    setEntryHistory(mapHist(data.spreadHistory, 'entry_spread'))
    setExitHistory(mapHist(data.spreadHistory, 'exit_spread'))
    setFundingA(mapHist(data.fundingA, 'funding_rate'))
    setFundingB(mapHist(data.fundingB, 'funding_rate'))
    setIntervalHoursA(data.intervalHoursA ?? 8); setIntervalHoursB(data.intervalHoursB ?? 8)
  }

  function handleSetupChange(newSetup: any) {
    setSetup(newSetup)
    setConfirmedSpread(null)
    setEntryHistory([]); setExitHistory([])
    setFundingA([]); setFundingB([])
    setNextFundingA(null); setNextFundingB(null)
    setIntervalHoursA(8); setIntervalHoursB(8)
    setLiveEntry(null); setLiveExit(null)
    setLivePriceA(null); setLivePriceB(null)
    setBackfilling(true)
    if (newSetup?.id) send({ type: 'subscribe', setupId: newSetup.id })
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  function fundingCountdown(): string | null {
    const now = Math.floor(Date.now() / 1000)
    const cands = [nextFundingA, nextFundingB].filter((t): t is number => t != null && t > now)
    if (!cands.length) return null
    const diff = Math.min(...cands) - now
    return `${Math.floor(diff / 3600)}h ${Math.floor((diff % 3600) / 60)}m`
  }

  const [, setTick] = useState(0)
  useEffect(() => { const id = setInterval(() => setTick(v => v + 1), 30_000); return () => clearInterval(id) }, [])

  const s = setup as Record<string, unknown> | null
  const spreadLabel = s ? `${s.coin} · ${s.exchange_a} (${s.action_a}) / ${s.exchange_b} (${s.action_b})` : ''
  const countdown = fundingCountdown()

  const fmtSpread = (v: number | null) => v != null ? `${v >= 0 ? '+' : ''}${v.toFixed(4)}%` : '--'
  const spreadColor = (v: number | null) => v != null && v >= 0 ? 'text-accent-green' : 'text-accent-red'
  const stats = [
    { label: t('dashboard.spread'), value: fmtSpread(liveEntry), color: spreadColor(liveEntry) },
    { label: t('dashboard.nextFunding'), value: countdown ?? '--', color: 'text-text-primary' },
    { label: 'WS', value: connected ? t('dashboard.live') : t('dashboard.reconnecting', { count: reconnectCount }), color: connected ? 'text-accent-green' : 'text-accent-orange' },
    { label: 'Exit Spread', value: fmtSpread(liveExit), color: spreadColor(liveExit) },
  ]

  if (!s?.coin) return (
    <div className="h-full flex items-center justify-center">
      <div className="text-center">
        <p className="text-text-secondary font-medium mb-5">{t('dashboard.selectPair')}</p>
        <div className="space-y-3 text-left">
          {[t('dashboard.step1'), t('dashboard.step2'), t('dashboard.step3')].map((step, i) => (
            <div key={i} className="flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-dark-700 border border-border-subtle text-text-muted text-xs flex items-center justify-center flex-shrink-0">{i + 1}</span>
              <span className="text-sm text-text-secondary">{step}</span>
            </div>
          ))}
        </div>
        <div className="mt-8"><SetupPanel onSetupChange={handleSetupChange} initialSetup={prefillSetup ?? setup} /></div>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      {/* Stats row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {stats.map((st, i) => (
          <Card key={i} className="px-4 py-3 relative overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-border-medium to-transparent" />
            <div className="text-[11px] text-text-muted font-medium mb-1">{st.label}</div>
            <div className={`font-mono text-lg font-semibold tabular-nums ${st.color}`}>{st.value}</div>
          </Card>
        ))}
      </div>

      {backfilling && (
        <div className="flex items-center gap-2 px-3 py-2 bg-dark-800 border border-border-subtle rounded-lg text-xs text-text-secondary">
          <span className="w-3 h-3 rounded-full border-2 border-border-medium border-t-accent-blue animate-spin flex-shrink-0" />
          {t('dashboard.loadingHistory')}
        </div>
      )}

      {/* Main grid: charts left, control panel right */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_300px] gap-4">
        {/* Charts area */}
        <div className="flex flex-col gap-4 min-w-0">
          <SpreadChart
            key={`spread-${s?.updated_at}`}
            entryHistory={entryHistory}
            exitHistory={exitHistory}
            confirmedSpread={confirmedSpread}
            label={spreadLabel}
          />
          <FundingChart
            key={`funding-${s?.updated_at}`}
            fundingA={fundingA}
            fundingB={fundingB}
            exchangeA={s?.exchange_a as string}
            exchangeB={s?.exchange_b as string}
            nextFundingA={nextFundingA}
            nextFundingB={nextFundingB}
            intervalHoursA={intervalHoursA}
            intervalHoursB={intervalHoursB}
          />
        </div>

        {/* Control panel */}
        <div className="flex flex-col gap-3 xl:order-none order-first">
          <SetupPanel onSetupChange={handleSetupChange} initialSetup={prefillSetup ?? setup} />
          <EntryPanel
            setup={setup}
            confirmedSpread={confirmedSpread}
            onConfirmed={(spread: number) => setConfirmedSpread(spread)}
            onReset={() => setConfirmedSpread(null)}
            currentPriceA={livePriceA ?? undefined}
            currentPriceB={livePriceB ?? undefined}
          />
        </div>
      </div>
    </div>
  )
}
