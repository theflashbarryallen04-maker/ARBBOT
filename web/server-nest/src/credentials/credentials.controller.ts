import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/decorators';
import { CredentialsService } from './credentials.service';
import { CreateCredentialDto, PasswordDto } from './dto/create-credential.dto';

interface SupabaseUser {
  id: string;
}

const EXCHANGE_REGEX = /^[a-z][a-z0-9_]{1,30}$/;
const LABEL_REGEX = /^[a-zA-Z0-9_-]{1,50}$/;

/** CRUD + verify/decrypt endpoints for encrypted exchange API credentials. */
@Controller('credentials')
@UseGuards(AuthGuard)
export class CredentialsController {
  private readonly logger = new Logger(CredentialsController.name);

  constructor(private readonly credentialsService: CredentialsService) {}

  /** POST /api/credentials — encrypt and store API keys. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentUser() user: SupabaseUser, @Body() body: CreateCredentialDto) {
    this.validateCreateInput(body);
    return this.credentialsService.create(user.id, body);
  }

  /** GET /api/credentials — list credentials without decrypted keys. */
  @Get()
  async findAll(@CurrentUser() user: SupabaseUser) {
    return this.credentialsService.findAll(user.id);
  }

  /** DELETE /api/credentials/:id — delete with ownership check. */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() user: SupabaseUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.credentialsService.remove(user.id, id);
    return { ok: true };
  }

  /** POST /api/credentials/:id/verify — decrypt + test exchange connection. */
  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  async verify(
    @CurrentUser() user: SupabaseUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PasswordDto,
  ) {
    this.validatePassword(body.password);
    return this.credentialsService.verify(user.id, id, body.password);
  }

  /** POST /api/credentials/:id/decrypt — decrypt and return keys (for trading engine). */
  @Post(':id/decrypt')
  @HttpCode(HttpStatus.OK)
  async decrypt(
    @CurrentUser() user: SupabaseUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PasswordDto,
  ) {
    this.validatePassword(body.password);
    return this.credentialsService.decrypt(user.id, id, body.password);
  }

  private validateCreateInput(body: CreateCredentialDto): void {
    if (!body.exchange || !body.api_key || !body.api_secret || !body.password) {
      throw new BadRequestException('Missing required fields: exchange, api_key, api_secret, password');
    }
    if (!EXCHANGE_REGEX.test(body.exchange)) {
      throw new BadRequestException('Invalid exchange identifier');
    }
    if (body.label && !LABEL_REGEX.test(body.label)) {
      throw new BadRequestException('Invalid label format');
    }
  }

  private validatePassword(password: string | undefined): void {
    if (!password || typeof password !== 'string') {
      throw new BadRequestException('Password is required');
    }
  }
}
