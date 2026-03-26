import { SetMetadata } from '@nestjs/common';

/** Metadata key used by RolesGuard to check required roles. */
export const ROLES_KEY = 'roles';

/** Marks an endpoint as requiring one of the specified roles. */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
