# Fix HIGH audit issues — WS reconnect, getKlines flood, spread rounding

**Status:** AWAITING_REVIEW
**Date:** 2026-03-24

## Context

Audit found several HIGH-priority issues:
- Exchange adapters lose funding subscriptions after WebSocket reconnect
- getKlines creates unlimited concurrent requests (flood risk)
- computeSpread writes float imprecision to DB

HIGH-02 (funding broadcast isolation) already fixed in commit b129e25.

---

## Files to Modify

1. `server/src/exchanges/binance.ts`
2. `server/src/exchanges/bitget.ts`
3. `server/src/exchanges/bybit.ts`
4. `server/src/exchanges/gate.ts`
5. `server/src/exchanges/mexc.ts`
6. `server/src/exchanges/bingx.ts`
7. `server/src/exchanges/kucoin.ts`
8. `server/src/exchanges/okx.ts`
9. `server/src/websocket.ts`

---

## Issue 1: WebSocket funding subscriptions die after reconnect (HIGH-03/04/06)

**Problem:** Binance, Bitget, Bybit, Gate, MEXC call `conn.ws.on('message', handler)` inside `subscribeFunding`. When the WebSocket reconnects, `conn.ws` is a new object. The old handler is attached to the dead ws — funding updates stop silently.

**Reference implementation:** Phemex and OKX use a `fundingCallbacks: Map<string, Set<callback>>` stored on the Connection object. The central `ws.on('message')` handler inside `connect()` iterates this Map. On reconnect `ws.on('open')` re-subscribes all channels.

**Required changes for Binance, Bitget, Bybit, Gate, MEXC:**

### Pattern to implement (follow Phemex exactly):

```ts
// In the Connection interface — add:
fundingCallbacks: Map<string, Set<(u: FundingUpdate) => void>>

// In subscribeFunding — store callback in Map, NOT via ws.on:
subscribeFunding(coin: string, callback) {
  const sym = `${coin.toUpperCase()}USDT`
  if (!conn.fundingCallbacks.has(sym)) conn.fundingCallbacks.set(sym, new Set())
  conn.fundingCallbacks.get(sym)!.add(callback)

  // Send WS subscribe if open
  if (conn.ws.readyState === WebSocket.OPEN) {
    conn.ws.send(JSON.stringify({ /* exchange-specific subscribe msg */ }))
  }

  return () => {
    const set = conn.fundingCallbacks.get(sym)
    if (set) { set.delete(callback); if (set.size === 0) conn.fundingCallbacks.delete(sym) }
  }
},

// In ws.on('open') — re-subscribe all funding channels:
conn.fundingCallbacks.forEach((_, sym) => {
  ws.send(JSON.stringify({ /* exchange-specific subscribe msg */ }))
})

// In ws.on('message') — route funding messages to fundingCallbacks:
// parse the message, find the sym, call conn.fundingCallbacks.get(sym)?.forEach(cb => cb({rate, nextTime}))
```

### Per-exchange specifics:

**Binance** (`binance.ts`):
- WS funding channel: `<sym>@markPrice` (e.g. `btcusdt@markPrice`)
- Subscribe message: `{ method: 'SUBSCRIBE', params: ['btcusdt@markPrice'], id: Date.now() }`
- Message identifies as: `msg.e === 'markPriceUpdate'`, `msg.s` = symbol uppercase
- Rate field: `msg.r` (funding rate as string), `msg.T` (next funding time in ms)
- On open: for each sym in fundingCallbacks, send SUBSCRIBE for `${sym.toLowerCase()}@markPrice`

**Bitget** (`bitget.ts`):
- Current code tries to parse `fundingRate` from any message — no actual WS subscribe sent
- WS funding channel: `{"op":"subscribe","args":[{"instType":"USDT-FUTURES","channel":"funding-rate","instId":"BTCUSDT"}]}`
- Message: `msg.action === 'snapshot' && msg.arg?.channel === 'funding-rate'`
- Rate field: `msg.data[0]?.fundingRate` (string), nextTime: `Math.ceil(now / 28800) * 28800`
- On open: for each sym in fundingCallbacks, send subscribe

**Bybit** (`bybit.ts`):
- Funding comes in `tickers.BTCUSDT` channel, field `fundingRate`
- WS subscribe: `{"op":"subscribe","args":["tickers.BTCUSDT"]}`
- Message: `msg.topic?.startsWith('tickers.')`, `msg.data?.fundingRate`
- nextTime: `msg.data?.nextFundingTime` (ms timestamp) → divide by 1000
- On open: for each sym in fundingCallbacks, send subscribe for `tickers.${sym}`

**Gate** (`gate.ts`):
- Funding channel: `futures.tickers`, subscribe with `[sym]`
- Message: `msg.channel === 'futures.tickers'`, find entry in `msg.result` array
- Rate field: `entry.funding_rate` (string)
- nextTime: compute `Math.ceil(now / 28800) * 28800`
- On open: for each sym in fundingCallbacks, send `futures.tickers` subscribe

**MEXC** (`mexc.ts`):
- Funding channel: `sub.funding.rate.${sym}`
- Message: check `msg.symbol === sym`, `msg.data?.fundingRate`
- nextTime: `Math.ceil(now / 28800) * 28800`
- On open: for each sym in fundingCallbacks, send subscribe

### BingX and KuCoin (polling-based, different fix needed):

These use `setInterval` for polling. The bug: calling `subscribeFunding` twice for same coin starts two polling timers.

**Fix:** Add a Set/Map to track active polling keys and return early if already subscribed:

```ts
const fundingPollers = new Map<string, NodeJS.Timeout>()

subscribeFunding(coin: string, callback) {
  const key = coin.toUpperCase()
  if (fundingPollers.has(key)) {
    // Already polling — just add callback to existing poller's callback set
    // OR: return a no-op unsub (since we can't add to existing poller easily)
    // Simplest: use a callbacks Map like above
  }
  // ...
}
```

Simplest correct approach for polling adapters: use a `fundingCallbacks` Map too. The poller runs once per coin and calls all registered callbacks.

---

## Issue 2: getKlines unlimited parallel requests (HIGH-05)

**Problem:** All adapters build a `pageStarts` array and do `Promise.all(pageStarts.map(fetch))`. With a bad `since` value (e.g. 0) this creates thousands of concurrent requests → OOM / IP ban.

**Fix:** Add a hard page limit calculated to cover exactly 2 days of 1-minute klines:

```ts
const MAX_PAGES = Math.ceil(2 * 24 * 60 / PAGE) + 1
const pageStarts: number[] = []
for (let t = since; t < now && pageStarts.length < MAX_PAGES; t += PAGE * 60) {
  pageStarts.push(t)
}
```

Also add `AbortController` with 10s timeout to adapters that are missing it:
- **Binance**: missing in `getFundingHistory` and `getKlines`
- **OKX**: missing in `getKlines`
- **Gate spot**: missing (only 1 page, low priority but add anyway)

Pattern:
```ts
const ctrl = new AbortController()
const timer = setTimeout(() => ctrl.abort(), 10000)
fetch(url, { signal: ctrl.signal })
  .then(r => { clearTimeout(timer); return r.json() })
  .catch(() => { clearTimeout(timer); return null })
```

**Per-adapter PAGE sizes for MAX_PAGES calculation:**
- Binance: PAGE=1000 → MAX_PAGES = ceil(2880/1000)+1 = 4
- Bybit: PAGE=200 → MAX_PAGES = ceil(2880/200)+1 = 16
- BingX: PAGE=1440 → MAX_PAGES = ceil(2880/1440)+1 = 3
- Bitget: PAGE=1000 → MAX_PAGES = 4
- KuCoin: PAGE=500 → MAX_PAGES = ceil(2880/500)+1 = 7
- OKX: PAGE=300 → MAX_PAGES = ceil(2880/300)+1 = 11
- MEXC: PAGE=2000 → MAX_PAGES = ceil(2880/2000)+1 = 3
- Phemex: PAGE=1000 → MAX_PAGES = 4 (already uses AbortController)

---

## Issue 3: computeSpread float rounding at DB write (HIGH-07)

**Problem:** computeSpread uses float64. Precision is sufficient for display (10^-14 vs 0.0001% needed), but DB `REAL` type stores float too. Round at write time to prevent float artifact values like `0.036000000000000004`.

**Fix in `server/src/websocket.ts`** — at every DB write of spread values, round to 6 decimal places:

```ts
// In the spread recording setInterval (line ~268):
const entry = parseFloat(computeSpread(...).toFixed(6))
const exit = parseFloat(computeExitSpread(...).toFixed(6))
```

Same rounding in `server/src/routes/setup.ts` line 41 (backfill) and line 179 (confirm).

**Do NOT add decimal.js** — float64 is sufficient, rounding at write prevents cosmetic float artifacts.

---

## Acceptance Criteria

- [x] After WebSocket reconnect, funding rates continue to arrive for all 5 WS-based adapters (Binance, Bitget, Bybit, Gate, MEXC)
- [x] Calling `subscribeFunding` twice for same coin does NOT create duplicate callbacks or timers
- [x] `getKlines` never creates more than `MAX_PAGES` concurrent requests
- [x] `getKlines` requests have 10s AbortController timeout on all adapters
- [x] Spread values in DB have at most 6 decimal places (no float artifacts like `0.036000000000000004`)

---

## Do NOT change

- Phemex and OKX `subscribeFunding` — they already work correctly
- HIGH-02 funding broadcast isolation — already fixed in commit b129e25
- Client-side spread calculations in EntryPanel.tsx — float is fine for display
