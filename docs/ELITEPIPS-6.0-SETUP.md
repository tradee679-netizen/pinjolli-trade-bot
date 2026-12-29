# ELITEPIPS 6.0 deployment notes

## Economic calendar secret

The live USD high-impact economic calendar uses Trading Economics. It requires an API key and does not embed credentials in source code.

Add a Cloudflare Worker secret named:

`TRADING_ECONOMICS_API_KEY`

In the Cloudflare dashboard, open the Worker, then Settings → Variables and Secrets → Add → Secret. Paste the Trading Economics API key and save. Alternatively, from the repository's deployment environment run:

```sh
npx wrangler secret put TRADING_ECONOMICS_API_KEY
```

The account/API key must have access to the Trading Economics calendar endpoint.

## Behavior

- The calendar is checked before the XAUUSD strategy evaluates an entry.
- High-importance US events are loaded from the calendar and cached in KV for five minutes.
- CPI, Non-Farm Payrolls, FOMC/Federal Reserve and interest-rate events use a 30-minute pre-event / 20-minute post-event protection window.
- Other high-importance USD releases use a 15-minute pre-event / 10-minute post-event window.
- If the key is configured but the calendar request fails, the engine returns WAIT rather than pretending the calendar is clear.
- If no key is configured, the news filter reports NOT_CONFIGURED and does not claim to protect against news.
- Inspect the live status at `/api/news` and configuration state at `/health`.

## Manual trade management

Signals include a suggested management plan: maximum 0.5% account risk, move SL to break-even at +1R, take 50% at TP1, and begin an ATR-based trailing approach after +2R. These are instructions for the user to apply in MT5 manually. The Worker does not monitor or modify open MT5 positions and does not place or close trades.

No strategy guarantees profits. Validate the release with historical XAUUSD data and a demo forward test before risking capital.
