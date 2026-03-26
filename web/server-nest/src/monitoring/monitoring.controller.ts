import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/decorators';
import { MonitoringService } from './monitoring.service';

interface SupabaseUser {
  id: string;
}

/** REST endpoints for exchange monitoring: balances, positions, orders, P&L. */
@Controller('monitoring')
@UseGuards(AuthGuard)
export class MonitoringController {
  private readonly logger = new Logger(MonitoringController.name);

  constructor(private readonly monitoringService: MonitoringService) {}

  /** POST /api/monitoring/balances — balances on all connected exchanges. Password in body, not URL. */
  @Post('balances')
  async getBalances(
    @CurrentUser() user: SupabaseUser,
    @Body('password') password: string,
  ) {
    this.requirePassword(password);
    this.logger.log(`Fetching balances for user=${user.id}`);
    return this.monitoringService.getBalances(user.id, password);
  }

  /** POST /api/monitoring/positions — open positions on all exchanges. Password in body, not URL. */
  @Post('positions')
  async getPositions(
    @CurrentUser() user: SupabaseUser,
    @Body('password') password: string,
  ) {
    this.requirePassword(password);
    this.logger.log(`Fetching positions for user=${user.id}`);
    return this.monitoringService.getPositions(user.id, password);
  }

  /** GET /api/monitoring/orders?bot_id=X — order history from audit log. */
  @Get('orders')
  async getOrders(
    @CurrentUser() user: SupabaseUser,
    @Query('bot_id') botId: string,
  ) {
    this.requireBotId(botId);
    this.logger.log(`Fetching order history for user=${user.id} bot=${botId}`);
    return this.monitoringService.getOrderHistory(user.id, botId);
  }

  /** GET /api/monitoring/pnl?bot_id=X — P&L summary. */
  @Get('pnl')
  async getPnl(
    @CurrentUser() user: SupabaseUser,
    @Query('bot_id') botId: string,
  ) {
    this.requireBotId(botId);
    this.logger.log(`Fetching P&L for user=${user.id} bot=${botId}`);
    return this.monitoringService.getPnl(user.id, botId);
  }

  /** Validates that password query param is present. */
  private requirePassword(password: string | undefined): void {
    if (!password || typeof password !== 'string') {
      throw new BadRequestException('Query parameter "password" is required');
    }
  }

  /** Validates that bot_id query param is present. */
  private requireBotId(botId: string | undefined): void {
    if (!botId || typeof botId !== 'string') {
      throw new BadRequestException('Query parameter "bot_id" is required');
    }
  }
}
