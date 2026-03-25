import { registerExchange, ExchangeAdapter } from './index'
import { logger } from '../logger'

// Aster exchange adapter - stub pending API documentation
// TODO: Fill in with actual Aster API endpoints when available
const adapter: ExchangeAdapter = {
  name: 'Aster',
  supportedTypes: ['spot', 'futures'],

  async checkSymbol(_coin: string) {
    return { spot: false, futures: false }
  },

  subscribePrice(_coin: string, _type: any, _callback: any) {
    logger.warn('Aster adapter not yet implemented')
    return () => {}
  },

  subscribeFunding(_coin: string, _callback: any) {
    logger.warn('Aster adapter not yet implemented')
    return () => {}
  },

  async getFundingHistory(_coin: string, _since: number) {
    return []
  }
}

registerExchange(adapter)
