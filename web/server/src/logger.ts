import { logToDb } from './server-log'

const ts = () => new Date().toISOString()

/**
 * Extract source tag from message, e.g. "[Binance] foo" -> "Binance".
 * Falls back to "server" if no bracket tag found.
 */
function extractSource(msg: string): string {
  const match = msg.match(/^\[([^\]]+)\]/)
  return match ? match[1] : 'server'
}

/** Format extra args into a details string for DB storage. */
function formatDetails(args: unknown[]): string | undefined {
  if (args.length === 0) return undefined
  return args.map(a => {
    if (a instanceof Error) return `${a.name}: ${a.message}`
    if (typeof a === 'object' && a !== null) {
      try { return JSON.stringify(a) } catch { return String(a) }
    }
    return String(a)
  }).join(' ')
}

export const logger = {
  info(msg: string, ...args: unknown[]): void {
    console.info(`[INFO]  ${ts()} ${msg}`, ...args)
    logToDb('info', extractSource(msg), msg, formatDetails(args))
  },

  warn(msg: string, ...args: unknown[]): void {
    console.warn(`[WARN]  ${ts()} ${msg}`, ...args)
    logToDb('warn', extractSource(msg), msg, formatDetails(args))
  },

  error(msg: string, ...args: unknown[]): void {
    // Last numeric arg is treated as userId (if present)
    let userId: number | undefined
    const logArgs = [...args]
    if (logArgs.length > 0 && typeof logArgs[logArgs.length - 1] === 'number') {
      userId = logArgs.pop() as number
    }

    console.error(`[ERROR] ${ts()} ${msg}`, ...args)
    logToDb('error', extractSource(msg), msg, formatDetails(logArgs), userId)
  },
}
