import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { LayoutGrid, Clock, Radio, BarChart3, MoreHorizontal } from 'lucide-react'

interface MobileNavItem {
  path: string
  labelKey: string
  icon: React.ElementType
}

const MOBILE_ITEMS: MobileNavItem[] = [
  { path: '/', labelKey: 'nav.dashboard', icon: LayoutGrid },
  { path: '/trading', labelKey: 'nav.trading', icon: Clock },
  { path: '/radar', labelKey: 'nav.radar', icon: Radio },
  { path: '/monitoring', labelKey: 'nav.monitoring', icon: BarChart3 },
]

const MORE_PATH = '/more'

function isActive(itemPath: string, currentPath: string): boolean {
  if (itemPath === '/') return currentPath === '/'
  return currentPath.startsWith(itemPath)
}

/** Checks if current path is on a page not in the main 4 tabs */
function isMoreActive(currentPath: string): boolean {
  return MOBILE_ITEMS.every(item => !isActive(item.path, currentPath))
}

export default function MobileNav() {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useTranslation()

  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-[#0a0a10] border-t border-[rgba(255,255,255,0.04)] px-2 py-1.5 z-50 flex justify-around">
      {MOBILE_ITEMS.map(item => {
        const active = isActive(item.path, location.pathname)
        const Icon = item.icon
        return (
          <button
            key={item.path}
            onClick={() => navigate(item.path)}
            className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-lg text-[9px] font-medium transition-colors bg-transparent border-none cursor-pointer
              ${active ? 'text-[#d4a843]' : 'text-[#55555f]'}`}
          >
            <Icon size={20} />
            {t(item.labelKey)}
          </button>
        )
      })}
      <button
        onClick={() => navigate('/credentials')}
        className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-lg text-[9px] font-medium transition-colors bg-transparent border-none cursor-pointer
          ${isMoreActive(location.pathname) ? 'text-[#d4a843]' : 'text-[#55555f]'}`}
      >
        <MoreHorizontal size={20} />
        {t('nav.menu')}
      </button>
    </nav>
  )
}
