import { Injectable, Logger } from '@nestjs/common';
import { ExchangeAdapter } from './exchange.interface';

/** Registry service for exchange adapters. */
@Injectable()
export class ExchangesService {
  private readonly logger = new Logger(ExchangesService.name);
  private readonly registry = new Map<string, ExchangeAdapter>();

  /** Register an exchange adapter by name (lowercase key). */
  registerExchange(name: string, adapter: ExchangeAdapter): void {
    const key = name.toLowerCase();
    this.registry.set(key, adapter);
    this.logger.log(`Registered exchange adapter: ${name}`);
  }

  /** Get an exchange adapter by name (case-insensitive). */
  getExchange(name: string): ExchangeAdapter | undefined {
    return this.registry.get(name.toLowerCase());
  }

  /** Get all registered exchange names. */
  getAllExchanges(): string[] {
    return Array.from(this.registry.keys());
  }

  /** Get all registered exchange adapters. */
  getAllAdapters(): ExchangeAdapter[] {
    return Array.from(this.registry.values());
  }
}
