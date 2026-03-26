import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { ROLES_KEY } from './roles.decorator';

/**
 * Guard that checks whether the authenticated user has one of the
 * required roles (set via @Roles() decorator).
 *
 * Must be used AFTER AuthGuard so that request['user'] is populated.
 * If no @Roles() metadata is present on the handler, access is granted
 * to any authenticated user.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<string[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const user = (request as unknown as Record<string, unknown>)['user'] as
      | { id: string }
      | undefined;

    if (!user?.id) {
      this.logger.warn('RolesGuard: no user on request — AuthGuard may not have run');
      throw new ForbiddenException('Access denied');
    }

    const profile = await this.authService.getProfile(user.id);

    if (!requiredRoles.includes(profile.role)) {
      this.logger.warn(
        `RolesGuard: user ${user.id} with role "${profile.role}" denied — required: [${requiredRoles.join(', ')}]`,
      );
      throw new ForbiddenException('Insufficient role');
    }

    return true;
  }
}
