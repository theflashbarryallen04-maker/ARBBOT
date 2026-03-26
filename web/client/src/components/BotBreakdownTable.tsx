import { useTranslation } from 'react-i18next'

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

interface Totals {
  realized: number
  unrealized: number
  funding: number
  fees: number
  net: number
}

interface Props {
  bots: BotPnL[]
  totals: Totals
}

function fmtPnl(v: number): { text: string; arrow: string; cls: string } {
  const abs = Math.abs(v).toFixed(2)
  if (v > 0) return { text: `+$${abs}`, arrow: '\u2191', cls: 'text-accent-green' }
  if (v < 0) return { text: `-$${abs}`, arrow: '\u2193', cls: 'text-accent-red' }
  return { text: '$0.00', arrow: '', cls: 'text-white/30' }
}

function PnlCell({ value, bold, large }: { value: number; bold?: boolean; large?: boolean }) {
  const p = fmtPnl(value)
  return (
    <td className={`py-2.5 px-4 text-right font-mono text-xs ${p.cls} ${bold ? 'font-bold' : 'font-medium'} ${large ? 'text-sm' : ''}`}>
      {p.arrow} {p.text}
    </td>
  )
}

export default function BotBreakdownTable({ bots, totals }: Props) {
  const { t } = useTranslation()

  return (
    <div className="rounded-xl border border-border-subtle bg-dark-800 overflow-hidden">
      <div className="px-5 py-3.5 border-b border-border-subtle">
        <span className="text-[13px] font-semibold text-white/90">{t('monitoring.perBotBreakdown')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr className="text-[10px] font-semibold uppercase tracking-wider text-white/30 bg-black/15">
              <th className="text-left py-2.5 px-4">{t('monitoring.botId')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.pair')}</th>
              <th className="text-left py-2.5 px-4">{t('monitoring.exchanges')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.realized')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.unrealized')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.fundingPnl')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.fees')}</th>
              <th className="text-right py-2.5 px-4">{t('monitoring.netPnl')}</th>
            </tr>
          </thead>
          <tbody>
            {bots.map((b, i) => (
              <tr key={i} className="border-b border-border-subtle hover:bg-dark-700/50 transition-colors">
                <td className="py-2.5 px-4 font-mono text-[11px] text-white/50">{b.botId}</td>
                <td className="py-2.5 px-4 font-mono text-xs text-white font-medium">{b.pair}</td>
                <td className="py-2.5 px-4 text-xs text-white/50">{b.exchanges}</td>
                <PnlCell value={b.realized} />
                <PnlCell value={b.unrealized} />
                <PnlCell value={b.funding} />
                <PnlCell value={b.fees} />
                <PnlCell value={b.net} bold />
              </tr>
            ))}
            <tr className="bg-accent-gold-dim/30 border-t border-border-medium">
              <td colSpan={3} className="py-2.5 px-4 text-[12px] font-semibold uppercase tracking-wider text-white/70">
                {t('monitoring.total')}
              </td>
              <PnlCell value={totals.realized} />
              <PnlCell value={totals.unrealized} />
              <PnlCell value={totals.funding} />
              <PnlCell value={totals.fees} />
              <PnlCell value={totals.net} bold large />
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
