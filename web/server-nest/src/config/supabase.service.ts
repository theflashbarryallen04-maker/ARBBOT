import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

@Injectable()
export class SupabaseService implements OnModuleInit {
  private client: SupabaseClient | null = null;
  private readonly logger = new Logger(SupabaseService.name);

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    const url = this.configService.get<string>('SUPABASE_URL');
    const key = this.configService.get<string>('SUPABASE_SERVICE_ROLE_KEY');

    if (!url || !key) {
      this.logger.warn(
        'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set — Supabase client not initialized',
      );
      return;
    }

    this.client = createClient(url, key);
    this.logger.log('Supabase client initialized');
  }

  /** Returns the Supabase client instance. Throws if not initialized. */
  getClient(): SupabaseClient {
    if (!this.client) {
      throw new Error(
        'Supabase client is not initialized. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.',
      );
    }
    return this.client;
  }

  /** Returns true if the Supabase client has been initialized. */
  isInitialized(): boolean {
    return this.client !== null;
  }
}
