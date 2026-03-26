import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import AddCredentialModal, { type SavePayload } from '../components/AddCredentialModal'
import ExchangeSection from '../components/ExchangeSection'
import VerifyCredentialModal from '../components/VerifyCredentialModal'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'
import { Button } from '../components/ui/Button'

const EXCHANGES = [
  'binance', 'bybit', 'phemex', 'okx', 'gate', 'mexc', 'bingx', 'bitget', 'kucoin',
]

interface Credential {
  id: number
  exchange: string
  label: string
  created_at: string
  verified: boolean
}

export default function Credentials() {
  const navigate = useNavigate()
  const username = getUsername()
  const { addToast } = useToast()
  const { t } = useTranslation()

  const [credentials, setCredentials] = useState<Credential[]>([])
  const [showAddModal, setShowAddModal] = useState(false)
  const [addExchange, setAddExchange] = useState<string | undefined>()
  const [verifyId, setVerifyId] = useState<number | null>(null)
  const [verifying, setVerifying] = useState(false)

  useEffect(() => {
    api.listCredentials()
      .then(setCredentials)
      .catch((e: Error) => addToast(e?.message || 'Failed to load credentials'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const grouped = EXCHANGES.map((ex) => ({
    exchange: ex,
    items: credentials.filter((c) => c.exchange.toLowerCase() === ex),
  }))

  function handleSave(data: SavePayload) {
    api.addCredential(data)
      .then((cred: Credential) => {
        setCredentials((prev) => [...prev, cred])
        setShowAddModal(false)
      })
      .catch((e: Error) => addToast(e?.message || 'Failed to save credential'))
  }

  function handleVerifySubmit(password: string) {
    if (verifyId == null) return
    setVerifying(true)
    api.verifyCredential(verifyId, password)
      .then(() => {
        setCredentials((prev) => prev.map((c) => (c.id === verifyId ? { ...c, verified: true } : c)))
        addToast(t('credentials.verifiedSuccess'), 'credentials')
        setVerifyId(null)
      })
      .catch((e: Error) => addToast(e?.message || t('credentials.verifyFailed'), 'credentials'))
      .finally(() => setVerifying(false))
  }

  function handleDelete(id: number) {
    if (!confirm(t('credentials.deleteConfirm'))) return
    api.deleteCredential(id)
      .then(() => setCredentials((prev) => prev.filter((c) => c.id !== id)))
      .catch((e: Error) => addToast(e?.message || 'Failed to delete credential', 'credentials'))
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  function openAddForExchange(ex: string) {
    setAddExchange(ex)
    setShowAddModal(true)
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-dark-900">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-neutral-800 px-3 sm:gap-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-3"><KreackerLogo /></div>
        <Navigation />
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden max-w-[120px] truncate text-xs text-neutral-600 sm:inline">{username}</span>
          <button onClick={handleLogout} className="shrink-0 rounded border border-neutral-800 px-2 py-1 text-xs text-neutral-500 transition-colors hover:border-neutral-600 hover:text-white">
            {t('nav.logout')}
          </button>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
          {/* Page header */}
          <div className="mb-7 flex items-start justify-between">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white/90">{t('credentials.vaultTitle')}</h1>
              <p className="mt-1 text-[13px] text-white/30">{t('credentials.vaultDesc')}</p>
            </div>
            <Button size="sm" onClick={() => { setAddExchange(undefined); setShowAddModal(true) }}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M7 2v10M2 7h10" /></svg>
              {t('credentials.newCredential')}
            </Button>
          </div>

          {/* Exchange grid */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {grouped.map(({ exchange, items }) => (
              <ExchangeSection
                key={exchange}
                exchange={exchange}
                items={items}
                onVerify={setVerifyId}
                onDelete={handleDelete}
                onAdd={() => openAddForExchange(exchange)}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Add modal */}
      {showAddModal && (
        <AddCredentialModal
          onClose={() => setShowAddModal(false)}
          onSave={handleSave}
          defaultExchange={addExchange}
        />
      )}

      {/* Verify modal */}
      {verifyId != null && (
        <VerifyCredentialModal
          onClose={() => setVerifyId(null)}
          onSubmit={handleVerifySubmit}
          loading={verifying}
        />
      )}
    </div>
  )
}
