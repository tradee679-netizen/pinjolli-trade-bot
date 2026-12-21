
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0
 * PROFESSIONAL MAIN WORKER
 *
 * Instrument: XAUUSD
 * Execution: MANUAL MT5 ONLY
 * Timeframes: H1 / M15 / M5
 */

import { generateSignal, type Candle } from "./engine";
import { sendDiscordSignal } from "./discord";

interface Env {
  DISCORD_WEBHOOK_URL?: string;
  SIGNAL_KV: KVNamespace;
  ADMIN_TOKEN?: string;
  BIQUOTE_BASE_URL?: string;
}

type AnalysisStatus = "BUY" | "SELL" | "WAIT" | "ERROR";

interface AnalysisRecord {
  id: string;
  timestamp: string;
  symbol: string;
  status: AnalysisStatus;
  reason: string;
  timeframe: string;
  score?: number;
  entry?: number;
  stopLoss?: number;
  takeProfit1?: number;
  takeProfit2?: number;
  spread?: number;
}

const CONFIG = {
  BOT_NAME: "ELITEPIPS BOT PREMIUM",
  SYMBOL: "XAUUSD",
  TIMEFRAMES: ["H1", "M15", "M5"],
  HISTORY_LIMIT: 50,
  ANALYSIS_LIMIT: 50,
  DAILY_LIMIT: 20,
  SPREAD_LIMIT: 0.75,
  DEFAULT_BASE_URL: "https://biquote.io/api",
};

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    },
  });

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function saveAnalysis(
  env: Env,
  record: Omit<AnalysisRecord, "id" | "timestamp">
): Promise<void> {
  const id = makeId();

  const analysis: AnalysisRecord = {
    id,
    timestamp: new Date().toISOString(),
    ...record,
  };

  await env.SIGNAL_KV.put(
    `elite:analysis:${id}`,
    JSON.stringify(analysis),
    { expirationTtl: 2592000 }
  );

  await env.SIGNAL_KV.put(
    "elite:latest",
    JSON.stringify(analysis),
    { expirationTtl: 2592000 }
  );

  const indexKey = "elite:analysis:index";
  const previous = await env.SIGNAL_KV.get<string[]>(indexKey, "json") ?? [];

  const updated = [id, ...previous.filter((item) => item !== id)]
    .slice(0, CONFIG.ANALYSIS_LIMIT);

  await env.SIGNAL_KV.put(indexKey, JSON.stringify(updated));
}

async function saveSignal(env: Env, signal: unknown): Promise<void> {
  const key = "elite:signals:history";
  const previous = await env.SIGNAL_KV.get<unknown[]>(key, "json") ?? [];

  const updated = [signal, ...previous].slice(0, CONFIG.HISTORY_LIMIT);

  await env.SIGNAL_KV.put(key, JSON.stringify(updated));
}

async function getHistory(env: Env): Promise<unknown[]> {
  return await env.SIGNAL_KV.get<unknown[]>(
    "elite:signals:history",
    "json"
  ) ?? [];
}

async function getAnalysisHistory(env: Env): Promise<AnalysisRecord[]> {
  const ids = await env.SIGNAL_KV.get<string[]>(
    "elite:analysis:index",
    "json"
  ) ?? [];

  const results: AnalysisRecord[] = [];

  for (const id of ids.slice(0, CONFIG.ANALYSIS_LIMIT)) {
    const record = await env.SIGNAL_KV.get<AnalysisRecord>(
      `elite:analysis:${id}`,
      "json"
    );

    if (record) results.push(record);
  }

  return results;
}

async function fetchCandles(
  env: Env,
  timeframe: string
): Promise<Candle[]> {
  const base = (
    env.BIQUOTE_BASE_URL || CONFIG.DEFAULT_BASE_URL
  ).replace(/\/$/, "");

  const url = `${base}/${CONFIG.SYMBOL}/ohlc?interval=${timeframe}&limit=250`;

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(
      `BIQUOTE ${timeframe} HTTP ${response.status}`
    );
  }

  const payload: unknown = await response.json();

  let rows: unknown[] = [];

  if (Array.isArray(payload)) {
    rows = payload;
  } else if (payload && typeof payload === "object") {
    const data = payload as Record<string, unknown>;

    if (Array.isArray(data.candles)) rows = data.candles;
    else if (Array.isArray(data.data)) rows = data.data;
    else if (Array.isArray(data.ohlc)) rows = data.ohlc;
    else if (Array.isArray(data.result)) rows = data.result;
  }

  if (rows.length < 220) {
    throw new Error(
      `INSUFFICIENT ${timeframe} CANDLES: ${rows.length}/220`
    );
  }

  const candles = rows.map((item): Candle | null => {
    if (!item || typeof item !== "object") return null;

    const row = item as Record<string, unknown>;

    const open = Number(row.open ?? row.o);
    const high = Number(row.high ?? row.h);
    const low = Number(row.low ?? row.l);
    const close = Number(row.close ?? row.c);
    const volume = Number(row.volume ?? row.v ?? 0);

    const rawTime = row.time ?? row.timestamp ?? row.date ?? row.t;

    let time = Number(rawTime);

    if (typeof rawTime === "string" && !Number.isFinite(time)) {
      time = Date.parse(rawTime);
    }

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(time) ||
      high < low ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) {
      return null;
    }

    return {
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      time,
    } as Candle;
  }).filter((item): item is Candle => item !== null);

  if (candles.length < 220) {
    throw new Error(
      `INVALID ${timeframe} CANDLES: ${candles.length}/220`
    );
  }

  return candles;
}

async function getSpread(env: Env): Promise<number> {
  const base = (
    env.BIQUOTE_BASE_URL || CONFIG.DEFAULT_BASE_URL
  ).replace(/\/$/, "");

  const response = await fetch(
    `${base}/${CONFIG.SYMBOL}?allowStale=false`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    }
  );

  if (!response.ok) {
    throw new Error(`BIQUOTE PRICE HTTP ${response.status}`);
  }

  const payload: unknown = await response.json();

  if (!payload || typeof payload !== "object") {
    throw new Error("INVALID BIQUOTE PRICE RESPONSE");
  }

  const data = payload as Record<string, unknown>;

  const bid = Number(data.bid ?? data.bidPrice);
  const ask = Number(data.ask ?? data.askPrice);

  if (
    !Number.isFinite(bid) ||
    !Number.isFinite(ask) ||
    bid <= 0 ||
    ask <= 0 ||
    ask < bid
  ) {
    throw new Error("INVALID BID/ASK DATA");
  }

  return Number((ask - bid).toFixed(3));
}

async function runEngine(env: Env): Promise<Response> {
  const startedAt = Date.now();

  try {
    if (!env.SIGNAL_KV) {
      throw new Error("SIGNAL_KV BINDING MISSING");
    }

    const [h1, m15, m5, spread] = await Promise.all([
      fetchCandles(env, "1h"),
      fetchCandles(env, "15m"),
      fetchCandles(env, "5m"),
      getSpread(env),
    ]);

    if (spread > CONFIG.SPREAD_LIMIT) {
      const reason = `SPREAD TOO HIGH: ${spread}`;

      await saveAnalysis(env, {
        symbol: CONFIG.SYMBOL,
        status: "WAIT",
        reason,
        timeframe: "M5",
        spread,
      });

      return json({
        status: "WAIT",
        reason,
        spread,
        bot: CONFIG.BOT_NAME,
        symbol: CONFIG.SYMBOL,
      });
    }

    const result = await generateSignal({
      h1,
      m15,
      m5,
      spread,
      now: Date.now(),
    });

    if (!result || typeof result !== "object") {
      throw new Error("ENGINE RETURNED INVALID RESULT");
    }

    const signal = result as Record<string, unknown>;

    const direction = String(signal.direction ?? "WAIT").toUpperCase();

    if (direction !== "BUY" && direction !== "SELL") {
      const reason = String(
        signal.reason ?? "NO VALID SETUP"
      );

      await saveAnalysis(env, {
        symbol: CONFIG.SYMBOL,
        status: "WAIT",
        reason,
        timeframe: "M5",
        score: Number(signal.score) || undefined,
        spread,
      });

      return json({
        status: "WAIT",
        reason,
        bot: CONFIG.BOT_NAME,
        symbol: CONFIG.SYMBOL,
        spread,
        execution: "MANUAL MT5 ONLY",
      });
    }

    await saveAnalysis(env, {
      symbol: CONFIG.SYMBOL,
      status: direction as "BUY" | "SELL",
      reason: "CONFIRMED ENGINE SIGNAL",
      timeframe: "M5",
      score: Number(signal.score) || undefined,
      entry: Number(signal.entry) || undefined,
      stopLoss: Number(signal.stopLoss) || undefined,
      takeProfit1: Number(signal.takeProfit1) || undefined,
      takeProfit2: Number(signal.takeProfit2) || undefined,
      spread,
    });

    await saveSignal(env, signal);

    let discordSent = false;

    if (env.DISCORD_WEBHOOK_URL) {
      try {
        await sendDiscordSignal(
          env.DISCORD_WEBHOOK_URL,
          result as Parameters<typeof sendDiscordSignal>[1]
        );
        discordSent = true;
      } catch (error) {
        await saveAnalysis(env, {
          symbol: CONFIG.SYMBOL,
          status: "ERROR",
          reason: `DISCORD ERROR: ${errorMessage(error)}`,
          timeframe: "M5",
          spread,
        });
      }
    }

    return json({
      status: direction,
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      signal,
      discordSent,
      execution: "MANUAL MT5 ONLY",
      processingMs: Date.now() - startedAt,
    });
  } catch (error) {
    const reason = errorMessage(error);

    try {
      await saveAnalysis(env, {
        symbol: CONFIG.SYMBOL,
        status: "ERROR",
        reason,
        timeframe: "M5",
      });
    } catch {
      // Preserve the original engine error.
    }

    return json({
      status: "ERROR",
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      reason,
      execution: "MANUAL MT5 ONLY",
    }, 500);
  }
}

async function handleRequest(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      },
    });
  }

  if (path === "/" || path === "/health") {
    return json({
      status: "online",
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      strategy: "ULTRA SELECTIVE",
      mode: "MANUAL MT5",
      discord: Boolean(env.DISCORD_WEBHOOK_URL),
      kv: Boolean(env.SIGNAL_KV),
      timeframes: CONFIG.TIMEFRAMES,
      version: "INTELLIGENCE 2.0",
    });
  }

  if (path === "/api/signal" && request.method === "GET") {
    const latest = await env.SIGNAL_KV.get<AnalysisRecord>(
      "elite:latest",
      "json"
    );

    return json(latest ?? {
      status: "WAIT",
      reason: "WAITING FOR FIRST ENGINE ANALYSIS",
      symbol: CONFIG.SYMBOL,
    });
  }

  if (path === "/api/history" && request.method === "GET") {
    const history = await getHistory(env);

    return json({
      status: "success",
      symbol: CONFIG.SYMBOL,
      count: history.length,
      history,
    });
  }

  if (path === "/api/analysis-history" && request.method === "GET") {
    const history = await getAnalysisHistory(env);

    return json({
      status: "success",
      symbol: CONFIG.SYMBOL,
      count: history.length,
      history,
    });
  }

  if (path === "/api/run" && request.method === "POST") {
    if (!env.ADMIN_TOKEN) {
      return json({ error: "ADMIN TOKEN NOT CONFIGURED" }, 503);
    }

    const authorization = request.headers.get("Authorization");

    if (authorization !== `Bearer ${env.ADMIN_TOKEN}`) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    return runEngine(env);
  }

  if (path === "/api/run" && request.method !== "POST") {
    return json({ error: "METHOD NOT ALLOWED" }, 405);
  }

  return json({
    status: "error",
    message: "ENDPOINT NOT FOUND",
    available: [
      "/health",
      "/api/signal",
      "/api/history",
      "/api/analysis-history",
      "/api/run",
    ],
  }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      return json({
        status: "ERROR",
        reason: errorMessage(error),
      }, 500);
    }
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    await runEngine(env);
  },
};
