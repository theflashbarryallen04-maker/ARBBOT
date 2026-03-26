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
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/decorators';
import { TradingService } from './trading.service';
import { CreateBotDto, StartBotDto, BotLogEntry } from './models/bot.interface';

interface SupabaseUser {
  id: string;
}

/** Bot lifecycle endpoints: create, start, stop, list, get, delete. */
@Controller('bots')
@UseGuards(AuthGuard)
export class TradingController {
  private readonly logger = new Logger(TradingController.name);

  constructor(private readonly tradingService: TradingService) {}

  /** POST /api/bots — create a new bot. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@CurrentUser() user: SupabaseUser, @Body() body: CreateBotDto) {
    this.validateConfig(body);
    return this.tradingService.create(user.id, body.config);
  }

  /** POST /api/bots/:id/start — start a stopped bot. */
  @Post(':id/start')
  @HttpCode(HttpStatus.OK)
  async start(
    @CurrentUser() user: SupabaseUser,
    @Param('id') id: string,
    @Body() body: StartBotDto,
  ) {
    if (!body.password) {
      throw new BadRequestException('Password is required to start bot');
    }
    await this.tradingService.start(user.id, id, body.password);
    return { ok: true, message: 'Bot started' };
  }

  /** POST /api/bots/:id/stop — stop a running bot. */
  @Post(':id/stop')
  @HttpCode(HttpStatus.OK)
  async stop(@CurrentUser() user: SupabaseUser, @Param('id') id: string) {
    await this.tradingService.stop(user.id, id);
    return { ok: true, message: 'Bot stopped' };
  }

  /** GET /api/bots — list all bots for the user. */
  @Get()
  async findAll(@CurrentUser() user: SupabaseUser) {
    return this.tradingService.getAll(user.id);
  }

  /** GET /api/bots/:id/logs — get bot logs. */
  @Get(':id/logs')
  async getLogs(
    @CurrentUser() user: SupabaseUser,
    @Param('id') id: string,
  ): Promise<BotLogEntry[]> {
    return this.tradingService.getBotLogs(user.id, id);
  }

  /** GET /api/bots/:id — get bot details. */
  @Get(':id')
  async findOne(@CurrentUser() user: SupabaseUser, @Param('id') id: string) {
    return this.tradingService.getOne(user.id, id);
  }

  /** DELETE /api/bots/:id — delete a stopped bot. */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentUser() user: SupabaseUser, @Param('id') id: string) {
    await this.tradingService.remove(user.id, id);
    return { ok: true };
  }

  private validateConfig(body: CreateBotDto): void {
    if (!body.config || !body.password) {
      throw new BadRequestException('config and password are required');
    }
    const c = body.config;
    if (!c.coin || !c.longExchange || !c.shortExchange) {
      throw new BadRequestException('coin, longExchange, shortExchange are required');
    }
    if (!c.chunkSize || !c.totalSize || !c.entrySpread) {
      throw new BadRequestException('chunkSize, totalSize, entrySpread are required');
    }
    if (!c.longCredentialId || !c.shortCredentialId) {
      throw new BadRequestException('longCredentialId and shortCredentialId are required');
    }
  }
}
