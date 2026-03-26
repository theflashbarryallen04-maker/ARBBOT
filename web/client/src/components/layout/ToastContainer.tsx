import { useCallback, useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CheckCircle, XCircle, AlertTriangle, Info, X } from 'lucide-react'

type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface ToastMessage {
  id: string
  type: ToastType
  title: string
  message?: string
}

interface ToastContainerProps {
  toasts: ToastMessage[]
  onDismiss: (id: string) => void
}

const AUTO_CLOSE_MS = 5000

const TOAST_STYLES: Record<ToastType, { bg: string; border: string; icon: React.ElementType; iconColor: string }> = {
  success: { bg: 'bg-[rgba(45,212,160,0.08)]', border: 'border-[rgba(45,212,160,0.2)]', icon: CheckCircle, iconColor: 'text-[#2dd4a0]' },
  error:   { bg: 'bg-[rgba(240,84,110,0.08)]', border: 'border-[rgba(240,84,110,0.2)]', icon: XCircle, iconColor: 'text-[#f0546e]' },
  warning: { bg: 'bg-[rgba(232,179,57,0.08)]', border: 'border-[rgba(232,179,57,0.2)]', icon: AlertTriangle, iconColor: 'text-[#e8b339]' },
  info:    { bg: 'bg-[rgba(91,141,239,0.08)]', border: 'border-[rgba(91,141,239,0.2)]', icon: Info, iconColor: 'text-[#5b8def]' },
}

function ToastItem({ toast, onDismiss }: { toast: ToastMessage; onDismiss: (id: string) => void }) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const style = TOAST_STYLES[toast.type]
  const Icon = style.icon

  const startTimer = useCallback(() => {
    timerRef.current = setTimeout(() => onDismiss(toast.id), AUTO_CLOSE_MS)
  }, [toast.id, onDismiss])

  const pauseTimer = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null }
  }, [])

  useEffect(() => {
    startTimer()
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [startTimer])

  return (
    <motion.div
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      transition={{ duration: 0.2 }}
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
      className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-lg border shadow-lg max-w-[380px] w-full ${style.bg} ${style.border}`}
    >
      <Icon size={18} className={`flex-shrink-0 mt-0.5 ${style.iconColor}`} />
      <div className="flex-1 min-w-0">
        <div className="text-xs font-semibold text-[#e8e8ec]">{toast.title}</div>
        {toast.message && (
          <div className="text-[11px] text-[#8b8b96] mt-0.5">{toast.message}</div>
        )}
      </div>
      <button
        onClick={() => onDismiss(toast.id)}
        className="flex-shrink-0 text-[#55555f] hover:text-[#e8e8ec] transition-colors cursor-pointer"
        aria-label="Close"
      >
        <X size={14} />
      </button>
    </motion.div>
  )
}

export default function LayoutToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  if (toasts.length === 0) return null

  return (
    <div className="fixed top-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
      <AnimatePresence>
        {toasts.map(toast => (
          <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  )
}
