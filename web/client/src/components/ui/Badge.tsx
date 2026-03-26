import { type HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const EXCHANGE_COLORS: Record<string, string> = {
  binance: 'bg-exchange-binance/15 text-exchange-binance border-exchange-binance/25',
  bybit: 'bg-exchange-bybit/15 text-exchange-bybit border-exchange-bybit/25',
  phemex: 'bg-exchange-phemex/15 text-exchange-phemex border-exchange-phemex/25',
  okx: 'bg-white/10 text-white border-white/20',
  bitget: 'bg-exchange-bitget/15 text-exchange-bitget border-exchange-bitget/25',
  mexc: 'bg-exchange-mexc/15 text-exchange-mexc border-exchange-mexc/25',
  gate: 'bg-exchange-gate/15 text-exchange-gate border-exchange-gate/25',
  kucoin: 'bg-exchange-kucoin/15 text-exchange-kucoin border-exchange-kucoin/25',
}

const badgeVariants = cva(
  'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-border-medium bg-dark-600 text-white/70',
        success: 'border-accent-green/25 bg-accent-green-dim text-accent-green',
        danger: 'border-accent-red/25 bg-accent-red-dim text-accent-red',
        warning: 'border-accent-orange/25 bg-accent-orange/12 text-accent-orange',
        info: 'border-accent-blue/25 bg-accent-blue/12 text-accent-blue',
        exchange: '',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
)

interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  exchange?: string
}

function Badge({ className, variant, exchange, ...props }: BadgeProps) {
  const exchangeClass =
    variant === 'exchange' && exchange
      ? EXCHANGE_COLORS[exchange.toLowerCase()] ?? EXCHANGE_COLORS['okx']
      : undefined

  return (
    <span
      className={cn(badgeVariants({ variant }), exchangeClass, className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
export type { BadgeProps }
