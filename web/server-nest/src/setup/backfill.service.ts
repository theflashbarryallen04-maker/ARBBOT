import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { ExchangesService } from '../exchanges/exchanges.service';
import { WsGateway } from '../ws/ws.gateway';
import { KlinePoint } from '../exchanges/exchange.interface';
import { FIVE_DAYS_SEC, marketType, SetupRow } from './setup.types';

const MINUTE_SEC = 60;

/** Handles spread history backfill from exchange kline data. */
@Injectable()
export class BackfillService {
  private readonly logger = new Logger(BackfillService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly exchangesService: ExchangesService,
    private readonly wsGateway: WsGateway,
  ) {}

  /** Fire-and-forget backfill of spread history from exchange klines. */
  triggerBackfill(setup: SetupRow): void {
    this.backfillSpreadHistory(setup).catch((err: Error) => {
      this.logger.error(`Backfill failed for setup ${setup.id}: ${err.message}`);
    });
  }

  /** Backfill spread history from exchange klines (5 days). */
  private async backfillSpreadHistory(setup: SetupRow): Promise<void> {
    if (!setup.coin || !setup.exchange_a || !setup.exchange_b) return;

    const adapterA = this.exchangesService.getExchange(setup.exchange_a);
    const adapterB = this.exchangesService.getExchange(setup.exchange_b);
    if (!adapterA?.getKlines || !adapterB?.getKlines) {
      this.logger.warn(
        `Backfill skipped: missing getKlines for ${setup.exchange_a} or ${setup.exchange_b}`,
      );
      return;
    }

    const fiveDaysAgo = Math.floor(Date.now() / 1000) - FIVE_DAYS_SEC;
    const coin = setup.coin.toUpperCase();
    const typeA = marketType(setup.action_a);
    const typeB = marketType(setup.action_b);

    const [klinesA, klinesB] = await Promise.all([
      adapterA.getKlines(coin, typeA, fiveDaysAgo),
      adapterB.getKlines(coin, typeB, fiveDaysAgo),
    ]);

    if (!klinesA.length || !klinesB.length) {
      this.logger.warn(
        `Backfill: no klines — ${setup.exchange_a}:${klinesA.length}, ${setup.exchange_b}:${klinesB.length}`,
      );
      return;
    }

    const rows = this.computeSpreadRows(setup, klinesA, klinesB);

    if (rows.length > 0) {
      const supabase = this.supabaseService.getClient();
      await supabase.from('spread_history').upsert(rows, { onConflict: 'setup_id,timestamp' });
    }

    this.logger.log(`Backfilled ${rows.length} spread points for setup ${setup.id}`);
    this.wsGateway.notifyUser(setup.user_id, { type: 'backfill_done', setupId: setup.id });
  }

  /** Compute spread rows by aligning klines from both exchanges. */
  private computeSpreadRows(
    setup: SetupRow,
    klinesA: KlinePoint[],
    klinesB: KlinePoint[],
  ): { setup_id: string; timestamp: number; entry_spread: number; exit_spread: number }[] {
    const mapB = new Map(klinesB.map((k) => [Math.floor(k.time / MINUTE_SEC) * MINUTE_SEC, k.close]));
    const aIsLong = setup.action_a === 'spot-buy' || setup.action_a === 'long';
    const rows: { setup_id: string; timestamp: number; entry_spread: number; exit_spread: number }[] = [];

    for (const kA of klinesA) {
      const ts = Math.floor(kA.time / MINUTE_SEC) * MINUTE_SEC;
      const closeB = mapB.get(ts);
      if (closeB === undefined) continue;

      const longClose = aIsLong ? kA.close : closeB;
      const shortClose = aIsLong ? closeB : kA.close;
      const avg = (shortClose + longClose) / 2;
      if (!avg) continue;

      const entry = parseFloat((((shortClose - longClose) / avg) * 100).toFixed(6));
      const exit = parseFloat((((longClose - shortClose) / avg) * 100).toFixed(6));
      rows.push({ setup_id: setup.id, timestamp: ts, entry_spread: entry, exit_spread: exit });
    }

    return rows;
  }

}
