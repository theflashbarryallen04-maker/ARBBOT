const MOCK_POSITIONS = [
  { exchange: 'binance', coin: 'BTC', side: 'long' as const, size: 0.05, entryPrice: 66500.00, markPrice: 67100.00, pnl: 30.00 },
  { exchange: 'bybit', coin: 'BTC', side: 'short' as const, size: 0.05, entryPrice: 66650.00, markPrice: 67100.00, pnl: -22.50 },
  { exchange: 'binance', coin: 'ETH', side: 'long' as const, size: 1.5, entryPrice: 3450.00, markPrice: 3480.00, pnl: 45.00 },
  { exchange: 'okx', coin: 'ETH', side: 'short' as const, size: 1.5, entryPrice: 3460.00, markPrice: 3480.00, pnl: -30.00 },
]

function fmtPrice(v: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtPnl(v: number): string {
  const sign = v >= 0 ? '+' : ''
  return sign + '$' + v.toFixed(2)
}

export default function PositionTable() {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[640px]">
        <thead className="sticky top-0 bg-[#141414]">
          <tr className="text-neutral-500 text-xs border-b border-neutral-800">
            <th className="text-left py-2 px-3 font-medium">Exchange</th>
            <th className="text-left py-2 px-3 font-medium">Coin</th>
            <th className="text-left py-2 px-3 font-medium">Side</th>
            <th className="text-right py-2 px-3 font-medium">Size</th>
            <th className="text-right py-2 px-3 font-medium">Entry Price</th>
            <th className="text-right py-2 px-3 font-medium">Mark Price</th>
            <th className="text-right py-2 px-3 font-medium">Unrealized P&L</th>
          </tr>
        </thead>
        <tbody>
          {MOCK_POSITIONS.map((p, i) => (
            <tr key={i} className="border-b border-neutral-800/50 hover:bg-neutral-800/30 transition-colors">
              <td className="py-2 px-3 text-neutral-300">{p.exchange}</td>
              <td className="py-2 px-3 text-white font-medium">{p.coin}</td>
              <td className={`py-2 px-3 font-medium ${p.side === 'long' ? 'text-green-400' : 'text-red-400'}`}>
                {p.side.toUpperCase()}
              </td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{p.size}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{fmtPrice(p.entryPrice)}</td>
              <td className="py-2 px-3 text-right text-white tabular-nums">{fmtPrice(p.markPrice)}</td>
              <td className={`py-2 px-3 text-right font-medium tabular-nums ${p.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {fmtPnl(p.pnl)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
