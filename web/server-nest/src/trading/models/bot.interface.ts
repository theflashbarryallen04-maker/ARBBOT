/** Trading mode for the arbitrage engine. */
export enum BotMode {
  OPEN = 'open',
  CLOSE = 'close',
  DUAL = 'dual',
}

/** Lifecycle status of a bot. */
export enum BotStatus {
  STOPPED = 'stopped',
  RUNNING = 'running',
  ERROR = 'error',
  PAUSED = 'paused',
}

/** Configuration for creating a bot. */
export interface BotConfig {
  coin: string;
  longExchange: string;
  shortExchange: string;
  mode: BotMode;
  chunkSize: string;
  totalSize: string;
  entrySpread: string;
  leverage: number;
  longCredentialId: number;
  shortCredentialId: number;
}

/** Persisted bot record from Supabase. */
export interface BotRecord {
  id: string;
  userId: string;
  config: BotConfig;
  status: BotStatus;
  filledTotal: string;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Result of a single chunk execution. */
export interface ChunkResult {
  filled: string;
  haltRequired: boolean;
  haltReason: string | null;
}

/** DTO for creating a bot via the API. */
export interface CreateBotDto {
  config: BotConfig;
  password: string;
}

/** DTO for starting a bot via the API. */
export interface StartBotDto {
  password: string;
}

/** A single bot log entry returned by the API. */
export interface BotLogEntry {
  timestamp: string;
  level: string;
  message: string;
}
