import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { CredentialsService } from '../credentials/credentials.service';
import Decimal from 'decimal.js';
import {
  AssetBalance, ExchangeBalance, ExchangePosition, OrderRecord, PnlSummary,
} from './monitoring.types';

const CCXT_TIMEOUT_MS = 10_000;

/** Minimal CCXT exchange shape used by this service. */
interface CcxtInstance {
  fetchBalance: () => Promise<Record<string, unknown>>;
  fetchPositions: () => Promise<Array<Record<string, unknown>>>;
}
type CcxtConstructor = new (cfg: Record<string, unknown>) => CcxtInstance;

/** Fetches balances, positions, order history, and P&L data. */
@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  constructor(
    private readonly credentials: CredentialsService,
    private readonly supabase: SupabaseService,
  ) {}

  /** Fetches balances from all user credentials via CCXT. */
  async getBalances(userId: string, password: string): Promise<ExchangeBalance[]> {
    const creds = await this.credentials.findAll(userId);
    const results: ExchangeBalance[] = [];

    for (const cred of creds) {
      try {
        const exchange = await this.createExchange(userId, cred.id, password, cred.exchange);
        const balance = await exchange.fetchBalance();
        const assets = this.parseBalanceAssets(balance);
        results.push({ exchange: cred.exchange, label: cred.label, assets });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        this.logger.error(`Failed to fetch balance: exchange=${cred.exchange} label=${cred.label} error=${msg}`);
        results.push({ exchange: cred.exchange, label: cred.label, assets: [] });
      }
    }

    return results;
  }

  /** Fetches open positions from all user credentials via CCXT. */
  async getPositions(userId: string, password: string): Promise<ExchangePosition[]> {
    const creds = await this.credentials.findAll(userId);
    const results: ExchangePosition[] = [];

    for (const cred of creds) {
      try {
        const exchange = await this.createExchange(userId, cred.id, password, cred.exchange);
        const positions = await exchange.fetchPositions();
        for (const pos of positions) {
          const size = new Decimal(String(pos.contracts ?? 0));
          if (size.isZero()) continue;

          results.push({
            exchange: cred.exchange,
            label: cred.label,
            symbol: String(pos.symbol ?? ''),
            side: String(pos.side ?? 'unknown'),
            size: size.toString(),
            entryPrice: new Decimal(String(pos.entryPrice ?? 0)).toString(),
            markPrice: new Decimal(String(pos.markPrice ?? 0)).toString(),
            unrealizedPnl: new Decimal(String(pos.unrealizedPnl ?? 0)).toString(),
            leverage: new Decimal(String(pos.leverage ?? 1)).toString(),
          });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unknown error';
        this.logger.error(`Failed to fetch positions: exchange=${cred.exchange} label=${cred.label} error=${msg}`);
      }
    }

    return results;
  }

  /**
   * Fetches order history from Supabase bot_logs.
   *
   * bot_logs schema: id, bot_id, timestamp, level, message, details(JSONB).
   * Order data (exchange, symbol, side, price, etc.) lives inside the `details`
   * JSONB column. We filter by bot_id and look for rows whose details contain
   * order-related fields.
   *
   * TODO: once a dedicated orders table exists, query that instead.
   */
  async getOrderHistory(userId: string, botId: string): Promise<OrderRecord[]> {
    const { data, error } = await this.supabase.getClient()
      .from('bot_logs')
      .select('id, bot_id, timestamp, level, message, details')
      .eq('bot_id', botId)
      .order('timestamp', { ascending: false })
      .limit(200);

    if (error) {
      this.logger.error(`Failed to fetch order history: ${error.message}`);
      return [];
    }

    const results: OrderRecord[] = [];

    for (const row of data ?? []) {
      const details = row.details as Record<string, unknown> | null;
      if (!details) continue;

      // Only include rows that contain order-related data in details
      if (!details.symbol && !details.side) continue;

      results.push({
        timestamp: String(row.timestamp ?? ''),
        exchange: String(details.exchange ?? ''),
        symbol: String(details.symbol ?? ''),
        side: String(details.side ?? ''),
        type: String(details.order_type ?? details.type ?? ''),
        price: String(details.price ?? '0'),
        amount: String(details.amount ?? '0'),
        filled: String(details.filled ?? '0'),
        status: String(details.status ?? ''),
        fees: String(details.fees ?? '0'),
      });
    }

    return results;
  }

  /**
   * Computes P&L summary from order history and current positions.
   *
   * realized = sum(sell notional) - sum(buy notional), where notional = price * filled.
   * This gives a rough realized P&L: positive when sells exceed buys.
   * For a single-side position (only buys or only sells) the value represents
   * the notional exposure with appropriate sign.
   *
   * TODO: unrealized P&L requires fetching current mark prices from exchanges
   *       and comparing against entry prices. Currently hardcoded to 0.
   */
  async getPnl(userId: string, botId: string): Promise<PnlSummary> {
    const orders = await this.getOrderHistory(userId, botId);

    let sellVolume = new Decimal(0);
    let buyVolume = new Decimal(0);
    let funding = new Decimal(0);
    let fees = new Decimal(0);

    for (const order of orders) {
      const notional = new Decimal(order.price || '0').times(new Decimal(order.filled || '0'));
      if (order.side === 'sell') {
        sellVolume = sellVolume.plus(notional);
      } else {
        buyVolume = buyVolume.plus(notional);
      }
      fees = fees.plus(new Decimal(order.fees || '0'));
    }

    const realized = sellVolume.minus(buyVolume);

    // Fetch funding-related log entries from bot_logs.
    // bot_logs has no `type` or `amount` columns — data lives in `details` JSONB.
    // We look for rows where details.type === 'funding'.
    const { data: fundingRows } = await this.supabase.getClient()
      .from('bot_logs')
      .select('id, details')
      .eq('bot_id', botId);

    for (const row of fundingRows ?? []) {
      const details = (row as Record<string, unknown>).details as Record<string, unknown> | null;
      if (!details || details.type !== 'funding') continue;
      funding = funding.plus(new Decimal(String(details.amount ?? '0')));
    }

    // TODO: compute unrealized from current mark prices vs entry prices
    const unrealized = new Decimal(0);
    const net = realized.plus(funding).minus(fees).plus(unrealized);

    return {
      realized: realized.toString(),
      unrealized: unrealized.toString(),
      funding: funding.toString(),
      fees: fees.toString(),
      net: net.toString(),
    };
  }

  /** Creates a CCXT exchange instance with decrypted credentials. */
  private async createExchange(
    userId: string, credId: number, password: string, exchangeId: string,
  ): Promise<CcxtInstance> {
    const keys = await this.credentials.decrypt(userId, credId, password);
    const ccxt = await import('ccxt');
    const ExchangeClass = (ccxt as Record<string, unknown>)[exchangeId] as CcxtConstructor | undefined;

    if (!ExchangeClass) {
      throw new Error(`Unsupported exchange: ${exchangeId}`);
    }

    const cfg: Record<string, unknown> = {
      apiKey: keys.api_key,
      secret: keys.api_secret,
      timeout: CCXT_TIMEOUT_MS,
      options: { defaultType: 'swap' },
    };
    if (keys.passphrase) cfg['password'] = keys.passphrase;

    return new ExchangeClass(cfg);
  }

  /** Parses CCXT balance response into typed asset list. */
  private parseBalanceAssets(balance: Record<string, unknown>): AssetBalance[] {
    const assets: AssetBalance[] = [];
    const info = balance as Record<string, { free?: number; used?: number; total?: number }>;
    const RESERVED = new Set(['info', 'timestamp', 'datetime', 'free', 'used', 'total']);

    for (const [asset, data] of Object.entries(info)) {
      if (!data || typeof data !== 'object' || !('free' in data)) continue;
      if (RESERVED.has(asset)) continue;

      const free = new Decimal(String(data.free ?? 0));
      const locked = new Decimal(String(data.used ?? 0));
      const total = new Decimal(String(data.total ?? 0));

      if (total.isZero()) continue;

      assets.push({
        asset,
        free: free.toString(),
        locked: locked.toString(),
        total: total.toString(),
        usdValue: null,
      });
    }

    return assets;
  }
}
