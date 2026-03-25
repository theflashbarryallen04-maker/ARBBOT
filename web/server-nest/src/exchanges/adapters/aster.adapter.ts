import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  ExchangeAdapter,
  MarketType,
  PriceUpdate,
  FundingUpdate,
  FundingPoint,
} from '../exchange.interface';
import { ExchangesService } from '../exchanges.service';

/** Aster exchange adapter - stub pending API documentation. */
@Injectable()
export class AsterAdapter implements ExchangeAdapter, OnModuleInit {
  readonly name = 'Aster';
  readonly supportedTypes: MarketType[] = ['spot', 'futures'];
  private readonly logger = new Logger(AsterAdapter.name);

  constructor(private readonly exchangesService: ExchangesService) {}

  onModuleInit(): void {
    this.exchangesService.registerExchange('aster', this);
  }

  async checkSymbol(_coin: string): Promise<{ spot: boolean; futures: boolean }> {
    return { spot: false, futures: false };
  }

  subscribePrice(_coin: string, _type: MarketType, _callback: (u: PriceUpdate) => void): () => void {
    this.logger.warn('Aster adapter not yet implemented');
    return () => {};
  }

  subscribeFunding(_coin: string, _callback: (u: FundingUpdate) => void): () => void {
    this.logger.warn('Aster adapter not yet implemented');
    return () => {};
  }

  async getFundingHistory(_coin: string, _since: number): Promise<FundingPoint[]> {
    return [];
  }
}
