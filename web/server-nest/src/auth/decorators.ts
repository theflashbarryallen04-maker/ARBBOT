import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Request } from 'express';

/** Metadata key used by AuthGuard to skip JWT verification. */
export const IS_PUBLIC_KEY = 'isPublic';

/** Marks an endpoint as public — AuthGuard will skip JWT check. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Extracts the authenticated user object from the request. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): unknown => {
    const request = ctx.switchToHttp().getRequest<Request>();
    return (request as unknown as Record<string, unknown>)['user'];
  },
);

export { Roles, ROLES_KEY } from './roles.decorator';
