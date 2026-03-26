import { useState } from 'react'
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
  const [mobileOpen, setMobileOpen] = useState(false)

  const isAdmin = getRole() === 'admin'
  const items = isAdmin ? [...NAV_ITEMS, ADMIN_ITEM] : NAV_ITEMS

  function handleNavigate(path: string) {
    navigate(path)
    setMobileOpen(false)
  }

  return (
    <>
      {/* Desktop navigation */}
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

      {/* Mobile hamburger button */}
      <button
        className="sm:hidden flex items-center justify-center w-8 h-8 rounded border border-neutral-700 hover:border-neutral-500 text-neutral-400 hover:text-white transition-colors"
        onClick={() => setMobileOpen(v => !v)}
        aria-label={t('nav.menu')}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>

      {/* Mobile dropdown overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 sm:hidden" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          <div
            className="absolute top-12 left-0 right-0 bg-dark-900 border-b border-neutral-800 p-3 space-y-1"
            onClick={e => e.stopPropagation()}
          >
            {items.map(item => {
              const isActive = item.path === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.path)
              return (
                <button
                  key={item.path}
                  onClick={() => handleNavigate(item.path)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-neutral-800 text-white'
                      : 'text-neutral-400 hover:text-white hover:bg-neutral-800/50'
                  }`}
                >
                  {t(item.labelKey)}
                </button>
              )
            })}
            <div className="pt-2 border-t border-neutral-800 mt-2">
              <LanguageSwitcher />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
