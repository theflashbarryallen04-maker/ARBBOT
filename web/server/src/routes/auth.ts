import { Router, Request, Response, NextFunction } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { db } from '../db'
import { logger } from '../logger'

export const router = Router()

if (!process.env.JWT_SECRET) {
  logger.error('[FATAL] JWT_SECRET environment variable is not set')
  process.exit(1)
}
const JWT_SECRET = () => process.env.JWT_SECRET!
const SITE_PASSWORD = () => process.env.SITE_PASSWORD || ''

// Rate limiting: max 10 failed login/register attempts per IP in 15 minutes
const authFailures = new Map<string, { count: number; blockedUntil: number }>()
const AUTH_MAX = 10
const AUTH_BLOCK_MS = 15 * 60 * 1000

function getIp(req: Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown'
}

function checkRateLimit(req: Request, res: Response): boolean {
  const ip = getIp(req)
  const now = Date.now()
  const entry = authFailures.get(ip)
  if (entry && entry.blockedUntil > now) {
    const minutesLeft = Math.ceil((entry.blockedUntil - now) / 60000)
    res.status(429).json({ error: `Too many attempts. Try again in ${minutesLeft} min.` })
    return false
  }
  return true
}

function recordFailure(req: Request) {
  const ip = getIp(req)
  const now = Date.now()
  const entry = authFailures.get(ip) || { count: 0, blockedUntil: 0 }
  if (entry.blockedUntil <= now) entry.count = 0
  entry.count++
  if (entry.count >= AUTH_MAX) {
    entry.blockedUntil = now + AUTH_BLOCK_MS
    logger.warn(`[auth] IP ${ip} blocked after ${AUTH_MAX} failed attempts`)
  }
  authFailures.set(ip, entry)
}

function clearFailures(req: Request) {
  authFailures.delete(getIp(req))
}

function signToken(userId: number): string {
  return jwt.sign({ userId }, JWT_SECRET(), { expiresIn: '7d' })
}

router.post('/register', async (req: Request, res: Response) => {
  if (!checkRateLimit(req, res)) return
  const { username, password } = req.body
  if (!username || !password) return void res.status(400).json({ error: 'Missing fields' })
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username)) return void res.status(400).json({ error: 'Username: 3-32 chars, letters/numbers/underscore only' })
  if (password !== SITE_PASSWORD()) {
    recordFailure(req)
    return void res.status(401).json({ error: 'Invalid site password' })
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username)
  if (existing) return void res.status(409).json({ error: 'Username already taken' })

  const hash = await bcrypt.hash(password, 10)
  const now = Math.floor(Date.now() / 1000)
  const result = db.prepare('INSERT INTO users (username, password_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?)').run(username, hash, now, now)
  const userId = result.lastInsertRowid as number

  const token = signToken(userId)
  const expiresAt = now + 7 * 24 * 3600
  db.prepare('INSERT INTO sessions (user_id, token, created_at, expires_at) VALUES (?, ?, ?, ?)').run(userId, token, now, expiresAt)

  res.json({ token, username })
})

router.post('/login', async (req: Request, res: Response) => {
  if (!checkRateLimit(req, res)) return
  const { username, password } = req.body
  if (!username || !password) return void res.status(400).json({ error: 'Missing fields' })

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as any
  if (!user) {
    recordFailure(req)
    return void res.status(401).json({ error: 'Invalid credentials' })
  }

  const valid = await bcrypt.compare(password, user.password_hash)
  if (!valid) {
    recordFailure(req)
    return void res.status(401).json({ error: 'Invalid credentials' })
  }
  clearFailures(req)

  const now = Math.floor(Date.now() / 1000)
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id)

  const token = signToken(user.id)
  const expiresAt = now + 7 * 24 * 3600
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id)
  db.prepare('INSERT INTO sessions (user_id, token, created_at, expires_at) VALUES (?, ?, ?, ?)').run(user.id, token, now, expiresAt)

  res.json({ token, username: user.username })
})

router.post('/logout', verifyToken, (req: Request, res: Response) => {
  const token = req.headers.authorization?.split(' ')[1]
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token)
  res.json({ ok: true })
})

router.get('/me', verifyToken, (req: Request, res: Response) => {
  res.json({ userId: (req as any).userId, username: (req as any).username })
})

export function verifyToken(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.split(' ')[1]
  if (!token) return void res.status(401).json({ error: 'No token' })

  try {
    const payload = jwt.verify(token, JWT_SECRET()) as { userId: number }
    const now = Math.floor(Date.now() / 1000)
    const session = db.prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?').get(token, now) as any
    if (!session) return void res.status(401).json({ error: 'Session expired' })

    const user = db.prepare('SELECT username FROM users WHERE id = ?').get(payload.userId) as any
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, payload.userId)

    ;(req as any).userId = payload.userId
    ;(req as any).username = user?.username
    next()
  } catch {
    return void res.status(401).json({ error: 'Invalid token' })
  }
}
