import { useState, useEffect, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import { useWebSocket, WsMessage } from '../hooks/useWebSocket'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Skeleton } from '../components/ui/Skeleton'
import { cn } from '../lib/utils'
import CreateBotModal from '../components/CreateBotModal'
import StartBotModal from '../components/StartBotModal'
import BotCard from '../components/BotCard'

interface Bot {
  id: number
  coin: string
  exchangeA: string
  actionA: string
  exchangeB: string
  actionB: string
  mode: 'open' | 'close' | 'dual'
  status: 'stopped' | 'running' | 'paused' | 'error'
  leverage: number
  chunkSize: number
  totalSize: number
  filledSize: number
  entrySpread: number | null
  currentSpread?: number
  created_at: string
  duration?: string
}

type StatusFilter = 'all' | 'running' | 'stopped' | 'error' | 'paused'
const FILTERS: StatusFilter[] = ['all', 'running', 'stopped', 'error', 'paused']

export default function Trading() {
  const { addToast } = useToast()
  const { t } = useTranslation()
  const [bots, setBots] = useState<Bot[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [startBotId, setStartBotId] = useState<number | null>(null)
  const [starting, setStarting] = useState(false)
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [search, setSearch] = useState('')

  const handleWs = useCallback((msg: WsMessage) => {
    if (msg.type !== 'bot_update') return
    setBots(prev => prev.map(b => b.id !== msg.botId ? b : {
      ...b,
      ...(msg.status !== undefined ? { status: msg.status as Bot['status'] } : {}),
      ...(msg.filledSize !== undefined ? { filledSize: msg.filledSize } : {}),
      ...(msg.currentSpread !== undefined ? { currentSpread: msg.currentSpread } : {}),
    }))
  }, [])
  useWebSocket(handleWs)

  useEffect(() => {
    api.listBots().then(setBots).catch(() => setBots([])).finally(() => setLoading(false))
  }, [])

  const counts = useMemo(() => {
    const c: Record<StatusFilter, number> = { all: bots.length, running: 0, stopped: 0, error: 0, paused: 0 }
    for (const b of bots) c[b.status] = (c[b.status] ?? 0) + 1
    return c
  }, [bots])

  const filtered = useMemo(() => {
    let list = filter === 'all' ? bots : bots.filter(b => b.status === filter)
    const q = search.trim().toLowerCase()
    return q ? list.filter(b => b.coin.toLowerCase().includes(q)) : list
  }, [bots, filter, search])

  function handleCreate(data: Record<string, unknown>) {
    api.createBot(data)
      .then(bot => { setBots(prev => [...prev, bot]); setShowCreate(false) })
      .catch((e: Error) => addToast(e?.message || 'Failed to create bot', 'trading'))
  }

  function confirmStart(password: string) {
    if (startBotId === null) return
    setStarting(true)
    const id = startBotId
    api.startBot(id, password)
      .then(u => { setBots(prev => prev.map(b => b.id === id ? { ...b, ...u } : b)); setStartBotId(null) })
      .catch((e: Error) => addToast(e?.message || 'Failed to start bot', 'trading'))
      .finally(() => setStarting(false))
  }

  function handleStop(id: number) {
    if (!confirm(t('trading.stopConfirm'))) return
    api.stopBot(id)
      .then(u => setBots(prev => prev.map(b => b.id === id ? { ...b, ...u } : b)))
      .catch((e: Error) => addToast(e?.message || 'Failed to stop bot', 'trading'))
  }

  function handleDelete(id: number) {
    if (!confirm(t('trading.deleteConfirm'))) return
    api.deleteBot(id)
      .then(() => setBots(prev => prev.filter(b => b.id !== id)))
      .catch((e: Error) => addToast(e?.message || 'Failed to delete bot', 'trading'))
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Page header */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-white">{t('trading.title')}</h1>
        <Button size="sm" onClick={() => setShowCreate(true)}>+ {t('trading.createBot')}</Button>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex bg-dark-800 p-1 rounded-lg border border-border-subtle">
          {FILTERS.map(tab => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors',
                filter === tab ? 'bg-gold/15 text-gold' : 'text-white/40 hover:text-white/60',
              )}
            >
              {tab} <span className="font-mono text-[10px] ml-1 opacity-70">{counts[tab]}</span>
            </button>
          ))}
        </div>
        <div className="w-48">
          <Input placeholder="Search by coin..." value={search} onChange={e => setSearch(e.target.value)} className="h-8 text-xs" />
        </div>
      </div>

      {/* Column headers (desktop) */}
      {filtered.length > 0 && (
        <div className="hidden sm:flex px-4 items-center gap-4 text-[10px] text-white/30 uppercase tracking-wider font-semibold">
          <span className="w-6">ID</span><span className="w-10">Coin</span>
          <span className="w-48">Exchanges</span><span className="w-10">Mode</span>
          <span className="w-20">Status</span><span className="w-8">Lev</span>
          <span className="w-32">Filled / Total</span>
          <span className="w-16 text-right">Spread</span>
          <span className="w-14 text-right">Time</span>
          <span className="ml-auto">Actions</span>
        </div>
      )}

      {/* Bot list */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => <Skeleton key={i} height="h-14" className="rounded-xl" />)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <p className="text-white/30 text-sm mb-4">{bots.length === 0 ? t('trading.noBots') : 'No bots match current filters'}</p>
          {bots.length === 0 && (
            <Button size="sm" onClick={() => setShowCreate(true)}>+ {t('trading.createBot')}</Button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(bot => (
            <BotCard
              key={bot.id} bot={bot} expanded={expandedId === bot.id}
              onStart={id => setStartBotId(id)} onStop={handleStop} onDelete={handleDelete}
              onExpand={id => setExpandedId(prev => prev === id ? null : id)}
            />
          ))}
        </div>
      )}

      {/* Modals */}
      {showCreate && <CreateBotModal onClose={() => setShowCreate(false)} onCreate={handleCreate} />}
      {startBotId !== null && (
        <StartBotModal loading={starting} onConfirm={confirmStart} onCancel={() => setStartBotId(null)} />
      )}
    </div>
  )
}
