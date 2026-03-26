import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './ui/Button'
import { Input } from './ui/Input'

interface Props {
  onConfirm: (password: string) => void
  onCancel: () => void
  loading: boolean
}

export default function StartBotModal({ onConfirm, onCancel, loading }: Props) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-dark-800 border border-border-subtle rounded-xl p-6 w-full max-w-sm mx-4">
        <h3 className="text-white text-base font-semibold mb-1">{t('trading.startBot')}</h3>
        <p className="text-white/40 text-xs mb-4">{t('trading.startPasswordHint')}</p>
        <Input
          type="password"
          autoFocus
          value={password}
          onChange={e => setPassword(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && password) onConfirm(password) }}
          placeholder={t('trading.passwordPlaceholder')}
          className="mb-4"
        />
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" onClick={() => onConfirm(password)} disabled={!password} loading={loading}>
            {t('trading.start')}
          </Button>
        </div>
      </div>
    </div>
  )
}
