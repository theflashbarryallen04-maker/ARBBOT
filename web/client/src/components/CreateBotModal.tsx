import { useState, FormEvent } from 'react'

const EXCHANGES = [
  'binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin',
]

const ACTIONS = ['long', 'short']
const MODES = ['open', 'close', 'dual']

interface Props {
  onClose: () => void
  onCreate: (data: any) => void
}

export default function CreateBotModal({ onClose, onCreate }: Props) {
  const [coin, setCoin] = useState('BTC')
  const [exchangeA, setExchangeA] = useState(EXCHANGES[0])
  const [actionA, setActionA] = useState(ACTIONS[0])
  const [exchangeB, setExchangeB] = useState(EXCHANGES[1])
  const [actionB, setActionB] = useState(ACTIONS[1])
  const [mode, setMode] = useState(MODES[0])
  const [leverage, setLeverage] = useState(5)
  const [chunkSize, setChunkSize] = useState(100)
  const [totalSize, setTotalSize] = useState(1000)
  const [entrySpread, setEntrySpread] = useState(0.025)
  const [password, setPassword] = useState('')

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    onCreate({
      coin: coin.toUpperCase(),
      exchangeA,
      actionA,
      exchangeB,
      actionB,
      mode,
      leverage,
      chunkSize,
      totalSize,
      entrySpread,
      password,
    })
  }

  const inputCls = 'w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500'
  const selectCls = `${inputCls} capitalize`
  const labelCls = 'block text-xs text-neutral-400 mb-1'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="w-full max-w-lg bg-dark-800 border border-neutral-800 rounded-xl p-6 shadow-xl max-h-[90vh] overflow-y-auto">
        <h2 className="text-lg font-semibold text-white mb-5">Create Bot</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Coin */}
          <div>
            <label className={labelCls}>Coin</label>
            <input
              type="text"
              value={coin}
              onChange={e => setCoin(e.target.value)}
              className={inputCls}
              placeholder="BTC"
              required
            />
          </div>

          {/* Exchange A + Action A */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Exchange A</label>
              <select value={exchangeA} onChange={e => setExchangeA(e.target.value)} className={selectCls}>
                {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Action A</label>
              <select value={actionA} onChange={e => setActionA(e.target.value)} className={selectCls}>
                {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          {/* Exchange B + Action B */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Exchange B</label>
              <select value={exchangeB} onChange={e => setExchangeB(e.target.value)} className={selectCls}>
                {EXCHANGES.map(ex => <option key={ex} value={ex}>{ex}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Action B</label>
              <select value={actionB} onChange={e => setActionB(e.target.value)} className={selectCls}>
                {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          {/* Mode */}
          <div>
            <label className={labelCls}>Mode</label>
            <select value={mode} onChange={e => setMode(e.target.value)} className={selectCls}>
              {MODES.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>

          {/* Leverage + Chunk Size */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Leverage</label>
              <input
                type="number"
                min={1}
                max={20}
                value={leverage}
                onChange={e => setLeverage(Number(e.target.value))}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Chunk Size (USDT)</label>
              <input
                type="number"
                min={1}
                value={chunkSize}
                onChange={e => setChunkSize(Number(e.target.value))}
                className={inputCls}
                required
              />
            </div>
          </div>

          {/* Total Size + Entry Spread */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>Total Size (USDT)</label>
              <input
                type="number"
                min={1}
                value={totalSize}
                onChange={e => setTotalSize(Number(e.target.value))}
                className={inputCls}
                required
              />
            </div>
            <div>
              <label className={labelCls}>Entry Spread %</label>
              <input
                type="number"
                step={0.001}
                min={0}
                value={entrySpread}
                onChange={e => setEntrySpread(Number(e.target.value))}
                className={inputCls}
                required
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <label className={labelCls}>Password</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className={inputCls}
              placeholder="••••••••"
              required
            />
            <p className="text-neutral-500 text-[11px] mt-1">
              Used to decrypt your stored credentials.
            </p>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-sm text-neutral-400 border border-neutral-700 hover:border-neutral-500 hover:text-neutral-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
            >
              Create
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
