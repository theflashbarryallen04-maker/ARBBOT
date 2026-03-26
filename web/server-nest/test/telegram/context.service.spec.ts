import { Test, TestingModule } from '@nestjs/testing';
import { ContextService } from '../../src/telegram/context.service';
import { SupabaseService } from '../../src/config/supabase.service';

describe('ContextService', () => {
  let service: ContextService;
  const mockFrom = jest.fn();
  const mockSupabase = {
    getClient: jest.fn().mockReturnValue({ from: mockFrom }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContextService,
        { provide: SupabaseService, useValue: mockSupabase },
      ],
    }).compile();

    service = module.get(ContextService);
  });

  it('should build context with all counts', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') {
        return {
          select: jest.fn().mockResolvedValue({ count: 5, error: null }),
        };
      }
      if (table === 'bots') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ count: 2, error: null }),
          }),
        };
      }
      if (table === 'server_logs') {
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              gte: jest.fn().mockResolvedValue({ count: 3, error: null }),
              order: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue({
                  data: [{ message: 'err1', source: 'bot', timestamp: '2026-03-25T12:00:00Z' }],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return { select: jest.fn().mockResolvedValue({ data: [], error: null }) };
    });

    const ctx = await service.buildContext();
    expect(ctx.activeUsers).toBe(5);
    expect(ctx.runningBots).toBe(2);
    expect(ctx.errorsLast24h).toBe(3);
    expect(ctx.recentErrors).toHaveLength(1);
    expect(ctx.recentErrors[0].message).toBe('err1');
  });

  it('should return zeros on supabase error', async () => {
    mockFrom.mockImplementation(() => ({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          gte: jest.fn().mockResolvedValue({ count: null, error: { message: 'db error' } }),
          order: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue({ data: null, error: { message: 'db error' } }),
          }),
        }),
        order: jest.fn().mockReturnValue({
          limit: jest.fn().mockResolvedValue({ data: null, error: { message: 'db error' } }),
        }),
      }),
    }));

    const ctx = await service.buildContext();
    expect(ctx.activeUsers).toBe(0);
    expect(ctx.runningBots).toBe(0);
    expect(ctx.errorsLast24h).toBe(0);
    expect(ctx.recentErrors).toEqual([]);
  });
});
