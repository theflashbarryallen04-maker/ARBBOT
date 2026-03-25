import { useLocation, useNavigate } from 'react-router-dom'

const NAV_ITEMS = [
  { path: '/', label: 'Dashboard' },
  { path: '/trading', label: 'Trading' },
  { path: '/monitoring', label: 'Monitoring' },
  { path: '/radar', label: 'Radar' },
  { path: '/credentials', label: 'Credentials' },
]

export default function Navigation() {
  const location = useLocation()
  const navigate = useNavigate()

  return (
    <nav className="flex items-center gap-1 bg-[#141414] border border-neutral-800 rounded-lg p-1">
      {NAV_ITEMS.map(item => {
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
            {item.label}
          </button>
        )
      })}
    </nav>
  )
}
