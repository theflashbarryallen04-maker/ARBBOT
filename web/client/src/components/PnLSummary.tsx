interface PnLData {
  realized: number
  unrealized: number
  funding: number
  fees: number
  net: number
}

interface Props {
  data?: PnLData | null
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

export default function PnLSummary({ data }: Props) {
  if (!data) {
    return (
      <div className="flex items-center justify-center py-10">
        <p className="text-neutral-500 text-sm">No P&L data available</p>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-4">
      <PnLCard label="Realized P&L" value={data.realized} />
      <PnLCard label="Unrealized P&L" value={data.unrealized} />
      <PnLCard label="Funding P&L" value={data.funding} />
      <PnLCard label="Fees" value={data.fees} />
      <PnLCard label="Net P&L" value={data.net} large />
    </div>
  )
}
