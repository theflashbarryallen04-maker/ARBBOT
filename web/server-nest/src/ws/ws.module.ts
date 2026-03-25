import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { ExchangesModule } from '../exchanges/exchanges.module';
import { WsGateway } from './ws.gateway';
import { SpreadRecorderService } from './spread-recorder.service';
import { FundingSubscriberService } from './funding-subscriber.service';

@Module({
  imports: [AppConfigModule, ExchangesModule],
  providers: [WsGateway, SpreadRecorderService, FundingSubscriberService],
  exports: [WsGateway, FundingSubscriberService],
})
export class WsModule {}
