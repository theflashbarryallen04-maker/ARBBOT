import { useTranslation } from 'react-i18next'
import { Card } from './ui'
import type { RadarPair } from '../pages/Radar'
import { getApr } from './radar-helpers'

interface Props {
  pairs: RadarPair[]
  loading: boolean
}

interface StatItem {
  labelKey: string
  value: string
  sub: string
  colorClass: string
}

function computeStats(pairs: RadarPair[]): StatItem[] {
  const profitable = pairs.filter(p => p.spread * 100 >= 0.05)
  const bestSpreadPair = pairs.length > 0
    ? pairs.reduce((a, b) => (a.spread > b.spread ? a : b))
    : null
  const bestAprPair = pairs.length > 0
    ? pairs.reduce((a, b) => {
        const aprA = getApr(a.spread, a.spreadApr, a.intervalA, a.intervalB)
        const aprB = getApr(b.spread, b.spreadApr, b.intervalA, b.intervalB)
        return aprA > aprB ? a : b
      })
    : null

  const bestSpread = bestSpreadPair ? (bestSpreadPair.spread * 100).toFixed(3) + '%' : '\u2014'
  const bestAprVal = bestAprPair ? getApr(bestAprPair.spread, bestAprPair.spreadApr, bestAprPair.intervalA, bestAprPair.intervalB) : 0
  const bestApr = bestAprPair ? bestAprVal.toFixed(1) + '%' : '\u2014'

  return [
    {
      labelKey: 'radar.statTotalPairs',
      value: pairs.length.toLocaleString(),
      sub: '',
      colorClass: 'text-white',
    },
    {
      labelKey: 'radar.statProfitable',
      value: String(profitable.length),
      sub: 'spread > 0.05%',
      colorClass: 'text-accent-green',
    },
    {
      labelKey: 'radar.statBestSpread',
      value: bestSpread,
      sub: bestSpreadPair
        ? `${bestSpreadPair.coin} \u00b7 ${bestSpreadPair.exchangeA} \u2192 ${bestSpreadPair.exchangeB}`
        : '',
      colorClass: 'text-accent-green',
    },
    {
      labelKey: 'radar.statBestApr',
      value: bestApr,
      sub: bestAprPair
        ? `${bestAprPair.coin} \u00b7 ${bestAprPair.intervalA}h`
        : '',
      colorClass: 'text-gold',
    },
  ]
}

export default function RadarStats({ pairs, loading }: Props) {
  const { t } = useTranslation()
  const stats = computeStats(pairs)

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
      {stats.map(stat => (
        <Card key={stat.labelKey} className="px-4 py-3">
          <div className="text-[11px] font-medium text-white/30 mb-1">
            {t(stat.labelKey)}
          </div>
          <div className={`font-mono text-xl font-semibold ${stat.colorClass}`}>
            {loading && pairs.length === 0 ? '—' : stat.value}
          </div>
          {stat.sub && (
            <div className="text-[11px] font-mono text-white/25 mt-0.5 truncate">
              {stat.sub}
            </div>
          )}
        </Card>
      ))}
    </div>
  )
}
