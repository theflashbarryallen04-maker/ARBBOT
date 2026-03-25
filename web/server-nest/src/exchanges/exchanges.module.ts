import { Module } from '@nestjs/common';
import { ExchangesService } from './exchanges.service';
import { BinanceAdapter } from './adapters/binance.adapter';
import { BybitAdapter } from './adapters/bybit.adapter';
import { PhemexAdapter } from './adapters/phemex.adapter';
import { OkxAdapter } from './adapters/okx.adapter';
import { MexcAdapter } from './adapters/mexc.adapter';
import { GateAdapter } from './adapters/gate.adapter';
import { BingxAdapter } from './adapters/bingx.adapter';
import { BitgetAdapter } from './adapters/bitget.adapter';
import { KucoinAdapter } from './adapters/kucoin.adapter';
import { AsterAdapter } from './adapters/aster.adapter';

@Module({
  providers: [
    ExchangesService,
    BinanceAdapter,
    BybitAdapter,
    PhemexAdapter,
    OkxAdapter,
    MexcAdapter,
    GateAdapter,
    BingxAdapter,
    BitgetAdapter,
    KucoinAdapter,
    AsterAdapter,
  ],
  exports: [ExchangesService],
})
export class ExchangesModule {}
