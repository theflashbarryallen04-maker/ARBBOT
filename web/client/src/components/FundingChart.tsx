import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createChart, IChartApi, ISeriesApi, ColorType, UTCTimestamp, SeriesMarker } from 'lightweight-charts'

interface FundingPoint { time: number; value: number }

interface Props {
  fundingA: FundingPoint[]
  fundingB: FundingPoint[]
  exchangeA?: string
  exchangeB?: string
  nextFundingA?: number | null
  nextFundingB?: number | null
  intervalHoursA?: number
  intervalHoursB?: number
}

const OVERDUE_THRESHOLD_SECS = 60

function formatCountdown(nextTime: number, tFn: (key: string) => string): string {
  const secs = nextTime - Math.floor(Date.now() / 1000)
  if (secs <= 0) {
    return Math.abs(secs) > OVERDUE_THRESHOLD_SECS ? tFn('fundingChart.updating') : tFn('fundingChart.soon')
  }
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

export default function FundingChart({ fundingA, fundingB, exchangeA, exchangeB, nextFundingA, nextFundingB, intervalHoursA = 8, intervalHoursB = 8 }: Props) {
  const { t } = useTranslation()
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesARef = useRef<ISeriesApi<'Line'> | null>(null)
  const seriesBRef = useRef<ISeriesApi<'Line'> | null>(null)
  const aLenRef = useRef(0)
  const bLenRef = useRef(0)
  const lastRateARef = useRef<number | null>(null)
  const lastRateBRef = useRef<number | null>(null)
  const [, setTick] = useState(0)
  const [aVisible, setAVisible] = useState(true)
  const [bVisible, setBVisible] = useState(true)

  function toggleA() {
    const next = !aVisible
    setAVisible(next)
    seriesARef.current?.applyOptions({ visible: next })
  }
  function toggleB() {
    const next = !bVisible
    setBVisible(next)
    seriesBRef.current?.applyOptions({ visible: next })
  }

  const isSameExchange = exchangeA === exchangeB

  // Tick every second: update countdown + extend funding lines to current time
  useEffect(() => {
    const id = setInterval(() => {
      setTick(prev => prev + 1)
      const now = Math.floor(Date.now() / 1000) as UTCTimestamp
      try {
        if (lastRateARef.current !== null && seriesARef.current) {
          seriesARef.current.update({ time: now, value: lastRateARef.current })
        }
      } catch {}
      try {
        if (lastRateBRef.current !== null && seriesBRef.current) {
          seriesBRef.current.update({ time: now, value: lastRateBRef.current })
        }
      } catch {}
    }, 2000)
    return () => clearInterval(id)
  }, [])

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
      timeScale: { borderColor: '#333', timeVisible: true, secondsVisible: false },
      crosshair: { mode: 1 },
    })

    chartRef.current = chart

    seriesARef.current = chart.addLineSeries({
      color: '#a855f7',
      lineWidth: 2,
      title: exchangeA || 'Exchange A',
      priceLineVisible: false,
      priceFormat: { type: 'custom', formatter: (v: number) => `${(v * 100).toFixed(4)}%`, minMove: 0.000001 }
    })

    if (!isSameExchange) {
      seriesBRef.current = chart.addLineSeries({
        color: '#f97316',
        lineWidth: 2,
        title: exchangeB || 'Exchange B',
        priceLineVisible: false,
        priceFormat: { type: 'custom', formatter: (v: number) => `${(v * 100).toFixed(4)}%`, minMove: 0.000001 }
      })
    }

    const handleResize = () => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth })
    }
    window.addEventListener('resize', handleResize)

    return () => {
      window.removeEventListener('resize', handleResize)
      chart.remove()
    }
  }, [isSameExchange, exchangeA, exchangeB])

  useEffect(() => {
    if (!seriesARef.current) return
    if (fundingA.length === 0) {
      seriesARef.current.setData([])
      aLenRef.current = 0
      return
    }
    const sorted = [...fundingA].sort((a, b) => a.time - b.time)
    const unique = sorted.filter((p, i) => i === 0 || p.time !== sorted[i - 1].time)
    if (aLenRef.current > 0 && unique.length === aLenRef.current) {
      const last = unique[unique.length - 1]
      seriesARef.current.update({ time: last.time as UTCTimestamp, value: last.value })
    } else {
      seriesARef.current.setData(unique.map(p => ({ time: p.time as UTCTimestamp, value: p.value })))
      chartRef.current?.timeScale().fitContent()
    }
    aLenRef.current = unique.length
    if (unique.length > 0) {
      lastRateARef.current = unique[unique.length - 1].value
      // Mark the last point as "predicted" (next funding rate)
      const last = unique[unique.length - 1]
      const markers: SeriesMarker<UTCTimestamp>[] = [{
        time: last.time as UTCTimestamp,
        position: 'aboveBar',
        color: '#a855f7',
        shape: 'circle',
        text: t('fundingChart.next'),
      }]
      seriesARef.current.setMarkers(markers)
    }
  }, [fundingA, t])

  useEffect(() => {
    if (!seriesBRef.current) return
    if (fundingB.length === 0) {
      seriesBRef.current.setData([])
      bLenRef.current = 0
      return
    }
    const sorted = [...fundingB].sort((a, b) => a.time - b.time)
    const unique = sorted.filter((p, i) => i === 0 || p.time !== sorted[i - 1].time)
    if (bLenRef.current > 0 && unique.length === bLenRef.current) {
      const last = unique[unique.length - 1]
      seriesBRef.current.update({ time: last.time as UTCTimestamp, value: last.value })
    } else {
      seriesBRef.current.setData(unique.map(p => ({ time: p.time as UTCTimestamp, value: p.value })))
      chartRef.current?.timeScale().fitContent()
    }
    bLenRef.current = unique.length
    if (unique.length > 0) {
      lastRateBRef.current = unique[unique.length - 1].value
      // Mark the last point as "predicted" (next funding rate)
      if (seriesBRef.current) {
        const last = unique[unique.length - 1]
        const markers: SeriesMarker<UTCTimestamp>[] = [{
          time: last.time as UTCTimestamp,
          position: 'aboveBar',
          color: '#f97316',
          shape: 'circle',
          text: t('fundingChart.next'),
        }]
        seriesBRef.current.setMarkers(markers)
      }
    }
  }, [fundingB, t])

  // Fallback: if nextTime not yet received from server, compute next UTC boundary using intervalHours
  const nowSecs = Math.floor(Date.now() / 1000)
  const intervalSecsA = intervalHoursA * 3600
  const intervalSecsB = intervalHoursB * 3600
  const nextBoundaryA = Math.ceil(nowSecs / intervalSecsA) * intervalSecsA
  const nextBoundaryB = Math.ceil(nowSecs / intervalSecsB) * intervalSecsB
  const displayNextA = nextFundingA ?? (exchangeA ? nextBoundaryA : null)
  const displayNextB = nextFundingB ?? (exchangeB ? nextBoundaryB : null)

  return (
    <div className="bg-dark-800 border border-neutral-800 rounded-xl overflow-hidden">
      <div className="px-4 py-2 border-b border-neutral-800 flex items-center gap-3">
        <span className="text-sm font-medium text-neutral-300">{t('fundingChart.title')}</span>
        {exchangeA && (
          <button onClick={toggleA} className={`flex items-center gap-1.5 text-xs transition-opacity ${aVisible ? 'text-purple-400' : 'text-neutral-600 opacity-50'}`}>
            <span className="w-3 h-0.5 bg-purple-500 inline-block" /> {exchangeA}
          </button>
        )}
        {!isSameExchange && exchangeB && (
          <button onClick={toggleB} className={`flex items-center gap-1.5 text-xs transition-opacity ${bVisible ? 'text-orange-400' : 'text-neutral-600 opacity-50'}`}>
            <span className="w-3 h-0.5 bg-orange-500 inline-block" /> {exchangeB}
          </button>
        )}
        <div className="ml-auto flex items-center gap-3">
          {exchangeA && (
            <span className="text-xs text-neutral-500">
              {exchangeA} <span className="text-neutral-700">{t('fundingChart.every', { hours: intervalHoursA })}</span>
              {displayNextA ? <> · {t('fundingChart.next')} <span className="text-neutral-300 tabular-nums">{formatCountdown(displayNextA, t)}</span></> : null}
            </span>
          )}
          {!isSameExchange && exchangeB && (
            <span className="text-xs text-neutral-500">
              {exchangeB} <span className="text-neutral-700">{t('fundingChart.every', { hours: intervalHoursB })}</span>
              {displayNextB ? <> · {t('fundingChart.next')} <span className="text-neutral-300 tabular-nums">{formatCountdown(displayNextB, t)}</span></> : null}
            </span>
          )}
        </div>
      </div>
      <div ref={containerRef} style={{ height: 220, width: '100%' }} />
    </div>
  )
}
