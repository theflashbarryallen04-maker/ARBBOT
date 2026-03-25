import { Controller, Get } from '@nestjs/common';

interface HealthResponse {
  ok: boolean;
  timestamp: string;
}

@Controller('health')
export class HealthController {
  /** GET /api/health — basic liveness check. */
  @Get()
  check(): HealthResponse {
    return {
      ok: true,
      timestamp: new Date().toISOString(),
    };
  }
}
