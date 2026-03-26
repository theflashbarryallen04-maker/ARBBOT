import { Controller, Get, Logger, Query } from '@nestjs/common';
import { RadarService } from './radar.service';
import { RadarPair, RadarFilters } from './radar.types';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/** Radar endpoints for scanning funding rate spreads across exchanges. */
@Controller('radar')
export class RadarController {
  private readonly logger = new Logger(RadarController.name);

  constructor(private readonly radarService: RadarService) {}

  /** GET /api/radar — scan pairs with optional filters. */
  @Get()
  async scanPairs(
    @Query('min_spread') minSpread?: string,
    @Query('max_spread') maxSpread?: string,
    @Query('exchanges') exchanges?: string,
    @Query('min_funding') minFunding?: string,
    @Query('interval') interval?: string,
    @Query('sort_by') sortBy?: string,
    @Query('limit') limit?: string,
  ): Promise<RadarPair[]> {
    const filters = this.parseFilters(
      minSpread, maxSpread, exchanges, minFunding,
      interval, sortBy, limit,
    );
    this.logger.log(`Scan request: ${JSON.stringify(filters)}`);
    return this.radarService.scanPairs(filters);
  }

  /** GET /api/radar/exchanges — list available exchanges. */
  @Get('exchanges')
  getExchanges(): { exchanges: string[] } {
    return { exchanges: this.radarService.getExchangeNames() };
  }

  private parseFilters(
    minSpread?: string,
    maxSpread?: string,
    exchanges?: string,
    minFunding?: string,
    interval?: string,
    sortBy?: string,
    limit?: string,
  ): RadarFilters {
    const filters: RadarFilters = {};
    if (minSpread) filters.minSpread = parseFloat(minSpread);
    if (maxSpread) filters.maxSpread = parseFloat(maxSpread);
    if (exchanges) {
      filters.exchanges = exchanges.split(',').map((e) => e.trim());
    }
    if (minFunding) filters.minFunding = parseFloat(minFunding);
    if (interval) filters.interval = parseInt(interval, 10);
    if (sortBy === 'spread' || sortBy === 'apr' || sortBy === 'funding') {
      filters.sortBy = sortBy;
    }
    const parsedLimit = limit ? parseInt(limit, 10) : DEFAULT_LIMIT;
    filters.limit = Math.min(
      Math.max(parsedLimit, 1),
      MAX_LIMIT,
    );
    return filters;
  }
}
