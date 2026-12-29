/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - INTELLIGENCE 6.0
 *
 * H1: Structured Market Regime
 * M15: Liquidity Sweep + Confirmed BOS
 * M5: Displacement + FVG + Retest + Rejection
 *
 * CPI / NFP NEWS FILTER DISABLED
 * XAUUSD | MANUAL MT5 ONLY
 * TP1: 2.5R | TP2: 4R
 *
 * NO DAILY SIGNAL LIMIT
 * ATOMIC DUPLICATE PROTECTION
 * DISCORD RETRY QUEUE
 *
 * No guaranteed profits.
 * No automatic trading.
 */

import {
  generateSignal,
  type Candle,
  type Signal,
  type EngineResult
} from "./engine";

import { sendDiscordSignal } from "./discord";
import { getEconomicNewsStatus } from "./news";

export { SignalDedupe } from "./dedupe";

interface Env {
  DISCORD_WEBHOOK_URL?: string;
  SIGNAL_KV: KVNamespace;
  SIGNAL_DEDUPE: DurableObjectNamespace;
  ADMIN_TOKEN?: string;
  BIQUOTE_BASE_URL?: string;
  TRADING_ECONOMICS_API_KEY?: string;
}

const CONFIG = {
  BOT_NAME: "ELITEPIPS BOT PREMIUM",
  STRATEGY: "QUANTUM GOLD - INTELLIGENCE 6.0",
  SYMBOL: "XAUUSD",
  DEFAULT_BASE_URL: "https://biquote.io/api",
  HISTORY_LIMIT: 50,
  ANALYSIS_LIMIT: 50,
  MAX_SPREAD: 0.75,
  MIN_CANDLES: 120,
  SIGNAL_TTL: 60 * 60 * 24 * 30,
  DEDUPE_TTL: 60 * 60 * 6,
  PENDING_DISCORD_TTL: 60 * 60 * 24,
  PENDING_DISCORD_PREFIX: "elite:discord:pending:"
};

type Timeframe = "1h" | "15m" | "5m";

interface Quote {
  bid: number;
  ask: number;
  spread: number;
}

interface AnalysisRecord {
  id: string;
  timestamp: string;
  symbol: string;
  status: "SIGNAL" | "WAIT" | "ERROR";
  timeframe: string;
  reason: string;
  spread?: number;
  signal?: Signal;
}

interface LatestResult {
  status: "SIGNAL" | "WAIT" | "ERROR";
  reason: string;
  timestamp: string;
  spread?: number;
  signal: Signal | null;
}

interface PendingDiscordRecord {
  fingerprint: string;
  signal: Signal;
  createdAt: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

function getBaseUrl(env: Env): string {
  return (
    env.BIQUOTE_BASE_URL || CONFIG.DEFAULT_BASE_URL
  ).replace(/\/+$/, "");
}

function normalizeTime(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value > 1e12 ? value / 1000 : value);
  }

  if (typeof value === "string") {
    const input = value.trim();
    if (!input) return 0;

    if (/^\d+(\.\d+)?$/.test(input)) {
      const numeric = Number(input);
      return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
    }

    const parsed = Date.parse(input);
    return Number.isFinite(parsed)
      ? Math.floor(parsed / 1000)
      : 0;
  }

  return 0;
}

function isTrue(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    value === "true"
  );
}

function extractArray(payload: any): any[] {
  if (Array.isArray(payload)) return payload;

  const candidates = [
    payload?.bars,
    payload?.candles,
    payload?.data,
    payload?.ohlc,
    payload?.result
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;

    if (candidate && typeof candidate === "object") {
      for (const key of ["bars", "candles", "data", "ohlc"]) {
        if (Array.isArray(candidate[key])) {
          return candidate[key];
        }
      }
    }
  }

  return [];
}

function parseCandle(row: any): Candle | null {
  if (!row || typeof row !== "object") return null;

  const timestamp = normalizeTime(
    row.openTime ??
    row.time ??
    row.timestamp ??
    row.date ??
    row.t
  );

  const open = Number(row.open ?? row.o);
  const high = Number(row.high ?? row.h);
  const low = Number(row.low ?? row.l);
  const close = Number(row.close ?? row.c);

  if (
    !timestamp ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close)
  ) {
    return null;
  }

  if (
    open <= 0 ||
    high <= 0 ||
    low <= 0 ||
    close <= 0 ||
    high < low ||
    high < Math.max(open, close) ||
    low > Math.min(open, close)
  ) {
    return null;
  }

  return {
    timestamp,
    open,
    high,
    low,
    close,
    isOpen: isTrue(row.isOpen)
  };
}

async function fetchCandles(
  env: Env,
  timeframe: Timeframe
): Promise<Candle[]> {
  const url =
    `${getBaseUrl(env)}/${CONFIG.SYMBOL}/ohlc` +
    `?interval=${timeframe}&limit=250`;

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(
      `Biquote ${timeframe} HTTP ${response.status}`
    );
  }

  const payload: any = await response.json();
  const rows = extractArray(payload);

  if (!rows.length) {
    throw new Error(
      `Biquote returned no candle array for ${timeframe}`
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const unique = new Map<number, Candle>();

  const timeframeSeconds: Record<Timeframe, number> = {
    "1h": 3600,
    "15m": 900,
    "5m": 300
  };

  for (const row of rows) {
    const candle = parseCandle(row);

    if (!candle || candle.isOpen) continue;
    if (candle.timestamp > now + 60) continue;

    // Biquote may omit isOpen on some responses. Never feed a
    // still-forming candle into the closed-candle strategy.
    if (
      candle.timestamp + timeframeSeconds[timeframe] > now
    ) {
      continue;
    }

    unique.set(candle.timestamp, candle);
  }

  const candles = [...unique.values()].sort(
    (a, b) => a.timestamp - b.timestamp
  );

  if (candles.length < CONFIG.MIN_CANDLES) {
    throw new Error(
      `${timeframe}: INSUFFICIENT VALID CANDLES ` +
      `(${candles.length}/${CONFIG.MIN_CANDLES})`
    );
  }

  const latest = candles[candles.length - 1];

  const maxAge: Record<Timeframe, number> = {
    "1h": 7200,
    "15m": 1800,
    "5m": 600
  };

  const ageSeconds = now - latest.timestamp;

  if (
    ageSeconds < -60 ||
    ageSeconds > maxAge[timeframe]
  ) {
    throw new Error(
      `${timeframe}: STALE DATA (${Math.round(ageSeconds)}s)`
    );
  }

  return candles;
}

/**
 * BUY uses ASK.
 * SELL uses BID.
 */
async function fetchQuote(env: Env): Promise<Quote> {
  const url =
    `${getBaseUrl(env)}/${CONFIG.SYMBOL}?allowStale=false`;

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(
      `Biquote price HTTP ${response.status}`
    );
  }

  const payload: any = await response.json();

  const bid = Number(payload?.bid ?? payload?.data?.bid);
  const ask = Number(payload?.ask ?? payload?.data?.ask);

  if (
    !Number.isFinite(bid) ||
    !Number.isFinite(ask) ||
    bid <= 0 ||
    ask <= 0 ||
    ask < bid
  ) {
    throw new Error("INVALID BID/ASK DATA");
  }

  const spread = Number((ask - bid).toFixed(3));

  if (
    !Number.isFinite(spread) ||
    spread < 0 ||
    spread > CONFIG.MAX_SPREAD
  ) {
    throw new Error(`SPREAD TOO HIGH: ${spread}`);
  }

  return { bid, ask, spread };
}

async function saveAnalysis(
  env: Env,
  record: AnalysisRecord
): Promise<void> {
  await env.SIGNAL_KV.put(
    `elite:analysis:${record.id}`,
    JSON.stringify(record),
    { expirationTtl: CONFIG.SIGNAL_TTL }
  );

  const indexKey = "elite:analysis:index";

  const existing =
    await env.SIGNAL_KV.get<string[]>(indexKey, "json") || [];

  const updated = [
    record.id,
    ...existing.filter(id => id !== record.id)
  ].slice(0, CONFIG.ANALYSIS_LIMIT);

  await env.SIGNAL_KV.put(
    indexKey,
    JSON.stringify(updated)
  );
}

async function getPerformanceSummary(env: Env) {
  const [analysis, signals] = await Promise.all([
    getAnalysisHistory(env),
    env.SIGNAL_KV.get<Signal[]>("elite:signals:history", "json")
  ]);

  const signalCount = signals?.length ?? 0;
  const signalAnalyses = analysis.filter(item => item.status === "SIGNAL").length;
  const waitCount = analysis.filter(item => item.status === "WAIT").length;
  const errorCount = analysis.filter(item => item.status === "ERROR").length;

  return {
    symbol: CONFIG.SYMBOL,
    mode: "MANUAL MT5",
    recordedAnalyses: analysis.length,
    recordedSignals: signalCount,
    signalAnalyses,
    waitAnalyses: waitCount,
    errorAnalyses: errorCount,
    signalRatePercent: analysis.length
      ? Number((signalAnalyses / analysis.length * 100).toFixed(1))
      : null,
    latestAnalysisAt: analysis[0]?.timestamp ?? null,
    latestSignalAt: signals?.[0]?.createdAt
      ? new Date(signals[0].createdAt * 1000).toISOString()
      : null,
    winRatePercent: null,
    realizedPnl: null,
    note: "Signal and analysis counts only. Win rate and realized P/L require verified MT5 trade outcomes."
  };
}

async function getAnalysisHistory(
  env: Env
): Promise<AnalysisRecord[]> {
  const ids =
    await env.SIGNAL_KV.get<string[]>(
      "elite:analysis:index",
      "json"
    ) || [];

  const records: AnalysisRecord[] = [];

  for (const id of ids) {
    const record =
      await env.SIGNAL_KV.get<AnalysisRecord>(
        `elite:analysis:${id}`,
        "json"
      );

    if (record) records.push(record);
  }

  return records;
}

function signalFingerprint(signal: Signal): string {
  return [
    signal.symbol,
    signal.direction,
    signal.timeframe,
    signal.entry.toFixed(2),
    signal.stopLoss.toFixed(2),
    signal.takeProfit1.toFixed(2),
    signal.takeProfit2.toFixed(2)
  ].join(":");
}

async function saveSignal(
  env: Env,
  signal: Signal
): Promise<void> {
  const historyKey = "elite:signals:history";

  const existing =
    await env.SIGNAL_KV.get<Signal[]>(
      historyKey,
      "json"
    ) || [];

  const seen = new Set<string>();
  const updated: Signal[] = [];

  for (const item of [signal, ...existing]) {
    if (
      !item ||
      !item.symbol ||
      !item.direction ||
      !item.timeframe ||
      !Number.isFinite(item.entry) ||
      !Number.isFinite(item.stopLoss) ||
      !Number.isFinite(item.takeProfit1) ||
      !Number.isFinite(item.takeProfit2)
    ) {
      continue;
    }

    const fingerprint = signalFingerprint(item);

    if (seen.has(fingerprint)) continue;

    seen.add(fingerprint);
    updated.push(item);

    if (updated.length >= CONFIG.HISTORY_LIMIT) break;
  }

  await env.SIGNAL_KV.put(
    historyKey,
    JSON.stringify(updated)
  );

  await env.SIGNAL_KV.put(
    "elite:latest",
    JSON.stringify(signal)
  );
}

function pendingDiscordKey(fingerprint: string): string {
  return (
    CONFIG.PENDING_DISCORD_PREFIX +
    encodeURIComponent(fingerprint)
  );
}

async function saveLatestResult(
  env: Env,
  result: LatestResult
): Promise<void> {
  await env.SIGNAL_KV.put(
    "elite:latest:result",
    JSON.stringify(result),
    { expirationTtl: 60 * 60 * 24 }
  );
}

async function deliverPendingDiscord(
  env: Env,
  key: string
): Promise<boolean> {
  if (!env.DISCORD_WEBHOOK_URL) {
    console.error("Discord webhook is missing.");
    return false;
  }

  const pending =
    await env.SIGNAL_KV.get<PendingDiscordRecord>(
      key,
      "json"
    );

  if (!pending) return false;

  try {
    const result = await sendDiscordSignal(
      {
        DISCORD_WEBHOOK_URL: env.DISCORD_WEBHOOK_URL
      },
      pending.signal
    );

    if (!result.success) {
      console.error(
        "Discord delivery failed; will retry:",
        result.message
      );
      return false;
    }

    await env.SIGNAL_KV.put(
      `elite:dedupe:${pending.fingerprint}`,
      "sent",
      { expirationTtl: CONFIG.DEDUPE_TTL }
    );

    await env.SIGNAL_KV.delete(key);

    console.log(
      "Discord notification delivered successfully."
    );

    return true;
  } catch (error) {
    console.error(
      "Discord delivery exception; will retry:",
      error
    );
    return false;
  }
}

async function retryPendingDiscord(
  env: Env
): Promise<void> {
  if (!env.DISCORD_WEBHOOK_URL) return;

  try {
    // Keep retries bounded so a large Discord backlog cannot
    // delay the scheduled market scan.
    const pending = await env.SIGNAL_KV.list({
      prefix: CONFIG.PENDING_DISCORD_PREFIX,
      limit: 5
    });

    await Promise.allSettled(
      pending.keys.map(item =>
        deliverPendingDiscord(env, item.name)
      )
    );
  } catch (error) {
    console.error("Discord retry queue error:", error);
  }
}

async function reserveSignalFingerprint(
  env: Env,
  fingerprint: string
): Promise<boolean> {
  const dedupeId = env.SIGNAL_DEDUPE.idFromName(
    "elitepips-global-signal-dedupe"
  );

  const dedupeStub = env.SIGNAL_DEDUPE.get(dedupeId);

  const response = await dedupeStub.fetch(
    "https://dedupe.internal/reserve",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        fingerprint,
        ttlSeconds: CONFIG.DEDUPE_TTL
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `DURABLE OBJECT DEDUPE ERROR: ${response.status}`
    );
  }

  const reservation = await response.json() as {
    reserved: boolean;
    reason: string;
  };

  if (typeof reservation.reserved !== "boolean") {
    throw new Error("INVALID DURABLE OBJECT RESPONSE");
  }

  return reservation.reserved;
}

async function releaseSignalFingerprint(
  env: Env,
  fingerprint: string
): Promise<void> {
  const dedupeId = env.SIGNAL_DEDUPE.idFromName(
    "elitepips-global-signal-dedupe"
  );

  const dedupeStub = env.SIGNAL_DEDUPE.get(dedupeId);

  const response = await dedupeStub.fetch(
    "https://dedupe.internal/release",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ fingerprint })
    }
  );

  if (!response.ok) {
    throw new Error(
      `DURABLE OBJECT RELEASE ERROR: ${response.status}`
    );
  }
}

async function processEngineResult(
  env: Env,
  result: EngineResult,
  spread: number
): Promise<void> {
  const timestamp = new Date().toISOString();
  const id = `${Date.now()}-${crypto.randomUUID()}`;

  if (result.status !== "SIGNAL" || !result.signal) {
    await saveAnalysis(env, {
      id,
      timestamp,
      symbol: CONFIG.SYMBOL,
      status: "WAIT",
      timeframe: "M5",
      reason: result.reason,
      spread
    });

    await saveLatestResult(env, {
      status: "WAIT",
      reason: result.reason,
      timestamp,
      spread,
      signal: null
    });

    return;
  }

  const signal = result.signal;
  const fingerprint = signalFingerprint(signal);
  const dedupeKey = `elite:dedupe:${fingerprint}`;
  const pendingKey = pendingDiscordKey(fingerprint);

  const existingPending =
    await env.SIGNAL_KV.get(pendingKey);

  if (existingPending) {
    await saveLatestResult(env, {
      status: "SIGNAL",
      reason: "SIGNAL PENDING DISCORD DELIVERY",
      timestamp,
      spread,
      signal
    });
    return;
  }

  const existingDedupe =
    await env.SIGNAL_KV.get(dedupeKey);

  if (existingDedupe !== null) {
    await saveAnalysis(env, {
      id,
      timestamp,
      symbol: CONFIG.SYMBOL,
      status: "WAIT",
      timeframe: "M5",
      reason: "DUPLICATE SIGNAL BLOCKED",
      spread
    });

    await saveLatestResult(env, {
      status: "WAIT",
      reason: "DUPLICATE SIGNAL BLOCKED",
      timestamp,
      spread,
      signal: null
    });

    return;
  }

  const reserved = await reserveSignalFingerprint(
    env,
    fingerprint
  );

  if (!reserved) {
    await saveAnalysis(env, {
      id,
      timestamp,
      symbol: CONFIG.SYMBOL,
      status: "WAIT",
      timeframe: "M5",
      reason: "DUPLICATE SIGNAL BLOCKED",
      spread
    });

    await saveLatestResult(env, {
      status: "WAIT",
      reason: "DUPLICATE SIGNAL BLOCKED",
      timestamp,
      spread,
      signal: null
    });

    return;
  }

  const pendingRecord: PendingDiscordRecord = {
    fingerprint,
    signal,
    createdAt: timestamp
  };

  try {
    await env.SIGNAL_KV.put(
      pendingKey,
      JSON.stringify(pendingRecord),
      { expirationTtl: CONFIG.PENDING_DISCORD_TTL }
    );

    await saveSignal(env, signal);

    await saveAnalysis(env, {
      id,
      timestamp,
      symbol: CONFIG.SYMBOL,
      status: "SIGNAL",
      timeframe: "M5",
      reason: result.reason,
      spread,
      signal
    });

    await saveLatestResult(env, {
      status: "SIGNAL",
      reason: result.reason,
      timestamp,
      spread,
      signal
    });
  } catch (error) {
    console.error(
      "Signal persistence failed; releasing reservation:",
      error
    );

    try {
      await env.SIGNAL_KV.delete(pendingKey);
    } catch (cleanupError) {
      console.error(
        "Pending record cleanup failed:",
        cleanupError
      );
    }

    try {
      await releaseSignalFingerprint(
        env,
        fingerprint
      );
    } catch (releaseError) {
      console.error(
        "Signal reservation release failed:",
        releaseError
      );
    }

    throw error;
  }

  // If Discord is temporarily unavailable, the pending record
  // and reservation remain active for the retry queue.
  await deliverPendingDiscord(env, pendingKey);
}

async function runEngine(env: Env): Promise<unknown> {
  try {
    const news = await getEconomicNewsStatus(
      env.TRADING_ECONOMICS_API_KEY,
      env.SIGNAL_KV
    );

    if (news.configured && news.status !== "ACTIVE") {
      const blockedResult: EngineResult = {
        status: "WAIT",
        reason: "ECONOMIC CALENDAR UNAVAILABLE - CAPITAL PROTECTION WAIT"
      };
      await processEngineResult(env, blockedResult, 0);
      return {
        status: "WAIT",
        reason: blockedResult.reason,
        newsFilter: true,
        newsStatus: news.status,
        signal: null
      };
    }

    if (news.blocked) {
      const blockedResult: EngineResult = {
        status: "WAIT",
        reason: news.reason
      };
      await processEngineResult(env, blockedResult, 0);
      return {
        status: "WAIT",
        reason: news.reason,
        newsFilter: true,
        newsStatus: news.status,
        newsEvents: news.events,
        signal: null
      };
    }

    // Economic calendar is checked before any XAUUSD setup is evaluated.
    // Discord retries are processed after the market scan so a backlog
    // cannot postpone fresh price and candle analysis.
    const [h1, m15, m5, quote] = await Promise.all([
      fetchCandles(env, "1h"),
      fetchCandles(env, "15m"),
      fetchCandles(env, "5m"),
      fetchQuote(env)
    ]);

    const result = generateSignal({
      h1,
      m15,
      m5,
      spread: quote.spread,
      bid: quote.bid,
      ask: quote.ask
    });

    await processEngineResult(
      env,
      result,
      quote.spread
    );

    return {
      status: result.status,
      reason: result.reason,
      bid: quote.bid,
      ask: quote.ask,
      spread: quote.spread,
      newsFilter: news.configured,
      newsStatus: news.status,
      newsEvents: news.events,
      signal: result.signal || null
    };
  } catch (error) {
    const record: AnalysisRecord = {
      id: `${Date.now()}-${crypto.randomUUID()}`,
      timestamp: new Date().toISOString(),
      symbol: CONFIG.SYMBOL,
      status: "ERROR",
      timeframe: "M5",
      reason:
        error instanceof Error
          ? error.message
          : "UNKNOWN ENGINE ERROR"
    };

    await saveAnalysis(env, record);

    await saveLatestResult(env, {
      status: "ERROR",
      reason: record.reason,
      timestamp: record.timestamp,
      signal: null
    });

    console.error("Engine error:", error);

    return record;
  } finally {
    // Retry at most five queued Discord messages in parallel after
    // market analysis; the queue remains active without starving scans.
    await retryPendingDiscord(env);
  }
}

async function handleRequest(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/health") {
    return json({
      status: "online",
      bot: CONFIG.BOT_NAME,
      symbol: CONFIG.SYMBOL,
      provider: "Biquote",
      mode: "MANUAL MT5",
      discord: Boolean(env.DISCORD_WEBHOOK_URL),
      kv: Boolean(env.SIGNAL_KV),
      durableObjectDedupe: Boolean(env.SIGNAL_DEDUPE),
      strategy: CONFIG.STRATEGY,
      newsFilter: Boolean(env.TRADING_ECONOMICS_API_KEY),
      newsSource: env.TRADING_ECONOMICS_API_KEY ? "TRADING_ECONOMICS" : "NOT_CONFIGURED",
      newsEvents: [],
      timeframes: ["H1", "M15", "M5"],
      dailySignalLimit: null,
      dailyLimitType: "NO DAILY LIMIT",
      duplicateProtection: true,
      duplicateProtectionHours: 6,
      discordRetryQueue: true,
      discordRetryTtlHours: 24,
      fixedSignalInterval: false,
      automaticTrading: false
    });
  }

  if (path === "/api/news") {
    const news = await getEconomicNewsStatus(
      env.TRADING_ECONOMICS_API_KEY,
      env.SIGNAL_KV
    );
    return json({
      ...news,
      source: news.configured ? "TRADING_ECONOMICS" : "NOT_CONFIGURED",
      signalGenerationBlocked: news.blocked
    });
  }

  if (path === "/api/signal") {
    const latest =
      await env.SIGNAL_KV.get<LatestResult>(
        "elite:latest:result",
        "json"
      );

    if (latest) return json(latest);

    return json({
      status: "WAIT",
      reason: "NO RECENT ENGINE ANALYSIS",
      signal: null
    });
  }

  if (path === "/api/history") {
    const history =
      await env.SIGNAL_KV.get<Signal[]>(
        "elite:signals:history",
        "json"
      ) || [];

    return json(history);
  }

  if (path === "/api/analysis-history") {
    return json(await getAnalysisHistory(env));
  }

  if (path === "/api/performance") {
    return json(await getPerformanceSummary(env));
  }

  if (path === "/api/run" && request.method === "POST") {
    const authorization =
      request.headers.get("Authorization");

    if (
      !env.ADMIN_TOKEN ||
      authorization !== `Bearer ${env.ADMIN_TOKEN}`
    ) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }

    return json(await runEngine(env));
  }

  return json({ error: "NOT FOUND" }, 404);
}

export default {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error("Request error:", error);

      return json(
        {
          error:
            error instanceof Error
              ? error.message
              : "INTERNAL SERVER ERROR"
        },
        500
      );
    }
  },

  async scheduled(
    _event: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runEngine(env));
  }
};
