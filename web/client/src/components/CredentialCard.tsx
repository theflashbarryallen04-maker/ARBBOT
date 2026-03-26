import { useTranslation } from 'react-i18next'
import { Badge } from './ui/Badge'

interface Credential {
  id: number
  exchange: string
  label: string
  created_at: string
  verified: boolean
}

interface Props {
  credential: Credential
  onVerify: (id: number) => void
  onDelete: (id: number) => void
}

export default function CredentialCard({ credential, onVerify, onDelete }: Props) {
  const { t } = useTranslation()
  const displayDate = new Date(credential.created_at).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })

  return (
    <div className="flex items-center gap-3.5 rounded-[10px] border border-border-subtle bg-dark-700 px-4 py-3.5 transition-all hover:border-border-medium hover:bg-dark-600">
      {/* Info */}
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-white/90">{credential.label}</div>
        <div className="mt-0.5 font-mono text-[11px] text-white/30">
          Created {displayDate}
        </div>
      </div>

      {/* Status badge */}
      <Badge variant={credential.verified ? 'success' : 'warning'} className="shrink-0">
        <span
          className={`mr-1 inline-block h-[5px] w-[5px] rounded-full ${
            credential.verified ? 'bg-accent-green' : 'bg-amber-400'
          }`}
        />
        {credential.verified ? t('credentials.connected') : t('credentials.notVerified')}
      </Badge>

      {/* Actions */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          onClick={() => onVerify(credential.id)}
          title={t('credentials.verify')}
          className="flex h-[30px] w-[30px] items-center justify-center rounded-md text-white/30 transition-colors hover:bg-dark-800 hover:text-white/70"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M3.5 7l2.5 2.5 4.5-5" />
          </svg>
        </button>
        <button
          onClick={() => onDelete(credential.id)}
          title={t('credentials.delete')}
          className="flex h-[30px] w-[30px] items-center justify-center rounded-md text-white/30 transition-colors hover:bg-accent-red/10 hover:text-accent-red"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M2.5 4h9M5 4V2.5h4V4M3.5 4v7.5a1 1 0 001 1h5a1 1 0 001-1V4" />
          </svg>
        </button>
      </div>
    </div>
  )
}
