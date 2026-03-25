import { Module } from '@nestjs/common';
import { AppConfigModule } from '../config/config.module';
import { TelegramService } from './telegram.service';
import { AiService } from './ai.service';
import { ContextService } from './context.service';

@Module({
  imports: [AppConfigModule],
  providers: [TelegramService, AiService, ContextService],
})
export class TelegramModule {}
