import { useTranslation } from 'react-i18next'
import { Button, Input } from './ui'

interface UnlockBarProps {
  password: string
  setPassword: (v: string) => void
  unlocked: boolean
  unlocking: boolean
  onUnlock: () => void
}

export default function UnlockBar({ password, setPassword, unlocked, unlocking, onUnlock }: UnlockBarProps) {
  const { t } = useTranslation()

  return (
    <div className="flex items-center gap-3 rounded-xl border border-border-subtle bg-dark-800 px-5 py-3 mb-5 flex-wrap">
      <svg className="text-gold shrink-0" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <rect x="3" y="8" width="12" height="8" rx="1.5" />
        <path d="M6 8V5.5a3 3 0 016 0V8" />
        <circle cx="9" cy="12.5" r="1" />
      </svg>
      <span className="text-xs font-medium text-white/50 whitespace-nowrap">
        {t('monitoring.encryptionPassword')}
      </span>
      <div className="flex-1 max-w-[320px]">
        <Input
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') onUnlock() }}
          placeholder={t('monitoring.vaultPassword')}
          className="h-8 text-xs"
          disabled={unlocked}
        />
      </div>
      {!unlocked && (
        <Button variant="primary" size="sm" onClick={onUnlock} loading={unlocking} disabled={!password}>
          {t('monitoring.unlock')}
        </Button>
      )}
      <span className={`text-[11px] font-mono whitespace-nowrap ${unlocked ? 'text-accent-green' : 'text-white/30'}`}>
        {unlocked ? t('monitoring.unlocked') : t('monitoring.locked')}
      </span>
    </div>
  )
}
