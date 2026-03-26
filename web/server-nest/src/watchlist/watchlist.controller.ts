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
import { WatchlistService } from './watchlist.service';

interface SupabaseUser {
  id: string;
}

interface AddToWatchlistDto {
  coin: string;
  exchangeA: string;
  exchangeB: string;
}

const COIN_REGEX = /^[A-Z0-9]{1,20}$/;
const EXCHANGE_REGEX = /^[a-z][a-z0-9_]{1,30}$/;

/** CRUD endpoints for user watchlist (coin + exchange pair bookmarks). */
@Controller('watchlist')
@UseGuards(AuthGuard)
export class WatchlistController {
  private readonly logger = new Logger(WatchlistController.name);

  constructor(private readonly watchlistService: WatchlistService) {}

  /** GET /api/watchlist -- list all watchlist items for the authenticated user. */
  @Get()
  async getAll(@CurrentUser() user: SupabaseUser) {
    return this.watchlistService.getAll(user.id);
  }

  /** POST /api/watchlist -- add a coin+exchange pair to the watchlist. */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async add(@CurrentUser() user: SupabaseUser, @Body() body: AddToWatchlistDto) {
    this.validateInput(body);
    return this.watchlistService.add(
      user.id,
      body.coin.toUpperCase(),
      body.exchangeA.toLowerCase(),
      body.exchangeB.toLowerCase(),
    );
  }

  /** DELETE /api/watchlist/:id -- remove a watchlist item (ownership check in service). */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(
    @CurrentUser() user: SupabaseUser,
    @Param('id', ParseIntPipe) id: number,
  ) {
    await this.watchlistService.remove(user.id, id);
    return { ok: true };
  }

  private validateInput(body: AddToWatchlistDto): void {
    if (!body.coin || !body.exchangeA || !body.exchangeB) {
      throw new BadRequestException('Missing required fields: coin, exchangeA, exchangeB');
    }

    if (!COIN_REGEX.test(body.coin.toUpperCase())) {
      throw new BadRequestException('Invalid coin format');
    }

    if (!EXCHANGE_REGEX.test(body.exchangeA.toLowerCase())) {
      throw new BadRequestException('Invalid exchangeA format');
    }

    if (!EXCHANGE_REGEX.test(body.exchangeB.toLowerCase())) {
      throw new BadRequestException('Invalid exchangeB format');
    }

    if (body.exchangeA.toLowerCase() === body.exchangeB.toLowerCase()) {
      throw new BadRequestException('exchangeA and exchangeB must be different');
    }
  }
}
