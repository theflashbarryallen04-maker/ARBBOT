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
}

function fmtCrypto(v: number): string {
  return v % 1 === 0 ? v.toFixed(2) : v.toFixed(6).replace(/0+$/, '')
}

function fmtUsd(v: number): string {
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function BalanceTable({ data = [] }: Props) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-neutral-500 text-sm">No balances — connect API credentials first</p>
      </div>
    )
  }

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
          {data.map((b, i) => (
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
