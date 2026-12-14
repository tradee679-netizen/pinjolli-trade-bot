
import { C, evaluate, HTF } from "./engine";

interface Env {
  ASSETS: Fetcher;
  DISCORD_WEBHOOK_URL: string;
  SIGNAL_KV: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
  };
}

const SYMBOL = "XAUUSD";
const SIGNAL_KEY = "last_discord_signal";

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
    spread: Number(data.spread),
    timestamp: Math.floor(timestamp / 1000),
    stale: Boolean(data.stale),
    quoteAgeSeconds: Number(data.quoteAgeSeconds)
  };
}

async function getCandles(tf: string): Promise<C[]> {
  const interval = INTERVALS[tf];

  if (!interval) throw new Error("Invalid timeframe");

  const data = await biquote(
    `${SYMBOL}/ohlc?interval=${interval}&limit=500`
  );

  if (!Array.isArray(data.bars)) {
    throw new Error("Gold candles unavailable");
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
      Number.isFinite(c.c)
    )
    .sort((a: C, b: C) => a.t - b.t);

  if (candles.length < 50) {
    throw new Error("Insufficient Gold candles");
  }

  return candles;
}

async function buildSignal(tf: string) {
  const higherTf = HTF[tf];

  if (!higherTf || !INTERVALS[higherTf]) {
    throw new Error("Invalid confirmation timeframe");
  }

  const [candles, higherCandles, quote] =
    await Promise.all([
      getCandles(tf),
      getCandles(higherTf),
      getQuote()
    ]);

  const result: any = evaluate(
    candles,
    higherCandles,
    tf
  );

  return {
    ...result,
    pair: "XAU/USD",
    symbol: SYMBOL,
    timeframe: tf,
    confirmationTimeframe: higherTf,
    currentPrice: quote.price,
    spread: quote.spread,
    quoteTimestamp: quote.timestamp,
    provider: "Biquote",
    fetchedAt: Math.floor(Date.now() / 1000)
  };
}

function price(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "N/A";
}

async function postNewDiscordSignal(env: Env) {
  if (!env.DISCORD_WEBHOOK_URL) {
    throw new Error("DISCORD_WEBHOOK_URL missing");
  }

  if (!env.SIGNAL_KV) {
    throw new Error("SIGNAL_KV binding missing");
  }

  const result: any = await buildSignal("M15");
  const signal = String(result.signal || "").toUpperCase();

  console.log("Gold signal checked:", signal);

  if (signal !== "BUY" && signal !== "SELL") {
    return;
  }

  const entry = Number(result.entry);
  const sl = Number(result.stopLoss);
  const tp1 = Number(result.takeProfit1);
  const tp2 = Number(result.takeProfit2);
  const tp3 = Number(result.takeProfit3);

  if (![entry, sl, tp1, tp2, tp3].every(Number.isFinite)) {
    throw new Error("Signal has invalid entry or risk levels");
  }

  const signature = [
    signal, entry, sl, tp1, tp2, tp3
  ].map(String).join("|");

  const previous = await env.SIGNAL_KV.get(SIGNAL_KEY);

  if (previous === signature) {
    console.log("Duplicate signal skipped");
    return;
  }

  const isBuy = signal === "BUY";

  const payload = {
    username: "PINJOLLI GOLD",
    embeds: [{
      title: `${isBuy ? "🟢" : "🔴"} ${signal} XAUUSD | M15`,
      description: "New Gold signal detected. Manual MT5 execution only. Verify market conditions and risk.",
      color: isBuy ? 3066993 : 15158332,
      fields: [
        { name: "Entry", value: price(entry), inline: true },
        { name: "Stop Loss", value: price(sl), inline: true },
        { name: "TP1", value: price(tp1), inline: true },
        { name: "TP2", value: price(tp2), inline: true },
        { name: "TP3", value: price(tp3), inline: true },
        { name: "Quality Score", value: `${result.qualityScore ?? "N/A"}/100`, inline: true },
        { name: "Current Price", value: price(result.currentPrice), inline: true },
        { name: "Spread", value: price(result.spread), inline: true },
        { name: "Trend", value: String(result.trend || "N/A"), inline: true }
      ],
      footer: {
        text: "PINJOLLI GOLD • LIMITED EDITION PRO • Manual MT5"
      },
      timestamp: new Date().toISOString()
    }]
  };

  const response = await fetch(env.DISCORD_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errorBody = await response.text();

    throw new Error(
      `Discord HTTP ${response.status}: ${errorBody.slice(0, 500)}`
    );
  }

  await env.SIGNAL_KV.put(SIGNAL_KEY, signature);

  console.log("Discord signal sent:", signal);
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
          bot: "PINJOLLI GOLD",
          edition: "LIMITED EDITION PRO",
          symbol: SYMBOL,
          provider: "Biquote",
          mode: "MANUAL MT5",
          discord: Boolean(env.DISCORD_WEBHOOK_URL),
          kv: Boolean(env.SIGNAL_KV)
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
        return json({
          symbol: SYMBOL,
          timeframe: tf,
          candles: await getCandles(tf)
        });
      }

      if (path === "/api/signal") {
        const tf = url.searchParams.get("tf") || "M15";
        if (!INTERVALS[tf]) {
          return json({ error: "Invalid timeframe" }, 400);
        }
        return json(await buildSignal(tf));
      }

      return json({ error: "API route not found" }, 404);
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Unknown server error";

      console.error("API error:", message);

      return json({
        signal: "WAIT",
        error: message,
        symbol: SYMBOL
      }, 502);
    }
  },

  async scheduled(
    _controller: unknown,
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void }
  ) {
    ctx.waitUntil(
      postNewDiscordSignal(env).catch(error => {
        console.error(
          "Discord signal error:",
          error instanceof Error ? error.message : error
        );
      })
    );
  }
};
