import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import path from 'path'
import { createServer } from 'http'
import { db } from './db'
import { router as authRouter } from './routes/auth'
import { router as adminRouter } from './routes/admin'
import { router as setupRouter } from './routes/setup'
import { router as symbolsRouter } from './routes/symbols'
import { router as logsRouter } from './routes/logs'
import { initWebSocket, initBackgroundSubscriptions } from './websocket'
import { logger } from './logger'

// Load all exchange adapters
import './exchanges/index'

const app = express()
const PORT = parseInt(process.env.PORT || '3001')

app.use(cors({ origin: true, credentials: true }))
app.use(express.json())

// API routes
app.use('/api/auth', authRouter)
app.use('/api/admin', adminRouter)
app.use('/api/setup', setupRouter)
app.use('/api/symbols', symbolsRouter)
app.use('/api/logs', logsRouter)

app.get('/api/health', (_req, res) => res.json({ ok: true, timestamp: Date.now() }))

// Serve React build in production
const clientDist = path.join(__dirname, '../../client/dist')
app.use(express.static(clientDist))
app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')))

const server = createServer(app)
initWebSocket(server)

server.listen(PORT, () => {
  logger.info(`Kreaker server running on port ${PORT}`)
  initBackgroundSubscriptions()
})
