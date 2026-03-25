import { useTranslation } from 'react-i18next'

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
    <div className="bg-dark-800 border border-neutral-800 rounded-xl p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full flex-shrink-0 ${
              credential.verified ? 'bg-green-500' : 'bg-neutral-600'
            }`}
          />
          <span className="text-white font-medium text-sm capitalize">
            {credential.exchange}
          </span>
        </div>
        <span className="text-neutral-500 text-xs">{displayDate}</span>
      </div>

      <p className="text-neutral-400 text-xs mb-4">
        {t('credentials.label')}: <span className="text-neutral-300">{credential.label}</span>
      </p>

      <div className="flex items-center gap-2">
        {!credential.verified && (
          <button
            onClick={() => onVerify(credential.id)}
            className="px-3 py-1.5 rounded text-sm text-blue-400 border border-blue-500/30 hover:border-blue-500 hover:bg-blue-500/10 transition-colors"
          >
            {t('credentials.verify')}
          </button>
        )}
        <button
          onClick={() => onDelete(credential.id)}
          className="px-3 py-1.5 rounded text-sm text-red-400 border border-red-500/30 hover:border-red-500 hover:bg-red-500/10 transition-colors"
        >
          {t('credentials.delete')}
        </button>
      </div>
    </div>
  )
}
