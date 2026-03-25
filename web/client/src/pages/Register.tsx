import { useState, FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { setAuth } from '../lib/auth'

export default function Register() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [sitePassword, setSitePassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const { t } = useTranslation()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = await api.register(username, password, sitePassword)
      setAuth(data.token, data.user.username, data.user.role)
      navigate('/')
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-dark-900">
      <div className="w-full max-w-sm p-8 bg-dark-800 rounded-xl border border-neutral-800">
        <h1 className="text-2xl font-bold text-white mb-2">{t('auth.register')}</h1>
        <p className="text-neutral-500 text-sm mb-8">{t('auth.subtitle')}</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('auth.username')}</label>
            <input
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="your_username"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('auth.password')}</label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="••••••••"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-neutral-400 mb-1">{t('auth.sitePassword')}</label>
            <input
              type="password"
              value={sitePassword}
              onChange={e => setSitePassword(e.target.value)}
              className="w-full bg-dark-700 border border-neutral-700 rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-blue-500"
              placeholder="••••••••"
              required
            />
          </div>

          {error && <p className="text-red-400 text-xs">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white font-medium py-2 rounded-lg text-sm transition-colors"
          >
            {loading ? t('auth.registering') : t('auth.registerBtn')}
          </button>
        </form>

        <p className="text-neutral-500 text-xs text-center mt-6">
          {t('auth.haveAccount')}{' '}
          <Link to="/login" className="text-blue-400 hover:text-blue-300">{t('auth.loginBtn')}</Link>
        </p>
      </div>
    </div>
  )
}
