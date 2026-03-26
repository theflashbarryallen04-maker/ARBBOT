import { type ReactNode } from 'react'
import { motion } from 'framer-motion'

function AuthBackground() {
  return (
    <>
      <div className="fixed inset-0 pointer-events-none z-0"
        style={{
          backgroundImage: [
            'radial-gradient(circle at 20% 50%, rgba(212,168,67,0.03) 0%, transparent 50%)',
            'radial-gradient(circle at 80% 20%, rgba(45,212,160,0.02) 0%, transparent 50%)',
            'repeating-linear-gradient(0deg, transparent, transparent 60px, rgba(255,255,255,0.015) 60px, rgba(255,255,255,0.015) 61px)',
            'repeating-linear-gradient(90deg, transparent, transparent 60px, rgba(255,255,255,0.015) 60px, rgba(255,255,255,0.015) 61px)',
          ].join(', '),
        }}
      />
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        <div className="absolute w-[600px] h-[600px] -top-[20%] -left-[10%] rounded-full blur-[80px] opacity-50"
          style={{ background: 'radial-gradient(circle, rgba(212,168,67,0.06) 0%, transparent 70%)' }} />
        <div className="absolute w-[500px] h-[500px] -bottom-[15%] -right-[10%] rounded-full blur-[80px] opacity-50"
          style={{ background: 'radial-gradient(circle, rgba(91,141,239,0.04) 0%, transparent 70%)' }} />
      </div>
    </>
  )
}

function KreakerLogo() {
  return (
    <div className="flex flex-col items-center gap-3 mb-8">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-[10px] bg-gradient-to-br from-gold to-[#b8862d] flex items-center justify-center font-mono font-bold text-xl text-dark-900 relative overflow-hidden shrink-0">
          K
          <div className="absolute inset-0 rounded-[inherit] bg-gradient-to-b from-white/20 to-transparent" />
        </div>
        <span className="font-display font-bold text-[26px] tracking-wide text-white">
          <span className="text-gold">K</span>reaker
        </span>
      </div>
      <span className="text-xs font-medium tracking-[2px] uppercase text-white/30">
        Funding Rate Arbitrage Platform
      </span>
    </div>
  )
}

interface AuthLayoutProps {
  children: ReactNode
}

export default function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen flex items-center justify-center">
      <AuthBackground />
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="relative z-10 w-full max-w-[420px] px-5"
      >
        <div className="relative bg-dark-700 border border-border-subtle rounded-2xl px-9 pt-10 pb-9 overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-gold to-transparent" />
          <KreakerLogo />
          {children}
          <div className="text-center mt-6 pt-5 border-t border-border-subtle">
            <p className="text-[11px] text-white/20 font-mono tracking-wide">kreaker v0.1</p>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
