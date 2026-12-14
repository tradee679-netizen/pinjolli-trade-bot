
import { C, ema, rsi, atr, evaluate, HTF } from "./engine";

interface Env {
  TWELVEDATA_KEY: string;
  ASSETS: Fetcher;
}

const PAIRS = ["EUR/USD"];

const TD: Record<string, string> = {
  M15: "15min",
  M30: "30min",
  H1: "1h",
  H4: "4h",
  D1: "1day"
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store"
    }
  });

async function getCandles(
  env: Env,
  pair: string,
  timeframe: string
): Promise<C[]> {
  const interval = TD[timeframe];

  if (!interval) throw new Error("Unsupported timeframe");

  const url =
    "https://api.twelvedata.com/time_series?" +
    `symbol=${encodeURIComponent(pair)}` +
    `&interval=${interval}` +
    "&outputsize=300&timezone=UTC" +
    `&apikey=${env.TWELVEDATA_KEY}`;

  const response = await fetch(url);
  const data: any = await response.json();

  if (!response.ok || !data.values) {
    throw new Error(data.message || "Market data unavailable");
  }

  return data.values
    .map((v: any) => ({
      t: Date.parse(v.datetime.replace(" ", "T") + "Z") / 1000,
      o: Number(v.open),
      h: Number(v.high),
      l: Number(v.low),
      c: Number(v.close)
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

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(req);
    }

    if (url.pathname === "/api/health") {
      return json({
        ok: true,
        provider: "Twelve Data",
        pairs: PAIRS
      });
    }

    if (!env.TWELVEDATA_KEY) {
      return json({ error: "TWELVEDATA_KEY is not configured" }, 503);
    }

    const pair = url.searchParams.get("pair");
    const timeframe = url.searchParams.get("tf");

    try {
      if (url.pathname === "/api/quote") {
        if (!pair || !PAIRS.includes(pair)) {
          return json({ error: "Invalid pair" }, 400);
        }

        const response = await fetch(
          "https://api.twelvedata.com/price?" +
          `symbol=${encodeURIComponent(pair)}` +
          `&apikey=${env.TWELVEDATA_KEY}`
        );

        const data: any = await response.json();

        if (!response.ok || !data.price) {
          throw new Error(data.message || "Price unavailable");
        }

        return json({
          pair,
          price: Number(data.price),
          provider: "Twelve Data",
          fetchedAt: Date.now() / 1000
        });
      }

      if (!pair || !PAIRS.includes(pair) ||
          !timeframe || !TD[timeframe]) {
        return json({ error: "Invalid pair or timeframe" }, 400);
      }

      if (url.pathname === "/api/candles") {
        const candles = await getCandles(env, pair, timeframe);
        const closes = candles.map(c => c.c);

        return json({
          pair,
          timeframe,
          provider: "Twelve Data",
          fetchedAt: Date.now() / 1000,
          candles,
          ema20: ema(closes, 20),
          ema50: ema(closes, 50),
          ema200: ema(closes, 200),
          rsi14: rsi(candles),
          atr14: atr(candles)
        });
      }

      if (url.pathname === "/api/signal") {
        const higherTimeframe = HTF[timeframe];

        if (!higherTimeframe || !TD[higherTimeframe]) {
          return json({ error: "Invalid higher timeframe" }, 400);
        }

        const [candles, higherCandles] = await Promise.all([
          getCandles(env, pair, timeframe),
          getCandles(env, pair, higherTimeframe)
        ]);

        const result = evaluate(
          pair,
          timeframe,
          candles,
          higherCandles,
          Date.now() / 1000
        );

        return json(result);
      }

      return json({ error: "Endpoint not found" }, 404);

    } catch (error: any) {
      return json({
        error: error.message || "Unknown server error",
        signal: "WAIT"
      }, 502);
    }
  }
};
