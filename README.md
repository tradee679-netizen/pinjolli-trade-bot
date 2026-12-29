# ELITEPIPS BOT PREMIUM

Cloudflare Worker and static dashboard for XAUUSD market analysis.

## Current operating model

- Symbol: XAUUSD only.
- Execution: MANUAL MT5 only. The system does not place trades.
- Market-data provider: Biquote HTTP API.
- Timeframes: H1, M15, M5.
- Strategy: H1 market regime, M15 liquidity sweep/BOS and order-block confluence scoring, M5 displacement/FVG/retest.
- Notifications: Discord webhook with retry queue.
- Storage: Cloudflare KV and Durable Object duplicate protection.
- Scheduled analysis: Cloudflare Cron once per minute.
- Dashboard: checks the latest stored status automatically every 10 seconds while open and visible.

**Important:** The dashboard's 10-second refresh only retrieves the latest stored result. It does not run a new market scan every 10 seconds. The engine is scheduled once per minute and uses Biquote data. There is currently no direct MT5 terminal/tick connection, no WebSocket feed, and no guarantee that Biquote prices exactly match a broker's MT5 feed. This is not tick-by-tick MT5 synchronization.

No guaranteed profits. Signals are analytical alerts only; execution and risk decisions remain manual.

## Configuration

Cloudflare Worker bindings and secrets are configured in the Cloudflare dashboard. Do not commit secrets.

Required bindings:
- KV namespace: `SIGNAL_KV`
- Durable Object namespace: `SIGNAL_DEDUPE`

Environment variables:
- `DISCORD_WEBHOOK_URL`
- `ADMIN_TOKEN` (required for the protected manual run endpoint)
- `BIQUOTE_BASE_URL` (optional; defaults to `https://biquote.io/api`)
- `TRADING_ECONOMICS_API_KEY` (required to activate live CPI/NFP/FOMC and other high-impact USD calendar protection)

## Deploy

1. `npm install`
2. `npx wrangler login`
3. Confirm the bindings and secrets above in the Cloudflare dashboard.
4. `npm run check`
5. `npm run deploy`

## API

- `GET /health` — worker and binding configuration status.
- `GET /api/signal` — latest stored analysis result.
- `GET /api/history` — recent generated signals.
- `GET /api/analysis-history` — recent SIGNAL/WAIT/ERROR analysis records.
- `GET /api/performance` — recorded signal/analysis counts and signal rate; win rate and realized P/L remain unavailable until MT5 outcomes are verified.
- `GET /api/news` — live high-impact USD economic calendar and current protection-window status.
- `POST /api/trade-outcome` — protected manual recording of a closed MT5 outcome; requires `Authorization: Bearer <ADMIN_TOKEN>` and JSON `{ signalCreatedAt, result, realizedPnl, closedAt? }`.
- `/api/performance` — includes verified-by-user MT5 outcomes, win rate, net realized P/L, profit factor and max drawdown once outcomes are recorded.
- `POST /api/run` — protected manual engine run; requires `Authorization: Bearer <ADMIN_TOKEN>`.

Performance trade metrics are calculated only from closed MT5 outcomes manually recorded through the protected endpoint. They are not automatically synchronized with a broker. The `discord` field in `/health` confirms that a webhook value is configured; it does not independently prove that a recent Discord message was delivered. The news filter is only active after `TRADING_ECONOMICS_API_KEY` is configured and `/api/news` reports `ACTIVE`.

## iPhone dashboard

Open the deployed dashboard in Safari and choose Share → Add to Home Screen. The dashboard polls the latest stored result every 10 seconds while it is open and visible. The underlying Cloudflare engine remains scheduled once per minute.

## Validation

TypeScript validation: `npm run check`.

A successful type check does not establish trading profitability. Backtesting with broker-matched historical XAUUSD data and forward testing are still required before relying on signals.
