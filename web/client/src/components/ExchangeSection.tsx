import { Card } from './ui/Card'
import { ExchangeDot } from './ui/ExchangeDot'
import CredentialCard from './CredentialCard'

interface Credential {
  id: number
  exchange: string
  label: string
  created_at: string
  verified: boolean
}

interface Props {
  exchange: string
  items: Credential[]
  onVerify: (id: number) => void
  onDelete: (id: number) => void
  onAdd: () => void
}

export default function ExchangeSection({ exchange, items, onVerify, onDelete, onAdd }: Props) {
  const count = items.length
  const label = count === 1 ? '1 key' : `${count} keys`

  return (
    <Card className="overflow-hidden">
      {/* Section header */}
      <div className="flex items-center gap-3 border-b border-border-subtle px-5 py-3.5">
        <ExchangeDot exchange={exchange} />
        <span className="ml-auto rounded bg-dark-700 px-2 py-0.5 font-mono text-[11px] text-white/30">
          {label}
        </span>
      </div>

      {/* Credential list or empty */}
      {count > 0 ? (
        <div className="flex flex-col gap-2 p-3">
          {items.map((cred) => (
            <CredentialCard key={cred.id} credential={cred} onVerify={onVerify} onDelete={onDelete} />
          ))}
        </div>
      ) : (
        <div className="py-6 text-center text-xs text-white/30">
          <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-[10px] border border-dashed border-border-medium bg-dark-700">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="text-white/20">
              <path d="M9 4v10M4 9h10" />
            </svg>
          </div>
          No credentials yet.
          <br />
          <button onClick={onAdd} className="mt-1 font-medium text-gold transition-colors hover:underline">
            Add your first key
          </button>
        </div>
      )}
    </Card>
  )
}
