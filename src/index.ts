
import { C, evaluate, HTF } from "./engine";

interface Env {
  ASSETS: Fetcher;
}

const SYMBOL = "XAUUSD";

const INTERVALS: Record<string, string> = {
  M15: "15m",
  M30: "30m",
  H1: "1h",
  H4: "4h",
  D1: "1d"
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

async function biquote(endpoint: string): Promise<any> {
  const response = await fetch(
    `https://biquote.io/api/${endpoint}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000)
    }
  );

  const data = await response.json();

  if (!response.ok || data.error) {
    throw new Error(
      data.message || data.error || "Gold data unavailable"
    );
  }

  return data;
}

async function getQuote() {
  const data = await biquote(`${SYMBOL}?allowStale=false`);

  const price = Number(data.mid);
  const timestamp = Date.parse(data.timestamp);

  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(timestamp)
  ) {
    throw new Error("Invalid XAUUSD quote");
  }

  return {
    pair: "XAU/USD",
    symbol: SYMBOL,
    price,
    bid: Number(data.bid),
    ask: Number(data.ask),
    spread: Number(data.spread),
    timestamp: Math.floor(timestamp / 1000),
    stale: Boolean(data.stale),
    marketState: data.marketState,
    quoteAgeSeconds: data.quoteAgeSeconds,
    source: data.source,
    provider: "Biquote"
  };
}

async function getCandles(tf: string): Promise<C[]> {
  const interval = INTERVALS[tf];

  if (!interval) {
    throw new Error("Invalid timeframe");
  }

  const data = await biquote(
    `${SYMBOL}/ohlc?interval=${interval}&limit=500`
  );

  if (!Array.isArray(data.bars)) {
    throw new Error("XAUUSD candles unavailable");
  }

  const candles: C[] = data.bars
    .filter((item: any) => item.isOpen !== true)
    .map((item: any) => ({
      t: Math.floor(Date.parse(item.openTime) / 1000),
      o: Number(item.open),
      h: Number(item.high),
      l: Number(item.low),
      c: Number(item.close)
    }))
    .filter((c: C) =>
      Number.isFinite(c.t) &&
      Number.isFinite(c.o) &&
      Number.isFinite(c.h) &&
      Number.isFinite(c.l) &&
      Number.isFinite(c.c) &&
      c.o > 0 &&
      c.h >= c.l &&
      c.o >= c.l &&
      c.o <= c.h &&
      c.c >= c.l &&
      c.c <= c.h
    )
    .sort((a: C, b: C) => a.t - b.t);

  if (candles.length < 30) {
    throw new Error(`Insufficient ${tf} Gold candles`);
  }

  return candles;
}

function calculateRSI(candles: C[], period = 14) {
  if (candles.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (
    let i = candles.length - period;
    i < candles.length;
    i++
  ) {
    const change = candles[i].c - candles[i - 1].c;

    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;

  return Number(
    (100 - 100 / (1 + gains / losses)).toFixed(2)
  );
}

function calculateATR(candles: C[], period = 14) {
  if (candles.length <= period) return null;

  const ranges: number[] = [];

  for (
    let i = candles.length - period;
    i < candles.length;
    i++
  ) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(
      Math.max(
        current.h - current.l,
        Math.abs(current.h - previous.c),
        Math.abs(current.l - previous.c)
      )
    );
  }

  return Number(
    (
      ranges.reduce((sum, value) => sum + value, 0) /
      period
    ).toFixed(5)
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      if (path === "/api/health") {
        return json({
          status: "online",
          bot: "PINJOLLI TRADE BOT",
          edition: "LIMITED EDITION PRO",
          symbol: SYMBOL,
          provider: "Biquote",
          mode: "MANUAL MT5"
        });
      }

      if (path === "/api/quote") {
        return json(await getQuote());
      }

      if (path === "/api/candles") {
        const tf = url.searchParams.get("tf") || "M15";

        if (!INTERVALS[tf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        const candles = await getCandles(tf);

        return json({
          symbol: SYMBOL,
          pair: "XAU/USD",
          timeframe: tf,
          candles,
          rsi14: calculateRSI(candles),
          atr14: calculateATR(candles),
          provider: "Biquote"
        });
      }

      if (path === "/api/signal") {
        const tf = url.searchParams.get("tf") || "M15";

        if (!INTERVALS[tf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        const higherTf = HTF[tf];

        if (!higherTf || !INTERVALS[higherTf]) {
          return json({ error: "Invalid confirmation timeframe" }, 400);
        }

        const [candles, higherCandles, quote] =
          await Promise.all([
            getCandles(tf),
            getCandles(higherTf),
            getQuote()
          ]);

        const result = evaluate(
          candles,
          higherCandles,
          tf
        );

        return json({
          ...result,
          pair: "XAU/USD",
          symbol: SYMBOL,
          timeframe: tf,
          confirmationTimeframe: higherTf,
          currentPrice: quote.price,
          spread: quote.spread,
          quoteTimestamp: quote.timestamp,
          candles,
          rsi14: calculateRSI(candles),
          atr14: calculateATR(candles),
          provider: "Biquote",
          fetchedAt: Math.floor(Date.now() / 1000)
        });
      }

      return json({ error: "API route not found" }, 404);

    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unknown server error";

      return json({
        signal: "WAIT",
        error: message,
        pair: "XAU/USD",
        symbol: SYMBOL,
        provider: "Biquote"
      }, 502);
    }
  }
};
