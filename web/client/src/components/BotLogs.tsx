import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'

interface BotLog {
  timestamp: string
  level: 'info' | 'warn' | 'error'
  message: string
}

interface Props {
  botId: number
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
  const [logs, setLogs] = useState<BotLog[]>([])
  const [loading, setLoading] = useState(true)
  const { t } = useTranslation()

  useEffect(() => {
    api.getBotLogs(botId)
      .then(setLogs)
      .catch(() => setLogs([]))
      .finally(() => setLoading(false))
  }, [botId])

  if (loading) {
    return (
      <div className="px-4 py-3 text-neutral-500 text-xs">
        {t('botLogs.loading')}
      </div>
    )
  }

  if (logs.length === 0) {
    return (
      <div className="px-4 py-3 text-neutral-500 text-xs">
        {t('botLogs.empty')}
      </div>
    )
  }

  return (
    <div className="px-4 pb-4 space-y-1.5">
      {logs.map((log, i) => {
        const level = log.level in LEVEL_BADGES ? log.level : 'info'
        const time = new Date(log.timestamp).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
        return (
          <div key={i} className="flex items-start gap-2 text-xs font-mono">
            <span className="text-neutral-600 flex-shrink-0">{time}</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-semibold flex-shrink-0 ${LEVEL_BADGES[level]}`}>
              {level}
            </span>
            <span className={LEVEL_STYLES[level]}>{log.message}</span>
          </div>
        )
      })}
    </div>
  )
}
