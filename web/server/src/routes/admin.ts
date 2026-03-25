import { Router, Request, Response } from 'express'
import { db } from '../db'
import { getOnlineUserIds } from '../websocket'
import { logger } from '../logger'

export const router = Router()

// In-memory rate limiter: track failed attempts per IP
const failedAttempts = new Map<string, { count: number; blockedUntil: number }>()
const MAX_ATTEMPTS = 5
const BLOCK_MS = 15 * 60 * 1000 // 15 minutes

function getIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown'
}

function verifyAdmin(req: Request, res: Response): boolean {
  const ip = getIp(req)
  const now = Date.now()
  const entry = failedAttempts.get(ip)

  if (entry && entry.blockedUntil > now) {
    const minutesLeft = Math.ceil((entry.blockedUntil - now) / 60000)
    res.status(429).json({ error: `Too many attempts. Try again in ${minutesLeft} min.` })
    return false
  }

  const adminPass = req.headers['x-admin-password'] as string
  if (!adminPass || adminPass !== process.env.ADMIN_PASSWORD) {
    const current = entry && entry.blockedUntil <= now ? entry : { count: 0, blockedUntil: 0 }
    current.count++
    if (current.count >= MAX_ATTEMPTS) {
      current.blockedUntil = now + BLOCK_MS
      logger.warn(`[admin] IP ${ip} blocked after ${MAX_ATTEMPTS} failed attempts`)
    }
    failedAttempts.set(ip, current)
    res.status(401).json({ error: 'Invalid admin password' })
    return false
  }

  // Success — reset counter
  failedAttempts.delete(ip)
  return true
}

router.get('/users', (req: Request, res: Response) => {
  if (!verifyAdmin(req, res)) return
  const users = db.prepare('SELECT id, username, created_at, last_seen_at FROM users ORDER BY created_at DESC').all() as any[]
  const onlineIds = getOnlineUserIds()
  const result = users.map(u => ({
    ...u,
    is_online: onlineIds.has(u.id)
  }))
  res.json(result)
})

router.get('/stats', (req: Request, res: Response) => {
  if (!verifyAdmin(req, res)) return
  const total = (db.prepare('SELECT COUNT(*) as count FROM users').get() as any).count
  const onlineCount = getOnlineUserIds().size
  res.json({ total_users: total, online_now: onlineCount })
})
