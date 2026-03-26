import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { Card } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'

interface AdminUser {
  id: number
  username: string
  role: string
  is_online: boolean
  last_seen_at: number
  created_at: number
  bots_count?: number
}

interface AdminStats {
  total_users: number
  online_now: number
  active_bots?: number
  errors_24h?: number
}

export default function Admin() {
  const { t } = useTranslation()
  const [password, setPassword] = useState('')
  const [authed, setAuthed] = useState(false)
  const [users, setUsers] = useState<AdminUser[]>([])
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'users' | 'logs'>('users')

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    try {
      const [u, s] = await Promise.all([api.adminUsers(password), api.adminStats(password)])
      setUsers(u)
      setStats(s)
      setAuthed(true)
    } catch {
      setError(t('admin.invalidPassword'))
    }
  }

  useEffect(() => {
    if (!authed) return
    async function loadData() {
      const [u, s] = await Promise.all([api.adminUsers(password), api.adminStats(password)])
      setUsers(u)
      setStats(s)
    }
    loadData()
    const interval = setInterval(loadData, 15000)
    return () => clearInterval(interval)
  }, [authed, password])

  if (!authed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-dark-900">
        <Card className="w-full max-w-sm p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <LockIcon />
            <h1 className="text-base font-semibold text-white">{t('admin.title')}</h1>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder={t('admin.password')} required />
            {error && <p className="text-xs text-accent-red">{error}</p>}
            <Button type="submit" className="w-full">{t('admin.login', 'Unlock')}</Button>
          </form>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-dark-900 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Stats row */}
        {stats && <StatsRow stats={stats} />}

        {/* Tabs */}
        <div className="flex gap-1 border-b border-border-subtle pb-px">
          <TabButton active={tab === 'users'} onClick={() => setTab('users')}>Users</TabButton>
          <TabButton active={tab === 'logs'} onClick={() => setTab('logs')}>Server Logs</TabButton>
        </div>

        {/* Tab content */}
        {tab === 'users' && <UsersTable users={users} />}
        {tab === 'logs' && <LogsPlaceholder />}
      </div>
    </div>
  )
}

function StatsRow({ stats }: { stats: AdminStats }) {
  const items: { label: string; value: number | string; color?: string; sub?: string }[] = [
    { label: 'Total Users', value: stats.total_users },
    { label: 'Online', value: stats.online_now, color: 'text-accent-green' },
    { label: 'Active Bots', value: stats.active_bots ?? '--' },
    { label: 'Errors 24h', value: stats.errors_24h ?? 0, color: (stats.errors_24h ?? 0) > 0 ? 'text-accent-red' : undefined },
  ]
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {items.map(s => (
        <Card key={s.label} className="p-4">
          <div className="text-[10px] uppercase tracking-wider text-white/30 mb-1">{s.label}</div>
          <div className={`text-xl font-bold font-mono ${s.color ?? 'text-white'}`}>{s.value}</div>
        </Card>
      ))}
    </div>
  )
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-xs font-medium transition-colors border-b-2 -mb-px ${
        active ? 'text-gold border-gold' : 'text-white/40 border-transparent hover:text-white/60'
      }`}
    >
      {children}
    </button>
  )
}

function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString()
}

const ROLE_VARIANT: Record<string, 'warning' | 'info' | 'default'> = {
  admin: 'warning',
  vip: 'info',
  user: 'default',
}

function UsersTable({ users }: { users: AdminUser[] }) {
  const { t } = useTranslation()
  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-subtle">
              {['Username', 'Role', 'Status', 'Last Seen', 'Bots', 'Registered'].map(h => (
                <th key={h} className="text-left px-4 py-3 text-[11px] uppercase tracking-wider text-white/30 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map(user => (
              <tr key={user.id} className="border-b border-border-subtle/50 hover:bg-white/[0.02] transition-colors">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-7 w-7 items-center justify-center rounded-md bg-white/5 text-[11px] font-bold text-white/60">{user.username.charAt(0).toUpperCase()}</div>
                    <span className="text-white font-medium">{user.username}</span>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <Badge variant={ROLE_VARIANT[user.role] ?? 'default'}>{user.role.toUpperCase()}</Badge>
                </td>
                <td className="px-4 py-3">
                  <span className="flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${user.is_online ? 'bg-accent-green animate-pulse' : 'bg-white/20'}`} />
                    <span className={`text-xs ${user.is_online ? 'text-accent-green' : 'text-white/30'}`}>
                      {user.is_online ? t('admin.online') : t('admin.offline')}
                    </span>
                  </span>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-white/50">{formatDate(user.last_seen_at)}</td>
                <td className="px-4 py-3 font-mono text-xs text-white/50 text-center">{user.bots_count ?? 0}</td>
                <td className="px-4 py-3 font-mono text-xs text-white/50">{formatDate(user.created_at)}</td>
              </tr>
            ))}
            {users.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-white/20 text-sm">{t('admin.noUsers')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function LogsPlaceholder() {
  return (
    <Card className="p-8 flex items-center justify-center"><span className="text-sm text-white/20">Server logs — coming soon</span></Card>
  )
}
function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" className="text-gold flex-shrink-0">
      <rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5 7V5a3 3 0 016 0v2" />
    </svg>
  )
}
