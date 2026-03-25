import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AiService } from '../../src/telegram/ai.service';
import { SystemContext } from '../../src/telegram/context.service';

describe('AiService', () => {
  const mockContext: SystemContext = {
    activeUsers: 3,
    runningBots: 1,
    errorsLast24h: 5,
    recentErrors: [],
  };

  describe('without API key', () => {
    let service: AiService;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AiService,
          {
            provide: ConfigService,
            useValue: { get: jest.fn().mockReturnValue(undefined) },
          },
        ],
      }).compile();

      service = module.get(AiService);
      await service.onModuleInit();
    });

    it('should not be available', () => {
      expect(service.isAvailable()).toBe(false);
    });

    it('should return error message on ask', async () => {
      const result = await service.ask('test', mockContext);
      expect(result).toContain('not configured');
    });
  });

  describe('with API key (mocked client)', () => {
    let service: AiService;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AiService,
          {
            provide: ConfigService,
            useValue: { get: jest.fn().mockReturnValue('test-key') },
          },
        ],
      }).compile();

      service = module.get(AiService);
      // Manually set the client to a mock to avoid real API calls
      const mockClient = {
        messages: {
          create: jest.fn().mockResolvedValue({
            content: [{ type: 'text', text: 'Mock AI response' }],
          }),
        },
      };
      (service as unknown as Record<string, unknown>)['client'] = mockClient;
    });

    it('should be available', () => {
      expect(service.isAvailable()).toBe(true);
    });

    it('should return AI response', async () => {
      const result = await service.ask('What is the status?', mockContext);
      expect(result).toBe('Mock AI response');
    });

    it('should handle API errors gracefully', async () => {
      const mockClient = {
        messages: {
          create: jest.fn().mockRejectedValue(new Error('Rate limited')),
        },
      };
      (service as unknown as Record<string, unknown>)['client'] = mockClient;

      const result = await service.ask('test', mockContext);
      expect(result).toContain('AI error');
      expect(result).toContain('Rate limited');
    });
  });
});
