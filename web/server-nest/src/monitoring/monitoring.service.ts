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

  /** Fetches order history from Supabase bot_logs. */
  async getOrderHistory(userId: string, botId: string): Promise<OrderRecord[]> {
    const { data, error } = await this.supabase.getClient()
      .from('bot_logs')
      .select('*')
      .eq('user_id', userId)
      .eq('bot_id', botId)
      .eq('type', 'order')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      this.logger.error(`Failed to fetch order history: ${error.message}`);
      return [];
    }

    return (data ?? []).map((row: Record<string, unknown>) => ({
      timestamp: String(row.created_at ?? ''),
      exchange: String(row.exchange ?? ''),
      symbol: String(row.symbol ?? ''),
      side: String(row.side ?? ''),
      type: String(row.order_type ?? ''),
      price: String(row.price ?? '0'),
      amount: String(row.amount ?? '0'),
      filled: String(row.filled ?? '0'),
      status: String(row.status ?? ''),
      fees: String(row.fees ?? '0'),
    }));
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

    const { data: fundingRows } = await this.supabase.getClient()
      .from('bot_logs')
      .select('amount')
      .eq('user_id', userId)
      .eq('bot_id', botId)
      .eq('type', 'funding');

    for (const row of fundingRows ?? []) {
      funding = funding.plus(new Decimal(String((row as Record<string, unknown>).amount ?? '0')));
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
