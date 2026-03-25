import BotLogs from './BotLogs'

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

interface Props {
  bot: Bot
  expanded: boolean
  onStart: (id: number) => void
  onStop: (id: number) => void
  onDelete: (id: number) => void
  onExpand: (id: number) => void
}

const STATUS_BADGE: Record<Bot['status'], string> = {
  running: 'bg-green-500/15 text-green-400 border-green-500/30',
  stopped: 'bg-neutral-700/50 text-neutral-400 border-neutral-600',
  paused: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
  error: 'bg-red-500/15 text-red-400 border-red-500/30',
}

export default function BotCard({ bot, expanded, onStart, onStop, onDelete, onExpand }: Props) {
  const pct = bot.totalSize > 0 ? Math.round((bot.filledSize / bot.totalSize) * 100) : 0

  return (
    <div className="bg-dark-800 border border-neutral-800 rounded-xl overflow-hidden">
      {/* Desktop row layout (hidden on mobile) */}
      <div
        className="hidden sm:flex px-4 py-3 items-center gap-4 cursor-pointer hover:bg-dark-700/40 transition-colors"
        onClick={() => onExpand(bot.id)}
      >
        {/* ID */}
        <span className="text-neutral-500 text-xs font-mono w-6 flex-shrink-0">#{bot.id}</span>

        {/* Coin */}
        <span className="text-white font-medium text-sm w-10 flex-shrink-0">{bot.coin}</span>

        {/* Exchanges */}
        <div className="flex items-center gap-1 text-xs min-w-0 w-48 flex-shrink-0">
          <span className="capitalize text-neutral-300">{bot.exchangeA}</span>
          <span className="text-neutral-600">({bot.actionA})</span>
          <span className="text-neutral-600 mx-0.5">&rarr;</span>
          <span className="capitalize text-neutral-300">{bot.exchangeB}</span>
          <span className="text-neutral-600">({bot.actionB})</span>
        </div>

        {/* Mode */}
        <span className="text-xs text-neutral-400 uppercase w-10 flex-shrink-0">{bot.mode}</span>

        {/* Status */}
        <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium capitalize flex-shrink-0 ${STATUS_BADGE[bot.status]}`}>
          {bot.status}
        </span>

        {/* Leverage */}
        <span className="text-xs text-neutral-400 w-8 flex-shrink-0">{bot.leverage}x</span>

        {/* Progress */}
        <div className="flex items-center gap-2 w-32 flex-shrink-0">
          <div className="flex-1 h-1.5 bg-neutral-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-500 rounded-full transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-[11px] text-neutral-500 font-mono">
            {bot.filledSize}/{bot.totalSize}
          </span>
        </div>

        {/* Spread */}
        <span className="text-xs text-neutral-400 w-16 flex-shrink-0 text-right font-mono">
          {bot.currentSpread != null ? `${(bot.currentSpread * 100).toFixed(3)}%` : '—'}
        </span>

        {/* Duration */}
        <span className="text-xs text-neutral-500 w-14 flex-shrink-0 text-right">
          {bot.duration ?? '—'}
        </span>

        {/* Actions */}
        <div className="flex items-center gap-1.5 ml-auto flex-shrink-0" onClick={e => e.stopPropagation()}>
          {(bot.status === 'stopped' || bot.status === 'error') && (
            <button
              onClick={() => onStart(bot.id)}
              className="px-2 py-1 rounded text-[11px] text-green-400 border border-green-500/30 hover:border-green-500 hover:bg-green-500/10 transition-colors"
            >
              Start
            </button>
          )}
          {(bot.status === 'running' || bot.status === 'paused') && (
            <button
              onClick={() => onStop(bot.id)}
              className="px-2 py-1 rounded text-[11px] text-yellow-400 border border-yellow-500/30 hover:border-yellow-500 hover:bg-yellow-500/10 transition-colors"
            >
              Stop
            </button>
          )}
          <button
            onClick={() => onDelete(bot.id)}
            className="px-2 py-1 rounded text-[11px] text-red-400 border border-red-500/30 hover:border-red-500 hover:bg-red-500/10 transition-colors"
          >
            Delete
          </button>
        </div>
      </div>

      {/* Mobile card layout (hidden on desktop) */}
      <div
        className="sm:hidden px-4 py-3 cursor-pointer hover:bg-dark-700/40 transition-colors"
        onClick={() => onExpand(bot.id)}
      >
        {/* Top: ID, Coin, Status */}
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <span className="text-neutral-500 text-xs font-mono">#{bot.id}</span>
            <span className="text-white font-medium text-sm">{bot.coin}</span>
            <span className="text-xs text-neutral-400 uppercase">{bot.mode}</span>
          </div>
          <span className={`text-[11px] px-2 py-0.5 rounded-full border font-medium capitalize ${STATUS_BADGE[bot.status]}`}>
            {bot.status}
          </span>
        </div>

        {/* Exchanges */}
        <div className="flex items-center gap-1 text-xs mb-3">
          <span className="capitalize text-neutral-300">{bot.exchangeA}</span>
          <span className="text-neutral-600">({bot.actionA})</span>
          <span className="text-neutral-600 mx-0.5">&rarr;</span>
          <span className="capitalize text-neutral-300">{bot.exchangeB}</span>
          <span className="text-neutral-600">({bot.actionB})</span>
        </div>

        {/* Info grid */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs mb-3">
          <div className="flex justify-between">
            <span className="text-neutral-500">Leverage</span>
            <span className="text-neutral-300">{bot.leverage}x</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Spread</span>
            <span className="text-neutral-300 font-mono">
              {bot.currentSpread != null ? `${(bot.currentSpread * 100).toFixed(3)}%` : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Progress</span>
            <span className="text-neutral-300 font-mono">{bot.filledSize}/{bot.totalSize}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-neutral-500">Duration</span>
            <span className="text-neutral-300">{bot.duration ?? '—'}</span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="h-1.5 bg-neutral-800 rounded-full overflow-hidden mb-3">
          <div
            className="h-full bg-blue-500 rounded-full transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1.5 flex-wrap" onClick={e => e.stopPropagation()}>
          {(bot.status === 'stopped' || bot.status === 'error') && (
            <button
              onClick={() => onStart(bot.id)}
              className="px-2 py-1 rounded text-[11px] text-green-400 border border-green-500/30 hover:border-green-500 hover:bg-green-500/10 transition-colors"
            >
              Start
            </button>
          )}
          {(bot.status === 'running' || bot.status === 'paused') && (
            <button
              onClick={() => onStop(bot.id)}
              className="px-2 py-1 rounded text-[11px] text-yellow-400 border border-yellow-500/30 hover:border-yellow-500 hover:bg-yellow-500/10 transition-colors"
            >
              Stop
            </button>
          )}
          <button
            onClick={() => onDelete(bot.id)}
            className="px-2 py-1 rounded text-[11px] text-red-400 border border-red-500/30 hover:border-red-500 hover:bg-red-500/10 transition-colors"
          >
            Delete
          </button>
        </div>
      </div>

      {/* Expanded logs */}
      {expanded && (
        <div className="border-t border-neutral-800 bg-dark-900/50">
          <BotLogs botId={bot.id} />
        </div>
      )}
    </div>
  )
}
