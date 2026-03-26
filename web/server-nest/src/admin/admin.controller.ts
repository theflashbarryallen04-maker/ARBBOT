import {
  Controller,
  Get,
  Headers,
  Logger,
  Req,
  UnauthorizedException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request } from 'express';
import { ConfigService } from '@nestjs/config';
import { Public } from '../auth/decorators';
import { SupabaseService } from '../config/supabase.service';

const MAX_ATTEMPTS = 5;
const BLOCK_DURATION_MS = 15 * 60 * 1000;

interface RateLimitEntry {
  count: number;
  blockedUntil: number;
}

/**
 * Admin endpoints for user management and statistics.
 * Protected by X-Admin-Password header with rate limiting.
 */
@Controller('admin')
export class AdminController {
  private readonly logger = new Logger(AdminController.name);
  private readonly failedAttempts = new Map<string, RateLimitEntry>();

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly configService: ConfigService,
  ) {}

  /** GET /api/admin/users — list all users with online status. */
  @Public()
  @Get('users')
  async getUsers(@Headers('x-admin-password') adminPass: string, @Req() req: Request) {
    this.verifyAdmin(adminPass, req.ip ?? 'unknown');

    const supabase = this.supabaseService.getClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, role, created_at, last_seen_at')
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Failed to fetch users: ${error.message}`);
      throw new HttpException('Failed to fetch users', HttpStatus.INTERNAL_SERVER_ERROR);
    }

    return data ?? [];
  }

  /** GET /api/admin/stats — total users, online count. */
  @Public()
  @Get('stats')
  async getStats(@Headers('x-admin-password') adminPass: string, @Req() req: Request) {
    this.verifyAdmin(adminPass, req.ip ?? 'unknown');

    const supabase = this.supabaseService.getClient();
    const { count, error } = await supabase
      .from('profiles')
      .select('id', { count: 'exact', head: true });

    if (error) {
      this.logger.error(`Failed to fetch stats: ${error.message}`);
      throw new HttpException('Failed to fetch stats', HttpStatus.INTERNAL_SERVER_ERROR);
    }

    return { total_users: count ?? 0, online_now: 0 };
  }

  /** Validate admin password with brute-force protection. */
  private verifyAdmin(adminPass: string | undefined, ip: string): void {
    const now = Date.now();
    const entry = this.failedAttempts.get(ip);

    if (entry && entry.blockedUntil > now) {
      const minutesLeft = Math.ceil((entry.blockedUntil - now) / 60000);
      throw new HttpException(
        `Too many attempts. Try again in ${minutesLeft} min.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const expected = this.configService.get<string>('ADMIN_PASSWORD');
    if (!adminPass || adminPass !== expected) {
      const current = entry && entry.blockedUntil <= now ? entry : { count: 0, blockedUntil: 0 };
      current.count++;
      if (current.count >= MAX_ATTEMPTS) {
        current.blockedUntil = now + BLOCK_DURATION_MS;
        this.logger.warn(`Admin auth blocked after ${MAX_ATTEMPTS} failed attempts`);
      }
      this.failedAttempts.set(ip, current);
      throw new UnauthorizedException('Invalid admin password');
    }

    this.failedAttempts.delete(ip);
  }
}
