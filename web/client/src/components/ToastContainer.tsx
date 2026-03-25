import Toast from './Toast'
import type { ToastItem } from '../hooks/useToast'

interface Props {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
}

export default function ToastContainer({ toasts, onDismiss }: Props) {
  if (toasts.length === 0) return null

  return (
    <div
      className="fixed top-4 right-4 z-50 flex flex-col gap-2 pointer-events-none"
      style={{ maxHeight: 'calc(100vh - 2rem)' }}
    >
      {toasts.map(t => (
        <Toast
          key={t.id}
          id={t.id}
          message={t.message}
          source={t.source}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  )
}
