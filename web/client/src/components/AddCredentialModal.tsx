import { useState, FormEvent } from 'react'

const EXCHANGES = [
  'binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin',
]

const PASSPHRASE_EXCHANGES = ['okx', 'kucoin', 'bitget']

interface Props {
  onClose: () => void
  onSave: (data: any) => void
}

export default function AddCredentialModal({ onClose, onSave }: Props) {
  const [exchange, setExchange] = useState(EXCHANGES[0])
  const [label, setLabel] = useState('main')
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [password, setPassword] = useState('')

  const needsPassphrase = PASSPHRASE_EXCHANGES.includes(exchange)

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    onSave({
      exchange,
      label,
      api_key: apiKey,
      api_secret: apiSecret,
      ...(needsPassphrase ? { passphrase } : {}),
      password,
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div className="w-full max-w-md bg-dark-800 border border-neutral-800 rounded-xl p-4 sm:p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-white mb-5">Add API Credentials</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Exchange */}
          <div>
            <label className="block text-xs text-neutral-400 mb-1">Exchange</label>
            <select
              value={exchange}
              onChange={e => setExchange(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 capitalize"
            >
              {EXCHANGES.map(ex => (
                <option key={ex} value={ex} className="capitalize">{ex}</option>
              ))}
            </select>
          </div>

          {/* Label */}
          <div>
            <label className="block text-xs text-neutral-400 mb-1">Label</label>
            <input
              type="text"
              value={label}
              onChange={e => setLabel(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="main"
              required
            />
          </div>

          {/* API Key */}
          <div>
            <label className="block text-xs text-neutral-400 mb-1">API Key</label>
            <input
              type="text"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="Your API key"
              required
            />
          </div>

          {/* API Secret */}
          <div>
            <label className="block text-xs text-neutral-400 mb-1">API Secret</label>
            <input
              type="text"
              value={apiSecret}
              onChange={e => setApiSecret(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="Your API secret"
              required
            />
          </div>

          {/* Passphrase (conditional) */}
          {needsPassphrase && (
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Passphrase</label>
              <input
                type="text"
                value={passphrase}
                onChange={e => setPassphrase(e.target.value)}
                className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                placeholder="Exchange API passphrase"
                required
              />
            </div>
          )}

          {/* Password */}
          <div>
            <label className="block text-xs text-neutral-400 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="••••••••"
              required
            />
            <p className="text-neutral-500 text-[11px] mt-1">
              Used to encrypt your keys. Server never stores it.
            </p>
          </div>

          {/* Actions */}
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded text-sm text-neutral-400 border border-neutral-700 hover:border-neutral-500 hover:text-neutral-200 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
