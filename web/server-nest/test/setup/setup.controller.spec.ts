import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SetupController } from '../../src/setup/setup.controller';
import { SetupService } from '../../src/setup/setup.service';

describe('SetupController', () => {
  let controller: SetupController;
  let service: Partial<Record<keyof SetupService, jest.Mock>>;

  beforeEach(async () => {
    service = {
      getSetup: jest.fn(),
      upsertSetup: jest.fn(),
      getSetupRow: jest.fn(),
      confirmEntry: jest.fn(),
      resetEntry: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SetupController],
      providers: [{ provide: SetupService, useValue: service }],
    }).compile();

    controller = module.get(SetupController);
  });

  const mockUser = { id: 'user-1' };

  describe('GET /setup', () => {
    it('should return setup data from service', async () => {
      const expected = { setup: { coin: 'BTC' }, spreadHistory: [], fundingA: [], fundingB: [] };
      service.getSetup!.mockResolvedValue(expected);

      const result = await controller.getSetup(mockUser);
      expect(result).toEqual(expected);
      expect(service.getSetup).toHaveBeenCalledWith('user-1');
    });
  });

  describe('PUT /setup', () => {
    it('should throw BadRequestException when fields are missing', async () => {
      const body = { coin: 'BTC', exchange_a: 'binance', action_a: '', exchange_b: 'bybit', action_b: 'short' };
      await expect(controller.upsertSetup(mockUser, body)).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException for invalid coin symbol', async () => {
      const body = { coin: 'invalid symbol!', exchange_a: 'binance', action_a: 'long', exchange_b: 'bybit', action_b: 'short' };
      await expect(controller.upsertSetup(mockUser, body)).rejects.toThrow(BadRequestException);
    });

    it('should call upsertSetup for valid input', async () => {
      const body = { coin: 'BTC', exchange_a: 'binance', action_a: 'long', exchange_b: 'bybit', action_b: 'short' };
      service.upsertSetup!.mockResolvedValue({ id: '1', ...body });

      const result = await controller.upsertSetup(mockUser, body);
      expect(service.upsertSetup).toHaveBeenCalledWith('user-1', body);
      expect(result).toHaveProperty('id', '1');
    });
  });

  describe('POST /setup/confirm', () => {
    it('should throw BadRequestException when prices are missing', async () => {
      await expect(controller.confirmEntry(mockUser, { entry_price_a: 0, entry_price_b: 100 })).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException when no setup exists', async () => {
      service.getSetupRow!.mockResolvedValue(null);
      await expect(controller.confirmEntry(mockUser, { entry_price_a: 100, entry_price_b: 200 })).rejects.toThrow(NotFoundException);
    });

    it('should confirm entry for valid prices', async () => {
      const setup = { id: '1', action_a: 'long', action_b: 'short' };
      service.getSetupRow!.mockResolvedValue(setup);
      service.confirmEntry!.mockResolvedValue({ entry_spread: 0.5 });

      const result = await controller.confirmEntry(mockUser, { entry_price_a: 100, entry_price_b: 101 });
      expect(result).toEqual({ entry_spread: 0.5 });
    });
  });

  describe('DELETE /setup/confirm', () => {
    it('should reset entry and return ok', async () => {
      service.resetEntry!.mockResolvedValue(undefined);
      const result = await controller.resetEntry(mockUser);
      expect(result).toEqual({ ok: true });
      expect(service.resetEntry).toHaveBeenCalledWith('user-1');
    });
  });
});
