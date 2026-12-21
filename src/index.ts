
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0
 * QUANTUM GOLD WORKER
 *
 * XAUUSD | H1 / M15 / M5
 * MANUAL MT5 ONLY
 */

import {
  generateSignal,
  type Candle,
  type Signal,
  type EngineResult
} from "./engine";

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
  BASE_URL: "https://biquote.io/api",
  HISTORY_LIMIT: 50,
  ANALYSIS_LIMIT: 50,
  SPREAD_LIMIT: 0.75
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*"
    }
  });
}

function getError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createId(): string {
  return `${Date.now()}-${crypto.randomUUID()}`;
}

async function saveAnalysis(
  env: Env,
  data: Omit<AnalysisRecord, "id" | "timestamp">
): Promise<void> {
  const record: AnalysisRecord = {
    id: createId(),
    timestamp: new Date().toISOString(),
    ...data
  };

  await env.SIGNAL_KV.put(
    `elite:analysis:${record.id}`,
    JSON.stringify(record),
    { expirationTtl: 2592000 }
  );

  await env.SIGNAL_KV.put(
    "elite:latest",
    JSON.stringify(record),
    { expirationTtl: 2592000 }
  );

  const ids = await env.SIGNAL_KV.get<string[]>(
    "elite:analysis:index",
    "json"
  ) ?? [];

  await env.SIGNAL_KV.put(
    "elite:analysis:index",
    JSON.stringify(
      [record.id, ...ids].slice(0, CONFIG.ANALYSIS_LIMIT)
    )
  );
}

async function saveSignal(
  env: Env,
  signal: Signal
): Promise<void> {
  const history = await env.SIGNAL_KV.get<Signal[]>(
    "elite:signals:history",
    "json"
  ) ?? [];

  await env.SIGNAL_KV.put(
    "elite:signals:history",
    JSON.stringify(
      [signal, ...history].slice(0, CONFIG.HISTORY_LIMIT)
    )
  );
}

async function getAnalysisHistory(
  env: Env
): Promise<AnalysisRecord[]> {
  const ids = await env.SIGNAL_KV.get<string[]>(
    "elite:analysis:index",
    "json"
  ) ?? [];

  const records: AnalysisRecord[] = [];

  for (const id of ids) {
    const record = await env.SIGNAL_KV.get<AnalysisRecord>(
      `elite:analysis:${id}`,
      "json"
    );

    if (record) records.push(record);
  }

  return records;
}

function normalizeTime(value: unknown): number {
  if (typeof value === "string") {
    const parsed = Date.parse(value);

    if (Number.isFinite(parsed)) {
      return Math.floor(parsed / 1000);
    }
  }

  let time = Number(value);

  if (time > 1e12) {
    time = Math.floor(time / 1000);
  }

  return time;
}

/**
 * BIQUOTE DATA NORMALIZATION
 *
 * Confirmed Biquote format:
 * {
 *   symbol: "XAUUSD",
 *   interval: "15m",
 *   bars: [
 *     {
 *       openTime: "2026-12-21T09:15:00Z",
 *       open: 3646.338,
 *       high: 3646.752,
 *       low: 3643.845,
 *       close: 3643.852,
 *       volume: 0,
 *       tickVolume: 297,
 *       isOpen: true
 *     }
 *   ]
 * }
 */

async function fetchCandles(
  env: Env,
  timeframe: string
): Promise<Candle[]> {
  const base = (
    env.BIQUOTE_BASE_URL || CONFIG.BASE_URL
  ).replace(/\/$/, "");

  const response = await fetch(
    `${base}/${CONFIG.SYMBOL}/ohlc?interval=${timeframe}&limit=250`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000)
    }
  );

  if (!response.ok) {
    throw new Error(
      `BIQUOTE ${timeframe}: HTTP ${response.status}`
    );
  }

  const payload: unknown = await response.json();

  let rows: unknown[] = [];

  if (Array.isArray(payload)) {
    rows = payload;
  } else if (payload && typeof payload === "object") {
    const data = payload as Record<string, unknown>;

    // Biquote's confirmed response uses "bars".
    // Other keys remain as compatibility fallbacks.
    for (const key of [
      "bars",
      "candles",
      "data",
      "ohlc",
      "result"
    ]) {
      if (Array.isArray(data[key])) {
        rows = data[key] as unknown[];
        break;
      }
    }
  }

  if (rows.length === 0) {
    throw new Error(
      `BIQUOTE ${timeframe}: RESPONSE DOES NOT CONTAIN CANDLE BARS`
    );
  }

  const candles: Candle[] = [];

  for (const item of rows) {
    if (!item || typeof item !== "object") continue;

    const row = item as Record<string, unknown>;

    const open = Number(row.open ?? row.o);
    const high = Number(row.high ?? row.h);
    const low = Number(row.low ?? row.l);
    const close = Number(row.close ?? row.c);

    const volume = Number(
      row.tickVolume ??
      row.volume ??
      row.v ??
      0
    );

    const time = normalizeTime(
      row.openTime ??
      row.time ??
      row.timestamp ??
      row.date ??
      row.t
    );

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      !Number.isFinite(time) ||
      time <= 0 ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0 ||
      high < low ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) {
      continue;
    }

    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) ? volume : 0,
      isOpen: row.isOpen === true
    });
  }

  // Biquote sends newest candles first.
  // The engine needs chronological order.
  candles.sort((a, b) => a.time - b.time);

  // Remove duplicate candle timestamps.
  const uniqueCandles = candles.filter(
    (candle, index, array) =>
      index === 0 ||
      candle.time !== array[index - 1].time
  );

  if (uniqueCandles.length < 220) {
    throw new Error(
      `${timeframe}: INSUFFICIENT VALID CANDLES (${uniqueCandles.length}/220)`
    );
  }

  return uniqueCandles;
}

async function fetchSpread(env: Env): Promise<number> {
  const base = (
    env.BIQUOTE_BASE_URL || CONFIG.BASE_URL
  ).replace(/\/$/, "");

  const response = await fetch(
    `${base}/${CONFIG.SYMBOL}?allowStale=false`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000)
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
    ask < bid
  ) {
    throw new Error("INVALID BID/ASK DATA");
  }

  return Number((ask - bid).toFixed(3));
}

async function recordWait(
  env: Env,
  reason: string,
  spread?: number
): Promise<Response> {
  await saveAnalysis(env, {
    symbol: CONFIG.SYMBOL,
    status: "WAIT",
    reason,
    timeframe: "M5",
    spread
  });

  return json({
    status: "WAIT",
    bot: CONFIG.BOT_NAME,
    symbol: CONFIG.SYMBOL,
    reason,
    spread,
    execution: "MANUAL MT5 ONLY"
  });
}

async function processEngineResult(
  env: Env,
  result: EngineResult,
  spread: number
): Promise<Response> {
  if (result.status === "WAIT") {
    return recordWait(
      env,
      result.reason || "NO QUALIFIED SETUP",
      spread
    );
  }

  if (result.status !== "SIGNAL" || !result.signal) {
    throw new Error("ENGINE RETURNED INVALID SIGNAL RESULT");
  }

  const signal: Signal = result.signal;

  if (
    signal.direction !== "BUY" &&
    signal.direction !== "SELL"
  ) {
    throw new Error("INVALID SIGNAL DIRECTION");
  }

  await saveAnalysis(env, {
    symbol: CONFIG.SYMBOL,
    status: signal.direction,
    reason: result.reason,
    timeframe: signal.timeframe,
    score: signal.score,
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    takeProfit1: signal.takeProfit1,
    takeProfit2: signal.takeProfit2,
    spread
  });

  await saveSignal(env, signal);

  let discord = {
    success: false,
    message: "DISCORD WEBHOOK NOT CONFIGURED"
  };

  if (env.DISCORD_WEBHOOK_URL) {
    discord = await sendDiscordSignal(
      { DISCORD_WEBHOOK_URL: env.DISCORD_WEBHOOK_URL },
      signal
    );
  }

  return json({
    status: "SIGNAL",
    bot: CONFIG.BOT_NAME,
    symbol: CONFIG.SYMBOL,
    reason: result.reason,
    signal,
    discord,
    execution: "MANUAL MT5 ONLY"
  });
}

async function runEngine(env: Env): Promise<Response> {
  try {
    if (!env.SIGNAL_KV) {
      throw new Error("SIGNAL_KV BINDING MISSING");
    }

    const [h1, m15, m5, spread] = await Promise.all([
      fetchCandles(env, "1h"),
      fetchCandles(env, "15m"),
      fetchCandles(env, "5m"),
      fetchSpread(env)
    ]);

    if (spread > CONFIG.SPREAD_LIMIT) {
      return recordWait(
        env,
        `SPREAD TOO HIGH: ${spread}`,
        spread
      );
    }

    const result: EngineResult = generateSignal({
      h1,
      m15,
      m5,
      spread,
      now: Math.floor(Date.now() / 1000)
    });

    return await processEngineResult(env, result, spread);

  } catch (error) {
    const reason = getError(error);

    try {
      await saveAnalysis(env, {
        symbol: CONFIG.SYMBOL,
        status: "ERROR",
        reason,
        timeframe: "M5"
      });
    } catch {
      // Preserve the original error.
    }

    return json({
      status: "ERROR",
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      reason,
      execution: "MANUAL MT5 ONLY"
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
        "Access-Control-Allow-Headers": "Content-Type, Authorization"
      }
    });
  }

  if (path === "/" || path === "/health") {
    return json({
      status: "online",
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      strategy: "QUANTUM GOLD - ULTRA SELECTIVE",
      mode: "MANUAL MT5",
      discord: Boolean(env.DISCORD_WEBHOOK_URL),
      kv: Boolean(env.SIGNAL_KV),
      timeframes: ["H1", "M15", "M5"],
      version: "INTELLIGENCE 2.0"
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
      symbol: CONFIG.SYMBOL
    });
  }

  if (path === "/api/history" && request.method === "GET") {
    const history = await env.SIGNAL_KV.get<Signal[]>(
      "elite:signals:history",
      "json"
    ) ?? [];

    return json({
      status: "success",
      symbol: CONFIG.SYMBOL,
      count: history.length,
      history
    });
  }

  if (
    path === "/api/analysis-history" &&
    request.method === "GET"
  ) {
    const history = await getAnalysisHistory(env);

    return json({
      status: "success",
      symbol: CONFIG.SYMBOL,
      count: history.length,
      history
    });
  }

  if (path === "/api/run" && request.method === "POST") {
    if (!env.ADMIN_TOKEN) {
      return json({
        error: "ADMIN TOKEN NOT CONFIGURED"
      }, 503);
    }

    const authorization = request.headers.get("Authorization");

    if (authorization !== `Bearer ${env.ADMIN_TOKEN}`) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    return runEngine(env);
  }

  return json({
    status: "error",
    message: "ENDPOINT NOT FOUND",
    available: [
      "/health",
      "/api/signal",
      "/api/history",
      "/api/analysis-history",
      "/api/run"
    ]
  }, 404);
}

export default {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      return json({
        status: "ERROR",
        reason: getError(error)
      }, 500);
    }
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    await runEngine(env);
  }
};
