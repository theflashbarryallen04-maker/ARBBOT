import { useTranslation } from 'react-i18next'
import type { RadarFiltersState } from '../pages/Radar'

const EXCHANGES = ['binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin']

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
    <div className="bg-[#141414] border border-neutral-800 rounded-xl px-3 sm:px-4 py-3 space-y-3">

      {/* Exchanges row */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
        <span className="text-xs text-neutral-500 sm:w-20 flex-shrink-0">{t('radar.exchanges')}</span>
        <div className="flex flex-wrap gap-x-3 gap-y-2">
        {EXCHANGES.map(ex => (
          <label key={ex} className="flex items-center gap-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filters.exchanges.includes(ex)}
              onChange={() => toggleExchange(ex)}
              className="w-3 h-3 rounded border-neutral-700 bg-neutral-900 text-blue-500 focus:ring-0 focus:ring-offset-0 accent-blue-500"
            />
            <span className={`text-xs ${filters.exchanges.includes(ex) ? 'text-neutral-300' : 'text-neutral-600'}`}>
              {ex}
            </span>
          </label>
        ))}
        </div>
      </div>

      {/* Numeric filters + selects row */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 flex-wrap">

        <div className="flex items-center gap-1.5">
          <span className="text-xs text-neutral-500">{t('radar.minSpread')}</span>
          <input
            type="number" step="0.01" min={0}
            value={filters.minSpread}
            onChange={e => onChange({ ...filters, minSpread: parseFloat(e.target.value) || 0 })}
            className="w-full sm:w-20 bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:border-neutral-600"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs text-neutral-500">{t('radar.maxSpread')}</span>
          <input
            type="number" step="0.01" min={0}
            value={filters.maxSpread}
            onChange={e => onChange({ ...filters, maxSpread: parseFloat(e.target.value) || 100 })}
            className="w-full sm:w-20 bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:border-neutral-600"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs text-neutral-500">{t('radar.interval')}</span>
          <select
            value={filters.interval}
            onChange={e => onChange({ ...filters, interval: e.target.value as RadarFiltersState['interval'] })}
            className="w-full sm:w-auto bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:border-neutral-600"
          >
            <option value="all">{t('common.all')}</option>
            <option value="4h">4h</option>
            <option value="8h">8h</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs text-neutral-500">{t('radar.sortBy')}</span>
          <select
            value={filters.sortBy}
            onChange={e => onChange({ ...filters, sortBy: e.target.value as RadarFiltersState['sortBy'] })}
            className="w-full sm:w-auto bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-xs text-neutral-300 focus:outline-none focus:border-neutral-600"
          >
            <option value="spread">{t('radar.spread')}</option>
            <option value="fundingA">{t('radar.fundingA')}</option>
            <option value="fundingB">{t('radar.fundingB')}</option>
          </select>
        </div>
      </div>
    </div>
  )
}
