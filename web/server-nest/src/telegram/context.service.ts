import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';

/** Aggregated platform state passed to Claude as system context. */
export interface SystemContext {
  activeUsers: number;
  runningBots: number;
  errorsLast24h: number;
  recentErrors: RecentError[];
}

interface RecentError {
  message: string;
  source: string;
  createdAt: string;
}

const RECENT_ERRORS_LIMIT = 5;
const HOURS_24_MS = 24 * 60 * 60 * 1000;

/** Builds current platform state from Supabase for admin context. */
@Injectable()
export class ContextService {
  private readonly logger = new Logger(ContextService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /** Aggregates active users, running bots, and recent errors. */
  async buildContext(): Promise<SystemContext> {
    const [activeUsers, runningBots, errorsLast24h, recentErrors] =
      await Promise.all([
        this.countUsers(),
        this.countRunningBots(),
        this.countRecentErrors(),
        this.fetchRecentErrors(),
      ]);

    return { activeUsers, runningBots, errorsLast24h, recentErrors };
  }

  private async countUsers(): Promise<number> {
    try {
      const { count, error } = await this.supabase
        .getClient()
        .from('profiles')
        .select('id', { count: 'exact', head: true });
      if (error) throw error;
      return count ?? 0;
    } catch (err: unknown) {
      this.logger.error(`Failed to count users: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  private async countRunningBots(): Promise<number> {
    try {
      const { count, error } = await this.supabase
        .getClient()
        .from('bots')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'running');
      if (error) throw error;
      return count ?? 0;
    } catch (err: unknown) {
      this.logger.error(`Failed to count running bots: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  private async countRecentErrors(): Promise<number> {
    try {
      const since = new Date(Date.now() - HOURS_24_MS).toISOString();
      const { count, error } = await this.supabase
        .getClient()
        .from('server_logs')
        .select('id', { count: 'exact', head: true })
        .eq('level', 'error')
        .gte('timestamp', since);
      if (error) throw error;
      return count ?? 0;
    } catch (err: unknown) {
      this.logger.error(`Failed to count recent errors: ${err instanceof Error ? err.message : String(err)}`);
      return 0;
    }
  }

  private async fetchRecentErrors(): Promise<RecentError[]> {
    try {
      const { data, error } = await this.supabase
        .getClient()
        .from('server_logs')
        .select('message, source, timestamp')
        .eq('level', 'error')
        .order('timestamp', { ascending: false })
        .limit(RECENT_ERRORS_LIMIT);
      if (error) throw error;
      return (data ?? []).map((row: Record<string, unknown>) => ({
        message: String(row['message'] ?? ''),
        source: String(row['source'] ?? 'unknown'),
        createdAt: String(row['timestamp'] ?? ''),
      }));
    } catch (err: unknown) {
      this.logger.error(`Failed to fetch recent errors: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  }
}
