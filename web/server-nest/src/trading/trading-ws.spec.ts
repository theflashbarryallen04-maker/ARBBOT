/**
 * Tests for WebSocket event emission in TradingService.
 * Validates that bot_update and error_event messages are sent via WsGateway.
 */
import { TradingService } from './trading.service';
import { BotStatus } from './models/bot.interface';

describe('TradingService — WS event emission', () => {
  let service: TradingService;
  let mockWsGateway: { notifyUser: jest.Mock };
  let mockSupabase: { getClient: jest.Mock };
  let mockCredentials: Record<string, jest.Mock>;

  beforeEach(() => {
    mockWsGateway = { notifyUser: jest.fn() };
    mockSupabase = {
      getClient: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({ data: null, error: { message: 'not found' } }),
              }),
              single: jest.fn().mockResolvedValue({ data: null, error: { message: 'not found' } }),
            }),
          }),
          update: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ error: null }),
          }),
          insert: jest.fn().mockResolvedValue({ error: null }),
        }),
      }),
    };
    mockCredentials = { decrypt: jest.fn() };

    service = new TradingService(
      mockSupabase as never,
      mockCredentials as never,
      mockWsGateway as never,
    );
  });

  it('emitBotUpdate sends bot_update via WsGateway', () => {
    // Access private method through bracket notation for testing
    const emitBotUpdate = (service as unknown as Record<string, Function>)['emitBotUpdate'].bind(service);
    emitBotUpdate('user-123', 'bot-456', { status: BotStatus.RUNNING });

    expect(mockWsGateway.notifyUser).toHaveBeenCalledWith('user-123', {
      type: 'bot_update',
      botId: 'bot-456',
      status: BotStatus.RUNNING,
    });
  });

  it('emitBotUpdate includes filledSize and currentSpread when provided', () => {
    const emitBotUpdate = (service as unknown as Record<string, Function>)['emitBotUpdate'].bind(service);
    emitBotUpdate('user-123', 'bot-456', {
      status: BotStatus.RUNNING,
      filledSize: 5.5,
      currentSpread: 0.03,
    });

    expect(mockWsGateway.notifyUser).toHaveBeenCalledWith('user-123', {
      type: 'bot_update',
      botId: 'bot-456',
      status: BotStatus.RUNNING,
      filledSize: 5.5,
      currentSpread: 0.03,
    });
  });

  it('emitErrorEvent sends error_event via WsGateway', () => {
    const emitErrorEvent = (service as unknown as Record<string, Function>)['emitErrorEvent'].bind(service);
    const before = Date.now();
    emitErrorEvent('user-123', 'trading-engine', 'Something went wrong');
    const after = Date.now();

    expect(mockWsGateway.notifyUser).toHaveBeenCalledTimes(1);
    const call = mockWsGateway.notifyUser.mock.calls[0];
    expect(call[0]).toBe('user-123');
    expect(call[1].type).toBe('error_event');
    expect(call[1].source).toBe('trading-engine');
    expect(call[1].message).toBe('Something went wrong');
    expect(call[1].timestamp).toBeGreaterThanOrEqual(before);
    expect(call[1].timestamp).toBeLessThanOrEqual(after);
  });

  it('handleEngineProgress forwards progress to WS and emits error_event on ERROR status', () => {
    const handleEngineProgress = (service as unknown as Record<string, Function>)['handleEngineProgress'].bind(service);
    handleEngineProgress('user-123', {
      botId: 'bot-456',
      status: BotStatus.ERROR,
      filledSize: '3.5',
      currentSpread: '0.0234',
    });

    // Should have called notifyUser twice: once for bot_update, once for error_event
    expect(mockWsGateway.notifyUser).toHaveBeenCalledTimes(2);

    const botUpdate = mockWsGateway.notifyUser.mock.calls[0];
    expect(botUpdate[1].type).toBe('bot_update');
    expect(botUpdate[1].status).toBe(BotStatus.ERROR);
    expect(botUpdate[1].filledSize).toBe(3.5);
    expect(botUpdate[1].currentSpread).toBe(0.0234);

    const errorEvent = mockWsGateway.notifyUser.mock.calls[1];
    expect(errorEvent[1].type).toBe('error_event');
    expect(errorEvent[1].source).toBe('trading-engine');
  });

  it('handleEngineProgress does not emit error_event for non-error statuses', () => {
    const handleEngineProgress = (service as unknown as Record<string, Function>)['handleEngineProgress'].bind(service);
    handleEngineProgress('user-123', {
      botId: 'bot-456',
      status: BotStatus.RUNNING,
      filledSize: '1.0',
      currentSpread: null,
    });

    // Only bot_update, no error_event
    expect(mockWsGateway.notifyUser).toHaveBeenCalledTimes(1);
    expect(mockWsGateway.notifyUser.mock.calls[0][1].type).toBe('bot_update');
  });

  it('handleEngineProgress passes undefined for null currentSpread', () => {
    const handleEngineProgress = (service as unknown as Record<string, Function>)['handleEngineProgress'].bind(service);
    handleEngineProgress('user-123', {
      botId: 'bot-456',
      status: BotStatus.RUNNING,
      filledSize: '2.0',
      currentSpread: null,
    });

    const botUpdate = mockWsGateway.notifyUser.mock.calls[0][1];
    expect(botUpdate.currentSpread).toBeUndefined();
  });
});
