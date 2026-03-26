import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './ui/Button'
import { Input } from './ui/Input'

const EXCHANGES = [
  'binance', 'bybit', 'okx', 'gate', 'mexc', 'phemex', 'bingx', 'bitget', 'kucoin',
]

const PASSPHRASE_EXCHANGES = ['okx', 'kucoin', 'bitget']

export interface SavePayload {
  exchange: string
  label: string
  api_key: string
  api_secret: string
  passphrase?: string
  password: string
}

interface Props {
  onClose: () => void
  onSave: (data: SavePayload) => void
  defaultExchange?: string
}

export default function AddCredentialModal({ onClose, onSave, defaultExchange }: Props) {
  const { t } = useTranslation()
  const [exchange, setExchange] = useState(defaultExchange ?? EXCHANGES[0])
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#06060a]/85 px-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-border-subtle bg-dark-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <span className="text-sm font-semibold text-white/90">{t('credentials.addTitle')}</span>
          <button onClick={onClose} className="text-white/30 transition-colors hover:text-white/70">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3 3l8 8M11 3l-8 8" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-5">
          <Field label={t('credentials.exchange')}>
            <select
              value={exchange}
              onChange={(e) => setExchange(e.target.value)}
              className="h-10 w-full rounded-lg border border-border-medium bg-dark-700 px-3 text-sm capitalize text-white transition-colors focus:border-gold/50 focus:outline-none focus:ring-1 focus:ring-gold/30"
            >
              {EXCHANGES.map((ex) => (
                <option key={ex} value={ex} className="capitalize">{ex}</option>
              ))}
            </select>
          </Field>

          <Field label={t('credentials.label')}>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="main" required />
          </Field>

          <Field label={t('credentials.apiKey')}>
            <Input value={apiKey} onChange={(e) => setApiKey(e.target.value)} passwordToggle placeholder="Paste your API key..." required />
          </Field>

          <Field label={t('credentials.apiSecret')}>
            <Input value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} passwordToggle placeholder="Paste your API secret..." required />
          </Field>

          {needsPassphrase && (
            <Field label={t('credentials.passphrase')}>
              <Input value={passphrase} onChange={(e) => setPassphrase(e.target.value)} passwordToggle placeholder="API passphrase..." required />
            </Field>
          )}

          <Field label={t('credentials.password')}>
            <Input value={password} onChange={(e) => setPassword(e.target.value)} passwordToggle placeholder="Enter password to encrypt keys..." required />
          </Field>

          {/* Security notice */}
          <div className="flex gap-3 rounded-lg border border-border-subtle bg-dark-700/50 px-4 py-3">
            <svg className="mt-0.5 shrink-0 text-white/30" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <rect x="3" y="7" width="12" height="8" rx="1.5" /><path d="M6 7V5a3 3 0 016 0v2" /><circle cx="9" cy="11.5" r="1" />
            </svg>
            <p className="text-[11px] leading-relaxed text-white/40">
              <strong className="text-white/60">End-to-end encrypted.</strong>{' '}
              Keys are encrypted with your password using AES-256-GCM. We never store your password.
            </p>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {t('credentials.saveCredential')}
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-white/40">
        {label}
      </label>
      {children}
    </div>
  )
}
