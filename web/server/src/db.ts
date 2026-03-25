import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

const dbPath = process.env.DB_PATH || path.join(__dirname, '../data/kreaker.db')
const dbDir = path.dirname(dbPath)
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true })

export const db = new Database(dbPath)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    last_seen_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS setups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    coin TEXT,
    exchange_a TEXT,
    action_a TEXT,
    exchange_b TEXT,
    action_b TEXT,
    entry_price_a REAL,
    entry_price_b REAL,
    entry_spread REAL,
    confirmed_at INTEGER,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS spread_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    setup_id INTEGER NOT NULL REFERENCES setups(id) ON DELETE CASCADE,
    timestamp INTEGER NOT NULL,
    entry_spread REAL NOT NULL,
    exit_spread REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS funding_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exchange TEXT NOT NULL,
    symbol TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    funding_rate REAL NOT NULL,
    next_funding_time INTEGER NOT NULL,
    UNIQUE(exchange, symbol, next_funding_time)
  );

  CREATE TABLE IF NOT EXISTS server_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp INTEGER NOT NULL DEFAULT (unixepoch()),
    level TEXT NOT NULL,
    source TEXT NOT NULL,
    message TEXT NOT NULL,
    details TEXT,
    user_id INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_spread_history_setup_ts ON spread_history(setup_id, timestamp);
  CREATE INDEX IF NOT EXISTS idx_funding_exchange_symbol ON funding_history(exchange, symbol, timestamp);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_server_logs_timestamp ON server_logs(timestamp);
  CREATE INDEX IF NOT EXISTS idx_server_logs_level ON server_logs(level, timestamp);
`)

// Deduplicate spread_history then add unique constraint (safe to run on existing DB)
try {
  db.exec(`
    DELETE FROM spread_history WHERE id NOT IN (
      SELECT MIN(id) FROM spread_history GROUP BY setup_id, timestamp
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_spread_history_unique ON spread_history(setup_id, timestamp);
  `)
} catch {}

export function cleanupOldData() {
  const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 24 * 3600
  const sevenDaysAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 3600
  const now = Math.floor(Date.now() / 1000)
  db.prepare('DELETE FROM spread_history WHERE timestamp < ?').run(fiveDaysAgo)
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now)
  db.prepare('DELETE FROM server_logs WHERE timestamp < ?').run(sevenDaysAgo)
}

cleanupOldData()
setInterval(cleanupOldData, 3_600_000)
