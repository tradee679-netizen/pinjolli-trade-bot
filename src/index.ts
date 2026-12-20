
/**
 * ELITEPIPS PRO
 * MAIN WORKER - PREMIUM API
 * XAUUSD ULTRA SELECTIVE
 */

import { generateSignal, type Candle } from "./engine";
import { sendDiscordSignal } from "./discord";

interface Env {
  DISCORD_WEBHOOK_URL: string;
  SIGNAL_KV: KVNamespace;
  ADMIN_TOKEN?: string;
  BIQUOTE_BASE_URL?: string;
}

const CONFIG = {
  SYMBOL: "XAUUSD",
  DAILY_LIMIT: 5,
  SIGNAL_TTL: 60 * 60 * 24 * 30,
  BASE_URL: "https://biquote.io/api",
  INTERVALS: {
    h1: "H1",
    m15: "M15",
    m5: "M5"
  }
};

type JsonObject = Record<string, any>;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

function getArray(data: any): any[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];

  for (const key of ["candles", "ohlc", "data", "result", "items"]) {
    if (Array.isArray(data[key])) return data[key];
  }

  return [];
}

function parseCandles(data: any): Candle[] {
  return getArray(data).map((item: JsonObject) => {
    const timestamp = Number(
      item.time ?? item.timestamp ?? item.t
    );

    return {
      time: timestamp > 1e12
        ? Math.floor(timestamp / 1000)
        : timestamp,
      open: Number(item.open ?? item.o),
      high: Number(item.high ?? item.h),
      low: Number(item.low ?? item.l),
      close: Number(item.close ?? item.c),
      volume: Number(item.volume ?? item.v ?? 0),
      isOpen: item.isOpen === true
    };
  }).filter(c =>
    Number.isFinite(c.time) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close)
  );
}

async function fetchJSON(url: string): Promise<any> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000)
  });

  if (!response.ok) {
    throw new Error(`BIQUOTE HTTP ${response.status}`);
  }

  return response.json();
}

async function getCandles(
  base: string,
  interval: string
): Promise<Candle[]> {
  const url =
    `${base}/${CONFIG.SYMBOL}/ohlc` +
    `?interval=${encodeURIComponent(interval)}&limit=500`;

  const candles = parseCandles(await fetchJSON(url));

  if (candles.length < 220) {
    throw new Error(
      `INSUFFICIENT ${interval} CANDLES: ${candles.length}`
    );
  }

  return candles;
}

async function getSpread(base: string): Promise<number> {
  const data = await fetchJSON(
    `${base}/${CONFIG.SYMBOL}?allowStale=false`
  );

  const quote = data?.data ?? data?.result ?? data;

  const bid = Number(quote?.bid);
  const ask = Number(quote?.ask);

  if (
    Number.isFinite(bid) &&
    Number.isFinite(ask) &&
    bid > 0 &&
    ask >= bid
  ) {
    return ask - bid;
  }

  const spread = Number(quote?.spread);

  if (Number.isFinite(spread) && spread >= 0) {
    return spread;
  }

  throw new Error("SPREAD DATA UNAVAILABLE");
}

async function dailyCount(
  env: Env,
  day: string
): Promise<number> {
  const value = await env.SIGNAL_KV.get(`elite:daily:${day}`);
  const count = value === null ? 0 : Number(value);

  return Number.isFinite(count) ? count : 0;
}

async function saveLatest(
  env: Env,
  data: Record<string, unknown>
): Promise<void> {
  await env.SIGNAL_KV.put(
    "elite:latest",
    JSON.stringify({
      bot: "ELITEPIPS BOT PREMIUM",
      symbol: CONFIG.SYMBOL,
      updatedAt: new Date().toISOString(),
      ...data
    }),
    { expirationTtl: CONFIG.SIGNAL_TTL }
  );
}

async function runEngine(env: Env) {
  const base = (env.BIQUOTE_BASE_URL || CONFIG.BASE_URL)
    .replace(/\/+$/, "");

  const now = Math.floor(Date.now() / 1000);
  const day = new Date().toISOString().slice(0, 10);

  const count = await dailyCount(env, day);

  if (count >= CONFIG.DAILY_LIMIT) {
    const result = {
      status: "WAIT",
      reason: "DAILY SIGNAL LIMIT REACHED"
    };

    await saveLatest(env, result);
    return result;
  }

  const [h1, m15, m5, spread] = await Promise.all([
    getCandles(base, CONFIG.INTERVALS.h1),
    getCandles(base, CONFIG.INTERVALS.m15),
    getCandles(base, CONFIG.INTERVALS.m5),
    getSpread(base)
  ]);

  const result = generateSignal({
    h1,
    m15,
    m5,
    spread,
    now
  });

  if (result.status !== "SIGNAL" || !result.signal) {
    await saveLatest(env, {
      status: "WAIT",
      reason: result.reason ?? "NO VALID SETUP"
    });

    return result;
  }

  const signal = result.signal;

  const signalKey =
    `elite:signal:${signal.direction}:${m5[m5.length - 1].time}`;

  const alreadySent = await env.SIGNAL_KV.get(signalKey);

  if (alreadySent) {
    const duplicate = {
      status: "WAIT",
      reason: "DUPLICATE SIGNAL BLOCKED"
    };

    await saveLatest(env, duplicate);
    return duplicate;
  }

  const currentCount = await dailyCount(env, day);

  if (currentCount >= CONFIG.DAILY_LIMIT) {
    const limit = {
      status: "WAIT",
      reason: "DAILY LIMIT REACHED"
    };

    await saveLatest(env, limit);
    return limit;
  }

  const discord = await sendDiscordSignal(
    { DISCORD_WEBHOOK_URL: env.DISCORD_WEBHOOK_URL },
    signal
  );

  if (!discord.success) {
    throw new Error(discord.message);
  }

  await env.SIGNAL_KV.put(
    signalKey,
    JSON.stringify(signal),
    { expirationTtl: CONFIG.SIGNAL_TTL }
  );

  await env.SIGNAL_KV.put(
    `elite:daily:${day}`,
    String(currentCount + 1),
    { expirationTtl: 60 * 60 * 48 }
  );

  await env.SIGNAL_KV.put(
    `elite:history:${signal.createdAt}`,
    JSON.stringify(signal),
    { expirationTtl: CONFIG.SIGNAL_TTL }
  );

  const response = {
    status: "SIGNAL_SENT",
    signal
  };

  await saveLatest(env, response);

  return response;
}

async function getLatest(env: Env) {
  const value = await env.SIGNAL_KV.get("elite:latest");

  if (!value) {
    return {
      status: "WAIT",
      reason: "WAITING FOR FIRST ENGINE ANALYSIS",
      bot: "ELITEPIPS BOT PREMIUM",
      symbol: CONFIG.SYMBOL
    };
  }

  try {
    return JSON.parse(value);
  } catch {
    return {
      status: "WAIT",
      reason: "LATEST DATA INVALID"
    };
  }
}

async function getHistory(env: Env) {
  const result = await env.SIGNAL_KV.list({
    prefix: "elite:history:",
    limit: 50
  });

  const history = await Promise.all(
    result.keys.map(async item => {
      const value = await env.SIGNAL_KV.get(item.name);

      if (!value) return null;

      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    })
  );

  return {
    status: "success",
    symbol: CONFIG.SYMBOL,
    count: history.filter(Boolean).length,
    history: history.filter(Boolean)
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json({
        status: "online",
        bot: "ELITEPIPS BOT PREMIUM",
        symbol: CONFIG.SYMBOL,
        strategy: "ULTRA SELECTIVE",
        mode: "MANUAL MT5",
        discord: Boolean(env.DISCORD_WEBHOOK_URL),
        kv: Boolean(env.SIGNAL_KV),
        timeframes: ["H1", "M15", "M5"]
      });
    }

    // Public dashboard endpoint: latest analysis.
    if (url.pathname === "/api/signal" && request.method === "GET") {
      try {
        return json(await getLatest(env));
      } catch {
        return json({
          status: "ERROR",
          message: "SIGNAL DATA UNAVAILABLE"
        }, 500);
      }
    }

    // Public dashboard endpoint: signal history.
    if (url.pathname === "/api/history" && request.method === "GET") {
      try {
        return json(await getHistory(env));
      } catch {
        return json({
          status: "ERROR",
          message: "HISTORY UNAVAILABLE"
        }, 500);
      }
    }

    // Protected manual engine execution.
    if (url.pathname === "/api/run" && request.method === "POST") {
      if (
        !env.ADMIN_TOKEN ||
        request.headers.get("Authorization") !==
          `Bearer ${env.ADMIN_TOKEN}`
      ) {
        return json({ error: "UNAUTHORIZED" }, 401);
      }

      try {
        return json(await runEngine(env));
      } catch (error) {
        return json({
          status: "ERROR",
          message: error instanceof Error
            ? error.message
            : "UNKNOWN ERROR"
        }, 500);
      }
    }

    return json({
      bot: "ELITEPIPS BOT PREMIUM",
      message: "ULTRA SELECTIVE GOLD SIGNAL ENGINE",
      endpoints: [
        "/health",
        "/api/signal",
        "/api/history"
      ]
    });
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    try {
      await runEngine(env);
    } catch (error) {
      console.error(
        "ELITEPIPS ENGINE ERROR:",
        error instanceof Error ? error.message : error
      );
    }
  }
};
