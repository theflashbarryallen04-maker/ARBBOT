import { Logger } from '@nestjs/common';
import { ExchangeFundingInfo } from './radar.types';

const REQUEST_TIMEOUT_MS = 10_000;
const OKX_BATCH_SIZE = 20;
const DEFAULT_INTERVAL_HOURS = 8;

/** Timeout-wrapped fetch helper. */
async function fetchWithTimeout(
  url: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Extract coin name from a USDT-suffixed symbol. */
function extractCoin(symbol: string, suffix: string): string {
  return symbol.replace(suffix, '').toUpperCase();
}

type BulkFetcher = (logger: Logger) => Promise<ExchangeFundingInfo[]>;

/** Fetch all Binance USDT perpetual funding rates. */
async function fetchBinance(logger: Logger): Promise<ExchangeFundingInfo[]> {
  try {
    const res = await fetchWithTimeout(
      'https://fapi.binance.com/fapi/v1/premiumIndex',
    );
    const data = (await res.json()) as Array<{
      symbol: string;
      lastFundingRate: string;
      nextFundingTime: number;
    }>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((d) => d.symbol.endsWith('USDT'))
      .map((d) => ({
        coin: extractCoin(d.symbol, 'USDT'),
        rate: parseFloat(d.lastFundingRate),
        nextFundingTime: Math.floor(d.nextFundingTime / 1000),
        intervalHours: DEFAULT_INTERVAL_HOURS,
      }));
  } catch (e: unknown) {
    logger.warn(`Binance bulk fetch failed: ${e}`);
    return [];
  }
}

/** Fetch all Bybit USDT linear funding rates. */
async function fetchBybit(logger: Logger): Promise<ExchangeFundingInfo[]> {
  try {
    const res = await fetchWithTimeout(
      'https://api.bybit.com/v5/market/tickers?category=linear',
    );
    const body = (await res.json()) as {
      result?: {
        list?: Array<{
          symbol: string;
          fundingRate: string;
          nextFundingTime: string;
        }>;
      };
    };
    const list = body.result?.list ?? [];
    return list
      .filter((d) => d.symbol.endsWith('USDT') && d.fundingRate)
      .map((d) => ({
        coin: extractCoin(d.symbol, 'USDT'),
        rate: parseFloat(d.fundingRate),
        nextFundingTime: Math.floor(
          parseInt(d.nextFundingTime) / 1000,
        ),
        intervalHours: DEFAULT_INTERVAL_HOURS,
      }));
  } catch (e: unknown) {
    logger.warn(`Bybit bulk fetch failed: ${e}`);
    return [];
  }
}

/** Fetch all OKX USDT-SWAP funding rates. */
async function fetchOkx(logger: Logger): Promise<ExchangeFundingInfo[]> {
  try {
    const instRes = await fetchWithTimeout(
      'https://www.okx.com/api/v5/public/instruments?instType=SWAP',
    );
    const instBody = (await instRes.json()) as {
      data?: Array<{ instId: string }>;
    };
    const swaps = (instBody.data ?? [])
      .filter((i) => i.instId.endsWith('-USDT-SWAP'))
      .map((i) => i.instId);

    const results: ExchangeFundingInfo[] = [];
    for (let i = 0; i < swaps.length; i += OKX_BATCH_SIZE) {
      const batch = swaps.slice(i, i + OKX_BATCH_SIZE);
      const settled = await Promise.allSettled(
        batch.map(async (instId) => {
          const r = await fetchWithTimeout(
            `https://www.okx.com/api/v5/public/funding-rate?instId=${instId}`,
          );
          const b = (await r.json()) as {
            data?: Array<{
              fundingRate: string;
              nextFundingTime: string;
            }>;
          };
          const d = b.data?.[0];
          if (!d) return null;
          return {
            coin: instId.replace('-USDT-SWAP', ''),
            rate: parseFloat(d.fundingRate),
            nextFundingTime: Math.floor(
              parseInt(d.nextFundingTime) / 1000,
            ),
            intervalHours: DEFAULT_INTERVAL_HOURS,
          };
        }),
      );
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value) {
          results.push(s.value);
        }
      }
    }
    return results;
  } catch (e: unknown) {
    logger.warn(`OKX bulk fetch failed: ${e}`);
    return [];
  }
}

/** Registry of exchange-specific bulk funding rate fetchers. */
export const EXCHANGE_FETCHERS: Record<string, BulkFetcher> = {
  binance: fetchBinance,
  bybit: fetchBybit,
  okx: fetchOkx,
};
