import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import CreateBotModal from '../components/CreateBotModal'
import BotCard from '../components/BotCard'
import KreackerLogo from '../components/KreackerLogo'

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

const MOCK_BOTS: Bot[] = [
  {
    id: 1,
    coin: 'BTC',
    exchangeA: 'binance',
    actionA: 'long',
    exchangeB: 'bybit',
    actionB: 'short',
    mode: 'open',
    status: 'running',
    leverage: 5,
    chunkSize: 100,
    totalSize: 1000,
    filledSize: 300,
    entrySpread: 0.025,
    currentSpread: 0.031,
    created_at: new Date(Date.now() - 3600000).toISOString(),
    duration: '1h 0m',
  },
  {
    id: 2,
    coin: 'ETH',
    exchangeA: 'okx',
    actionA: 'short',
    exchangeB: 'gate',
    actionB: 'long',
    mode: 'close',
    status: 'stopped',
    leverage: 3,
    chunkSize: 50,
    totalSize: 500,
    filledSize: 500,
    entrySpread: 0.018,
    created_at: new Date(Date.now() - 86400000).toISOString(),
  },
]

export default function Trading() {
  const navigate = useNavigate()
  const username = getUsername()
  const { addToast } = useToast()

  const [bots, setBots] = useState<Bot[]>(MOCK_BOTS)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [expandedBotId, setExpandedBotId] = useState<number | null>(null)

  function handleCreate(data: any) {
    console.log('Create bot:', data)
    // TODO: wire to real API — POST /api/bots
    addToast('Create not wired yet — backend pending', 'trading')
    setShowCreateModal(false)
  }

  function handleStart(id: number) {
    console.log('Start bot:', id)
    // TODO: wire to real API — POST /api/bots/:id/start
    addToast('Start not wired yet — backend pending', 'trading')
  }

  function handleStop(id: number) {
    if (!confirm('Stop this bot? Active orders will be cancelled.')) return
    console.log('Stop bot:', id)
    // TODO: wire to real API — POST /api/bots/:id/stop
    addToast('Stop not wired yet — backend pending', 'trading')
  }

  function handleDelete(id: number) {
    if (!confirm('Delete this bot? This cannot be undone.')) return
    console.log('Delete bot:', id)
    // TODO: wire to real API — DELETE /api/bots/:id
    addToast('Delete not wired yet — backend pending', 'trading')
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
        </div>

        <div />

        <div className="flex items-center gap-3 min-w-0">
          <span className="text-neutral-600 text-xs truncate hidden sm:inline max-w-[120px]">{username}</span>
          <button
            onClick={handleLogout}
            className="text-xs text-neutral-500 hover:text-white transition-colors px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 flex-shrink-0"
          >
            Logout
          </button>
        </div>
      </header>

      {/* ── Body ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-3 sm:p-6">

          {/* Page title + action */}
          <div className="flex items-center justify-between mb-4 sm:mb-6 flex-wrap gap-2">
            <h1 className="text-lg sm:text-xl font-semibold text-white">Trading</h1>
            <button
              onClick={() => setShowCreateModal(true)}
              className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors flex-shrink-0"
            >
              Create Bot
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
          {bots.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24">
              <p className="text-neutral-500 mb-4">No bots created yet</p>
              <button
                onClick={() => setShowCreateModal(true)}
                className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
              >
                Create Bot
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
    </div>
  )
}
