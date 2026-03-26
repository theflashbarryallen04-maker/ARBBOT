import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import { Card } from './ui/Card'

interface Props {
  onClose: () => void
  onSubmit: (password: string) => void
  loading: boolean
}

export default function VerifyCredentialModal({ onClose, onSubmit, loading }: Props) {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')

  function handleSubmit() {
    if (!password) return
    onSubmit(password)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#06060a]/85 backdrop-blur-sm">
      <Card className="w-full max-w-sm p-6 shadow-2xl">
        <h3 className="text-sm font-semibold text-white/90">{t('credentials.verifyTitle')}</h3>
        <p className="mb-4 mt-1 text-xs text-white/40">{t('credentials.verifyHint')}</p>
        <Input
          type="password"
          passwordToggle
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit() }}
          placeholder={t('credentials.password')}
          autoFocus
        />
        <div className="mt-4 flex items-center justify-end gap-3">
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={loading || !password} loading={loading}>
            {t('credentials.verify')}
          </Button>
        </div>
      </Card>
    </div>
  )
}
