type OrderStatus = 'filled' | 'partial' | 'cancelled'

interface Order {
  time: Date
  exchange: string
  coin: string
  side: 'buy' | 'sell'
  type: 'limit' | 'market'
  price: number
  size: number
  status: OrderStatus
  fees: number
}

const MOCK_ORDERS: Order[] = [
  { time: new Date('2026-03-25T14:32:10'), exchange: 'binance', coin: 'BTC', side: 'buy', type: 'limit', price: 66500.00, size: 0.05, status: 'filled', fees: 1.66 },
  { time: new Date('2026-03-25T14:32:08'), exchange: 'bybit', coin: 'BTC', side: 'sell', type: 'limit', price: 66650.00, size: 0.05, status: 'filled', fees: 1.67 },
  { time: new Date('2026-03-25T14:15:45'), exchange: 'binance', coin: 'ETH', side: 'buy', type: 'market', price: 3450.00, size: 1.5, status: 'filled', fees: 2.59 },
  { time: new Date('2026-03-25T14:15:44'), exchange: 'okx', coin: 'ETH', side: 'sell', type: 'limit', price: 3460.00, size: 1.5, status: 'partial', fees: 1.73 },
  { time: new Date('2026-03-25T13:50:22'), exchange: 'bybit', coin: 'SOL', side: 'buy', type: 'limit', price: 185.50, size: 20, status: 'cancelled', fees: 0 },
  { time: new Date('2026-03-25T13:22:01'), exchange: 'binance', coin: 'BTC', side: 'sell', type: 'market', price: 66420.00, size: 0.02, status: 'filled', fees: 0.66 },
]

const STATUS_COLORS: Record<OrderStatus, string> = {
  filled: 'text-green-400',
  partial: 'text-yellow-400',
  cancelled: 'text-neutral-500',
}

function fmtTime(d: Date): string {
  const month = d.toLocaleString('en-US', { month: 'short' })
  const day = d.getDate()
  const h = String(d.getHours()).padStart(2, '0')
  const m = String(d.getMinutes()).padStart(2, '0')
  return `${month} ${day} ${h}:${m}`
}

function fmtPrice(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function OrderHistory() {
  const sorted = [...MOCK_ORDERS].sort((a, b) => b.time.getTime() - a.time.getTime())

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[720px]">
        <thead className="sticky top-0 bg-[#141414]">
          <tr className="text-neutral-500 text-xs border-b border-neutral-800">
            <th className="text-left py-2 px-3 font-medium">Time</th>
            <th className="text-left py-2 px-3 font-medium">Exchange</th>
            <th className="text-left py-2 px-3 font-medium">Coin</th>
            <th className="text-left py-2 px-3 font-medium">Side</th>
            <th className="text-left py-2 px-3 font-medium">Type</th>
            <th className="text-right py-2 px-3 font-medium">Price</th>
            <th className="text-right py-2 px-3 font-medium">Size</th>
            <th className="text-left py-2 px-3 font-medium">Status</th>
            <th className="text-right py-2 px-3 font-medium">Fees</th>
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
              <td className={`py-2 px-3 font-medium ${STATUS_COLORS[o.status]}`}>{o.status}</td>
              <td className="py-2 px-3 text-right text-neutral-400 tabular-nums">${o.fees.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
