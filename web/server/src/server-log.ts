import { db } from './db'

type LogLevel = 'info' | 'warn' | 'error'
type NotifyFn = (userId: number, msg: object) => void

let _notifyFn: NotifyFn | null = null

/** Register the WS notifyUser function to avoid circular imports. */
export function registerNotify(fn: NotifyFn): void {
  _notifyFn = fn
}

const insertStmt = db.prepare(
  'INSERT INTO server_logs (timestamp, level, source, message, details, user_id) VALUES (?, ?, ?, ?, ?, ?)'
)

/**
 * Write a log entry to the server_logs table.
 * All levels are persisted. If level=error and userId is provided,
 * sends an error_event WS message to that specific user.
 */
export function logToDb(
  level: LogLevel,
  source: string,
  message: string,
  details?: string,
  userId?: number
): void {
  try {
    const now = Math.floor(Date.now() / 1000)
    insertStmt.run(now, level, source, message, details ?? null, userId ?? null)
  } catch (err: unknown) {
    // Fallback: never crash the app because of a logging failure
    console.error('[server-log] DB write failed:', err)
  }

  if (level === 'error' && userId && _notifyFn) {
    try {
      _notifyFn(userId, {
        type: 'error_event',
        source,
        message,
        timestamp: Math.floor(Date.now() / 1000)
      })
    } catch (err: unknown) {
      console.error('[server-log] notifyUser failed:', err)
    }
  }
}
