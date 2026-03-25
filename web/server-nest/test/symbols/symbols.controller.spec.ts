import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { SymbolsController } from '../../src/symbols/symbols.controller';
import { ExchangesService } from '../../src/exchanges/exchanges.service';

describe('SymbolsController', () => {
  let controller: SymbolsController;
  let mockExchanges: Partial<Record<keyof ExchangesService, jest.Mock>>;

  beforeEach(async () => {
    mockExchanges = {
      getAllAdapters: jest.fn().mockReturnValue([
        {
          name: 'binance',
          supportedTypes: ['spot', 'futures'],
          checkSymbol: jest.fn().mockResolvedValue({ spot: true, futures: true }),
        },
      ]),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SymbolsController],
      providers: [{ provide: ExchangesService, useValue: mockExchanges }],
    }).compile();

    controller = module.get(SymbolsController);
  });

  it('should throw for invalid coin symbol', async () => {
    await expect(controller.check('')).rejects.toThrow(BadRequestException);
    await expect(controller.check('invalid!')).rejects.toThrow(BadRequestException);
  });

  it('should return availability for valid coin', async () => {
    const result = await controller.check('BTC');
    expect(result).toHaveProperty('binance');
    expect(result.binance.spot).toBe(true);
    expect(result.binance.futures).toBe(true);
  });

  it('should return cached result on second call', async () => {
    await controller.check('ETH');
    await controller.check('ETH');
    const adapters = mockExchanges.getAllAdapters!();
    // checkSymbol called once for first call, cached for second
    expect(adapters[0].checkSymbol).toHaveBeenCalledTimes(1);
  });

  it('should handle adapter timeout gracefully', async () => {
    mockExchanges.getAllAdapters!.mockReturnValue([
      {
        name: 'slow-exchange',
        supportedTypes: ['futures'],
        checkSymbol: jest.fn().mockImplementation(
          () => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 100)),
        ),
      },
    ]);

    const result = await controller.check('SOL');
    expect(result['slow-exchange'].spot).toBe(false);
    expect(result['slow-exchange'].futures).toBe(false);
  });
});
