import { useState, type FormEvent } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { api } from '../lib/api'
import { setAuth } from '../lib/auth'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import AuthLayout from '../components/AuthLayout'

export default function Register() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [sitePassword, setSitePassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }
    setLoading(true)
    try {
      const data = await api.register(username, password, sitePassword)
      setAuth(data.token, data.user.username, data.user.role)
      navigate('/')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Registration failed')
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
            placeholder="3-32 chars, letters, digits, _"
            autoComplete="username"
            minLength={3}
            maxLength={32}
            pattern="[a-zA-Z0-9_]{3,32}"
            required
          />
          <span className="text-[11px] text-white/30 italic -mt-0.5">
            Alphanumeric and underscore only
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold text-white/30 uppercase tracking-wide">
            Password
          </label>
          <Input
            passwordToggle
            value={password}
            onChange={e => setPassword(e.target.value)}
            placeholder="Create password"
            autoComplete="new-password"
            minLength={6}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold text-white/30 uppercase tracking-wide">
            Confirm Password
          </label>
          <Input
            passwordToggle
            value={confirmPassword}
            onChange={e => setConfirmPassword(e.target.value)}
            placeholder="Repeat password"
            autoComplete="new-password"
            minLength={6}
            required
          />
        </div>
        <div className="flex items-center gap-3 my-1">
          <div className="flex-1 h-px bg-border-subtle" />
          <span className="text-[10px] font-semibold tracking-wider uppercase text-white/20">
            Invitation
          </span>
          <div className="flex-1 h-px bg-border-subtle" />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] font-semibold text-white/30 uppercase tracking-wide">
            Site Password
          </label>
          <Input
            passwordToggle
            value={sitePassword}
            onChange={e => setSitePassword(e.target.value)}
            placeholder="Invitation code"
            required
          />
          <span className="text-[11px] text-white/30 italic -mt-0.5">
            Invitation code required to register
          </span>
        </div>
        {error && <p className="text-accent-red text-xs">{error}</p>}
        <Button type="submit" loading={loading} className="w-full mt-1">
          {loading ? 'Registering...' : 'Create Account'}
        </Button>
      </form>
      <p className="text-center mt-5 text-[13px] text-white/30">
        Already have an account?{' '}
        <Link to="/login" className="text-gold font-semibold hover:text-[#e8bc56] transition-colors">
          Log In
        </Link>
      </p>
    </AuthLayout>
  )
}
