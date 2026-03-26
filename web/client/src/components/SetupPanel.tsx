import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'

const ACTIONS = ['spot-buy', 'spot-sell', 'long', 'short'] as const
type Action = typeof ACTIONS[number]

const VALID_COMBOS: [Action, Action][] = [
  ['spot-buy', 'short'], ['spot-sell', 'long'],
  ['long', 'short'], ['spot-buy', 'spot-sell']
]

function isValidCombo(a: Action, b: Action) {
  return VALID_COMBOS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
}

const ACTION_LABEL: Record<Action, string> = {
  'spot-buy':  '↑ Spot Buy',
  'spot-sell': '↓ Spot Sell',
  'long':      '↗ Long',
  'short':     '↘ Short',
}

const ACTION_COLORS: Record<Action, { active: string; idle: string }> = {
  'spot-buy':  { active: 'bg-emerald-600 border-emerald-600 text-white', idle: 'border-neutral-700 text-neutral-500 hover:border-emerald-700 hover:text-emerald-400' },
  'spot-sell': { active: 'bg-rose-600 border-rose-600 text-white',      idle: 'border-neutral-700 text-neutral-500 hover:border-rose-700 hover:text-rose-400' },
  'long':      { active: 'bg-emerald-600 border-emerald-600 text-white', idle: 'border-neutral-700 text-neutral-500 hover:border-emerald-700 hover:text-emerald-400' },
  'short':     { active: 'bg-rose-600 border-rose-600 text-white',      idle: 'border-neutral-700 text-neutral-500 hover:border-rose-700 hover:text-rose-400' },
}

function availableActions(exchange: string | null, availability: Record<string, any>): Action[] {
  if (!exchange || !availability[exchange]) return []
  const ex = availability[exchange]
  const actions: Action[] = []
  if (ex.spot) actions.push('spot-buy', 'spot-sell')
  if (ex.futures) actions.push('long', 'short')
  return actions
}

interface Props {
  onSetupChange: (setup: any) => void
  initialSetup?: any
}

export default function SetupPanel({ onSetupChange, initialSetup }: Props) {
  const { t } = useTranslation()
  const [coin, setCoin] = useState(initialSetup?.coin || '')
  const [availability, setAvailability] = useState<Record<string, { spot: boolean; futures: boolean }>>({})
  const [exchangeA, setExchangeA] = useState(initialSetup?.exchange_a || '')
  const [actionA, setActionA] = useState<Action | ''>(initialSetup?.action_a || '')
  const [exchangeB, setExchangeB] = useState(initialSetup?.exchange_b || '')
  const [actionB, setActionB] = useState<Action | ''>(initialSetup?.action_b || '')

  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [loading, setLoading] = useState(false)
  const [locked, setLocked] = useState(!!initialSetup?.coin)
  const [legAUnlocked, setLegAUnlocked] = useState(false)
  const [legBUnlocked, setLegBUnlocked] = useState(false)
  const [setupDirty, setSetupDirty] = useState(false)
  const [error, setError] = useState('')
  const [checkError, setCheckError] = useState('')
  const checkAbortRef = useRef<AbortController | null>(null)

  // Sync form fields when initialSetup arrives asynchronously (after page load)
  useEffect(() => {
    if (!initialSetup?.coin) return
    setCoin(initialSetup.coin)
    setExchangeA(initialSetup.exchange_a || '')
    setActionA(initialSetup.action_a || '')
    setExchangeB(initialSetup.exchange_b || '')
    setActionB(initialSetup.action_b || '')
    setLocked(true)
    setLegAUnlocked(false)
    setLegBUnlocked(false)
    // Re-check availability so exchange dropdowns populate
    api.checkSymbol(initialSetup.coin).then(data => setAvailability(data)).catch((e: any) => console.warn('checkSymbol re-check failed:', e))
  }, [initialSetup?.coin, initialSetup?.exchange_a, initialSetup?.action_a, initialSetup?.exchange_b, initialSetup?.action_b])

  async function checkCoin(c: string) {
    if (!c || c.length < 2) return
    // Abort any in-flight check request
    checkAbortRef.current?.abort()
    const controller = new AbortController()
    checkAbortRef.current = controller
    setChecking(true)
    setChecked(false)
    setCheckError('')
    setLocked(false)
    setLegAUnlocked(false)
    setLegBUnlocked(false)
    setSetupDirty(false)
    setAvailability({})
    setExchangeA(''); setActionA(''); setExchangeB(''); setActionB('')
    try {
      const data = await api.checkSymbol(c, controller.signal)
      setAvailability(data)
      setChecked(true)
      const found = Object.values(data).filter((v: any) => v.spot || v.futures).length
      if (found === 0) setCheckError(t('setup.notFoundOnAny', { coin: c }))
    } catch (err: any) {
      if (err.name !== 'AbortError') setCheckError(err.message || 'Check failed.')
    }
    setChecking(false)
  }

  const availableExchanges = Object.entries(availability).filter(([, v]) => v.spot || v.futures)
  const actionsA = availableActions(exchangeA, availability)
  const actionsB = availableActions(exchangeB, availability)

  const typeOf = (a: Action) => (a === 'spot-buy' || a === 'spot-sell') ? 'spot' : 'futures'
  const isSameMarket = (a: Action, b: Action) => typeOf(a) === typeOf(b)

  function isActionBValid(act: Action) {
    if (!actionA) return true
    if (!isValidCombo(actionA as Action, act)) return false
    // Block same-exchange + same-market-type (e.g. OKX long + OKX short = always 0 spread)
    if (exchangeA && exchangeA === exchangeB && isSameMarket(actionA as Action, act)) return false
    return true
  }

  async function handleStart() {
    if (!coin || !exchangeA || !actionA || !exchangeB || !actionB) return setError(t('setup.fillAllFields'))
    if (!isValidCombo(actionA as Action, actionB as Action)) return setError(t('setup.invalidCombo'))
    if (exchangeA === exchangeB && isSameMarket(actionA as Action, actionB as Action)) return setError(t('setup.sameExchangeSameMarket'))
    setError('')
    setLoading(true)
    try {
      const setup = await api.putSetup({ coin: coin.toUpperCase(), exchange_a: exchangeA, action_a: actionA, exchange_b: exchangeB, action_b: actionB })
      setLocked(true)
      setLegAUnlocked(false)
      setLegBUnlocked(false)
      setSetupDirty(false)
      onSetupChange(setup)
    } catch (err: any) { setError(err.message) }
    setLoading(false)
  }

  const selectClass = 'w-full bg-dark-900 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors'
  const inputClass  = 'w-full bg-dark-900 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 transition-colors uppercase'

  return (
    <div className="bg-dark-800 border border-neutral-800 rounded-xl p-4 space-y-4">
      <h2 className="text-xs font-semibold text-neutral-500 uppercase tracking-widest">{t('setup.title')}</h2>

      {/* Coin */}
      <div className="space-y-2">
        <label className="block text-xs text-neutral-500">{t('setup.coin')}</label>
        <input
          type="text"
          value={coin}
          onChange={e => setCoin(e.target.value.toUpperCase())}
          onKeyDown={e => e.key === 'Enter' && checkCoin(coin)}
          className={inputClass}
          placeholder="BTC"
        />
        <button
          onClick={() => checkCoin(coin)}
          disabled={checking || coin.length < 2}
          className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium py-2 rounded-lg text-sm transition-colors"
        >
          {checking ? t('setup.checking') : t('setup.check')}
        </button>
        {checkError && <p className="text-red-400 text-xs">{checkError}</p>}
        {checked && !checkError && availableExchanges.length > 0 && (
          <p className="text-emerald-500 text-xs">{t('setup.foundOnExchanges', { count: availableExchanges.length })}</p>
        )}
      </div>

      {availableExchanges.length > 0 && (
        <div className="space-y-4">

          {/* Divider */}
          <div className="border-t border-neutral-800" />

          {/* Leg A */}
          <div className="space-y-2">
            <p className="text-xs text-neutral-600 uppercase tracking-wider font-medium">{t('setup.legA')}</p>
            <select value={exchangeA} onChange={e => { setExchangeA(e.target.value); setActionA(''); if (locked) setLegAUnlocked(true) }} className={selectClass}>
              <option value="">{t('setup.selectExchange')}</option>
              {availableExchanges.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </select>
            {exchangeA && (
              <div className="grid grid-cols-2 gap-1.5">
                {actionsA.map(action => {
                  const btnLocked = locked && !legAUnlocked
                  return (
                    <button
                      key={action}
                      onClick={() => { if (!btnLocked) { setActionA(action); if (!locked) setActionB(''); setSetupDirty(true) } }}
                      disabled={btnLocked}
                      className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                        btnLocked
                          ? actionA === action ? 'border-neutral-700 text-neutral-600 bg-neutral-800 cursor-not-allowed' : 'border-neutral-800 text-neutral-700 cursor-not-allowed'
                          : actionA === action ? ACTION_COLORS[action].active : ACTION_COLORS[action].idle
                      }`}
                    >
                      {ACTION_LABEL[action]}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-neutral-800" />

          {/* Leg B */}
          <div className="space-y-2">
            <p className="text-xs text-neutral-600 uppercase tracking-wider font-medium">{t('setup.legB')}</p>
            <select value={exchangeB} onChange={e => { setExchangeB(e.target.value); setActionB(''); if (locked) setLegBUnlocked(true) }} className={selectClass}>
              <option value="">{t('setup.selectExchange')}</option>
              {availableExchanges.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </select>
            {exchangeB && actionA && (
              <div className="grid grid-cols-2 gap-1.5">
                {actionsB.filter(isActionBValid).map(action => {
                  const btnLocked = locked && !legBUnlocked
                  return (
                    <button
                      key={action}
                      onClick={() => { if (!btnLocked) { setActionB(action); setSetupDirty(true) } }}
                      disabled={btnLocked}
                      className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                        btnLocked
                          ? actionB === action ? 'border-neutral-700 text-neutral-600 bg-neutral-800 cursor-not-allowed' : 'border-neutral-800 text-neutral-700 cursor-not-allowed'
                          : actionB === action ? ACTION_COLORS[action].active : ACTION_COLORS[action].idle
                      }`}
                    >
                      {ACTION_LABEL[action]}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {error && <p className="text-red-400 text-xs">{error}</p>}

      <button
        onClick={handleStart}
        disabled={(locked && !setupDirty) || loading || !coin || !exchangeA || !actionA || !exchangeB || !actionB}
        className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
      >
        {loading ? t('setup.starting') : t('setup.startMonitoring')}
      </button>
    </div>
  )
}
