import { useState, type FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { api } from '../lib/api'
import { setAuth } from '../lib/auth'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import AuthLayout from '../components/AuthLayout'

export default function Login() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const data = await api.login(username, password)
      setAuth(data.token, data.user.username, data.user.role)
      navigate('/')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold text-white/30 uppercase tracking-wide">
            Username
          </label>
          <Input
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            placeholder="Enter username"
            autoComplete="username"
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold text-white/30 uppercase tracking-wide">
            Password
          </label>
          <Input
            passwordToggle
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Enter password"
            autoComplete="current-password"
            required
          />
        </div>
        {error && <p className="text-accent-red text-xs">{error}</p>}
        <Button type="submit" loading={loading} className="w-full mt-1">
          {loading ? 'Signing in...' : 'Log In'}
        </Button>
      </form>
      <p className="text-center mt-5 text-[13px] text-white/30">
        Don&apos;t have an account?{' '}
        <Link to="/register" className="text-gold font-semibold hover:text-[#e8bc56] transition-colors">
          Register
        </Link>
      </p>
    </AuthLayout>
  )
}
