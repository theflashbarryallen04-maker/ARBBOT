import { useState } from 'react'

interface BotLog {
  timestamp: string
  level: 'info' | 'warn' | 'error'
  message: string
}

interface Props {
  botId: number
}

const MOCK_LOGS: Record<number, BotLog[]> = {
  1: [
    { timestamp: new Date(Date.now() - 3500000).toISOString(), level: 'info', message: 'Bot started — opening positions on binance (long) / bybit (short)' },
    { timestamp: new Date(Date.now() - 2400000).toISOString(), level: 'info', message: 'Chunk filled: 100 USDT @ spread 0.026%' },
    { timestamp: new Date(Date.now() - 1200000).toISOString(), level: 'warn', message: 'Spread narrowed to 0.019% — pausing chunk execution' },
    { timestamp: new Date(Date.now() - 600000).toISOString(), level: 'info', message: 'Chunk filled: 100 USDT @ spread 0.031%' },
  ],
  2: [
    { timestamp: new Date(Date.now() - 86400000).toISOString(), level: 'info', message: 'Bot started — closing positions on okx (short) / gate (long)' },
    { timestamp: new Date(Date.now() - 82800000).toISOString(), level: 'error', message: 'Order rejected by gate: insufficient margin' },
    { timestamp: new Date(Date.now() - 80000000).toISOString(), level: 'info', message: 'Bot stopped by user' },
  ],
}

const LEVEL_STYLES: Record<BotLog['level'], string> = {
  info: 'text-neutral-400',
  warn: 'text-yellow-400',
  error: 'text-red-400',
}

const LEVEL_BADGES: Record<BotLog['level'], string> = {
  info: 'bg-neutral-700 text-neutral-300',
  warn: 'bg-yellow-500/15 text-yellow-400',
  error: 'bg-red-500/15 text-red-400',
}

export default function BotLogs({ botId }: Props) {
  const logs = MOCK_LOGS[botId] ?? []

  if (logs.length === 0) {
    return (
      <div className="px-4 py-3 text-neutral-500 text-xs">
        No logs available for this bot.
      </div>
    )
  }

  return (
    <div className="px-4 pb-4 space-y-1.5">
      {logs.map((log, i) => {
        const time = new Date(log.timestamp).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
        return (
          <div key={i} className="flex items-start gap-2 text-xs font-mono">
            <span className="text-neutral-600 flex-shrink-0">{time}</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold flex-shrink-0 ${LEVEL_BADGES[log.level]}`}>
              {log.level}
            </span>
            <span className={LEVEL_STYLES[log.level]}>{log.message}</span>
          </div>
        )
      })}
    </div>
  )
}
