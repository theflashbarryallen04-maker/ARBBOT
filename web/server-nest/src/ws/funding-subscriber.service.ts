import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { ExchangesService } from '../exchanges/exchanges.service';
import { WsGateway } from './ws.gateway';
import { getIntervalHours, detectIntervalHours } from './funding-utils';

const REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const RECENT_FUNDING_LIMIT = 20;

interface FundingSubEntry {
  unsub: () => void;
  refreshId: ReturnType<typeof setInterval>;
}

/** Subscribes to funding rate updates per exchange/coin and stores in Supabase. */
@Injectable()
export class FundingSubscriberService implements OnModuleDestroy {
  private readonly logger = new Logger(FundingSubscriberService.name);
  private readonly fundingSubs = new Map<string, FundingSubEntry>();

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly exchangesService: ExchangesService,
    private readonly wsGateway: WsGateway,
  ) {}

  onModuleDestroy(): void {
    this.fundingSubs.forEach((entry) => {
      entry.unsub();
      clearInterval(entry.refreshId);
    });
    this.fundingSubs.clear();
  }

  /** Subscribe to funding updates for exchange/coin if not already subscribed. */
  subscribeFunding(exchange: string, coin: string): void {
    const key = `funding:${exchange}:${coin}`;
    if (this.fundingSubs.has(key)) return;

    const adapter = this.exchangesService.getExchange(exchange);
    if (!adapter) return;

    const unsub = adapter.subscribeFunding(coin, (update) => {
      this.handleFundingUpdate(exchange, coin, update.rate, update.nextTime)
        .catch((err: Error) => {
          this.logger.error(`Funding update handler error ${exchange}:${coin}: ${err.message}`);
        });
    });

    // Periodic REST refresh of funding history
    const refreshId = setInterval(() => {
      this.loadFundingHistory(exchange, coin).catch((err: Error) => {
        this.logger.error(`Periodic funding refresh failed ${exchange}:${coin}: ${err.message}`);
      });
    }, REFRESH_INTERVAL_MS);

    this.fundingSubs.set(key, { unsub, refreshId });

    // Initial load
    this.loadFundingHistory(exchange, coin).catch((err: Error) => {
      this.logger.error(`Initial funding load failed ${exchange}:${coin}: ${err.message}`);
    });
  }

  /** Remove a funding subscription. */
  removeFundingSub(key: string): void {
    const entry = this.fundingSubs.get(key);
    if (!entry) return;
    entry.unsub();
    clearInterval(entry.refreshId);
    this.fundingSubs.delete(key);
  }

  /** Check if a funding subscription exists. */
  hasFundingSub(key: string): boolean {
    return this.fundingSubs.has(key);
  }

  /** Get all funding subscription keys. */
  getFundingSubKeys(): string[] {
    return Array.from(this.fundingSubs.keys());
  }

  private async handleFundingUpdate(
    exchange: string, coin: string, rate: number, nextTime: number,
  ): Promise<void> {
    const sym = `${coin.toUpperCase()}USDT`;

    let intervalHours = getIntervalHours(exchange);
    try {
      const supabase = this.supabaseService.getClient();
      const { data: recent } = await supabase
        .from('funding_history')
        .select('timestamp')
        .eq('exchange', exchange)
        .eq('symbol', sym)
        .order('timestamp', { ascending: false })
        .limit(RECENT_FUNDING_LIMIT);

      if (recent && recent.length > 0) {
        intervalHours = detectIntervalHours(
          recent as { timestamp: number }[],
          exchange,
        );
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Interval calc error for ${exchange}:${coin}: ${message}`);
    }

    const msg = {
      type: 'funding_update', exchange, symbol: coin,
      rate, nextTime, intervalHours,
    };

    this.wsGateway.clients.forEach((client, ws) => {
      this.wsGateway.getSetupForClient(client).then((setup) => {
        if (!setup) return;
        const setupCoin = String(setup['coin'] ?? '').toUpperCase();
        if (setupCoin !== coin.toUpperCase()) return;
        if (setup['exchange_a'] === exchange || setup['exchange_b'] === exchange) {
          this.wsGateway.send(ws, msg);
        }
      }).catch((err: Error) => {
        this.logger.error(`Funding broadcast error: ${err.message}`);
      });
    });
  }

  private async loadFundingHistory(exchange: string, coin: string): Promise<void> {
    const adapter = this.exchangesService.getExchange(exchange);
    if (!adapter) return;

    const since = Math.floor(Date.now() / 1000) - 30 * 24 * 3600;
    const history = await adapter.getFundingHistory(coin, since);

    if (history.length === 0) return;

    const supabase = this.supabaseService.getClient();
    const sym = `${coin.toUpperCase()}USDT`;

    const rows = history.map((p) => ({
      exchange,
      symbol: sym,
      timestamp: p.timestamp,
      funding_rate: p.rate,
      next_funding_time: p.nextTime,
    }));

    const { error } = await supabase
      .from('funding_history')
      .upsert(rows, { onConflict: 'exchange,symbol,next_funding_time' });

    if (error) {
      this.logger.error(`Funding history upsert failed ${exchange}:${coin}: ${error.message}`);
    }
  }
}
