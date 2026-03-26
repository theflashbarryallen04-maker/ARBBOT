import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LayoutGrid, Clock, Radio, Star,
  BarChart3, KeyRound, Shield, Plus,
} from 'lucide-react'
import { getUsername, getRole } from '../../lib/auth'

interface NavItem {
  path: string
  labelKey: string
  icon: React.ElementType
  badge?: string
  quickAdd?: boolean
  adminOnly?: boolean
}

const TRADING_ITEMS: NavItem[] = [
  { path: '/', labelKey: 'nav.dashboard', icon: LayoutGrid },
  { path: '/trading', labelKey: 'nav.trading', icon: Clock, badge: '2', quickAdd: true },
  { path: '/radar', labelKey: 'nav.radar', icon: Radio },
  { path: '/watchlist', labelKey: 'nav.watchlist', icon: Star },
]

const ACCOUNT_ITEMS: NavItem[] = [
  { path: '/monitoring', labelKey: 'nav.monitoring', icon: BarChart3 },
  { path: '/credentials', labelKey: 'nav.credentials', icon: KeyRound },
  { path: '/admin', labelKey: 'nav.admin', icon: Shield, adminOnly: true },
]

function isActive(itemPath: string, currentPath: string): boolean {
  if (itemPath === '/') return currentPath === '/'
  return currentPath.startsWith(itemPath)
}

function NavSection({ label, items }: { label: string; items: NavItem[] }) {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const role = getRole()

  const filtered = items.filter(item => !item.adminOnly || role === 'admin')

  return (
    <>
      <div className="px-3 pt-4 pb-1.5 text-[10px] font-semibold uppercase tracking-[1.5px] text-[#55555f]">
        {label}
      </div>
      {filtered.map(item => {
        const active = isActive(item.path, location.pathname)
        const Icon = item.icon
        return (
          <button
            key={item.path}
            onClick={() => navigate(item.path)}
            className={`relative flex items-center gap-2.5 w-full px-3 py-2 rounded-lg text-[13px] font-medium transition-all cursor-pointer
              ${active
                ? 'bg-[rgba(212,168,67,0.15)] text-[#d4a843]'
                : 'text-[#8b8b96] hover:bg-[#12121a] hover:text-[#e8e8ec]'
              }`}
          >
            {active && (
              <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r bg-[#d4a843]" />
            )}
            <Icon size={18} className={`flex-shrink-0 ${active ? 'opacity-100' : 'opacity-70'}`} />
            {t(item.labelKey)}
            {item.quickAdd && (
              <button
                onClick={e => { e.stopPropagation(); navigate('/trading') }}
                className="ml-auto w-5 h-5 rounded border border-[rgba(255,255,255,0.04)] bg-transparent text-[#55555f] text-[13px] font-semibold flex items-center justify-center hover:border-[#d4a843] hover:text-[#d4a843] hover:bg-[rgba(212,168,67,0.15)] transition-all"
                title="New Bot"
              >
                <Plus size={13} />
              </button>
            )}
            {item.badge && (
              <span className="ml-auto bg-[rgba(45,212,160,0.12)] text-[#2dd4a0] text-[10px] font-semibold font-mono px-1.5 py-0.5 rounded">
                {item.badge}
              </span>
            )}
          </button>
        )
      })}
    </>
  )
}

export default function Sidebar() {
  const username = getUsername() ?? 'User'
  const initial = username.charAt(0).toUpperCase()

  return (
    <aside className="hidden md:flex fixed top-0 left-0 w-[220px] h-screen flex-col bg-[#0a0a10] border-r border-[rgba(255,255,255,0.04)] z-40">
      {/* Logo */}
      <div className="h-14 flex items-center gap-2.5 px-5 border-b border-[rgba(255,255,255,0.04)] flex-shrink-0">
        <div className="w-7 h-7 rounded-md bg-gradient-to-br from-[#d4a843] to-[#b8862d] flex items-center justify-center font-mono font-bold text-sm text-[#06060a] relative overflow-hidden">
          K
          <span className="absolute inset-0 bg-gradient-to-b from-white/20 to-transparent rounded-[inherit]" />
        </div>
        <span className="font-bold text-[17px] tracking-[0.5px] text-[#e8e8ec]">
          <span className="text-[#d4a843]">K</span>reaker
        </span>
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 flex flex-col gap-0.5">
        <NavSection label="Trading" items={TRADING_ITEMS} />
        <NavSection label="Account" items={ACCOUNT_ITEMS} />
      </nav>

      {/* User profile */}
      <div className="border-t border-[rgba(255,255,255,0.04)] p-2.5 flex-shrink-0">
        <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-[#12121a] transition-colors cursor-pointer">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#1a1a25] to-[#252535] border-[1.5px] border-[rgba(255,255,255,0.08)] flex items-center justify-center text-xs font-semibold text-[#d4a843] flex-shrink-0">
            {initial}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold text-[#e8e8ec] truncate">{username}</div>
            <div className="flex items-center gap-1 text-[10px] text-[#55555f]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2dd4a0] shadow-[0_0_6px_#2dd4a0]" />
              Active
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}
