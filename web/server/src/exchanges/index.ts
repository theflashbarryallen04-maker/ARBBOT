export type MarketType = 'spot' | 'futures'
export type Action = 'spot-buy' | 'spot-sell' | 'long' | 'short'

export interface PriceUpdate {
  bid: number
  ask: number
}

export interface FundingUpdate {
  rate: number
  nextTime: number
}

export interface FundingPoint {
  timestamp: number
  rate: number
  nextTime: number
}

export interface KlinePoint { time: number; close: number }

export interface ExchangeAdapter {
  name: string
  supportedTypes: MarketType[]
  checkSymbol(coin: string): Promise<{ spot: boolean; futures: boolean }>
  subscribePrice(
    symbol: string,
    type: MarketType,
    callback: (update: PriceUpdate) => void
  ): () => void
  subscribeFunding(
    symbol: string,
    callback: (update: FundingUpdate) => void
  ): () => void
  getFundingHistory(symbol: string, since: number): Promise<FundingPoint[]>
  getKlines?(coin: string, type: MarketType, since: number): Promise<KlinePoint[]>
}

const registry = new Map<string, ExchangeAdapter>()

export function registerExchange(adapter: ExchangeAdapter): void {
  registry.set(adapter.name, adapter)
}

export function getExchange(name: string): ExchangeAdapter | undefined {
  return registry.get(name)
}

export function getAllExchanges(): ExchangeAdapter[] {
  return Array.from(registry.values())
}

// Import all adapters to trigger registration
import './binance'
import './bybit'
import './okx'
import './gate'
import './mexc'
import './phemex'
import './bingx'
import './bitget'
import './kucoin'
import './aster'
