import { useState, FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

const EXCHANGES = [
  'binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin',
]

const PASSPHRASE_EXCHANGES = ['okx', 'kucoin', 'bitget']

interface Props {
  onClose: () => void
  onSave: (data: any) => void
}

export default function AddCredentialModal({ onClose, onSave }: Props) {
  const { t } = useTranslation()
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
      exchange, label,
      api_key: apiKey, api_secret: apiSecret,
      ...(needsPassphrase ? { passphrase } : {}),
      password,
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div className="w-full max-w-md bg-dark-800 border border-neutral-800 rounded-xl p-4 sm:p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-white mb-5">{t('credentials.add')}</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('credentials.exchange')}</label>
            <select
              value={exchange} onChange={e => setExchange(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500 capitalize"
            >
              {EXCHANGES.map(ex => (<option key={ex} value={ex} className="capitalize">{ex}</option>))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('credentials.label')}</label>
            <input type="text" value={label} onChange={e => setLabel(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="main" required />
          </div>

          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('credentials.apiKey')}</label>
            <input type="text" value={apiKey} onChange={e => setApiKey(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              required />
          </div>

          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('credentials.apiSecret')}</label>
            <input type="password" value={apiSecret} onChange={e => setApiSecret(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              required />
          </div>

          {needsPassphrase && (
            <div>
              <label className="block text-xs text-neutral-400 mb-1">{t('credentials.passphrase')}</label>
              <input type="password" value={passphrase} onChange={e => setPassphrase(e.target.value)}
                className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
                required />
            </div>
          )}

          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('credentials.password')}</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="••••••••" required />
            <p className="text-neutral-500 text-[11px] mt-1">{t('credentials.passwordHint')}</p>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 pt-2">
            <button type="button" onClick={onClose}
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded text-sm text-neutral-400 border border-neutral-700 hover:border-neutral-500 hover:text-neutral-200 transition-colors">
              {t('common.cancel')}
            </button>
            <button type="submit"
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors">
              {t('common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
