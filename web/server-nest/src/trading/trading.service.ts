import Decimal from 'decimal.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { CredentialsService } from '../credentials/credentials.service';
import { WsGateway } from '../ws/ws.gateway';
import { ArbitrageEngine, EngineConfig } from './engine/arbitrage-engine';
import { ProgressUpdate } from './engine/types';
import { BotConfig, BotLogEntry, BotMode, BotRecord, BotStatus } from './models/bot.interface';
import { MAX_BOTS_PER_USER } from './constants';

const BOTS_TABLE = 'bots';
const BOT_LOGS_TABLE = 'bot_logs';

interface CcxtConstructor {
  new (cfg: Record<string, unknown>): Record<string, unknown>;
}

@Injectable()
export class TradingService implements OnModuleInit {
  private readonly logger = new Logger(TradingService.name);
  private readonly runningEngines = new Map<string, ArbitrageEngine>();
  /** Maps botId to BotConfig for duplicate-pair detection among running bots. */
  private readonly runningBotConfigs = new Map<string, BotConfig>();
  /** Maps botId to userId for WS notifications from background engine. */
  private readonly botOwners = new Map<string, string>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly credentials: CredentialsService,
    private readonly wsGateway: WsGateway,
  ) {}

  /**
   * On server startup, reset any bots stuck in 'running' status.
   * After a restart (e.g. Railway cold start) the in-memory engine Map is empty,
   * but Supabase may still show bots as 'running'. Mark them as 'error' so the
   * user knows they need to restart manually.
   */
  async onModuleInit(): Promise<void> {
    try {
      const { data, error } = await this.supabase.getClient()
        .from(BOTS_TABLE)
        .select('id')
        .eq('status', BotStatus.RUNNING);

      if (error) {
        this.logger.error(`Failed to query running bots on startup: ${error.message}`);
        return;
      }

      const staleBots = data ?? [];
      if (staleBots.length === 0) return;

      const ids = staleBots.map((row: Record<string, unknown>) => String(row['id']));
      this.logger.warn(`Found ${ids.length} bot(s) stuck in 'running' after restart: ${ids.join(', ')}`);

      const errorMsg = 'Server restarted — bot stopped. Please restart manually.';
      const { error: updateError } = await this.supabase.getClient()
        .from(BOTS_TABLE)
        .update({ status: BotStatus.ERROR, error_message: errorMsg, updated_at: new Date().toISOString() })
        .eq('status', BotStatus.RUNNING);

      if (updateError) {
        this.logger.error(`Failed to reset stale bots: ${updateError.message}`);
      } else {
        this.logger.log(`Reset ${ids.length} stale bot(s) to 'error' status.`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`onModuleInit error: ${msg}`);
    }
  }

  /** Create a new bot record in Supabase. */
  async create(userId: string, config: BotConfig): Promise<BotRecord> {
    if (await this.countBots(userId) >= MAX_BOTS_PER_USER) {
      throw new BadRequestException(`Maximum ${MAX_BOTS_PER_USER} bots per user`);
    }
    const { data, error } = await this.supabase.getClient()
      .from(BOTS_TABLE)
      .insert({ user_id: userId, config, status: BotStatus.STOPPED, filled_size: '0', error_message: null })
      .select('*').single();
    if (error) {
      this.logger.error(`Failed to create bot: ${error.message}`);
      throw new BadRequestException(`Failed to create bot: ${error.message}`);
    }
    return this.mapRow(data);
  }

  /** Start a stopped bot. Decrypts credentials, creates engine, runs it. */
  async start(userId: string, botId: string, password: string): Promise<void> {
    if (this.runningEngines.has(botId)) {
      throw new BadRequestException('Bot is already running');
    }

    const bot = await this.getOne(userId, botId);
    if (bot.status === BotStatus.RUNNING) {
      throw new BadRequestException('Bot is already running');
    }

    // Prevent two bots from running on the same pair (coin + exchanges)
    const alreadyRunning = [...this.runningBotConfigs.entries()].some(
      ([id, cfg]) =>
        id !== botId &&
        cfg.coin === bot.config.coin &&
        cfg.longExchange === bot.config.longExchange &&
        cfg.shortExchange === bot.config.shortExchange,
    );
    if (alreadyRunning) {
      throw new BadRequestException(
        `Another bot is already running on ${bot.config.coin} (${bot.config.longExchange}/${bot.config.shortExchange})`,
      );
    }

    const config = bot.config;
    const ccxt = await import('ccxt');

    const longKeys = await this.credentials.decrypt(userId, config.longCredentialId, password);
    const shortKeys = await this.credentials.decrypt(userId, config.shortCredentialId, password);

    const longEx = this.createCcxtInstance(ccxt, config.longExchange, longKeys);
    const shortEx = this.createCcxtInstance(ccxt, config.shortExchange, shortKeys);

    const symbol = `${config.coin}/USDT:USDT`;
    const engineConfig: EngineConfig = {
      botId,
      symbol,
      mode: config.mode as BotMode,
      totalSize: new Decimal(config.totalSize),
      chunkSize: new Decimal(config.chunkSize),
      targetSpread: new Decimal(config.entrySpread),
      leverage: config.leverage,
    };

    const engine = new ArbitrageEngine(
      longEx as never,
      shortEx as never,
      engineConfig,
      (id, level, message) => this.writeLog(id, level, message),
      (update: ProgressUpdate) => this.handleEngineProgress(userId, update),
    );

    this.runningEngines.set(botId, engine);
    this.runningBotConfigs.set(botId, config);
    this.botOwners.set(botId, userId);
    await this.updateStatus(botId, BotStatus.RUNNING);
    this.emitBotUpdate(userId, botId, { status: BotStatus.RUNNING });

    // Run engine in background — do not await
    engine.start().catch(async (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Engine ${botId} crashed: ${msg}`);
      await this.updateStatus(botId, BotStatus.ERROR, msg);
      this.runningEngines.delete(botId);
      this.runningBotConfigs.delete(botId);
      this.emitBotUpdate(userId, botId, { status: BotStatus.ERROR });
      this.emitErrorEvent(userId, 'trading-engine', msg);
    });
  }

  /** Stop a running bot. */
  async stop(userId: string, botId: string): Promise<void> {
    await this.getOne(userId, botId);

    const engine = this.runningEngines.get(botId);
    if (!engine) {
      throw new BadRequestException('Bot is not running');
    }

    await engine.stop();
    this.runningEngines.delete(botId);
    this.runningBotConfigs.delete(botId);
    await this.updateStatus(botId, BotStatus.STOPPED);
    this.emitBotUpdate(userId, botId, { status: BotStatus.STOPPED });
    this.botOwners.delete(botId);
  }

  /** Get all bots for a user. */
  async getAll(userId: string): Promise<BotRecord[]> {
    const { data, error } = await this.supabase.getClient()
      .from(BOTS_TABLE).select('*').eq('user_id', userId).order('created_at', { ascending: false });
    if (error) throw new BadRequestException(`Failed to list bots: ${error.message}`);
    return (data ?? []).map((row: Record<string, unknown>) => this.mapRow(row));
  }

  /** Get a single bot by ID with ownership check. */
  async getOne(userId: string, botId: string): Promise<BotRecord> {
    const { data, error } = await this.supabase.getClient()
      .from(BOTS_TABLE).select('*').eq('id', botId).eq('user_id', userId).single();
    if (error || !data) throw new NotFoundException('Bot not found');
    const record = this.mapRow(data);
    const engine = this.runningEngines.get(botId);
    if (engine) {
      record.status = engine.getStatus();
      record.filledTotal = engine.getFilledTotal().toString();
    }
    return record;
  }

  /** Get logs for a bot (with ownership check). */
  async getBotLogs(userId: string, botId: string): Promise<BotLogEntry[]> {
    await this.getOne(userId, botId);

    const { data, error } = await this.supabase.getClient()
      .from(BOT_LOGS_TABLE)
      .select('*')
      .eq('bot_id', botId)
      .order('timestamp', { ascending: false })
      .limit(100);

    if (error) {
      this.logger.error(`Failed to fetch bot logs: ${error.message}`);
      throw new BadRequestException(`Failed to fetch bot logs: ${error.message}`);
    }

    return (data ?? []).map((row: Record<string, unknown>) => ({
      timestamp: String(row['timestamp']),
      level: String(row['level'] ?? 'info'),
      message: String(row['message'] ?? ''),
    }));
  }

  /** Delete a stopped bot. */
  async remove(userId: string, botId: string): Promise<void> {
    if (this.runningEngines.has(botId)) throw new BadRequestException('Stop bot first.');
    const { data, error } = await this.supabase.getClient()
      .from(BOTS_TABLE).delete().eq('id', botId).eq('user_id', userId).select('id').single();
    if (error || !data) throw new NotFoundException('Bot not found');
  }

  private async countBots(userId: string): Promise<number> {
    const { count, error } = await this.supabase.getClient()
      .from(BOTS_TABLE).select('id', { count: 'exact', head: true }).eq('user_id', userId);
    return error ? 0 : (count ?? 0);
  }

  private async updateStatus(botId: string, status: BotStatus, errorMsg?: string): Promise<void> {
    const update: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (errorMsg !== undefined) update['error_message'] = errorMsg;
    await this.supabase.getClient().from(BOTS_TABLE).update(update).eq('id', botId);
  }

  private async writeLog(botId: string, level: string, message: string): Promise<void> {
    try {
      await this.supabase.getClient().from(BOT_LOGS_TABLE).insert({ bot_id: botId, level, message });
    } catch (err: unknown) {
      this.logger.warn(`Failed to write bot log: ${err instanceof Error ? err.message : err}`);
    }
  }

  private createCcxtInstance(
    ccxt: Record<string, unknown>,
    exchangeId: string,
    keys: { api_key: string; api_secret: string; passphrase: string | null },
  ): Record<string, unknown> {
    const ExchangeClass = ccxt[exchangeId] as CcxtConstructor | undefined;
    if (!ExchangeClass) {
      throw new BadRequestException(`Unsupported exchange: ${exchangeId}`);
    }

    const cfg: Record<string, unknown> = {
      apiKey: keys.api_key,
      secret: keys.api_secret,
      timeout: 10_000,
      options: { defaultType: 'swap' },
    };
    if (keys.passphrase) cfg['password'] = keys.passphrase;

    return new ExchangeClass(cfg);
  }

  /** Handle progress callbacks from the engine and forward via WebSocket. */
  private handleEngineProgress(userId: string, update: ProgressUpdate): void {
    const spread = update.currentSpread !== null ? parseFloat(update.currentSpread) : undefined;
    this.emitBotUpdate(userId, update.botId, {
      status: update.status,
      filledSize: parseFloat(update.filledSize),
      currentSpread: spread,
    });
    // If engine transitioned to error, also emit error_event
    if (update.status === BotStatus.ERROR) {
      this.emitErrorEvent(userId, 'trading-engine', `Bot ${update.botId} halted`);
    }
  }

  /** Send a bot_update WS event to all connections of the user. */
  private emitBotUpdate(
    userId: string,
    botId: string,
    payload: { status?: string; filledSize?: number; currentSpread?: number },
  ): void {
    this.wsGateway.notifyUser(userId, {
      type: 'bot_update',
      botId,
      ...payload,
    });
  }

  /** Send an error_event WS event to all connections of the user. */
  private emitErrorEvent(userId: string, source: string, message: string): void {
    this.wsGateway.notifyUser(userId, {
      type: 'error_event',
      source,
      message,
      timestamp: Date.now(),
    });
  }

  private mapRow(row: Record<string, unknown>): BotRecord {
    return {
      id: String(row['id']),
      userId: String(row['user_id']),
      config: row['config'] as BotConfig,
      status: row['status'] as BotStatus,
      filledTotal: String(row['filled_size'] ?? '0'),
      errorMessage: (row['error_message'] as string) ?? null,
      createdAt: String(row['created_at']),
      updatedAt: String(row['updated_at'] ?? row['created_at']),
    };
  }
}
