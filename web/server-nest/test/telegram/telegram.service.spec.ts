import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { TelegramService } from '../../src/telegram/telegram.service';
import { SupabaseService } from '../../src/config/supabase.service';
import { AiService } from '../../src/telegram/ai.service';
import { ContextService } from '../../src/telegram/context.service';

describe('TelegramService', () => {
  let service: TelegramService;

  const mockSupabase = {
    getClient: jest.fn().mockReturnValue({
      from: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            order: jest.fn().mockResolvedValue({ data: [], error: null }),
            limit: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      }),
    }),
  };

  const mockAi = {
    ask: jest.fn().mockResolvedValue('AI response'),
    isAvailable: jest.fn().mockReturnValue(true),
  };

  const mockContext = {
    buildContext: jest.fn().mockResolvedValue({
      activeUsers: 2,
      runningBots: 1,
      errorsLast24h: 0,
      recentErrors: [],
    }),
  };

  describe('without TELEGRAM_BOT_TOKEN', () => {
    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          TelegramService,
          { provide: SupabaseService, useValue: mockSupabase },
          { provide: AiService, useValue: mockAi },
          { provide: ContextService, useValue: mockContext },
          {
            provide: ConfigService,
            useValue: { get: jest.fn().mockReturnValue(undefined) },
          },
        ],
      }).compile();

      service = module.get(TelegramService);
    });

    it('should skip initialization gracefully', async () => {
      await service.onModuleInit();
      // Bot should be null — no crash
      expect((service as unknown as Record<string, unknown>)['bot']).toBeNull();
    });
  });

  describe('without ADMIN_TELEGRAM_IDS', () => {
    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          TelegramService,
          { provide: SupabaseService, useValue: mockSupabase },
          { provide: AiService, useValue: mockAi },
          { provide: ContextService, useValue: mockContext },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn().mockImplementation((key: string) => {
                if (key === 'TELEGRAM_BOT_TOKEN') return 'test-token';
                return '';
              }),
            },
          },
        ],
      }).compile();

      service = module.get(TelegramService);
    });

    it('should skip initialization when no admin IDs', async () => {
      await service.onModuleInit();
      expect((service as unknown as Record<string, unknown>)['bot']).toBeNull();
    });
  });

  describe('admin ID parsing', () => {
    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          TelegramService,
          { provide: SupabaseService, useValue: mockSupabase },
          { provide: AiService, useValue: mockAi },
          { provide: ContextService, useValue: mockContext },
          {
            provide: ConfigService,
            useValue: {
              get: jest.fn().mockImplementation((key: string) => {
                if (key === 'ADMIN_TELEGRAM_IDS') return '123, 456, 789';
                return undefined;
              }),
            },
          },
        ],
      }).compile();

      service = module.get(TelegramService);
    });

    it('should parse comma-separated admin IDs', () => {
      (service as unknown as Record<string, unknown> & { parseAdminIds: () => void })['parseAdminIds']();
      const adminIds = (service as unknown as Record<string, unknown>)['adminIds'] as Set<number>;
      expect(adminIds.size).toBe(3);
      expect(adminIds.has(123)).toBe(true);
      expect(adminIds.has(456)).toBe(true);
      expect(adminIds.has(789)).toBe(true);
    });
  });
});
