import { useTranslation } from 'react-i18next'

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

export default function WatchlistCard({ item, onRemove, onSelect }: Props) {
  const { t } = useTranslation()
  const spreadPct = item.spread != null ? (item.spread * 100).toFixed(4) : '—'
  const spreadColor = (item.spread ?? 0) >= 0 ? 'text-green-400' : 'text-red-400'

  return (
    <div className="bg-[#141414] border border-neutral-800 rounded-lg p-4 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-white">{item.coin}</span>
        <button
          onClick={() => onRemove(item.id)}
          className="text-xs text-neutral-500 hover:text-red-400 transition-colors"
        >
          {t('common.close')}
        </button>
      </div>

      <div className="flex items-center gap-4 text-xs">
        <div>
          <span className="text-neutral-500">{item.exchangeA}</span>
          <span className="text-neutral-700 mx-1">↔</span>
          <span className="text-neutral-500">{item.exchangeB}</span>
        </div>
        <span className={`tabular-nums ${spreadColor}`}>{spreadPct}%</span>
      </div>

      {item.fundingA != null && item.fundingB != null && (
        <div className="flex gap-4 text-xs">
          <span className="text-neutral-500">F/A: <span className="text-neutral-300">{(item.fundingA * 100).toFixed(4)}%</span></span>
          <span className="text-neutral-500">F/B: <span className="text-neutral-300">{(item.fundingB * 100).toFixed(4)}%</span></span>
        </div>
      )}

      <button
        onClick={() => onSelect(item)}
        className="w-full text-xs text-blue-400 hover:text-blue-300 transition-colors py-1.5 rounded border border-neutral-800 hover:border-neutral-600"
      >
        {t('radar.selectPair')}
      </button>
    </div>
  )
}
