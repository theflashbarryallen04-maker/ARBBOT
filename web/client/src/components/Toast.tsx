import { useEffect, useRef, useCallback } from 'react'

const AUTO_DISMISS_MS = 10000

interface Props {
  id: string
  message: string
  source?: string
  onDismiss: (id: string) => void
}

export default function Toast({ id, message, source, onDismiss }: Props) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const remainingRef = useRef(AUTO_DISMISS_MS)
  const startedAtRef = useRef(Date.now())

  const startTimer = useCallback(() => {
    startedAtRef.current = Date.now()
    timerRef.current = setTimeout(() => onDismiss(id), remainingRef.current)
  }, [id, onDismiss])

  const pauseTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const elapsed = Date.now() - startedAtRef.current
    remainingRef.current = Math.max(remainingRef.current - elapsed, 500)
  }, [])

  useEffect(() => {
    startTimer()
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [startTimer])

  return (
    <div
      className="animate-slide-in bg-red-950/90 border border-red-800 rounded-lg px-4 py-3 shadow-lg max-w-[400px] w-full pointer-events-auto"
      onMouseEnter={pauseTimer}
      onMouseLeave={startTimer}
    >
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          {source && (
            <p className="text-[10px] text-red-400/70 uppercase tracking-wider mb-0.5 select-text cursor-text">
              {source}
            </p>
          )}
          <p
            className="text-sm text-red-100 break-words select-text cursor-text"
            style={{ overflowWrap: 'break-word', maxHeight: '4.5em', overflowY: 'auto' }}
          >
            {message}
          </p>
        </div>
        <button
          onClick={() => onDismiss(id)}
          className="flex-shrink-0 text-red-400/60 hover:text-red-300 transition-colors text-sm leading-none mt-0.5 cursor-pointer"
          aria-label="Close"
        >
          x
        </button>
      </div>
    </div>
  )
}
