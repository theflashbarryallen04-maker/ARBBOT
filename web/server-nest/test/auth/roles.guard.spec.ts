import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../../src/auth/roles.guard';
import { AuthService } from '../../src/auth/auth.service';

function createMockContext(user?: { id: string }): ExecutionContext {
  const request: Record<string, unknown> = {};
  if (user) {
    request['user'] = user;
  }

  return {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: jest.fn(),
      getNext: jest.fn(),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: Reflector;
  let authService: Partial<AuthService>;

  beforeEach(() => {
    reflector = new Reflector();
    authService = {
      getProfile: jest.fn(),
    };
    guard = new RolesGuard(reflector, authService as AuthService);
  });

  it('should allow access when no @Roles() metadata is set', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    const context = createMockContext({ id: 'user-1' });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
    expect(authService.getProfile).not.toHaveBeenCalled();
  });

  it('should allow access when @Roles() has empty array', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([]);
    const context = createMockContext({ id: 'user-1' });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should allow access when user has the required role', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);
    (authService.getProfile as jest.Mock).mockResolvedValue({
      id: 'user-1',
      username: 'danil',
      role: 'admin',
    });
    const context = createMockContext({ id: 'user-1' });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
    expect(authService.getProfile).toHaveBeenCalledWith('user-1');
  });

  it('should allow access when user has one of multiple required roles', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin', 'moderator']);
    (authService.getProfile as jest.Mock).mockResolvedValue({
      id: 'user-2',
      username: 'mod',
      role: 'moderator',
    });
    const context = createMockContext({ id: 'user-2' });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should deny access when user does not have the required role', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);
    (authService.getProfile as jest.Mock).mockResolvedValue({
      id: 'user-3',
      username: 'regular',
      role: 'user',
    });
    const context = createMockContext({ id: 'user-3' });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('should deny access when no user on request', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(['admin']);
    const context = createMockContext();

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
