import { cn } from '../../lib/utils'

const DOT_COLORS: Record<string, string> = {
  binance: 'bg-exchange-binance',
  bybit: 'bg-exchange-bybit',
  phemex: 'bg-exchange-phemex',
  okx: 'bg-white',
  bitget: 'bg-exchange-bitget',
  mexc: 'bg-exchange-mexc',
  gate: 'bg-exchange-gate',
  kucoin: 'bg-exchange-kucoin',
}

interface ExchangeDotProps {
  exchange: string
  showLabel?: boolean
  className?: string
}

function ExchangeDot({ exchange, showLabel = true, className }: ExchangeDotProps) {
  const key = exchange.toLowerCase()
  const dotClass = DOT_COLORS[key] ?? 'bg-white/50'
  const label = exchange.charAt(0).toUpperCase() + exchange.slice(1).toLowerCase()

  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span className={cn('h-2 w-2 shrink-0 rounded-full', dotClass)} />
      {showLabel && <span className="text-xs text-white/70">{label}</span>}
    </span>
  )
}

export { ExchangeDot }
export type { ExchangeDotProps }
