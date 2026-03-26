import { useTranslation } from 'react-i18next'
import { ExchangeDot } from './ui'
import type { RadarFiltersState } from '../pages/Radar'

const EXCHANGES = ['binance', 'bybit', 'phemex', 'okx', 'bitget', 'gate', 'mexc', 'kucoin', 'bingx']

interface Props {
  filters: RadarFiltersState
  onChange: (filters: RadarFiltersState) => void
}

export default function RadarFilters({ filters, onChange }: Props) {
  const { t } = useTranslation()

  function toggleExchange(ex: string) {
    const current = filters.exchanges
    const next = current.includes(ex)
      ? current.filter(e => e !== ex)
      : [...current, ex]
    onChange({ ...filters, exchanges: next })
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-700 relative overflow-hidden">
      {/* Top gradient line */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-border-medium to-transparent" />

      <div className="px-4 sm:px-5 py-4 flex flex-col lg:flex-row lg:items-end gap-4 lg:gap-5 flex-wrap">

        {/* Exchanges */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/30">
            {t('radar.exchanges')}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {EXCHANGES.map(ex => {
              const active = filters.exchanges.includes(ex)
              return (
                <button
                  key={ex}
                  onClick={() => toggleExchange(ex)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-all ${
                    active
                      ? 'border-gold bg-gold-dim text-gold'
                      : 'border-border-subtle text-white/30 hover:border-border-medium hover:text-white/50'
                  }`}
                >
                  {active && <span className="text-[10px]">&#10003;</span>}
                  <ExchangeDot exchange={ex} showLabel={false} />
                  <span className="capitalize">{ex}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Separator */}
        <div className="hidden lg:block w-px h-8 bg-border-subtle flex-shrink-0" />

        {/* Min Spread */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/30">
            {t('radar.minSpread')}
          </span>
          <input
            type="number"
            step="0.01"
            min={0}
            value={filters.minSpread}
            onChange={e => onChange({ ...filters, minSpread: parseFloat(e.target.value) || 0 })}
            placeholder="0.00"
            className="w-20 rounded-lg border border-border-subtle bg-dark-500 px-2.5 py-1.5 font-mono text-xs text-white focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30 transition-colors placeholder:text-white/20"
          />
        </div>

        {/* Max Spread */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/30">
            {t('radar.maxSpread')}
          </span>
          <input
            type="number"
            step="0.01"
            min={0}
            value={filters.maxSpread}
            onChange={e => onChange({ ...filters, maxSpread: parseFloat(e.target.value) || 100 })}
            placeholder="any"
            className="w-20 rounded-lg border border-border-subtle bg-dark-500 px-2.5 py-1.5 font-mono text-xs text-white focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30 transition-colors placeholder:text-white/20"
          />
        </div>

        {/* Separator */}
        <div className="hidden lg:block w-px h-8 bg-border-subtle flex-shrink-0" />

        {/* Interval */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/30">
            {t('radar.interval')}
          </span>
          <select
            value={filters.interval}
            onChange={e => onChange({ ...filters, interval: e.target.value as RadarFiltersState['interval'] })}
            className="rounded-lg border border-border-subtle bg-dark-500 px-2.5 py-1.5 font-mono text-xs text-white focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30 transition-colors cursor-pointer"
          >
            <option value="all">All</option>
            <option value="4h">4h</option>
            <option value="8h">8h</option>
          </select>
        </div>

        {/* Separator */}
        <div className="hidden lg:block w-px h-8 bg-border-subtle flex-shrink-0" />

        {/* Sort */}
        <div className="flex flex-col gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-white/30">
            {t('radar.sortBy')}
          </span>
          <select
            value={filters.sortBy}
            onChange={e => onChange({ ...filters, sortBy: e.target.value as RadarFiltersState['sortBy'] })}
            className="rounded-lg border border-border-subtle bg-dark-500 px-2.5 py-1.5 font-mono text-xs text-white focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30 transition-colors cursor-pointer"
          >
            <option value="spread">{t('radar.spread')}</option>
            <option value="apr">{t('radar.apr')}</option>
            <option value="funding">{t('radar.funding')}</option>
          </select>
        </div>
      </div>
    </div>
  )
}
