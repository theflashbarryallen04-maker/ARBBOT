import { Router, Request, Response } from 'express'
import { db } from '../db'
import { verifyToken } from './auth'

export const router = Router()

/** GET /api/logs?limit=100&level=error&source=Binance */
router.get('/', verifyToken, (_req: Request, res: Response) => {
  const limit = Math.min(parseInt(String(_req.query.limit)) || 100, 1000)
  const level = _req.query.level as string | undefined
  const source = _req.query.source as string | undefined

  let sql = 'SELECT id, timestamp, level, source, message, details, user_id FROM server_logs'
  const conditions: string[] = []
  const params: unknown[] = []

  if (level) {
    conditions.push('level = ?')
    params.push(level)
  }
  if (source) {
    conditions.push('source LIKE ?')
    params.push(`%${source}%`)
  }

  if (conditions.length > 0) {
    sql += ' WHERE ' + conditions.join(' AND ')
  }
  sql += ' ORDER BY timestamp DESC, id DESC LIMIT ?'
  params.push(limit)

  const rows = db.prepare(sql).all(...params)
  res.json(rows)
})
