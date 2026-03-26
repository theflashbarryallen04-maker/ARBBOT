import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { AdminController } from '../../src/admin/admin.controller';
import { SupabaseService } from '../../src/config/supabase.service';

const mockReq = { ip: '127.0.0.1' } as Request;

describe('AdminController', () => {
  let controller: AdminController;
  let mockSupabase: Record<string, jest.Mock>;
  const mockFrom = jest.fn();

  beforeEach(async () => {
    mockFrom.mockReturnValue({
      select: jest.fn().mockReturnValue({
        order: jest.fn().mockResolvedValue({ data: [{ id: '1', username: 'test' }], error: null }),
        // For stats: count query
      }),
    });

    mockSupabase = { getClient: jest.fn().mockReturnValue({ from: mockFrom }) };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: SupabaseService, useValue: mockSupabase },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('secret123') },
        },
      ],
    }).compile();

    controller = module.get(AdminController);
  });

  describe('authentication', () => {
    it('should throw UnauthorizedException for missing password', async () => {
      await expect(controller.getUsers('', mockReq)).rejects.toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException for wrong password', async () => {
      await expect(controller.getUsers('wrong', mockReq)).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('GET /admin/users', () => {
    it('should return users with valid password', async () => {
      const result = await controller.getUsers('secret123', mockReq);
      expect(result).toEqual([{ id: '1', username: 'test' }]);
    });
  });

  describe('GET /admin/stats', () => {
    it('should throw UnauthorizedException for wrong password', async () => {
      await expect(controller.getStats('wrong', mockReq)).rejects.toThrow(UnauthorizedException);
    });
  });
});
