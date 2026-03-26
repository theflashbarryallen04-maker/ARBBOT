import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import { useWebSocket, WsMessage } from '../hooks/useWebSocket'
import CreateBotModal from '../components/CreateBotModal'
import BotCard from '../components/BotCard'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'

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

export default function Trading() {
  const navigate = useNavigate()
  const username = getUsername()
  const { addToast } = useToast()
  const { t } = useTranslation()

  const [bots, setBots] = useState<Bot[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [expandedBotId, setExpandedBotId] = useState<number | null>(null)
  const [startBotId, setStartBotId] = useState<number | null>(null)
  const [startPassword, setStartPassword] = useState('')
  const [starting, setStarting] = useState(false)

  const handleWsMessage = useCallback((msg: WsMessage) => {
    if (msg.type === 'bot_update') {
      setBots(prev => prev.map(bot => {
        if (bot.id !== msg.botId) return bot
        return {
          ...bot,
          ...(msg.status !== undefined ? { status: msg.status as Bot['status'] } : {}),
          ...(msg.filledSize !== undefined ? { filledSize: msg.filledSize } : {}),
          ...(msg.currentSpread !== undefined ? { currentSpread: msg.currentSpread } : {}),
        }
      }))
    }
  }, [])

  const { connected, reconnectCount } = useWebSocket(handleWsMessage)

  useEffect(() => {
    api.listBots()
      .then(setBots)
      .catch(() => setBots([]))
      .finally(() => setLoading(false))
  }, [])

  function handleCreate(data: any) {
    api.createBot(data)
      .then(bot => {
        setBots(prev => [...prev, bot])
        setShowCreateModal(false)
      })
      .catch((e: any) => addToast(e?.message || 'Failed to create bot', 'trading'))
  }

  function handleStart(id: number) {
    setStartBotId(id)
    setStartPassword('')
  }

  function confirmStart() {
    if (startBotId === null || !startPassword) return
    setStarting(true)
    api.startBot(startBotId, startPassword)
      .then(updated => {
        setBots(prev => prev.map(b => b.id === startBotId ? { ...b, ...updated } : b))
        setStartBotId(null)
        setStartPassword('')
      })
      .catch((e: any) => addToast(e?.message || 'Failed to start bot', 'trading'))
      .finally(() => setStarting(false))
  }

  function handleStop(id: number) {
    if (!confirm(t('trading.stopConfirm'))) return
    api.stopBot(id)
      .then(updated => setBots(prev => prev.map(b => b.id === id ? { ...b, ...updated } : b)))
      .catch((e: any) => addToast(e?.message || 'Failed to stop bot', 'trading'))
  }

  function handleDelete(id: number) {
    if (!confirm(t('trading.deleteConfirm'))) return
    api.deleteBot(id)
      .then(() => setBots(prev => prev.filter(b => b.id !== id)))
      .catch((e: any) => addToast(e?.message || 'Failed to delete bot', 'trading'))
  }

  function handleExpand(id: number) {
    setExpandedBotId(prev => (prev === id ? null : id))
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">

      {/* ── Header ─────────────────────────────────────────── */}
      <header className="h-12 flex-shrink-0 border-b border-neutral-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
          <div className="flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${connected ? 'bg-green-500' : 'bg-amber-400 animate-pulse'}`} />
            <span className={`text-xs hidden sm:inline ${connected ? 'text-green-600' : 'text-amber-500'}`}>
              {connected ? t('dashboard.live') : t('dashboard.reconnecting', { count: reconnectCount })}
            </span>
          </div>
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

      {/* ── Body ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-3 sm:p-6">

          {/* Page title + action */}
          <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-2">
            <h1 className="text-lg sm:text-xl font-semibold text-white">{t('trading.title')}</h1>
            <button
              onClick={() => setShowCreateModal(true)}
              className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors flex-shrink-0"
            >
              {t('trading.createBot')}
            </button>
          </div>

          {/* Column headers (hidden on mobile where cards are shown) */}
          {bots.length > 0 && (
            <div className="hidden sm:flex px-4 pb-2 items-center gap-4 text-[11px] text-neutral-600 uppercase tracking-wide">
              <span className="w-6">ID</span>
              <span className="w-10">Coin</span>
              <span className="w-48">Exchanges</span>
              <span className="w-10">Mode</span>
              <span className="w-20">Status</span>
              <span className="w-8">Lev</span>
              <span className="w-32">Progress</span>
              <span className="w-16 text-right">Spread</span>
              <span className="w-14 text-right">Time</span>
              <span className="ml-auto">Actions</span>
            </div>
          )}

          {/* Bot list / empty state */}
          {loading ? (
            <div className="flex items-center justify-center py-24">
              <span className="w-5 h-5 rounded-full border-2 border-neutral-600 border-t-blue-400 animate-spin" />
            </div>
          ) : bots.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24">
              <p className="text-neutral-500 mb-4">{t('trading.noBots')}</p>
              <button
                onClick={() => setShowCreateModal(true)}
                className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
              >
                {t('trading.createBot')}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {bots.map(bot => (
                <BotCard
                  key={bot.id}
                  bot={bot}
                  expanded={expandedBotId === bot.id}
                  onStart={handleStart}
                  onStop={handleStop}
                  onDelete={handleDelete}
                  onExpand={handleExpand}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Create Modal ──────────────────────────────────── */}
      {showCreateModal && (
        <CreateBotModal
          onClose={() => setShowCreateModal(false)}
          onCreate={handleCreate}
        />
      )}

      {/* ── Start Password Modal ────────────────────────── */}
      {startBotId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="bg-dark-800 border border-neutral-700 rounded-xl p-6 w-full max-w-sm mx-4">
            <h3 className="text-white text-base font-semibold mb-1">{t('trading.startBot')}</h3>
            <p className="text-neutral-400 text-xs mb-4">{t('trading.startPasswordHint')}</p>
            <input
              type="password"
              autoFocus
              value={startPassword}
              onChange={e => setStartPassword(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') confirmStart() }}
              placeholder={t('trading.passwordPlaceholder')}
              className="w-full px-3 py-2 rounded bg-dark-900 border border-neutral-700 text-white text-sm placeholder-neutral-500 focus:outline-none focus:border-blue-500 mb-4"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => { setStartBotId(null); setStartPassword('') }}
                className="px-3 py-1.5 rounded text-sm text-neutral-400 border border-neutral-700 hover:border-neutral-500 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={confirmStart}
                disabled={!startPassword || starting}
                className="px-3 py-1.5 rounded text-sm text-white bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {starting ? t('trading.starting') : t('trading.start')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
