
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0 - MAIN WORKER
 * XAUUSD | MANUAL MT5
 *
 * Analysis history:
 * BUY / SELL / WAIT / ERROR
 *
 * Signal history:
 * Confirmed Discord signals only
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
  BOT: "ELITEPIPS BOT PREMIUM",
  SYMBOL: "XAUUSD",
  DAILY_LIMIT: 5,
  SIGNAL_TTL: 60 * 60 * 24 * 30,
  ANALYSIS_TTL: 60 * 60 * 24 * 30,
  BASE_URL: "https://biquote.io/api",
  INTERVALS: {
    h1: "H1",
    m15: "M15",
    m5: "M5"
  }
};

type JsonObject = Record<string, any>;

type AnalysisStatus =
  | "BUY"
  | "SELL"
  | "WAIT"
  | "ERROR";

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

  for (const key of [
    "candles",
    "ohlc",
    "data",
    "result",
    "items"
  ]) {
    if (Array.isArray(data[key])) return data[key];
  }

  return [];
}

function parseCandles(data: any): Candle[] {
  return getArray(data)
    .map((item: JsonObject) => {
      const rawTime = item.time ?? item.timestamp ?? item.t;

      let timestamp =
        typeof rawTime === "string" &&
        !/^\d+(\.\d+)?$/.test(rawTime)
          ? Math.floor(Date.parse(rawTime) / 1000)
          : Number(rawTime);

      if (timestamp > 1e12) {
        timestamp = Math.floor(timestamp / 1000);
      }

      return {
        time: timestamp,
        open: Number(item.open ?? item.o),
        high: Number(item.high ?? item.h),
        low: Number(item.low ?? item.l),
        close: Number(item.close ?? item.c),
        volume: Number(item.volume ?? item.v ?? 0),
        isOpen: item.isOpen === true
      };
    })
    .filter(c =>
      Number.isFinite(c.time) &&
      c.time > 0 &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.high >= c.open &&
      c.high >= c.close &&
      c.low <= c.open &&
      c.low <= c.close
    );
}

async function fetchJSON(url: string): Promise<any> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json"
    },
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
  const value = await env.SIGNAL_KV.get(
    `elite:daily:${day}`
  );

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
      bot: CONFIG.BOT,
      symbol: CONFIG.SYMBOL,
      updatedAt: new Date().toISOString(),
      ...data
    }),
    {
      expirationTtl: CONFIG.SIGNAL_TTL
    }
  );
}

/**
 * Saves EVERY engine execution.
 * WAIT analyses are separate from trading signals.
 */
async function saveAnalysis(
  env: Env,
  data: Record<string, unknown>
): Promise<void> {
  const timestamp = Date.now();

  const record = {
    bot: CONFIG.BOT,
    symbol: CONFIG.SYMBOL,
    analysisId: crypto.randomUUID(),
    analyzedAt: new Date(timestamp).toISOString(),
    ...data
  };

  await env.SIGNAL_KV.put(
    `elite:analysis:${timestamp}:${record.analysisId}`,
    JSON.stringify(record),
    {
      expirationTtl: CONFIG.ANALYSIS_TTL
    }
  );

  await saveLatest(env, record);
}

async function getAnalysisHistory(env: Env) {
  const result = await env.SIGNAL_KV.list({
    prefix: "elite:analysis:",
    limit: 50
  });

  const records = await Promise.all(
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

  const history = records
    .filter(Boolean)
    .sort((a: any, b: any) =>
      String(b.analyzedAt).localeCompare(
        String(a.analyzedAt)
      )
    );

  return {
    status: "success",
    symbol: CONFIG.SYMBOL,
    type: "ANALYSIS_HISTORY",
    count: history.length,
    history
  };
}

async function getHistory(env: Env) {
  const result = await env.SIGNAL_KV.list({
    prefix: "elite:history:",
    limit: 50
  });

  const records = await Promise.all(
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

  const history = records
    .filter(Boolean)
    .sort((a: any, b: any) =>
      Number(b.createdAt || 0) -
      Number(a.createdAt || 0)
    );

  return {
    status: "success",
    symbol: CONFIG.SYMBOL,
    type: "CONFIRMED_SIGNAL_HISTORY",
    count: history.length,
    history
  };
}

async function runEngine(env: Env) {
  const startedAt = Date.now();

  const base = (
    env.BIQUOTE_BASE_URL || CONFIG.BASE_URL
  ).replace(/\/+$/, "");

  const day = new Date().toISOString().slice(0, 10);

  let candleCounts = {
    h1: 0,
    m15: 0,
    m5: 0
  };

  let spread: number | null = null;
  let stage = "STARTING";

  try {
    stage = "DAILY_LIMIT_CHECK";

    const count = await dailyCount(env, day);

    if (count >= CONFIG.DAILY_LIMIT) {
      const result = {
        status: "WAIT",
        reason: "DAILY SIGNAL LIMIT REACHED"
      };

      await saveAnalysis(env, {
        ...result,
        stage,
        candleCounts,
        spread,
        durationMs: Date.now() - startedAt
      });

      return result;
    }

    stage = "FETCHING_MARKET_DATA";

    const [h1, m15, m5, currentSpread] =
      await Promise.all([
        getCandles(base, CONFIG.INTERVALS.h1),
        getCandles(base, CONFIG.INTERVALS.m15),
        getCandles(base, CONFIG.INTERVALS.m5),
        getSpread(base)
      ]);

    candleCounts = {
      h1: h1.length,
      m15: m15.length,
      m5: m5.length
    };

    spread = currentSpread;

    stage = "RUNNING_SIGNAL_ENGINE";

    const result = generateSignal({
      h1,
      m15,
      m5,
      spread: currentSpread,
      now: Math.floor(Date.now() / 1000)
    });

    if (result.status !== "SIGNAL" || !result.signal) {
      const waitResult = {
        status: "WAIT",
        reason: result.reason ?? "NO VALID SETUP"
      };

      await saveAnalysis(env, {
        ...waitResult,
        stage,
        candleCounts,
        spread,
        durationMs: Date.now() - startedAt
      });

      return waitResult;
    }

    const signal = result.signal;

    stage = "DUPLICATE_CHECK";

    const lastM5 = m5[m5.length - 1];

    const signalKey =
      `elite:signal:${signal.direction}:${lastM5.time}`;

    const alreadySent = await env.SIGNAL_KV.get(signalKey);

    if (alreadySent) {
      const duplicate = {
        status: "WAIT",
        reason: "DUPLICATE SIGNAL BLOCKED"
      };

      await saveAnalysis(env, {
        ...duplicate,
        stage,
        candleCounts,
        spread,
        durationMs: Date.now() - startedAt
      });

      return duplicate;
    }

    const currentCount = await dailyCount(env, day);

    if (currentCount >= CONFIG.DAILY_LIMIT) {
      const limit = {
        status: "WAIT",
        reason: "DAILY LIMIT REACHED"
      };

      await saveAnalysis(env, {
        ...limit,
        stage,
        candleCounts,
        spread,
        durationMs: Date.now() - startedAt
      });

      return limit;
    }

    stage = "DISCORD_DELIVERY";

    const discord = await sendDiscordSignal(
      {
        DISCORD_WEBHOOK_URL: env.DISCORD_WEBHOOK_URL
      },
      signal
    );

    if (!discord.success) {
      throw new Error(
        `DISCORD DELIVERY FAILED: ${discord.message}`
      );
    }

    stage = "SAVING_SIGNAL";

    await env.SIGNAL_KV.put(
      signalKey,
      JSON.stringify(signal),
      {
        expirationTtl: CONFIG.SIGNAL_TTL
      }
    );

    await env.SIGNAL_KV.put(
      `elite:daily:${day}`,
      String(currentCount + 1),
      {
        expirationTtl: 60 * 60 * 48
      }
    );

    await env.SIGNAL_KV.put(
      `elite:history:${signal.createdAt}`,
      JSON.stringify(signal),
      {
        expirationTtl: CONFIG.SIGNAL_TTL
      }
    );

    const response = {
      status: "SIGNAL_SENT",
      signal
    };

    await saveAnalysis(env, {
      status: signal.direction,
      reason: "VALID SIGNAL SENT TO DISCORD",
      signal,
      stage: "COMPLETED",
      candleCounts,
      spread,
      durationMs: Date.now() - startedAt
    });

    return response;

  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : "UNKNOWN ENGINE ERROR";

    const failure = {
      status: "ERROR" as AnalysisStatus,
      reason: message,
      stage,
      candleCounts,
      spread,
      durationMs: Date.now() - startedAt
    };

    console.error(
      "ELITEPIPS ENGINE ERROR:",
      failure
    );

    await saveAnalysis(env, failure);

    return failure;
  }
}

export default {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json({
        status: "online",
        bot: CONFIG.BOT,
        symbol: CONFIG.SYMBOL,
        strategy: "ULTRA SELECTIVE",
        mode: "MANUAL MT5",
        discord: Boolean(env.DISCORD_WEBHOOK_URL),
        kv: Boolean(env.SIGNAL_KV),
        timeframes: ["H1", "M15", "M5"],
        intelligence: "2.0"
      });
    }

    if (
      url.pathname === "/api/signal" &&
      request.method === "GET"
    ) {
      try {
        return json(await getLatest(env));
      } catch {
        return json({
          status: "ERROR",
          message: "SIGNAL DATA UNAVAILABLE"
        }, 500);
      }
    }

    if (
      url.pathname === "/api/history" &&
      request.method === "GET"
    ) {
      try {
        return json(await getHistory(env));
      } catch {
        return json({
          status: "ERROR",
          message: "HISTORY UNAVAILABLE"
        }, 500);
      }
    }

    if (
      url.pathname === "/api/analysis-history" &&
      request.method === "GET"
    ) {
      try {
        return json(await getAnalysisHistory(env));
      } catch {
        return json({
          status: "ERROR",
          message: "ANALYSIS HISTORY UNAVAILABLE"
        }, 500);
      }
    }

    if (
      url.pathname === "/api/run" &&
      request.method === "POST"
    ) {
      if (
        !env.ADMIN_TOKEN ||
        request.headers.get("Authorization") !==
          `Bearer ${env.ADMIN_TOKEN}`
      ) {
        return json({
          error: "UNAUTHORIZED"
        }, 401);
      }

      return json(await runEngine(env));
    }

    return json({
      bot: CONFIG.BOT,
      message: "ELITEPIPS INTELLIGENCE 2.0",
      endpoints: [
        "/health",
        "/api/signal",
        "/api/history",
        "/api/analysis-history"
      ]
    });
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    await runEngine(env);
  }
};
