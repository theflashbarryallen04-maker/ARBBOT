import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';

interface WatchlistRow {
  id: number;
  coin: string;
  exchange_a: string;
  exchange_b: string;
  created_at: string;
}

const TABLE = 'watchlist';

/** Manages user watchlist items (coin + exchange pair bookmarks) in Supabase. */
@Injectable()
export class WatchlistService {
  private readonly logger = new Logger(WatchlistService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /** Returns all watchlist items for a given user. */
  async getAll(userId: string): Promise<WatchlistRow[]> {
    const { data, error } = await this.supabase
      .getClient()
      .from(TABLE)
      .select('id, coin, exchange_a, exchange_b, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Failed to fetch watchlist: ${error.message}`);
      throw new BadRequestException('Failed to fetch watchlist');
    }

    return (data ?? []) as WatchlistRow[];
  }

  /** Adds a coin+exchange pair to the user's watchlist. */
  async add(
    userId: string,
    coin: string,
    exchangeA: string,
    exchangeB: string,
  ): Promise<WatchlistRow> {
    const { data, error } = await this.supabase
      .getClient()
      .from(TABLE)
      .insert({
        user_id: userId,
        coin,
        exchange_a: exchangeA,
        exchange_b: exchangeB,
      })
      .select('id, coin, exchange_a, exchange_b, created_at')
      .single();

    if (error) {
      this.logger.error(`Failed to add watchlist item: ${error.message}`);
      if (error.message.includes('duplicate') || error.code === '23505') {
        throw new BadRequestException('This pair is already in your watchlist');
      }
      throw new BadRequestException(`Failed to add to watchlist: ${error.message}`);
    }

    this.logger.log(`Watchlist item added: user=${userId} coin=${coin} ${exchangeA}/${exchangeB}`);
    return data as WatchlistRow;
  }

  /** Removes a watchlist item after verifying ownership. */
  async remove(userId: string, id: number): Promise<void> {
    const { data, error } = await this.supabase
      .getClient()
      .from(TABLE)
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
      .select('id')
      .single();

    if (error || !data) {
      throw new NotFoundException('Watchlist item not found or access denied');
    }

    this.logger.log(`Watchlist item id=${id} removed for user=${userId}`);
  }
}
