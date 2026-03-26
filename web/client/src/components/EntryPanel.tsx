import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'

function computeSpread(actionA: string, actionB: string, priceA: string, priceB: string): number {
  const a = Number(priceA)
  const b = Number(priceB)
  if (a <= 0 || b <= 0) return 0
  const aIsLong = actionA === 'spot-buy' || actionA === 'long'
  const longS = aIsLong ? priceA : priceB
  const shortS = aIsLong ? priceB : priceA
  // String-based arithmetic to avoid float precision loss on large prices
  const long = BigInt(Math.round(Number(longS) * 1e12))
  const short = BigInt(Math.round(Number(shortS) * 1e12))
  const avg = (short + long) / 2n
  if (avg === 0n) return 0
  // Result in basis points * 100 for percentage
  const spreadBp = (short - long) * 10000n * 100n / avg
  return Number(spreadBp) / 10000
}

interface Props {
  setup: any
  onConfirmed: (spread: number) => void
  onReset: () => void
  confirmedSpread: number | null
  currentPriceA?: number
  currentPriceB?: number
}


export default function EntryPanel({ setup, onConfirmed, onReset, confirmedSpread, currentPriceA, currentPriceB }: Props) {
  const { t } = useTranslation()
  const { addToast } = useToast()
  const [priceA, setPriceA] = useState('')
  const [priceB, setPriceB] = useState('')
  const [loading, setLoading] = useState(false)

  const pA = Number(priceA)
  const pB = Number(priceB)
  const previewSpread = (pA > 0 && pB > 0 && setup?.action_a && setup?.action_b)
    ? computeSpread(setup.action_a, setup.action_b, priceA, priceB)
    : null

  useEffect(() => {
    if (setup?.entry_price_a) setPriceA(String(setup.entry_price_a))
    if (setup?.entry_price_b) setPriceB(String(setup.entry_price_b))
  }, [setup?.entry_price_a, setup?.entry_price_b])

  async function handleConfirm() {
    if (!(pA > 0) || !(pB > 0)) return
    setLoading(true)
    try {
      const data = await api.confirmSetup(pA, pB)
      onConfirmed(data.entry_spread)
    } catch (e: any) { addToast(e?.message || 'Confirm failed') }
    setLoading(false)
  }

  async function handleReset() {
    await api.resetConfirm()
    setPriceA('')
    setPriceB('')
    onReset()
  }

  if (!setup) {
    return (
      <div className="bg-dark-800 border border-neutral-800 rounded-xl p-4 flex items-center justify-center min-h-[80px]">
        <p className="text-neutral-700 text-xs">{t('entry.setupFirst')}</p>
      </div>
    )
  }

  const inputClass = 'w-full bg-dark-900 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors tabular-nums'

  return (
    <div className="bg-dark-800 border border-neutral-800 rounded-xl p-4 space-y-3">
      <h2 className="text-xs font-semibold text-neutral-500 uppercase tracking-widest">{t('entry.title')}</h2>

      {/* Price A */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs text-neutral-500">{t('entry.legA')}</label>
          <span className="text-[10px] text-neutral-700 bg-neutral-800 px-1.5 py-0.5 rounded">
            {setup.exchange_a} · {setup.action_a}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            value={priceA}
            onChange={e => setPriceA(e.target.value)}
            step="any"
            min="0"
            className={inputClass}
            placeholder="0.00"
          />
          {currentPriceA != null && (
            <button
              type="button"
              onClick={() => setPriceA(String(currentPriceA))}
              className="flex-shrink-0 px-2 py-2 text-[10px] text-blue-400 border border-blue-500/30 hover:border-blue-500 hover:bg-blue-500/10 rounded-lg transition-colors"
              title={`${currentPriceA}`}
            >
              {t('entry.current')}
            </button>
          )}
        </div>
        {priceA && !(pA > 0) && <p className="text-red-400 text-xs">{t('entry.enterValidPrice')}</p>}
      </div>

      {/* Price B */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label className="text-xs text-neutral-500">{t('entry.legB')}</label>
          <span className="text-[10px] text-neutral-700 bg-neutral-800 px-1.5 py-0.5 rounded">
            {setup.exchange_b} · {setup.action_b}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            value={priceB}
            onChange={e => setPriceB(e.target.value)}
            step="any"
            min="0"
            className={inputClass}
            placeholder="0.00"
          />
          {currentPriceB != null && (
            <button
              type="button"
              onClick={() => setPriceB(String(currentPriceB))}
              className="flex-shrink-0 px-2 py-2 text-[10px] text-blue-400 border border-blue-500/30 hover:border-blue-500 hover:bg-blue-500/10 rounded-lg transition-colors"
              title={`${currentPriceB}`}
            >
              {t('entry.current')}
            </button>
          )}
        </div>
        {priceB && !(pB > 0) && <p className="text-red-400 text-xs">{t('entry.enterValidPrice')}</p>}
      </div>

      {/* Preview spread */}
      {previewSpread !== null && (
        <div className="rounded-lg px-3 py-2.5 bg-dark-900 border border-neutral-800">
          <p className="text-[10px] text-neutral-600 uppercase tracking-wider mb-0.5">{t('entry.preview')}</p>
          <p className={`text-xl font-bold tabular-nums ${previewSpread >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {previewSpread >= 0 ? '+' : ''}{previewSpread.toFixed(4)}%
          </p>
        </div>
      )}

      {/* Confirmed spread */}
      {confirmedSpread !== null && (
        <div className="rounded-lg px-3 py-2.5 bg-dark-900 border border-green-900/60">
          <p className="text-[10px] text-neutral-600 uppercase tracking-wider mb-0.5">{t('entry.confirmedEntry')}</p>
          <p className={`text-xl font-bold tabular-nums ${confirmedSpread >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {confirmedSpread >= 0 ? '+' : ''}{confirmedSpread.toFixed(4)}%
          </p>
          <p className="text-[10px] text-neutral-700 mt-1">{t('entry.shownAsDashedLine')}</p>
        </div>
      )}

      {/* Actions */}
      {!confirmedSpread ? (
        <button
          onClick={handleConfirm}
          disabled={loading || !(pA > 0) || !(pB > 0)}
          className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
        >
          {loading ? t('entry.confirming') : t('entry.confirmEntry')}
        </button>
      ) : (
        <button
          onClick={handleReset}
          className="w-full bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-300 font-medium py-2 rounded-lg text-sm transition-colors"
        >
          {t('entry.resetEntry')}
        </button>
      )}
    </div>
  )
}
