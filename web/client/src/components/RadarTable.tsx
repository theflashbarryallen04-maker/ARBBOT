import { useEffect, useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, ExchangeDot } from './ui'
import type { RadarPair } from '../pages/Radar'
import { api } from '../lib/api'
import { formatCountdown, formatRate, spreadColorClass, trendBadgeClasses, getApr } from './radar-helpers'

interface Props {
  pairs: RadarPair[]
  onSelect: (pair: RadarPair) => void
}

function TrendBadge({ trend, label }: { trend?: 'up' | 'down' | 'flat'; label: string }) {
  const { outer, icon } = trendBadgeClasses(trend)
  return <span className={outer}><span>{icon}</span> {label}</span>
}

const TH = 'sticky top-0 z-[5] bg-dark-700 px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-wider text-white/30 whitespace-nowrap border-b border-border-subtle'

export default function RadarTable({ pairs, onSelect }: Props) {
  const [, setTick] = useState(0)
  const [addedToWl, setAddedToWl] = useState<Set<string>>(new Set())
  const { t } = useTranslation()

  useEffect(() => {
    const id = setInterval(() => setTick(v => v + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const handleWatchlist = useCallback(async (pair: RadarPair) => {
    const key = `${pair.coin}-${pair.exchangeA}-${pair.exchangeB}`
    try {
      await api.addToWatchlist({ coin: pair.coin, exchangeA: pair.exchangeA, exchangeB: pair.exchangeB })
      setAddedToWl(prev => new Set(prev).add(key))
    } catch { /* retry on next click */ }
  }, [])

  if (pairs.length === 0) return null

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-700 overflow-hidden relative">
      <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-border-medium to-transparent z-[6]" />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-[13px]">
          <thead>
            <tr>
              <th className={TH}>#</th>
              <th className={TH}>{t('radar.coin')}</th>
              <th className={TH}>Exchange Pair</th>
              <th className={TH}>{t('radar.spread')}</th>
              <th className={TH}>F Spread APR</th>
              <th className={TH}>{t('radar.fundingA')}</th>
              <th className={TH}>{t('radar.fundingB')}</th>
              <th className={TH}>{t('radar.interval')}</th>
              <th className={TH}>{t('radar.nextFunding')}</th>
              <th className={TH}>{t('radar.trend')}</th>
              <th className={TH}></th>
            </tr>
          </thead>
          <tbody>
            {pairs.map((p, i) => {
              const sPct = p.spread * 100
              const apr = getApr(p.spread, p.spreadApr, p.intervalA, p.intervalB)
              const top = i === 0 && sPct >= 0.1
              const wlKey = `${p.coin}-${p.exchangeA}-${p.exchangeB}`
              const inWl = addedToWl.has(wlKey)
              const soon = (p.nextFundingA - Math.floor(Date.now() / 1000)) < 3600

              return (
                <tr key={`${wlKey}-${i}`} className={`border-b border-border-subtle transition-colors hover:bg-dark-600 ${top ? 'bg-gold/[0.03] hover:bg-gold/[0.06]' : ''}`}>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-white/20">{i + 1}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border-medium bg-gradient-to-b from-dark-600 to-dark-700 font-mono text-[9px] font-bold text-gold">{p.coin.slice(0, 3)}</div>
                      <span className="text-[13px] font-semibold text-white">{p.coin}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="exchange" exchange={p.exchangeA} className="text-[10px]"><ExchangeDot exchange={p.exchangeA} showLabel={false} />{p.exchangeA}</Badge>
                      <span className="text-white/20 text-[11px]">&#8594;</span>
                      <Badge variant="exchange" exchange={p.exchangeB} className="text-[10px]"><ExchangeDot exchange={p.exchangeB} showLabel={false} />{p.exchangeB}</Badge>
                    </div>
                  </td>
                  <td className={`px-3 py-2.5 font-mono text-[13px] tabular-nums ${spreadColorClass(sPct)}`}>{sPct.toFixed(4)}%</td>
                  <td className={`px-3 py-2.5 font-mono text-base font-bold tabular-nums ${apr >= 100 ? 'text-accent-green' : apr >= 30 ? 'text-[#e5c054]' : 'text-white/50'}`}>{apr.toFixed(1)}%</td>
                  <td className={`px-3 py-2.5 font-mono text-xs tabular-nums ${p.fundingA >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>{formatRate(p.fundingA)}</td>
                  <td className={`px-3 py-2.5 font-mono text-xs tabular-nums ${p.fundingB >= 0 ? 'text-accent-green' : 'text-accent-red'}`}>{formatRate(p.fundingB)}</td>
                  <td className="px-3 py-2.5"><Badge variant="default" className="font-mono text-[10px]">{p.intervalA}h / {p.intervalB}h</Badge></td>
                  <td className={`px-3 py-2.5 font-mono text-xs tabular-nums ${soon ? 'text-gold' : 'text-white/50'}`}>{formatCountdown(p.nextFundingA)}</td>
                  <td className="px-3 py-2.5"><div className="flex items-center gap-1.5"><TrendBadge trend={p.trendD} label="D" /><TrendBadge trend={p.trendW} label="W" /></div></td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => onSelect(p)} className="rounded-md border border-gold bg-gold-dim px-3 py-1 text-[11px] font-semibold text-gold transition-all hover:bg-gold hover:text-dark-900 hover:shadow-md hover:shadow-gold/20">Trade</button>
                      <button onClick={() => handleWatchlist(p)} title={t('radar.addToWatchlist')} className={`rounded-md border px-1.5 py-1 text-xs transition-colors ${inWl ? 'border-gold/50 text-gold' : 'border-border-subtle text-white/30 hover:border-border-medium hover:text-gold'}`}>{inWl ? '\u2605' : '\u2606'}</button>
                    </div>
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
