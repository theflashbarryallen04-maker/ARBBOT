import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { ExchangesModule } from '../exchanges/exchanges.module';
import { RadarController } from './radar.controller';
import { RadarService } from './radar.service';

@Module({
  imports: [AppConfigModule, ExchangesModule],
  controllers: [RadarController],
  providers: [RadarService],
  exports: [RadarService],
})
export class RadarModule {}
