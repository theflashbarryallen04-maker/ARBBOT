import { Module } from '@nestjs/common';
import { ExchangesModule } from '../exchanges/exchanges.module';
import { SymbolsController } from './symbols.controller';

@Module({
  imports: [ExchangesModule],
  controllers: [SymbolsController],
})
export class SymbolsModule {}
