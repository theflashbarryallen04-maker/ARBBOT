import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { clearAuth, getUsername } from '../lib/auth'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import AddCredentialModal from '../components/AddCredentialModal'
import CredentialCard from '../components/CredentialCard'
import KreackerLogo from '../components/KreackerLogo'
import Navigation from '../components/Navigation'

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

  useEffect(() => {
    api.listCredentials()
      .then(setCredentials)
      .catch((e: any) => addToast(e?.message || 'Failed to load credentials'))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function handleSave(data: any) {
    api.addCredential(data)
      .then(cred => {
        setCredentials(prev => [...prev, cred])
        setShowAddModal(false)
      })
      .catch((e: any) => addToast(e?.message || 'Failed to save credential'))
  }

  function handleVerify(id: number) {
    const pwd = prompt('Enter your account password to verify:')
    if (!pwd) return
    api.verifyCredential(id, pwd)
      .then(() => {
        setCredentials(prev => prev.map(c => c.id === id ? { ...c, verified: true } : c))
        addToast('Credential verified', 'credentials')
      })
      .catch((e: any) => addToast(e?.message || 'Verification failed', 'credentials'))
  }

  function handleDelete(id: number) {
    if (!confirm(t('credentials.deleteConfirm'))) return
    api.deleteCredential(id)
      .then(() => setCredentials(prev => prev.filter(c => c.id !== id)))
      .catch((e: any) => addToast(e?.message || 'Failed to delete credential', 'credentials'))
  }

  function handleLogout() {
    api.logout().catch(() => {})
    clearAuth()
    navigate('/login')
  }

  return (
    <div className="h-screen bg-dark-900 flex flex-col overflow-hidden">

      {/* ── Header ─────────────────────────────────────────── */}
      <header className="h-12 flex-shrink-0 border-b border-neutral-800 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <KreackerLogo />
        </div>

        <Navigation />

        <div className="flex items-center gap-3 min-w-0">
          <span className="text-neutral-600 text-xs truncate hidden sm:inline max-w-[120px]">{username}</span>
          <button
            onClick={handleLogout}
            className="text-xs text-neutral-500 hover:text-white transition-colors px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 flex-shrink-0"
          >
            {t('nav.logout')}
          </button>
        </div>
      </header>

      {/* ── Body ───────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-3 py-4 sm:p-6">

          {/* Page title + action */}
          <div className="flex items-center justify-between mb-6">
            <h1 className="text-xl font-semibold text-white">{t('credentials.title')}</h1>
            <button
              onClick={() => setShowAddModal(true)}
              className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
            >
              {t('credentials.add')}
            </button>
          </div>

          {/* Grid / empty state */}
          {credentials.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24">
              <p className="text-neutral-500 mb-4">{t('credentials.noCredentials')}</p>
              <button
                onClick={() => setShowAddModal(true)}
                className="px-3 py-1.5 rounded text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors"
              >
                {t('credentials.add')}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {credentials.map(cred => (
                <CredentialCard
                  key={cred.id}
                  credential={cred}
                  onVerify={handleVerify}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Add Modal ──────────────────────────────────────── */}
      {showAddModal && (
        <AddCredentialModal
          onClose={() => setShowAddModal(false)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
