import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule } from './config/config.module';
import { AuthModule } from './auth/auth.module';
import { CredentialsModule } from './credentials/credentials.module';
import { ExchangesModule } from './exchanges/exchanges.module';
import { TradingModule } from './trading/trading.module';
import { WsModule } from './ws/ws.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { RadarModule } from './radar/radar.module';
import { TelegramModule } from './telegram/telegram.module';
import { WatchlistModule } from './watchlist/watchlist.module';
import { LogsModule } from './logs/logs.module';
import { HealthController } from './health/health.controller';

const THROTTLE_TTL_MS = 60_000;
const THROTTLE_LIMIT = 100;

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env'],
    }),
    ThrottlerModule.forRoot([
      {
        ttl: THROTTLE_TTL_MS,
        limit: THROTTLE_LIMIT,
      },
    ]),
    AppConfigModule,
    AuthModule,
    CredentialsModule,
    ExchangesModule,
    TradingModule,
    WsModule,
    MonitoringModule,
    RadarModule,
    TelegramModule,
    WatchlistModule,
    LogsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
