import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getRole } from '../lib/auth'
import LanguageSwitcher from './LanguageSwitcher'

const NAV_ITEMS: { path: string; labelKey: string }[] = [
  { path: '/', labelKey: 'nav.dashboard' },
  { path: '/trading', labelKey: 'nav.trading' },
  { path: '/monitoring', labelKey: 'nav.monitoring' },
  { path: '/radar', labelKey: 'nav.radar' },
  { path: '/watchlist', labelKey: 'nav.watchlist' },
  { path: '/credentials', labelKey: 'nav.credentials' },
]

const ADMIN_ITEM = { path: '/admin', labelKey: 'nav.admin' }

export default function Navigation() {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation()

  const isAdmin = getRole() === 'admin'
  const items = isAdmin ? [...NAV_ITEMS, ADMIN_ITEM] : NAV_ITEMS

  return (
    <div className="hidden sm:flex items-center gap-2">
      <nav className="flex items-center gap-1 bg-[#141414] border border-neutral-800 rounded-lg p-1">
        {items.map(item => {
          const isActive = item.path === '/'
            ? location.pathname === '/'
            : location.pathname.startsWith(item.path)
          return (
            <button
              key={item.path}
              onClick={() => navigate(item.path)}
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-neutral-800 text-white'
                  : 'text-neutral-500 hover:text-neutral-300'
              }`}
            >
              {t(item.labelKey)}
            </button>
          )
        })}
      </nav>
      <LanguageSwitcher />
    </div>
  )
}
