const MOCK_PNL = {
  realized: 125.50,
  unrealized: 22.50,
  funding: 48.30,
  fees: -12.80,
  net: 183.50,
}

interface CardProps {
  label: string
  value: number
  large?: boolean
}

function fmtValue(v: number): string {
  const sign = v >= 0 ? '+' : ''
  return sign + '$' + Math.abs(v).toFixed(2)
}

function PnLCard({ label, value, large }: CardProps) {
  const color = value >= 0 ? 'text-green-400' : 'text-red-400'
  return (
    <div className="bg-neutral-800/40 border border-neutral-800 rounded-lg p-4 flex flex-col gap-1 min-w-[140px]">
      <span className="text-neutral-500 text-xs font-medium">{label}</span>
      <span className={`${color} ${large ? 'text-2xl' : 'text-lg'} font-semibold tabular-nums`}>
        {fmtValue(value)}
      </span>
    </div>
  )
}

export default function PnLSummary() {
  return (
    <div className="flex flex-wrap gap-4">
      <PnLCard label="Realized P&L" value={MOCK_PNL.realized} />
      <PnLCard label="Unrealized P&L" value={MOCK_PNL.unrealized} />
      <PnLCard label="Funding P&L" value={MOCK_PNL.funding} />
      <PnLCard label="Fees" value={MOCK_PNL.fees} />
      <PnLCard label="Net P&L" value={MOCK_PNL.net} large />
    </div>
  )
}
