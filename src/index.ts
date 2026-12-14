
import { C, evaluate } from "./engine";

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

const SECONDS: Record<string, number> = {
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400
};

const HIGHER: Record<string, string> = {
  M15: "H1",
  M30: "H1",
  H1: "H4",
  H4: "D1",
  D1: "D1"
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

async function getCandles(
  tf: string,
  key: string
): Promise<C[]> {
  const url = new URL(
    "https://api.twelvedata.com/time_series"
  );

  url.searchParams.set("symbol", SYMBOL);
  url.searchParams.set("interval", INTERVALS[tf]);
  url.searchParams.set("outputsize", "400");
  url.searchParams.set("timezone", "UTC");
  url.searchParams.set("apikey", key);

  const response = await fetch(url.toString());
  const data: any = await response.json();

  if (!response.ok || data.status === "error" || data.code) {
    throw new Error(data.message || "Twelve Data error");
  }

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

function aggregateCandles(
  candles: C[],
  sourceTf: string,
  targetTf: string
): C[] {
  if (sourceTf === targetTf) return candles;

  const targetSeconds = SECONDS[targetTf];
  const groups = new Map<number, C[]>();

  for (const candle of candles) {
    const bucket =
      Math.floor(candle.t / targetSeconds) * targetSeconds;

    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket)!.push(candle);
  }

  return Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([time, group]) => ({
      t: time,
      o: group[0].o,
      h: Math.max(...group.map(c => c.h)),
      l: Math.min(...group.map(c => c.l)),
      c: group[group.length - 1].c
    }));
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

  const rs = gains / losses;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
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

  const value =
    ranges.reduce((sum, item) => sum + item, 0) / period;

  return Number(value.toFixed(5));
}

async function getQuote(key: string) {
  const url = new URL("https://api.twelvedata.com/price");
  url.searchParams.set("symbol", SYMBOL);
  url.searchParams.set("apikey", key);

  const response = await fetch(url.toString());
  const data: any = await response.json();

  if (!response.ok || data.status === "error" || data.code) {
    throw new Error(data.message || "Price unavailable");
  }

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

        if (!INTERVALS[tf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        const candles = await getCandles(
          tf,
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

        if (!INTERVALS[tf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }

        // Vetëm një kërkesë te Twelve Data
        const candles = await getCandles(
          tf,
          env.TWELVEDATA_KEY
        );

        // Llogarit timeframe më të lartë lokalisht
        const higherTf = HIGHER[tf];

        const higherCandles = aggregateCandles(
          candles,
          tf,
          higherTf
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
