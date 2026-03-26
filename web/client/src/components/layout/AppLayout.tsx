import type { ReactNode } from 'react'
import Sidebar from './Sidebar'
import Header from './Header'
import MobileNav from './MobileNav'

interface AppLayoutProps {
  children: ReactNode
  breadcrumb?: string[]
}

export default function AppLayout({ children, breadcrumb }: AppLayoutProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] grid-rows-[56px_1fr] min-h-screen [grid-template-areas:'header''main'] md:[grid-template-areas:'sidebar_header''sidebar_main']">
      {/* Sidebar — desktop only */}
      <Sidebar />

      {/* Header — sticky top */}
      <div className="[grid-area:header]">
        <Header breadcrumb={breadcrumb} />
      </div>

      {/* Main content — scrollable */}
      <main className="[grid-area:main] overflow-y-auto p-6 md:pb-6 pb-20 min-h-0">
        {children}
      </main>

      {/* Mobile bottom nav */}
      <MobileNav />

      {/* Ambient glow — decorative */}
      <div
        className="fixed -top-[200px] -right-[200px] w-[600px] h-[600px] rounded-full pointer-events-none z-0"
        style={{
          background: 'radial-gradient(circle, rgba(212,168,67,0.08) 0%, transparent 70%)',
        }}
      />
    </div>
  )
}
