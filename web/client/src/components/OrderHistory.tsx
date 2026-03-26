import { useTranslation } from 'react-i18next'

type OrderStatus = 'filled' | 'partial' | 'cancelled'

interface Order {
  time: string | Date
  exchange: string
  coin: string
  side: 'buy' | 'sell'
  type: 'limit' | 'market'
  price: number
  size: number
  status: OrderStatus
  fees: number
}

interface Props {
  data?: Order[]
}

const STATUS_COLORS: Record<OrderStatus, string> = {
  filled: 'text-green-400',
  partial: 'text-yellow-400',
  cancelled: 'text-neutral-500',
}

function fmtTime(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d
  const month = date.toLocaleString('en-US', { month: 'short' })
  const day = date.getDate()
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${month} ${day} ${h}:${m}`
}

function fmtPrice(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function OrderHistory({ data = [] }: Props) {
  const { t } = useTranslation()

  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-neutral-500 text-sm">{t('monitoring.noOrders')}</p>
      </div>
    )
  }

  const sorted = [...data].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[720px]">
        <thead className="sticky top-0 bg-[#141414]">
          <tr className="text-neutral-500 text-xs border-b border-neutral-800">
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.time')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.exchange')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.coin')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.side')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.type')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.price')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.size')}</th>
            <th className="text-left py-2 px-3 font-medium">{t('monitoring.status')}</th>
            <th className="text-right py-2 px-3 font-medium">{t('monitoring.fees')}</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((o, i) => (
            <tr key={i} className="border-b border-neutral-800/50 hover:bg-neutral-800/30 transition-colors">
              <td className="py-2 px-3 text-neutral-400 tabular-nums text-xs">{fmtTime(o.time)}</td>
              <td className="py-2 px-3 text-neutral-300">{o.exchange}</td>
              <td className="py-2 px-3 text-white font-medium">{o.coin}</td>
              <td className={`py-2 px-3 font-medium ${o.side === 'buy' ? 'text-green-400' : 'text-red-400'}`}>
                {o.side.toUpperCase()}
              </td>
              <td className="py-2 px-3 text-neutral-400">{o.type}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{fmtPrice(o.price)}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{o.size}</td>
              <td className={`py-2 px-3 font-medium ${STATUS_COLORS[o.status] ?? 'text-neutral-400'}`}>{o.status}</td>
              <td className="py-2 px-3 text-right text-neutral-400 tabular-nums">${o.fees.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
