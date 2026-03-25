import {
  Controller,
  Get,
  Logger,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { ExchangesService } from '../exchanges/exchanges.service';
import { MarketType } from '../exchanges/exchange.interface';

const COIN_REGEX = /^[A-Z0-9]{2,20}$/;
const CACHE_TTL_MS = 2 * 60 * 1000;
const CHECK_TIMEOUT_MS = 8000;

interface SymbolAvailability {
  spot: boolean;
  futures: boolean;
  supportedTypes: MarketType[];
}

interface CacheEntry {
  data: Record<string, SymbolAvailability>;
  expiresAt: number;
}

/** Checks coin symbol availability across all registered exchanges. */
@Controller('symbols')
export class SymbolsController {
  private readonly logger = new Logger(SymbolsController.name);
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly exchangesService: ExchangesService) {}

  /** GET /api/symbols/check?coin=BTC — check availability on all exchanges. */
  @Get('check')
  async check(@Query('coin') rawCoin: string): Promise<Record<string, SymbolAvailability>> {
    const coin = rawCoin?.toUpperCase();
    if (!coin || !COIN_REGEX.test(coin)) {
      throw new BadRequestException('Invalid coin symbol');
    }

    const cached = this.cache.get(coin);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const adapters = this.exchangesService.getAllAdapters();
    const results = await Promise.allSettled(
      adapters.map(async (adapter) => {
        const availability = await this.checkWithTimeout(
          () => adapter.checkSymbol(coin),
          CHECK_TIMEOUT_MS,
        );
        return { name: adapter.name, ...availability, supportedTypes: adapter.supportedTypes };
      }),
    );

    const availability: Record<string, SymbolAvailability> = {};
    results.forEach((result, idx) => {
      const adapter = adapters[idx];
      if (result.status === 'fulfilled') {
        availability[adapter.name] = result.value;
      } else {
        this.logger.warn(`${adapter.name} check failed for ${coin}: ${result.reason}`);
        availability[adapter.name] = {
          spot: false,
          futures: false,
          supportedTypes: adapter.supportedTypes,
        };
      }
    });

    this.cache.set(coin, { data: availability, expiresAt: Date.now() + CACHE_TTL_MS });
    this.logger.log(`${coin} availability: ${JSON.stringify(availability)}`);
    return availability;
  }

  /** Race a promise against a timeout. */
  private async checkWithTimeout<T>(fn: () => Promise<T>, ms: number): Promise<T> {
    return Promise.race([
      fn(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), ms),
      ),
    ]);
  }
}
