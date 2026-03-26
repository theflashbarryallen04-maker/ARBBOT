import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createChart, IChartApi, ISeriesApi, LineStyle, ColorType, UTCTimestamp } from 'lightweight-charts'

interface SpreadPoint { time: number; value: number }

const TIMEFRAMES = [
  { label: '1h', seconds: 3600 },
  { label: '6h', seconds: 6 * 3600 },
  { label: '24h', seconds: 24 * 3600 },
  { label: '3d', seconds: 3 * 86400 },
  { label: '5d', seconds: 5 * 86400 },
]

interface Props {
  entryHistory: SpreadPoint[]
  exitHistory: SpreadPoint[]
  confirmedSpread: number | null
  label?: string
}

function exportCsv(entryHistory: SpreadPoint[], exitHistory: SpreadPoint[]) {
  const map = new Map<number, { entry?: number; exit?: number }>()
  entryHistory.forEach(p => { map.set(p.time, { ...map.get(p.time), entry: p.value }) })
  exitHistory.forEach(p => { map.set(p.time, { ...map.get(p.time), exit: p.value }) })
  const rows = [...map.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, v]) => `${new Date(time * 1000).toISOString()},${v.entry?.toFixed(6) ?? ''},${v.exit?.toFixed(6) ?? ''}`)
  const csv = ['timestamp,entry_spread,exit_spread', ...rows].join('\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `spread_${Date.now()}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function SpreadChart({ entryHistory, exitHistory, confirmedSpread, label }: Props) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const entrySeriesRef = useRef<ISeriesApi<'Line'> | null>(null)
  const exitSeriesRef = useRef<ISeriesApi<'Line'> | null>(null)
  const confirmedLineRef = useRef<any>(null)
  const liveEntryLineRef = useRef<any>(null)
  const liveExitLineRef = useRef<any>(null)
  const entryLenRef = useRef(0)
  const exitLenRef = useRef(0)
  const hasSetInitialRangeRef = useRef(false)
  const [entryVisible, setEntryVisible] = useState(true)
  const [exitVisible, setExitVisible] = useState(true)
  const [activeTimeframe, setActiveTimeframe] = useState('6h')

  function toggleEntry() {
    const next = !entryVisible
    setEntryVisible(next)
    entrySeriesRef.current?.applyOptions({ visible: next })
  }
  function toggleExit() {
    const next = !exitVisible
    setExitVisible(next)
    exitSeriesRef.current?.applyOptions({ visible: next })
  }

  function switchTimeframe(label: string, seconds: number) {
    setActiveTimeframe(label)
    if (!chartRef.current) return
    const now = Math.floor(Date.now() / 1000)
    chartRef.current.timeScale().setVisibleRange({
      from: (now - seconds) as UTCTimestamp,
      to: (now + 300) as UTCTimestamp,
    })
  }

  useEffect(() => {
    if (!containerRef.current) return

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#141414' },
        textColor: '#888',
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: '#222' },
        horzLines: { color: '#222' },
      },
      rightPriceScale: { borderColor: '#333' },
      timeScale: { borderColor: '#333', timeVisible: true, secondsVisible: true },
      crosshair: { mode: 1 },
      handleScroll: true,
      handleScale: true,
    })

    chartRef.current = chart

    entrySeriesRef.current = chart.addLineSeries({
      color: '#22c55e',
      lineWidth: 2,
      title: 'Entry',
      priceLineVisible: false,
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(3)}%`, minMove: 0.001 }
    })

    exitSeriesRef.current = chart.addLineSeries({
      color: '#ef4444',
      lineWidth: 2,
      title: 'Exit',
      priceLineVisible: false,
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(3)}%`, minMove: 0.001 }
    })

    const handleResize = () => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth })
    }
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.remove()
    }
  }, [])

  // Update entry data
  useEffect(() => {
    if (!entrySeriesRef.current) return
    if (entryHistory.length === 0) {
      entrySeriesRef.current.setData([])
      entryLenRef.current = 0
      hasSetInitialRangeRef.current = false
      return
    }
    // Incremental: only one new point appended → use update() instead of setData()
    if (entryLenRef.current > 0 && entryHistory.length === entryLenRef.current + 1) {
      const last = entryHistory[entryHistory.length - 1]
      entrySeriesRef.current.update({ time: last.time as UTCTimestamp, value: last.value })
      entryLenRef.current = entryHistory.length
      return
    }
    const sorted = [...entryHistory].sort((a, b) => a.time - b.time)
    const unique = sorted.filter((p, i) => i === 0 || p.time !== sorted[i - 1].time)
    entrySeriesRef.current.setData(unique.map(p => ({ time: p.time as UTCTimestamp, value: p.value })))
    entryLenRef.current = entryHistory.length
    // On initial load: fix visible range to last 6h from NOW so live updates don't push history off-screen
    if (!hasSetInitialRangeRef.current && unique.length > 0 && chartRef.current) {
      const now = Math.floor(Date.now() / 1000)
      chartRef.current.timeScale().setVisibleRange({
        from: (now - 6 * 3600) as UTCTimestamp,
        to: (now + 300) as UTCTimestamp,
      })
      hasSetInitialRangeRef.current = true
    }
  }, [entryHistory])

  // Update exit data
  useEffect(() => {
    if (!exitSeriesRef.current) return
    if (exitHistory.length === 0) {
      exitSeriesRef.current.setData([])
      exitLenRef.current = 0
      return
    }
    if (exitLenRef.current > 0 && exitHistory.length === exitLenRef.current + 1) {
      const last = exitHistory[exitHistory.length - 1]
      exitSeriesRef.current.update({ time: last.time as UTCTimestamp, value: last.value })
      exitLenRef.current = exitHistory.length
      return
    }
    const sorted = [...exitHistory].sort((a, b) => a.time - b.time)
    const unique = sorted.filter((p, i) => i === 0 || p.time !== sorted[i - 1].time)
    exitSeriesRef.current.setData(unique.map(p => ({ time: p.time as UTCTimestamp, value: p.value })))
    exitLenRef.current = exitHistory.length
  }, [exitHistory])

  // Live dashed price line at last entry value
  useEffect(() => {
    if (!entrySeriesRef.current) return
    const lastVal = entryHistory.length > 0 ? entryHistory[entryHistory.length - 1].value : null
    if (lastVal === null) {
      if (liveEntryLineRef.current) {
        try { entrySeriesRef.current.removePriceLine(liveEntryLineRef.current) } catch {}
        liveEntryLineRef.current = null
      }
      return
    }
    if (liveEntryLineRef.current) {
      liveEntryLineRef.current.applyOptions({ price: lastVal })
    } else {
      liveEntryLineRef.current = entrySeriesRef.current.createPriceLine({
        price: lastVal, color: '#22c55e', lineWidth: 1,
        lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''
      })
    }
  }, [entryHistory])

  // Live dashed price line at last exit value
  useEffect(() => {
    if (!exitSeriesRef.current) return
    const lastVal = exitHistory.length > 0 ? exitHistory[exitHistory.length - 1].value : null
    if (lastVal === null) {
      if (liveExitLineRef.current) {
        try { exitSeriesRef.current.removePriceLine(liveExitLineRef.current) } catch {}
        liveExitLineRef.current = null
      }
      return
    }
    if (liveExitLineRef.current) {
      liveExitLineRef.current.applyOptions({ price: lastVal })
    } else {
      liveExitLineRef.current = exitSeriesRef.current.createPriceLine({
        price: lastVal, color: '#ef4444', lineWidth: 1,
        lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: ''
      })
    }
  }, [exitHistory])

  // Confirmed entry dashed line
  useEffect(() => {
    if (!entrySeriesRef.current) return
    if (confirmedLineRef.current) {
      entrySeriesRef.current.removePriceLine(confirmedLineRef.current)
      confirmedLineRef.current = null
    }
    if (confirmedSpread !== null) {
      confirmedLineRef.current = entrySeriesRef.current.createPriceLine({
        price: confirmedSpread,
        color: '#22c55e',
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `Entry: ${confirmedSpread.toFixed(3)}%`
      })
    }
  }, [confirmedSpread])

  return (
    <div className="bg-dark-800 border border-neutral-800 rounded-xl overflow-hidden">
      {label && (
        <div className="px-4 py-2 border-b border-neutral-800 flex items-center gap-3">
          <span className="text-sm font-medium text-neutral-300">{label}</span>
          <button onClick={toggleEntry} className={`flex items-center gap-1.5 text-xs transition-opacity ${entryVisible ? 'text-green-400' : 'text-neutral-600 opacity-50'}`}>
            <span className="w-3 h-0.5 bg-green-500 inline-block" /> {t('spreadChart.entry')}
          </button>
          <button onClick={toggleExit} className={`flex items-center gap-1.5 text-xs transition-opacity ${exitVisible ? 'text-red-400' : 'text-neutral-600 opacity-50'}`}>
            <span className="w-3 h-0.5 bg-red-500 inline-block" /> {t('spreadChart.exit')}
          </button>
          {confirmedSpread !== null && (
            <span className="flex items-center gap-1.5 text-xs text-green-400">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-green-500 inline-block" /> {t('spreadChart.myEntry')}
            </span>
          )}
          <div className="flex items-center gap-1 ml-2 border-l border-neutral-800 pl-2">
            {TIMEFRAMES.map(tf => (
              <button
                key={tf.label}
                onClick={() => switchTimeframe(tf.label, tf.seconds)}
                className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
                  activeTimeframe === tf.label
                    ? 'text-neutral-300 bg-neutral-800'
                    : 'text-neutral-600 hover:text-neutral-400'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
          {entryHistory.length > 0 && (
            <button
              onClick={() => exportCsv(entryHistory, exitHistory)}
              className="ml-auto text-[10px] text-neutral-600 hover:text-neutral-300 border border-neutral-800 hover:border-neutral-600 px-2 py-0.5 rounded transition-colors"
              title={t('spreadChart.exportCsv')}
            >
              {t('spreadChart.csv')}
            </button>
          )}
        </div>
      )}
      <div ref={containerRef} style={{ height: 300, width: '100%' }} />
    </div>
  )
}
