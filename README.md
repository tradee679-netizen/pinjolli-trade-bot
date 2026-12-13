# PINJOLLI TRADE BOT
Cloudflare Worker (API + signal engine, `src/`) serving a PWA (`public/`). Market data: Twelve Data.

## Deploy
1. `npm install`
2. `npx wrangler login`
3. `npx wrangler secret put TWELVEDATA_KEY`  (paste your key; never commit it)
4. `npx wrangler deploy`
5. Test: open `https://<your-worker>.workers.dev/api/health`, then `/api/candles?pair=EUR/USD&tf=M15`.
Local: create `.dev.vars` containing `TWELVEDATA_KEY=...`, run `npm run dev`.

## Install on iPhone
Open the site in Safari → Share → Add to Home Screen.

## API
- `GET /api/health`
- `GET /api/quote?pair=EUR/USD`
- `GET /api/candles?pair=EUR/USD&tf=M15` (candles, EMA 20/50/200, RSI 14, ATR 14)
- `GET /api/signal?pair=EUR/USD&tf=M15` (BUY / SELL / WAIT, closed candles only)

## Not built yet
Signal history and performance stats (needs D1/KV), economic calendar filter, WebSocket one-second ticks, bid/ask spread (needs a quote provider that supplies it), React/Vite split.
