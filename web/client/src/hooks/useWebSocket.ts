import { useEffect, useRef, useCallback, useState } from 'react'
import { getToken } from '../lib/auth'

export type WsMessage =
  | { type: 'ready' }
  | { type: 'auth_ok'; userId: string }
  | { type: 'auth_error'; message: string }
  | { type: 'spread_update'; entrySpread: number; exitSpread: number }
  | { type: 'price_update'; exchange: string; symbol: string; marketType: string; bid: number; ask: number }
  | { type: 'funding_update'; exchange: string; symbol: string; rate: number; nextTime: number; intervalHours?: number }
  | { type: 'backfill_done'; setupId: string | number }
  | { type: 'error_event'; source: string; message: string; timestamp: number }
  | { type: 'bot_update'; botId: number; status?: string; filledSize?: number; currentSpread?: number }

type MessageHandler = (msg: WsMessage) => void

const PING_INTERVAL_MS = 20_000
const STALE_TIMEOUT_MS = 30_000

export function useWebSocket(onMessage: MessageHandler) {
  const wsRef = useRef<WebSocket | null>(null)
  const reconnectAttemptRef = useRef(0)
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>()
  const pingTimer = useRef<ReturnType<typeof setInterval>>()
  const staleTimer = useRef<ReturnType<typeof setTimeout>>()
  const [connected, setConnected] = useState(false)
  const [reconnectCount, setReconnectCount] = useState(0)
  const onMessageRef = useRef(onMessage)
  onMessageRef.current = onMessage

  const clearHeartbeat = useCallback(() => {
    clearInterval(pingTimer.current)
    clearTimeout(staleTimer.current)
  }, [])

  const resetStaleTimer = useCallback(() => {
    clearTimeout(staleTimer.current)
    staleTimer.current = setTimeout(() => {
      // No messages for 30s — connection is likely dead, force reconnect
      wsRef.current?.close()
    }, STALE_TIMEOUT_MS)
  }, [])

  const connect = useCallback(() => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const wsUrl = (import.meta.env.VITE_WS_URL as string | undefined)
      ?? `${proto}://${window.location.host}/ws`
    const ws = new WebSocket(wsUrl)
    wsRef.current = ws

    ws.onopen = () => {
      reconnectAttemptRef.current = 0
      setReconnectCount(0)
      setConnected(true)
      const token = getToken()
      if (token) {
        ws.send(JSON.stringify({ type: 'auth', token }))
      }
      // Start heartbeat ping every 20s to keep connection alive
      clearHeartbeat()
      pingTimer.current = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping' }))
        }
      }, PING_INTERVAL_MS)
      resetStaleTimer()
    }

    ws.onmessage = (e) => {
      resetStaleTimer()
      try {
        const parsed = JSON.parse(e.data) as Record<string, unknown>
        // Ignore pong responses — they only serve to reset the stale timer
        if (parsed.type === 'pong') return
        onMessageRef.current(parsed as WsMessage)
      } catch (_e: unknown) { console.warn('[ws] Malformed JSON from server:', _e) }
    }

    ws.onclose = () => {
      clearHeartbeat()
      setConnected(false)
      const delay = Math.min(1000 * Math.pow(2, reconnectAttemptRef.current), 30000)
      reconnectAttemptRef.current++
      setReconnectCount(reconnectAttemptRef.current)
      reconnectTimer.current = setTimeout(connect, delay)
    }

    ws.onerror = () => ws.close()
  }, [clearHeartbeat, resetStaleTimer])

  useEffect(() => {
    connect()
    return () => {
      clearTimeout(reconnectTimer.current)
      clearHeartbeat()
      wsRef.current?.close()
    }
  }, [connect, clearHeartbeat])

  const send = useCallback((msg: object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg))
    }
  }, [])

  return { send, connected, reconnectCount }
}
