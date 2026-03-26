import { useEffect, useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { RadarPair } from '../pages/Radar'
import { api } from '../lib/api'

interface Props {
  pairs: RadarPair[]
  onSelect: (pair: RadarPair) => void
}

function formatCountdown(nextTime: number): string {
  const secs = nextTime - Math.floor(Date.now() / 1000)
  if (secs <= 0 && secs > -60) return 'soon'
  if (secs <= -60) return 'updating...'
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

function formatRate(rate: number): string {
  return `${(rate * 100).toFixed(4)}%`
}

function trendIcon(trend?: 'up' | 'down' | 'flat'): string {
  if (trend === 'up') return '↑'
  if (trend === 'down') return '↓'
  return '—'
}

function trendColor(trend?: 'up' | 'down' | 'flat'): string {
  if (trend === 'up') return 'text-green-400'
  if (trend === 'down') return 'text-red-400'
  return 'text-neutral-600'
}

const COL_KEYS = [
  'radar.coin', 'radar.exchangeA', 'radar.exchangeB', 'radar.spread',
  'radar.apr', 'radar.trend', 'radar.fundingA', 'radar.fundingB',
  'radar.interval', 'radar.nextFunding', 'radar.action',
]

export default function RadarTable({ pairs, onSelect }: Props) {
  const [, setTick] = useState(0)
  const [addedToWl, setAddedToWl] = useState<Set<string>>(new Set())
  const { t } = useTranslation()

  useEffect(() => {
    const id = setInterval(() => setTick(v => v + 1), 1000)
    return () => clearInterval(id)
  }, [])

  const handleAddToWatchlist = useCallback(async (pair: RadarPair) => {
    const key = `${pair.coin}-${pair.exchangeA}-${pair.exchangeB}`
    try {
      await api.addToWatchlist({ coin: pair.coin, exchangeA: pair.exchangeA, exchangeB: pair.exchangeB })
      setAddedToWl(prev => new Set(prev).add(key))
    } catch {
      // request failed — button stays unchanged so user can retry
    }
  }, [])

  if (pairs.length === 0) return null

  return (
    <div className="bg-[#141414] border border-neutral-800 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-left">
          <thead>
            <tr className="border-b border-neutral-800">
              {COL_KEYS.map(key => (
                <th key={key} className="px-3 py-2 text-xs font-medium text-neutral-500 whitespace-nowrap">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pairs.map((pair, i) => {
              const spreadPct = pair.spread * 100
              const spreadColor = spreadPct >= 0 ? 'text-green-400' : 'text-red-400'
              const fundingAColor = pair.fundingA >= 0 ? 'text-green-400' : 'text-red-400'
              const fundingBColor = pair.fundingB >= 0 ? 'text-green-400' : 'text-red-400'
              const avgInterval = (pair.intervalA + pair.intervalB) / 2
              const apr = pair.spreadApr != null
                ? pair.spreadApr * 100
                : (avgInterval > 0 ? pair.spread * (24 / avgInterval) * 365 * 100 : 0)

              return (
                <tr
                  key={`${pair.coin}-${pair.exchangeA}-${pair.exchangeB}-${i}`}
                  className="border-b border-neutral-800/50 hover:bg-neutral-800/30 transition-colors"
                >
                  <td className="px-3 py-2 text-sm font-medium text-neutral-200">{pair.coin}</td>
                  <td className="px-3 py-2 text-xs text-neutral-400">{pair.exchangeA}</td>
                  <td className="px-3 py-2 text-xs text-neutral-400">{pair.exchangeB}</td>
                  <td className={`px-3 py-2 text-xs tabular-nums ${spreadColor}`}>
                    {spreadPct.toFixed(4)}%
                  </td>
                  <td className={`px-3 py-2 text-xs tabular-nums ${apr >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {apr.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap">
                    <span className={trendColor(pair.trendD)} title="Daily">{trendIcon(pair.trendD)}</span>
                    <span className="text-neutral-700 mx-0.5">/</span>
                    <span className={trendColor(pair.trendW)} title="Weekly">{trendIcon(pair.trendW)}</span>
                  </td>
                  <td className={`px-3 py-2 text-xs tabular-nums ${fundingAColor}`}>
                    {formatRate(pair.fundingA)}
                  </td>
                  <td className={`px-3 py-2 text-xs tabular-nums ${fundingBColor}`}>
                    {formatRate(pair.fundingB)}
                  </td>
                  <td className="px-3 py-2 text-xs text-neutral-500">
                    {pair.intervalA}h / {pair.intervalB}h
                  </td>
                  <td className="px-3 py-2 text-xs text-neutral-300 tabular-nums whitespace-nowrap">
                    <span className="text-neutral-500">{pair.exchangeA}:</span> {formatCountdown(pair.nextFundingA)}
                    <span className="text-neutral-700 mx-1">|</span>
                    <span className="text-neutral-500">{pair.exchangeB}:</span> {formatCountdown(pair.nextFundingB)}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => onSelect(pair)}
                        className="text-xs text-blue-400 hover:text-blue-300 transition-colors px-2 py-0.5 rounded border border-neutral-800 hover:border-neutral-600"
                      >
                        {t('radar.selectPair')}
                      </button>
                      <button
                        onClick={() => handleAddToWatchlist(pair)}
                        title={t('radar.addToWatchlist')}
                        className={`text-xs px-1.5 py-0.5 rounded border transition-colors ${
                          addedToWl.has(`${pair.coin}-${pair.exchangeA}-${pair.exchangeB}`)
                            ? 'text-yellow-400 border-yellow-700'
                            : 'text-neutral-500 border-neutral-800 hover:text-yellow-400 hover:border-neutral-600'
                        }`}
                      >
                        {addedToWl.has(`${pair.coin}-${pair.exchangeA}-${pair.exchangeB}`) ? '\u2605' : '\u2606'}
                      </button>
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
