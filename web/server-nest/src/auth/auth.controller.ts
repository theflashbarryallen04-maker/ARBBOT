import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  BadRequestException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService, AuthResult, AuthUser } from './auth.service';
import { CurrentUser, Public } from './decorators';

interface RegisterBody {
  username: string;
  password: string;
  sitePassword: string;
}

interface LoginBody {
  username: string;
  password: string;
}

const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,32}$/;
const AUTH_THROTTLE_LIMIT = 10;
const AUTH_THROTTLE_TTL_MS = 900_000;

/** Handles authentication endpoints: register, login, logout, me. */
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(private readonly authService: AuthService) {}

  /** POST /api/auth/register — create a new user account. */
  @Public()
  @Post('register')
  @Throttle({ default: { limit: AUTH_THROTTLE_LIMIT, ttl: AUTH_THROTTLE_TTL_MS } })
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() body: RegisterBody): Promise<AuthResult> {
    this.validateRegistrationInput(body);
    this.logger.log(`Registration attempt for username: ${body.username}`);
    return this.authService.register(body.username, body.password, body.sitePassword);
  }

  /** POST /api/auth/login — authenticate and receive a JWT. */
  @Public()
  @Post('login')
  @Throttle({ default: { limit: AUTH_THROTTLE_LIMIT, ttl: AUTH_THROTTLE_TTL_MS } })
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: LoginBody): Promise<AuthResult> {
    this.validateLoginInput(body);
    this.logger.log(`Login attempt for username: ${body.username}`);
    return this.authService.login(body.username, body.password);
  }

  /** POST /api/auth/logout — sign out the current session. */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Headers('authorization') authHeader: string) {
    const token = authHeader?.split(' ')[1];
    await this.authService.logout(token);
    return { ok: true };
  }

  /** GET /api/auth/me — return the currently authenticated user. */
  @Get('me')
  async me(@CurrentUser() user: { id: string }): Promise<AuthUser> {
    return this.authService.getProfile(user.id);
  }

  private validateRegistrationInput(body: RegisterBody): void {
    if (!body.username || !body.password || !body.sitePassword) {
      throw new BadRequestException('Missing required fields: username, password, sitePassword');
    }
    if (!USERNAME_REGEX.test(body.username)) {
      throw new BadRequestException(
        'Username must be 3-32 characters, letters/numbers/underscore only',
      );
    }
  }

  private validateLoginInput(body: LoginBody): void {
    if (!body.username || !body.password) {
      throw new BadRequestException('Missing required fields: username, password');
    }
  }
}
