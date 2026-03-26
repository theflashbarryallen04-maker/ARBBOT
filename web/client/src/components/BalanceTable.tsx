import { useTranslation } from 'react-i18next'
import { ExchangeDot } from './ui'

interface Balance {
  exchange: string
  asset: string
  free: number
  locked: number
  total: number
  usdValue: number
}

interface Props {
  data?: Balance[]
  onRefresh?: () => void
  loading?: boolean
}

function fmtCrypto(v: number): string {
  return v % 1 === 0 ? v.toLocaleString('en-US', { minimumFractionDigits: 2 }) : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })
}

function fmtUsd(v: number): string {
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** Group balances by exchange, preserving order. */
function groupByExchange(data: Balance[]): Map<string, Balance[]> {
  const map = new Map<string, Balance[]>()
  for (const b of data) {
    const group = map.get(b.exchange) ?? []
    group.push(b)
    map.set(b.exchange, group)
  }
  return map
}

export default function BalanceTable({ data = [], onRefresh, loading }: Props) {
  const { t } = useTranslation()

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-white/30 text-sm">{t('monitoring.noBalances')}</p>
      </div>
    )
  }

  const groups = groupByExchange(data)
  const totalUsd = data.reduce((s, b) => s + b.usdValue, 0)

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-800 overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle">
        <span className="text-[13px] font-semibold text-white/90">{t('monitoring.balances')}</span>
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
        <table className="w-full text-sm min-w-[580px]">
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-white/30 bg-black/15">
              <th className="text-left py-2.5 px-4">{t('monitoring.exchange')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.asset')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.free')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.locked')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.total')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.usdValue')}</th>
            </tr>
          </thead>
          <tbody>
            {[...groups.entries()].map(([exchange, rows]) => (
              <ExchangeGroup key={exchange} exchange={exchange} rows={rows} />
            ))}
            {/* Total row */}
            <tr className="bg-accent-gold-dim/30 border-t border-border-medium">
              <td colSpan={5} className="py-2.5 px-4 text-[12px] font-semibold uppercase tracking-wider text-white/70">
                {t('monitoring.totalPortfolio')}
              </td>
              <td className="py-2.5 px-4 text-right font-mono text-[15px] font-bold text-white">
                {fmtUsd(totalUsd)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ExchangeGroup({ exchange, rows }: { exchange: string; rows: Balance[] }) {
  return (
    <>
      {/* Exchange header */}
      <tr className="bg-black/20">
        <td colSpan={6} className="py-1.5 px-4">
          <ExchangeDot exchange={exchange} />
        </td>
      </tr>
      {rows.map((b, i) => (
        <tr key={i} className="border-b border-border-subtle hover:bg-dark-700/50 transition-colors">
          <td className="py-2.5 px-4" />
          <td className="py-2.5 px-4 font-mono text-xs text-white font-medium">{b.asset}</td>
          <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">{fmtCrypto(b.free)}</td>
          <td className="py-2.5 px-4 text-right font-mono text-xs text-white/40">{fmtCrypto(b.locked)}</td>
          <td className="py-2.5 px-4 text-right font-mono text-xs text-white font-medium">{fmtCrypto(b.total)}</td>
          <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">{fmtUsd(b.usdValue)}</td>
        </tr>
      ))}
    </>
  )
}
