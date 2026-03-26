import { useTranslation } from 'react-i18next'

interface Position {
  exchange: string
  coin: string
  side: 'long' | 'short'
  size: number
  entryPrice: number
  markPrice: number
  unrealizedPnl: number
}

interface Props {
  data?: Position[]
}

function fmtPrice(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtPnl(v: number): string {
  const sign = v >= 0 ? '+' : ''
  return sign + '$' + v.toFixed(2)
}

export default function PositionTable({ data = [] }: Props) {
  const { t } = useTranslation()

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-neutral-500 text-sm">{t('monitoring.noPositions')}</p>
      </div>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[640px]">
        <thead className="sticky top-0 bg-[#141414]">
          <tr className="text-neutral-500 text-xs border-b border-neutral-800">
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.exchange')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.coin')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.side')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.size')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.entryPrice')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.markPrice')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.unrealizedPnl')}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((p, i) => (
            <tr key={i} className="border-b border-neutral-800/50 hover:bg-neutral-800/30 transition-colors">
              <td className="py-2 px-3 text-neutral-300">{p.exchange}</td>
              <td className="py-2 px-3 text-white font-medium">{p.coin}</td>
              <td className={`py-2 px-3 font-medium ${p.side === 'long' ? 'text-green-400' : 'text-red-400'}`}>
                {p.side.toUpperCase()}
              </td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{p.size}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{fmtPrice(p.entryPrice)}</td>
              <td className="py-2 px-3 text-right text-white tabular-nums">{fmtPrice(p.markPrice)}</td>
              <td className={`py-2 px-3 text-right font-medium tabular-nums ${p.unrealizedPnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {fmtPnl(p.unrealizedPnl)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
