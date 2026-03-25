import { Router, Request, Response } from 'express'
import { getAllExchanges } from '../exchanges/index'
import { verifyToken } from './auth'
import { logger } from '../logger'

export const router = Router()

const CACHE_TTL_MS = 2 * 60 * 1000 // 2 minutes
const symbolCache = new Map<string, { data: any; expiresAt: number }>()

async function checkWithTimeout(fn: () => Promise<any>, ms = 8000) {
  return Promise.race([
    fn(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
  ])
}

router.get('/check', verifyToken, async (req: Request, res: Response) => {
  const coin = (req.query.coin as string)?.toUpperCase()
  if (!coin || !/^[A-Z0-9]{2,20}$/.test(coin)) {
    return void res.status(400).json({ error: 'Invalid coin symbol' })
  }

  const cached = symbolCache.get(coin)
  if (cached && cached.expiresAt > Date.now()) {
    return void res.json(cached.data)
  }

  const exchanges = getAllExchanges()
  const results = await Promise.allSettled(
    exchanges.map(async (ex) => {
      const availability = await checkWithTimeout(() => ex.checkSymbol(coin)) as any
      return { name: ex.name, ...availability, supportedTypes: ex.supportedTypes }
    })
  )

  const availability: Record<string, { spot: boolean; futures: boolean; supportedTypes: string[] }> = {}
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      availability[exchanges[i].name] = r.value
    } else {
      logger.warn(`[symbols] ${exchanges[i].name} check failed for ${coin}:`, (r as any).reason?.message)
      availability[exchanges[i].name] = { spot: false, futures: false, supportedTypes: exchanges[i].supportedTypes }
    }
  })

  symbolCache.set(coin, { data: availability, expiresAt: Date.now() + CACHE_TTL_MS })
  logger.info(`[symbols] ${coin} availability:`, JSON.stringify(availability))
  res.json(availability)
})
