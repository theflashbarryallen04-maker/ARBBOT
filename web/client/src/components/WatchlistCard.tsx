import { useTranslation } from 'react-i18next'
import { Card } from './ui/Card'
import { ExchangeDot } from './ui/ExchangeDot'
import { Button } from './ui/Button'

export interface WatchlistItem {
  id: number
  coin: string
  exchangeA: string
  exchangeB: string
  spread?: number
  fundingA?: number
  fundingB?: number
  created_at: string
}

interface Props {
  item: WatchlistItem
  onRemove: (id: number) => void
  onSelect: (item: WatchlistItem) => void
}

/** Determine spread color class based on value. */
function spreadColorClass(spread: number | undefined): string {
  if (spread == null) return 'text-white/50'
  if (spread > 0) return 'text-accent-green'
  if (spread < 0) return 'text-accent-red'
  return 'text-white/50'
}

/** Approximate annualized return: spread * 3 periods/day * 365 days * 100. */
function calcApr(spread: number | undefined): string {
  if (spread == null) return '--'
  const apr = Math.abs(spread) * 3 * 365 * 100
  return `${apr.toFixed(1)}%`
}

export default function WatchlistCard({ item, onRemove, onSelect }: Props) {
  const { t } = useTranslation()
  const spreadPct = item.spread != null ? `${(item.spread * 100).toFixed(4)}%` : '--'
  const colorClass = spreadColorClass(item.spread)

  return (
    <Card className="flex flex-col gap-3 p-4">
      {/* Top row: coin + remove */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/5 text-[10px] font-bold text-white/80 font-mono">
            {item.coin.slice(0, 4)}
          </div>
          <div>
            <div className="text-sm font-semibold text-white">{item.coin}</div>
            <div className="flex items-center gap-1.5 text-xs text-white/40">
              <ExchangeDot exchange={item.exchangeA} showLabel />
              <span className="text-white/20">&rarr;</span>
              <ExchangeDot exchange={item.exchangeB} showLabel />
            </div>
          </div>
        </div>
        <button
          onClick={() => onRemove(item.id)}
          className="flex h-6 w-6 items-center justify-center rounded text-white/30 transition-colors hover:bg-accent-red/10 hover:text-accent-red"
          title="Remove"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
          </svg>
        </button>
      </div>

      {/* Mini chart placeholder */}
      <div className="h-12 w-full rounded bg-white/[0.02] flex items-center justify-center">
        <span className="text-[10px] text-white/15 font-mono">chart</span>
      </div>

      {/* Stats */}
      <div className="space-y-1.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-white/40">{t('watchlist.spread', 'Spread')}</span>
          <span className={`font-mono font-medium ${colorClass}`}>{spreadPct}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-white/40">{t('watchlist.apr', 'APR')}</span>
          <span className="font-mono font-medium text-white/70">{calcApr(item.spread)}</span>
        </div>
      </div>

      {/* Action */}
      <Button variant="secondary" size="sm" className="w-full" onClick={() => onSelect(item)}>
        {t('radar.selectPair', 'Trade')}
      </Button>
    </Card>
  )
}
