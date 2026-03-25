import { createContext, useContext, useState, useCallback, ReactNode, createElement } from 'react'
import ToastContainer from '../components/ToastContainer'

export interface ToastItem {
  id: string
  message: string
  source?: string
  createdAt: number
}

interface ToastContextValue {
  addToast: (message: string, source?: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

const MAX_TOASTS = 10
let counter = 0

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const addToast = useCallback((message: string, source?: string) => {
    const id = `toast-${++counter}-${Date.now()}`
    const item: ToastItem = { id, message, source, createdAt: Date.now() }
    setToasts(prev => [...prev, item].slice(-MAX_TOASTS))
  }, [])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  return createElement(
    ToastContext.Provider,
    { value: { addToast } },
    children,
    createElement(ToastContainer, { toasts, onDismiss: removeToast })
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
