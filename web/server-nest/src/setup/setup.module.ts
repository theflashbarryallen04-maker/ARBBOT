import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { ExchangesModule } from '../exchanges/exchanges.module';
import { WsModule } from '../ws/ws.module';
import { SetupService } from './setup.service';
import { BackfillService } from './backfill.service';
import { SetupController } from './setup.controller';

@Module({
  imports: [AppConfigModule, ExchangesModule, WsModule],
  providers: [SetupService, BackfillService],
  controllers: [SetupController],
  exports: [SetupService],
})
export class SetupModule {}
