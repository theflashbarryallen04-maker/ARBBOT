import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { ExchangesService } from '../exchanges/exchanges.service';
import { BackfillService } from './backfill.service';
import { SetupInput, SetupRow, VALID_COMBOS, FIVE_DAYS_SEC, marketType } from './setup.types';

/** Service handling trading setup persistence and spread/funding queries. */
@Injectable()
export class SetupService {
  private readonly logger = new Logger(SetupService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly exchangesService: ExchangesService,
    private readonly backfillService: BackfillService,
  ) {}

  /** Load setup with spread history (5 days) and funding rates. */
  async getSetup(userId: string) {
    const supabase = this.supabaseService.getClient();
    const { data: setup } = await supabase
      .from('setups')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (!setup) return null;

    const fiveDaysAgo = new Date(Date.now() - FIVE_DAYS_SEC * 1000).toISOString();
    const { data: spreadHistory } = await supabase
      .from('spread_history')
      .select('timestamp, entry_spread, exit_spread')
      .eq('setup_id', setup.id)
      .gte('timestamp', fiveDaysAgo)
      .order('timestamp', { ascending: true });

    const fundingA = setup.exchange_a
      ? await this.getFundingHistory(setup.exchange_a, setup.coin, fiveDaysAgo)
      : [];
    const fundingB =
      setup.exchange_b && setup.exchange_b !== setup.exchange_a
        ? await this.getFundingHistory(setup.exchange_b, setup.coin, fiveDaysAgo)
        : [];

    return { setup, spreadHistory: spreadHistory ?? [], fundingA, fundingB };
  }

  /** Fetch a single setup row for a user. */
  async getSetupRow(userId: string): Promise<SetupRow | null> {
    const supabase = this.supabaseService.getClient();
    const { data } = await supabase
      .from('setups')
      .select('*')
      .eq('user_id', userId)
      .single();

    return data as SetupRow | null;
  }

  /** Create or update the user's setup. */
  async upsertSetup(userId: string, input: SetupInput) {
    this.validateSetup(input);
    const supabase = this.supabaseService.getClient();
    const existing = await this.getSetupRow(userId);

    if (existing && this.setupChanged(existing, input)) {
      await supabase.from('spread_history').delete().eq('setup_id', existing.id);
      this.logger.log(`Cleared spread_history for setup ${existing.id} (config changed)`);
    }

    const row = {
      user_id: userId,
      ...input,
      entry_price_a: null,
      entry_price_b: null,
      entry_spread: null,
      confirmed_at: null,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('setups')
      .upsert(row, { onConflict: 'user_id' })
      .select('*')
      .single();

    if (error) {
      this.logger.error(`Upsert setup failed: ${error.message}`);
      throw new BadRequestException('Failed to save setup');
    }

    this.backfillService.triggerBackfill(data);
    return data;
  }

  /** Confirm entry prices and compute entry spread. */
  async confirmEntry(userId: string, setup: SetupRow, priceA: number, priceB: number) {
    const entrySpread = this.computeSpread(setup.action_a, setup.action_b, priceA, priceB);
    const now = new Date().toISOString();
    const supabase = this.supabaseService.getClient();

    await supabase
      .from('setups')
      .update({ entry_price_a: priceA, entry_price_b: priceB, entry_spread: entrySpread, confirmed_at: now, updated_at: now })
      .eq('user_id', userId);

    return { entry_spread: entrySpread };
  }

  /** Reset entry prices to null. */
  async resetEntry(userId: string): Promise<void> {
    const supabase = this.supabaseService.getClient();
    await supabase
      .from('setups')
      .update({ entry_price_a: null, entry_price_b: null, entry_spread: null, confirmed_at: null, updated_at: new Date().toISOString() })
      .eq('user_id', userId);
  }

  /** Compute entry spread from prices and actions. */
  private computeSpread(actionA: string, actionB: string, priceA: number, priceB: number): number {
    const aIsLong = actionA === 'spot-buy' || actionA === 'long';
    const longPrice = aIsLong ? priceA : priceB;
    const shortPrice = aIsLong ? priceB : priceA;
    const avg = (shortPrice + longPrice) / 2;
    if (avg === 0) return 0;
    return parseFloat((((shortPrice - longPrice) / avg) * 100).toFixed(6));
  }

  /** Fetch funding history from Supabase for a given exchange and coin. */
  private async getFundingHistory(exchange: string, coin: string, since: string) {
    if (!coin) return [];
    const symbol = `${coin.toUpperCase()}USDT`;
    const supabase = this.supabaseService.getClient();
    const { data } = await supabase
      .from('funding_history')
      .select('timestamp, funding_rate, next_funding_time')
      .eq('exchange', exchange)
      .eq('symbol', symbol)
      .gte('timestamp', since)
      .order('timestamp', { ascending: true });

    return data ?? [];
  }

  /** Validate setup input against business rules. */
  private validateSetup(input: SetupInput): void {
    const { exchange_a, action_a, exchange_b, action_b } = input;
    if (!this.exchangesService.getExchange(exchange_a) || !this.exchangesService.getExchange(exchange_b)) {
      throw new BadRequestException('Unknown exchange');
    }
    if (!VALID_COMBOS.some(([x, y]) => (x === action_a && y === action_b) || (x === action_b && y === action_a))) {
      throw new BadRequestException('Invalid action combination');
    }
    if (exchange_a === exchange_b && marketType(action_a) === marketType(action_b)) {
      throw new BadRequestException('Same exchange + same market type always produces zero spread');
    }
  }

  private setupChanged(existing: SetupRow, input: SetupInput): boolean {
    return (
      existing.coin !== input.coin || existing.exchange_a !== input.exchange_a ||
      existing.exchange_b !== input.exchange_b || existing.action_a !== input.action_a ||
      existing.action_b !== input.action_b
    );
  }
}
