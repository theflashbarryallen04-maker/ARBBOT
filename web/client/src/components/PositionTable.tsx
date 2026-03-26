import { useTranslation } from 'react-i18next'
import { ExchangeDot, Badge } from './ui'

interface Position {
  exchange: string
  coin: string
  side: 'long' | 'short'
  size: number
  entryPrice: number
  markPrice: number
  unrealizedPnl: number
  leverage?: number
}

interface Props {
  data?: Position[]
  onRefresh?: () => void
  loading?: boolean
}

function fmtPrice(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

function fmtPnl(v: number): { text: string; arrow: string; cls: string } {
  const abs = Math.abs(v).toFixed(2)
  if (v >= 0) return { text: `+$${abs}`, arrow: '\u2191', cls: 'text-accent-green' }
  return { text: `-$${abs}`, arrow: '\u2193', cls: 'text-accent-red' }
}

export default function PositionTable({ data = [], onRefresh, loading }: Props) {
  const { t } = useTranslation()

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-white/30 text-sm">{t('monitoring.noPositions')}</p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-800 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle">
        <span className="text-[13px] font-semibold text-white/90">{t('monitoring.positions')}</span>
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border-subtle text-white/50 text-[11px] font-medium hover:border-border-medium hover:text-white/70 hover:bg-dark-700 transition-all disabled:opacity-40"
          >
            {t('monitoring.refresh')}
          </button>
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-white/30 bg-black/15">
              <th className="text-left py-2.5 px-4">{t('monitoring.exchange')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.symbol')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.side')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.size')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.entryPrice')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.markPrice')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.unrealizedPnl')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.leverage')}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((p, i) => {
              const pnl = fmtPnl(p.unrealizedPnl)
              return (
                <tr key={i} className="border-b border-border-subtle hover:bg-dark-700/50 transition-colors">
                  <td className="py-2.5 px-4"><ExchangeDot exchange={p.exchange} /></td>
                  <td className="py-2.5 px-4 font-mono text-xs text-white font-medium">{p.coin}</td>
                  <td className="py-2.5 px-4">
                    <Badge variant={p.side === 'long' ? 'success' : 'danger'}>
                      {p.side.toUpperCase()}
                    </Badge>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">
                    {p.size.toLocaleString('en-US')}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">{fmtPrice(p.entryPrice)}</td>
                  <td className="py-2.5 px-4 text-right font-mono text-xs text-white font-medium">{fmtPrice(p.markPrice)}</td>
                  <td className={`py-2.5 px-4 text-right font-mono text-xs font-semibold ${pnl.cls}`}>
                    {pnl.arrow} {pnl.text}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-xs text-white/50">
                    {p.leverage ? `${p.leverage}x` : '-'}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
