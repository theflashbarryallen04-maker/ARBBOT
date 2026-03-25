import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Put,
  Post,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators';
import { SetupService } from './setup.service';

interface SupabaseUser {
  id: string;
}

interface UpsertSetupBody {
  coin: string;
  exchange_a: string;
  action_a: string;
  exchange_b: string;
  action_b: string;
}

interface ConfirmBody {
  entry_price_a: number;
  entry_price_b: number;
}

const COIN_REGEX = /^[A-Z0-9]{1,20}$/i;

/** Manages user trading setup: coin pair, exchanges, entry confirmation. */
@Controller('setup')
export class SetupController {
  private readonly logger = new Logger(SetupController.name);

  constructor(private readonly setupService: SetupService) {}

  /** GET /api/setup — load setup + spread history + funding rates. */
  @Get()
  async getSetup(@CurrentUser() user: SupabaseUser) {
    return this.setupService.getSetup(user.id);
  }

  /** PUT /api/setup — create or update the user's setup. */
  @Put()
  async upsertSetup(@CurrentUser() user: SupabaseUser, @Body() body: UpsertSetupBody) {
    const { coin, exchange_a, action_a, exchange_b, action_b } = body;

    if (!coin || !exchange_a || !action_a || !exchange_b || !action_b) {
      throw new BadRequestException('All fields required');
    }
    if (!COIN_REGEX.test(coin)) {
      throw new BadRequestException('Invalid coin symbol');
    }

    return this.setupService.upsertSetup(user.id, { coin, exchange_a, action_a, exchange_b, action_b });
  }

  /** POST /api/setup/confirm — confirm entry prices. */
  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  async confirmEntry(@CurrentUser() user: SupabaseUser, @Body() body: ConfirmBody) {
    const { entry_price_a, entry_price_b } = body;
    if (!entry_price_a || !entry_price_b) {
      throw new BadRequestException('Both prices required');
    }

    const a = Number(entry_price_a);
    const b = Number(entry_price_b);
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0) {
      throw new BadRequestException('Prices must be positive finite numbers');
    }

    const setup = await this.setupService.getSetupRow(user.id);
    if (!setup) {
      throw new NotFoundException('No setup found');
    }

    return this.setupService.confirmEntry(user.id, setup, a, b);
  }

  /** DELETE /api/setup/confirm — reset entry prices. */
  @Delete('confirm')
  async resetEntry(@CurrentUser() user: SupabaseUser) {
    await this.setupService.resetEntry(user.id);
    return { ok: true };
  }
}
