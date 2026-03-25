import { useEffect, useState } from 'react'
import type { RadarPair } from '../pages/Radar'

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

const COLUMNS = ['Coin', 'Exchange A', 'Exchange B', 'Spread %', 'Funding A', 'Funding B', 'Interval', 'Next Funding', 'Action']

export default function RadarTable({ pairs, onSelect }: Props) {
  const [, setTick] = useState(0)

  // Tick every second to keep countdowns live
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 1000)
    return () => clearInterval(id)
  }, [])

  if (pairs.length === 0) return null

  return (
    <div className="bg-[#141414] border border-neutral-800 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-left">
          <thead>
            <tr className="border-b border-neutral-800">
              {COLUMNS.map(col => (
                <th key={col} className="px-3 py-2 text-xs font-medium text-neutral-500 whitespace-nowrap">
                  {col}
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
                  <td className="px-3 py-2">
                    <button
                      onClick={() => onSelect(pair)}
                      className="text-xs text-blue-400 hover:text-blue-300 transition-colors px-2 py-0.5 rounded border border-neutral-800 hover:border-neutral-600"
                    >
                      Select
                    </button>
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
