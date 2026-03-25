const MOCK_BALANCES = [
  { exchange: 'binance', asset: 'USDT', free: 5420.50, locked: 1000.00, total: 6420.50, usdValue: 6420.50 },
  { exchange: 'binance', asset: 'BTC', free: 0.152, locked: 0.05, total: 0.202, usdValue: 13534.00 },
  { exchange: 'bybit', asset: 'USDT', free: 3200.00, locked: 500.00, total: 3700.00, usdValue: 3700.00 },
  { exchange: 'okx', asset: 'USDT', free: 1800.25, locked: 0, total: 1800.25, usdValue: 1800.25 },
]

function fmtCrypto(v: number): string {
  return v % 1 === 0 ? v.toFixed(2) : v.toFixed(6).replace(/0+$/, '')
}

function fmtUsd(v: number): string {
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function BalanceTable() {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[540px]">
        <thead className="sticky top-0 bg-[#141414]">
          <tr className="text-neutral-500 text-xs border-b border-neutral-800">
            <th className="text-left py-2 px-3 font-medium">Exchange</th>
            <th className="text-left py-2 px-3 font-medium">Asset</th>
            <th className="text-right py-2 px-3 font-medium">Free</th>
            <th className="text-right py-2 px-3 font-medium">Locked</th>
            <th className="text-right py-2 px-3 font-medium">Total</th>
            <th className="text-right py-2 px-3 font-medium">USD Value</th>
          </tr>
        </thead>
        <tbody>
          {MOCK_BALANCES.map((b, i) => (
            <tr key={i} className="border-b border-neutral-800/50 hover:bg-neutral-800/30 transition-colors">
              <td className="py-2 px-3 text-neutral-300">{b.exchange}</td>
              <td className="py-2 px-3 text-white font-medium">{b.asset}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{fmtCrypto(b.free)}</td>
              <td className="py-2 px-3 text-right text-neutral-400 tabular-nums">{fmtCrypto(b.locked)}</td>
              <td className="py-2 px-3 text-right text-white tabular-nums">{fmtCrypto(b.total)}</td>
              <td className="py-2 px-3 text-right text-neutral-300 tabular-nums">{fmtUsd(b.usdValue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
