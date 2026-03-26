import { useState, useEffect, useCallback, useRef } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { clearAuth, getUsername } from '../lib/auth'
import { useWebSocket } from '../hooks/useWebSocket'
import { useToast } from '../hooks/useToast'
import SetupPanel from '../components/SetupPanel'
import SpreadChart from '../components/SpreadChart'
import FundingChart from '../components/FundingChart'
import EntryPanel from '../components/EntryPanel'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import { useTranslation } from 'react-i18next'

interface SpreadPoint { time: number; value: number }
interface FundingPoint { time: number; value: number }

export default function Dashboard() {
  const navigate = useNavigate()
  const location = useLocation()
  const username = getUsername()
  const { addToast } = useToast()
  const { t } = useTranslation()
  const prefillSetup = (location.state as any)?.prefillSetup ?? null

  const [setup, setSetup] = useState<any>(null)
  const [confirmedSpread, setConfirmedSpread] = useState<number | null>(null)
  const [entryHistory, setEntryHistory] = useState<SpreadPoint[]>([])
  const [exitHistory, setExitHistory] = useState<SpreadPoint[]>([])
  const [fundingA, setFundingA] = useState<FundingPoint[]>([])
  const [fundingB, setFundingB] = useState<FundingPoint[]>([])
  const [nextFundingA, setNextFundingA] = useState<number | null>(null)
  const [nextFundingB, setNextFundingB] = useState<number | null>(null)
  const [intervalHoursA, setIntervalHoursA] = useState(8)
  const [intervalHoursB, setIntervalHoursB] = useState(8)
  const [liveEntry, setLiveEntry] = useState<number | null>(null)
  const [liveExit, setLiveExit] = useState<number | null>(null)
  const [livePriceA, setLivePriceA] = useState<number | null>(null)
  const [livePriceB, setLivePriceB] = useState<number | null>(null)

  const [showPanel, setShowPanel] = useState(window.innerWidth >= 640)
  const [backfilling, setBackfilling] = useState(false)
  const lastHistoryUpdateRef = useRef(0)

  useEffect(() => {
    api.getSetup().then(data => { if (data) loadSetupData(data) }).catch((e: any) => addToast(e?.message || 'Failed to load setup'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleWsMessage = useCallback((msg: any) => {
    const now = Math.floor(Date.now() / 1000)
    if (msg.type === 'spread_update') {
      setLiveEntry(msg.entrySpread)
      setLiveExit(msg.exitSpread)
      if (now - lastHistoryUpdateRef.current >= 2) {
        lastHistoryUpdateRef.current = now
        setEntryHistory(prev => [...prev.slice(-5000), { time: now, value: msg.entrySpread }])
        setExitHistory(prev => [...prev.slice(-5000), { time: now, value: msg.exitSpread }])
      }
    }

    if (msg.type === 'price_update') {
      const mid = (msg.bid + msg.ask) / 2
      if (msg.exchange === setup?.exchange_a) setLivePriceA(mid)
      if (msg.exchange === setup?.exchange_b) setLivePriceB(mid)
    }

    if (msg.type === 'funding_update') {
      const point: FundingPoint = { time: now, value: msg.rate }
      if (msg.exchange === setup?.exchange_a) {
        setFundingA(prev => [...prev.filter(p => Math.abs(p.time - point.time) > 60), point].slice(-500).sort((a, b) => a.time - b.time))
        if (msg.nextTime) setNextFundingA(msg.nextTime)
        if (msg.intervalHours) setIntervalHoursA(msg.intervalHours)
      }
      if (msg.exchange === setup?.exchange_b) {
        setFundingB(prev => [...prev.filter(p => Math.abs(p.time - point.time) > 60), point].slice(-500).sort((a, b) => a.time - b.time))
        if (msg.nextTime) setNextFundingB(msg.nextTime)
        if (msg.intervalHours) setIntervalHoursB(msg.intervalHours)
      }
    }
    if (msg.type === 'backfill_done') {
      api.getSetup().then(data => { if (data) loadSetupData(data) }).catch((e: any) => addToast(e?.message || 'Failed to reload after backfill'))
      setBackfilling(false)
    }

    if (msg.type === 'error_event') {
      addToast(msg.message, msg.source)
    }
  }, [setup, addToast])

  const { connected, send, reconnectCount } = useWebSocket(handleWsMessage)

  function loadSetupData(data: any) {
    if (!data) return
    setSetup(data.setup)
    if (data.setup?.entry_spread) setConfirmedSpread(data.setup.entry_spread)
    setEntryHistory(data.spreadHistory?.length ? data.spreadHistory.map((p: any) => ({ time: p.timestamp, value: p.entry_spread })) : [])
    setExitHistory(data.spreadHistory?.length ? data.spreadHistory.map((p: any) => ({ time: p.timestamp, value: p.exit_spread })) : [])
    setFundingA(data.fundingA?.length ? data.fundingA.map((p: any) => ({ time: p.timestamp, value: p.funding_rate })) : [])
    setFundingB(data.fundingB?.length ? data.fundingB.map((p: any) => ({ time: p.timestamp, value: p.funding_rate })) : [])
    setIntervalHoursA(data.intervalHoursA ?? 8)
    setIntervalHoursB(data.intervalHoursB ?? 8)
  }

  function handleSetupChange(newSetup: any) {
    setSetup(newSetup)
    setConfirmedSpread(null)
    setEntryHistory([])
    setExitHistory([])
    setFundingA([])
    setFundingB([])
    setNextFundingA(null)
    setNextFundingB(null)
    setIntervalHoursA(8)
    setIntervalHoursB(8)
    setLiveEntry(null)
    setLiveExit(null)
    setLivePriceA(null)
    setLivePriceB(null)

    setBackfilling(true)
    if (newSetup?.id) {
      send({ type: 'subscribe', setupId: newSetup.id })
    }
    // Data loads ONLY on backfill_done via WebSocket — no api.getSetup() here
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  /** Compute the nearest funding countdown string from timestamps. */
  function fundingCountdown(): string | null {
    const now = Math.floor(Date.now() / 1000)
    const candidates: number[] = []
    if (nextFundingA != null && nextFundingA > now) candidates.push(nextFundingA)
    if (nextFundingB != null && nextFundingB > now) candidates.push(nextFundingB)
    if (candidates.length === 0) return null
    const nearest = Math.min(...candidates)
    const diff = nearest - now
    const h = Math.floor(diff / 3600)
    const m = Math.floor((diff % 3600) / 60)
    return `${h}h ${m}m`
  }

  /** Force re-render every 30s so countdown stays fresh. */
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick(v => v + 1), 30_000)
    return () => clearInterval(id)
  }, [])

  const spreadLabel = setup
    ? `${setup.coin} · ${setup.exchange_a} (${setup.action_a}) / ${setup.exchange_b} (${setup.action_b})`
    : ''

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">

      {/* ── Header ─────────────────────────────────────────── */}
      <header className="h-12 flex-shrink-0 border-b border-neutral-800 px-3 sm:px-5 flex items-center justify-between gap-4">

        {/* Left: logo + status */}
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
          <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${connected ? 'bg-green-500' : 'bg-amber-400 animate-pulse'}`} />
            <span className={`text-xs hidden sm:inline ${connected ? 'text-green-600' : 'text-amber-500'}`}>
              {connected ? t('dashboard.live') : t('dashboard.reconnecting', { count: reconnectCount })}
            </span>
          </div>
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
      <div className="flex flex-1 min-h-0">

        {/* Sidebar: Setup + Entry */}
        {showPanel && (
          <>
            {/* Mobile backdrop */}
            <div
              className="fixed inset-0 bg-black/50 z-10 sm:hidden"
              onClick={() => setShowPanel(false)}
            />
            <div
              className="fixed inset-y-12 left-0 w-full z-20 sm:relative sm:inset-auto sm:w-72 sm:z-auto flex-shrink-0 bg-[#111111] border-r border-neutral-800 overflow-y-auto"
            >
              <div className="p-3 space-y-3">
                <SetupPanel onSetupChange={handleSetupChange} initialSetup={prefillSetup ?? setup} />
                <EntryPanel
                  setup={setup}
                  confirmedSpread={confirmedSpread}
                  onConfirmed={(spread) => setConfirmedSpread(spread)}
                  onReset={() => setConfirmedSpread(null)}
                  currentPriceA={livePriceA ?? undefined}
                  currentPriceB={livePriceB ?? undefined}
                />
              </div>
            </div>
          </>
        )}

        {/* Toggle strip */}
        <button
          onClick={() => setShowPanel(v => !v)}
          className="w-5 flex-shrink-0 bg-[#111111] border-r border-neutral-800 hover:bg-neutral-800 transition-colors flex items-center justify-center text-neutral-700 hover:text-neutral-300"
          title={showPanel ? 'Hide sidebar (click to collapse)' : 'Show sidebar (click to expand)'}
        >
          <span className="text-[9px] select-none">{showPanel ? '◀' : '▶'}</span>
        </button>

        {/* Charts area */}
        <div className="flex-1 min-w-0 overflow-y-auto">
          {!setup?.coin ? (
            <div className="h-full flex items-center justify-center">
              <div className="text-center">
                <p className="text-neutral-500 font-medium mb-5">{t('dashboard.selectPair')}</p>
                <div className="space-y-3 text-left">
                  {[
                    t('dashboard.step1'),
                    t('dashboard.step2'),
                    t('dashboard.step3'),
                  ].map((step, i) => (
                    <div key={i} className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-full bg-neutral-800 border border-neutral-700 text-neutral-500 text-xs flex items-center justify-center flex-shrink-0">
                        {i + 1}
                      </span>
                      <span className="text-sm text-neutral-600">{step}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="p-2 sm:p-4 space-y-3">
              {backfilling && (
                <div className="flex items-center gap-2 px-3 py-2 bg-neutral-900 border border-neutral-800 rounded-lg text-xs text-neutral-400">
                  <span className="w-3 h-3 rounded-full border-2 border-neutral-600 border-t-blue-400 animate-spin flex-shrink-0" />
                  {t('dashboard.loadingHistory')}
                </div>
              )}
              {/* Live spread badge */}
              {liveEntry != null && (
                <div className="flex items-center gap-4 px-3 py-2 bg-dark-800 border border-neutral-800 rounded-lg text-sm tabular-nums">
                  <div className="flex items-center gap-1.5">
                    <span className="text-neutral-500">{t('dashboard.spread')}:</span>
                    <span className={liveEntry >= 0 ? 'text-green-400' : 'text-red-400'}>
                      {liveEntry >= 0 ? '+' : ''}{liveEntry.toFixed(4)}%
                    </span>
                  </div>
                  {fundingCountdown() && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-neutral-500">{t('dashboard.nextFunding')}:</span>
                      <span className="text-neutral-300">{fundingCountdown()}</span>
                    </div>
                  )}
                </div>
              )}
              <SpreadChart
                key={`spread-${setup?.updated_at}`}
                entryHistory={entryHistory}
                exitHistory={exitHistory}
                confirmedSpread={confirmedSpread}
                label={spreadLabel}
              />
              <FundingChart
                key={`funding-${setup?.updated_at}`}
                fundingA={fundingA}
                fundingB={fundingB}
                exchangeA={setup?.exchange_a}
                exchangeB={setup?.exchange_b}
                nextFundingA={nextFundingA}
                nextFundingB={nextFundingB}
                intervalHoursA={intervalHoursA}
                intervalHoursB={intervalHoursB}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
