import { useTranslation } from 'react-i18next'
import { ExchangeDot, Badge } from './ui'

type OrderStatus = 'filled' | 'partial' | 'cancelled' | 'open'

interface Order {
  time: string | Date
  exchange: string
  coin: string
  side: 'buy' | 'sell'
  type: 'limit' | 'market'
  price: number
  size: number
  filled?: number
  status: OrderStatus
  fees: number
}

interface Props {
  data?: Order[]
}

const STATUS_VARIANT: Record<OrderStatus, 'success' | 'warning' | 'default' | 'info'> = {
  filled: 'success',
  partial: 'warning',
  cancelled: 'default',
  open: 'info',
}

function fmtTime(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d
  const y = date.getFullYear()
  const mo = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  const s = String(date.getSeconds()).padStart(2, '0')
  return `${y}-${mo}-${day} ${h}:${m}:${s}`
}

function fmtNum(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

export default function OrderHistory({ data = [] }: Props) {
  const { t } = useTranslation()

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-white/30 text-sm">{t('monitoring.noOrders')}</p>
      </div>
    )
  }

  const sorted = [...data].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-800 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-subtle">
        <span className="text-[13px] font-semibold text-white/90">{t('monitoring.orders')}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[860px]">
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-white/30 bg-black/15">
              <th className="text-left py-2.5 px-4">{t('monitoring.time')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.exchange')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.symbol')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.side')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.type')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.price')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.amount')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.filled')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.status')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.fees')}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((o, i) => (
              <tr key={i} className="border-b border-border-subtle hover:bg-dark-700/50 transition-colors">
                <td className="py-2.5 px-4 font-mono text-[11px] text-white/40">{fmtTime(o.time)}</td>
                <td className="py-2.5 px-4"><ExchangeDot exchange={o.exchange} /></td>
                <td className="py-2.5 px-4 font-mono text-xs text-white font-medium">{o.coin}</td>
                <td className="py-2.5 px-4">
                  <Badge variant={o.side === 'buy' ? 'success' : 'danger'}>
                    {o.side.toUpperCase()}
                  </Badge>
                </td>
                <td className="py-2.5 px-4">
                  <span className="font-mono text-[10px] font-medium px-1.5 py-0.5 rounded bg-white/[0.04] text-white/50">
                    {o.type.toUpperCase()}
                  </span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">{fmtNum(o.price)}</td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">{fmtNum(o.size)}</td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-white/60">
                  {o.filled != null ? fmtNum(o.filled) : fmtNum(o.size)}
                </td>
                <td className="py-2.5 px-4">
                  <Badge variant={STATUS_VARIANT[o.status] ?? 'default'}>
                    {o.status.charAt(0).toUpperCase() + o.status.slice(1)}
                  </Badge>
                </td>
                <td className="py-2.5 px-4 text-right font-mono text-xs text-white/40">${o.fees.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
