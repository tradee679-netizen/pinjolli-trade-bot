import { C, evaluate, HTF } from "./engine";

interface Env {
  TWELVEDATA_KEY: string;
  ASSETS: Fetcher;
}

const SYMBOL = "EUR/USD";

const INTERVALS: Record<string, string> = {
  M15: "15min",
  M30: "30min",
  H1: "1h",
  H4: "4h",
  D1: "1day"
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

async function twelveData(
  endpoint: string,
  params: Record<string, string>,
  key: string
) {
  const url = new URL(`https://api.twelvedata.com/${endpoint}`);

  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }

  url.searchParams.set("apikey", key);

  const response = await fetch(url.toString());
  const data: any = await response.json();

  if (!response.ok || data.status === "error" || data.code) {
    throw new Error(data.message || "Twelve Data error");
  }

  return data;
}

async function getCandles(
  interval: string,
  key: string
): Promise<C[]> {
  const data = await twelveData(
    "time_series",
    {
      symbol: SYMBOL,
      interval,
      outputsize: "250",
      timezone: "UTC"
    },
    key
  );

  if (!Array.isArray(data.values)) {
    throw new Error("Candle data unavailable");
  }

  return data.values
    .map((item: any) => ({
      t: Math.floor(Date.parse(item.datetime) / 1000),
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
      Number.isFinite(c.c)
    )
    .sort((a: C, b: C) => a.t - b.t);
}

function calculateRSI(candles: C[], period = 14) {
  if (candles.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = candles.length - period; i < candles.length; i++) {
    const change = candles[i].c - candles[i - 1].c;

    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;

  const rs = (gains / period) / (losses / period);
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function calculateATR(candles: C[], period = 14) {
  if (candles.length <= period) return null;

  const ranges: number[] = [];

  for (let i = candles.length - period; i < candles.length; i++) {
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

  const value =
    ranges.reduce((sum, item) => sum + item, 0) / period;

  return Number(value.toFixed(5));
}

async function getQuote(key: string) {
  const data = await twelveData(
    "price",
    { symbol: SYMBOL },
    key
  );

  return Number(data.price);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (!env.TWELVEDATA_KEY) {
      return json({ error: "API key is missing" }, 500);
    }

    try {
      if (path === "/api/health") {
        return json({
          status: "online",
          bot: "PINJOLLI TRADE BOT",
          pair: SYMBOL
        });
      }

      if (path === "/api/quote") {
        const price = await getQuote(env.TWELVEDATA_KEY);

        return json({
          pair: SYMBOL,
          price,
          provider: "Twelve Data",
          fetchedAt: Math.floor(Date.now() / 1000)
        });
      }

      if (path === "/api/candles") {
        const tf = url.searchParams.get("tf") || "M15";
        const interval = INTERVALS[tf];

        if (!interval) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        const candles = await getCandles(
          interval,
          env.TWELVEDATA_KEY
        );

        return json({
          candles,
          rsi14: calculateRSI(candles),
          atr14: calculateATR(candles)
        });
      }

      if (path === "/api/signal") {
        const tf = url.searchParams.get("tf") || "M15";
        const interval = INTERVALS[tf];
        const higherTf = HTF[tf];

        if (!interval || !higherTf || !INTERVALS[higherTf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        const candles = await getCandles(
          interval,
          env.TWELVEDATA_KEY
        );

        const higherCandles =
          higherTf === tf
            ? candles
            : await getCandles(
                INTERVALS[higherTf],
                env.TWELVEDATA_KEY
              );

        const result = evaluate(
          candles,
          higherCandles,
          tf
        );

        return json({
          ...result,
          candles,
          rsi14: calculateRSI(candles),
          atr14: calculateATR(candles),
          pair: SYMBOL,
          timeframe: tf,
          provider: "Twelve Data",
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
        error: message,
        signal: "WAIT"
      }, 502);
    }
  }
};
