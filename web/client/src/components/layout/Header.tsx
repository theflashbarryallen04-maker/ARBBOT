import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Settings, Moon } from 'lucide-react'
import LanguageSwitcher from '../LanguageSwitcher'

interface HeaderProps {
  breadcrumb?: string[]
}

const ROUTE_TITLE_MAP: Record<string, string> = {
  '/': 'nav.dashboard',
  '/trading': 'nav.trading',
  '/radar': 'nav.radar',
  '/watchlist': 'nav.watchlist',
  '/monitoring': 'nav.monitoring',
  '/credentials': 'nav.credentials',
  '/admin': 'nav.admin',
}

function getPageTitleKey(pathname: string): string {
  const exact = ROUTE_TITLE_MAP[pathname]
  if (exact) return exact

  const match = Object.keys(ROUTE_TITLE_MAP).find(
    key => key !== '/' && pathname.startsWith(key)
  )
  return match ? ROUTE_TITLE_MAP[match] : 'nav.dashboard'
}

function ConnectionPill() {
  return (
    <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium font-mono bg-[rgba(45,212,160,0.12)] text-[#2dd4a0] border border-[rgba(45,212,160,0.15)]">
      <span className="w-[5px] h-[5px] rounded-full bg-[#2dd4a0] animate-pulse" />
      Live
    </div>
  )
}

export default function Header({ breadcrumb }: HeaderProps) {
  const location = useLocation()
  const { t } = useTranslation()
  const titleKey = getPageTitleKey(location.pathname)

  return (
    <header className="sticky top-0 z-30 h-14 flex items-center justify-between px-6 border-b border-[rgba(255,255,255,0.04)] bg-[rgba(10,10,16,0.85)] backdrop-blur-[20px]">
      {/* Left side */}
      <div className="flex items-center gap-4">
        <span className="text-[15px] font-semibold text-[#e8e8ec]">
          {t(titleKey)}
        </span>
        {breadcrumb && breadcrumb.length > 0 && (
          <div className="hidden md:flex items-center gap-1.5 text-xs text-[#55555f]">
            {breadcrumb.map((segment, i) => (
              <span key={i} className="flex items-center gap-1.5">
                <span className="text-[#3a3a42]">{i === 0 ? '/' : '\u00b7'}</span>
                <span>{segment}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Right side */}
      <div className="flex items-center gap-2">
        <ConnectionPill />
        <LanguageSwitcher />
        <button
          className="w-[34px] h-[34px] rounded-lg border border-[rgba(255,255,255,0.04)] bg-transparent text-[#8b8b96] flex items-center justify-center hover:bg-[#12121a] hover:border-[rgba(255,255,255,0.08)] hover:text-[#e8e8ec] transition-all"
          aria-label="Toggle theme"
        >
          <Moon size={16} />
        </button>
        <button
          className="w-[34px] h-[34px] rounded-lg border border-[rgba(255,255,255,0.04)] bg-transparent text-[#8b8b96] flex items-center justify-center hover:bg-[#12121a] hover:border-[rgba(255,255,255,0.08)] hover:text-[#e8e8ec] transition-all"
          aria-label="Settings"
        >
          <Settings size={16} />
        </button>
      </div>
    </header>
  )
}
