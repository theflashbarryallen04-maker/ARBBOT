import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { WsGateway } from './ws.gateway';
import { computeSpread, computeExitSpread } from './spread-utils';
import { Action } from '../exchanges/exchange.interface';

const RECORD_INTERVAL_MS = 2000;
const STALE_THRESHOLD_SECONDS = 30;
const SPREAD_DECIMAL_PLACES = 6;

/** Records entry/exit spread to Supabase every 2 seconds for active setups. */
@Injectable()
export class SpreadRecorderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SpreadRecorderService.name);
  private intervalId: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly wsGateway: WsGateway,
  ) {}

  onModuleInit(): void {
    this.intervalId = setInterval(() => {
      this.recordSpreads().catch((err: Error) => {
        this.logger.error(`Spread recording error: ${err.message}`);
      });
    }, RECORD_INTERVAL_MS);
    this.logger.log('Spread recorder started (every 2s)');
  }

  onModuleDestroy(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private async recordSpreads(): Promise<void> {
    const setupIds = this.collectActiveSetupIds();
    if (setupIds.size === 0) return;

    const now = Math.floor(Date.now() / 1000);
    const supabase = this.supabaseService.getClient();

    try {
      // Single batch SELECT for all active setups
      const { data: setups, error: fetchErr } = await supabase
        .from('setups').select('*').in('id', Array.from(setupIds));
      if (fetchErr) {
        this.logger.error(`Failed to fetch setups batch: ${fetchErr.message}`);
        return;
      }
      if (!setups || setups.length === 0) return;

      // Compute spreads and collect rows for batch insert
      const rows: Array<{ setup_id: number; timestamp: number; entry_spread: number; exit_spread: number }> = [];
      for (const setup of setups) {
        if (!setup.coin) continue;
        const spread = this.computeSetupSpread(setup, now);
        if (!spread) continue;
        rows.push({
          setup_id: setup.id as number,
          timestamp: now,
          entry_spread: spread.entry,
          exit_spread: spread.exit,
        });
      }

      if (rows.length === 0) return;

      // Single batch INSERT
      const { error: insertErr } = await supabase.from('spread_history').insert(rows);
      if (insertErr) {
        this.logger.error(`Failed to batch insert spreads: ${insertErr.message}`);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Error recording spreads: ${message}`);
    }
  }

  private collectActiveSetupIds(): Set<number> {
    const ids = new Set<number>();
    this.wsGateway.clients.forEach((client) => {
      if (client.setupId) ids.add(client.setupId);
    });
    this.wsGateway.backgroundSetupIds.forEach((id) => ids.add(id));
    return ids;
  }

  private computeSetupSpread(
    setup: Record<string, unknown>,
    now: number,
  ): { entry: number; exit: number } | null {
    const coin = String(setup['coin']).toUpperCase();
    const actionA = String(setup['action_a']);
    const actionB = String(setup['action_b']);
    const typeA = actionA === 'spot-buy' || actionA === 'spot-sell' ? 'spot' : 'futures';
    const typeB = actionB === 'spot-buy' || actionB === 'spot-sell' ? 'spot' : 'futures';

    const keyA = `${setup['exchange_a']}:${coin}:${typeA}`;
    const keyB = `${setup['exchange_b']}:${coin}:${typeB}`;
    const subA = this.wsGateway.subscriptions.get(keyA);
    const subB = this.wsGateway.subscriptions.get(keyB);

    if (!subA?.price.bid || !subB?.price.bid) return null;

    const staleThreshold = now - STALE_THRESHOLD_SECONDS;
    if (subA.price.updatedAt < staleThreshold || subB.price.updatedAt < staleThreshold) {
      return null;
    }

    const entry = parseFloat(computeSpread(
      actionA as Action, actionB as Action,
      subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask,
    ).toFixed(SPREAD_DECIMAL_PLACES));

    const exit = parseFloat(computeExitSpread(
      actionA as Action, actionB as Action,
      subA.price.bid, subA.price.ask, subB.price.bid, subB.price.ask,
    ).toFixed(SPREAD_DECIMAL_PLACES));

    return { entry, exit };
  }
}
