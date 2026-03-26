import { useTranslation } from 'react-i18next'
import { Card } from './ui'
import BotBreakdownTable from './BotBreakdownTable'

interface BotPnL {
  botId: string
  pair: string
  exchanges: string
  realized: number
  unrealized: number
  funding: number
  fees: number
  net: number
}

interface PnLData {
  realized: number
  unrealized: number
  funding: number
  fees: number
  net: number
  bots?: BotPnL[]
}

interface Props {
  data?: PnLData | null
}

function fmtPnl(v: number): { text: string; arrow: string; cls: string } {
  const abs = Math.abs(v).toFixed(2)
  if (v > 0) return { text: `+$${abs}`, arrow: '\u2191', cls: 'text-accent-green' }
  if (v < 0) return { text: `-$${abs}`, arrow: '\u2193', cls: 'text-accent-red' }
  return { text: '$0.00', arrow: '', cls: 'text-white/30' }
}

export default function PnLSummary({ data }: Props) {
  const { t } = useTranslation()

  if (!data) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-white/30 text-sm">{t('monitoring.noPnl')}</p>
      </div>
    )
  }

  const net = fmtPnl(data.net)

  return (
    <div className="space-y-5">
      {/* Net P&L hero */}
      <Card className="text-center py-7 px-6">
        <div className="text-[12px] font-semibold uppercase tracking-[1.5px] text-white/30 mb-2">
          {t('monitoring.netProfitLoss')}
        </div>
        <span className={`font-mono font-bold text-[40px] tracking-tight ${net.cls}`}>
          {net.arrow} {net.text}
        </span>
      </Card>

      {/* 4 summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <PnlCard label={t('monitoring.realized')} value={data.realized} color="green" />
        <PnlCard label={t('monitoring.unrealized')} value={data.unrealized} color="green" />
        <PnlCard label={t('monitoring.fundingEarned')} value={data.funding} color="gold" />
        <PnlCard label={t('monitoring.totalFees')} value={data.fees} color="red" />
      </div>

      {/* Per-bot breakdown */}
      {data.bots && data.bots.length > 0 && <BotBreakdownTable bots={data.bots} totals={data} />}
    </div>
  )
}

function PnlCard({ label, value, color }: { label: string; value: number; color: 'green' | 'red' | 'gold' }) {
  const colorMap = { green: 'text-accent-green', red: 'text-accent-red', gold: 'text-gold' }
  const p = fmtPnl(value)
  return (
    <Card className="px-5 py-4">
      <div className="text-[11px] font-medium text-white/30 mb-1.5">{label}</div>
      <div className={`font-mono text-[22px] font-bold ${value === 0 ? 'text-white/30' : colorMap[color]}`}>
        {p.arrow} {p.text}
      </div>
    </Card>
  )
}
