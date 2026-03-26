import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'

export default function Admin() {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [authed, setAuthed] = useState(false)
  const [users, setUsers] = useState<any[]>([])
  const [stats, setStats] = useState<{ total_users: number; online_now: number } | null>(null)
  const [error, setError] = useState('')

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      const [u, s] = await Promise.all([
        api.adminUsers(password),
        api.adminStats(password)
      ])
      setUsers(u)
      setStats(s)
      setAuthed(true)
    } catch {
      setError(t('admin.invalidPassword'))
    }
  }

  async function loadData() {
    const [u, s] = await Promise.all([
      api.adminUsers(password),
      api.adminStats(password)
    ])
    setUsers(u)
    setStats(s)
  }

  useEffect(() => {
    if (!authed) return
    loadData()
    const interval = setInterval(loadData, 15000)
    return () => clearInterval(interval)
  }, [authed])

  function formatDate(ts: number) {
    return new Date(ts * 1000).toLocaleString()
  }

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-900">
        <div className="w-full max-w-sm p-8 bg-dark-800 rounded-xl border border-neutral-800">
          <h1 className="text-xl font-bold text-white mb-6">{t('admin.title')}</h1>
          <form onSubmit={handleLogin} className="space-y-4">
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder={t('admin.password')}
              required
            />
            {error && <p className="text-red-400 text-xs">{error}</p>}
            <button type="submit" className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 rounded-lg text-sm">
              {t('admin.login')}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-dark-900 p-6">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-xl font-bold text-white">{t('admin.title')}</h1>
          {stats && (
            <div className="flex gap-4">
              <div className="bg-dark-800 border border-neutral-800 rounded-lg px-4 py-2 text-center">
                <p className="text-2xl font-bold text-white">{stats.total_users}</p>
                <p className="text-xs text-neutral-500">{t('admin.totalUsers')}</p>
              </div>
              <div className="bg-dark-800 border border-green-900 rounded-lg px-4 py-2 text-center">
                <p className="text-2xl font-bold text-green-400">{stats.online_now}</p>
                <p className="text-xs text-neutral-500">{t('admin.onlineNow')}</p>
              </div>
            </div>
          )}
        </div>

        <div className="bg-dark-800 rounded-xl border border-neutral-800 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-neutral-800">
                <th className="text-left px-4 py-3 text-neutral-400 font-medium">{t('admin.status')}</th>
                <th className="text-left px-4 py-3 text-neutral-400 font-medium">{t('admin.username')}</th>
                <th className="text-left px-4 py-3 text-neutral-400 font-medium">{t('admin.registered')}</th>
                <th className="text-left px-4 py-3 text-neutral-400 font-medium">{t('admin.lastSeen')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map(user => (
                <tr key={user.id} className="border-b border-neutral-800/50 hover:bg-dark-700/50">
                  <td className="px-4 py-3">
                    {user.is_online
                      ? <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" /> <span className="text-green-400">{t('admin.online')}</span></span>
                      : <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-neutral-600" /> <span className="text-neutral-500">{t('admin.offline')}</span></span>
                    }
                  </td>
                  <td className="px-4 py-3 text-white font-medium">{user.username}</td>
                  <td className="px-4 py-3 text-neutral-400">{formatDate(user.created_at)}</td>
                  <td className="px-4 py-3 text-neutral-400">{formatDate(user.last_seen_at)}</td>
                </tr>
              ))}
              {users.length === 0 && (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-neutral-600">{t('admin.noUsers')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
