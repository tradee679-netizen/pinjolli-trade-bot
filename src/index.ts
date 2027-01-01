/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - M1 DIRECT INTELLIGENCE 7.0
 *
 * H1: Structured Market Regime
 * M1: Liquidity Sweep + Confirmed BOS + Displacement + FVG Retest
 * M15 is not required for signal entry.
 *
 * Live USD high-impact economic calendar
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
  ELITEPIPS_ACCESS_CODE?: string;
  BIQUOTE_BASE_URL?: string;
  TRADING_ECONOMICS_API_KEY?: string;
}

const CONFIG = {
  BOT_NAME: "ELITEPIPS BOT PREMIUM",
  STRATEGY: "QUANTUM GOLD - M1 FAST SCALPING INTELLIGENCE 8.0",
  SYMBOL: "XAUUSD",
  DEFAULT_BASE_URL: "https://biquote.io/api",
  HISTORY_LIMIT: 50,
  ANALYSIS_LIMIT: 50,
  ANALYSIS_REPEAT_INTERVAL_SECONDS: 15 * 60,
  MAX_QUOTE_AGE_SECONDS: 60,
  MAX_SPREAD: 0.75,
  MIN_H1_CANDLES: 120,
  MIN_M1_DIRECTION_CANDLES: 21,
  SIGNAL_TTL: 60 * 60 * 24 * 30,
  DEDUPE_TTL: 60 * 60 * 6,
  PENDING_DISCORD_TTL: 60 * 60 * 24,
  PENDING_DISCORD_PREFIX: "elite:discord:pending:"
};

type Timeframe = "1h" | "1m";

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

interface TradeOutcome {
  id: string;
  signalCreatedAt: number;
  direction: "BUY" | "SELL";
  entry: number;
  result: "WIN" | "LOSS" | "BREAKEVEN";
  realizedPnl: number;
  closedAt: string;
  recordedAt: string;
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

const ACCESS_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(
    binary,
    character => character.charCodeAt(0)
  ).buffer as ArrayBuffer;
}

async function getAccessSigningKey(env: Env): Promise<CryptoKey> {
  if (!env.ELITEPIPS_ACCESS_CODE) {
    throw new Error("ACCESS CODE NOT CONFIGURED");
  }
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env.ELITEPIPS_ACCESS_CODE),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function createAccessSessionToken(env: Env): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + ACCESS_SESSION_TTL_SECONDS;
  const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const payload = expiresAt + "." + nonce;
  const key = await getAccessSigningKey(env);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload)
  );
  return payload + "." + base64UrlEncode(new Uint8Array(signature));
}

async function isValidAccessSessionToken(env: Env, token: string): Promise<boolean> {
  if (!env.ELITEPIPS_ACCESS_CODE) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const expiresAt = Number(parts[0]);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  try {
    const key = await getAccessSigningKey(env);
    return crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
  } catch {
    return false;
  }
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
    "1m": 60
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

  const minimumCandles =
    timeframe === "1h"
      ? CONFIG.MIN_H1_CANDLES
      : CONFIG.MIN_M1_DIRECTION_CANDLES;

  if (candles.length < minimumCandles) {
    throw new Error(
      `${timeframe}: INSUFFICIENT VALID CANDLES ` +
      `(${candles.length}/${minimumCandles})`
    );
  }

  const latest = candles[candles.length - 1];

  const maxAge: Record<Timeframe, number> = {
    "1h": 7200,
    "1m": 180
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
  // Request the last quote so a closed feed can be diagnosed cleanly,
  // but never use it for a signal unless its source timestamp is fresh.
  const url =
    `${getBaseUrl(env)}/${CONFIG.SYMBOL}?allowStale=true`;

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
  const quoteTimestamp = normalizeTime(payload?.timestamp ?? payload?.time);
  if (!quoteTimestamp) {
    throw new Error("LIVE QUOTE UNAVAILABLE: SOURCE TIMESTAMP MISSING");
  }

  const now = Math.floor(Date.now() / 1000);
  const ageSeconds = now - quoteTimestamp;
  const quoteState = String(
    response.headers.get("X-Quote-State") ??
    payload?.marketState ??
    payload?.quoteState ??
    ""
  ).toLowerCase();

  if (
    quoteState === "closed" ||
    ageSeconds < -60 ||
    ageSeconds > CONFIG.MAX_QUOTE_AGE_SECONDS
  ) {
    throw new Error(
      `LIVE QUOTE UNAVAILABLE: ${quoteState === "closed" ? "MARKET CLOSED" : `QUOTE AGE ${ageSeconds}s (MAX ${CONFIG.MAX_QUOTE_AGE_SECONDS}s)`}`
    );
  }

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
  const indexKey = "elite:analysis:index";
  const existing =
    await env.SIGNAL_KV.get<string[]>(indexKey, "json") || [];

  // Keep the analysis history useful without writing the same WAIT/ERROR
  // reason on every scheduled scan. Confirmed SIGNAL records are never throttled.
  if (record.status !== "SIGNAL" && existing.length > 0) {
    const previous = await env.SIGNAL_KV.get<AnalysisRecord>(
      `elite:analysis:${existing[0]}`,
      "json"
    );
    const previousTime = previous ? Date.parse(previous.timestamp) : NaN;
    const elapsedSeconds = (Date.now() - previousTime) / 1000;
    if (
      previous &&
      previous.status === record.status &&
      previous.reason === record.reason &&
      Number.isFinite(elapsedSeconds) &&
      elapsedSeconds >= 0 &&
      elapsedSeconds < CONFIG.ANALYSIS_REPEAT_INTERVAL_SECONDS
    ) {
      return;
    }
  }

  await env.SIGNAL_KV.put(
    `elite:analysis:${record.id}`,
    JSON.stringify(record),
    { expirationTtl: CONFIG.SIGNAL_TTL }
  );

  const updated = [
    record.id,
    ...existing.filter(id => id !== record.id)
  ].slice(0, CONFIG.ANALYSIS_LIMIT);

  await env.SIGNAL_KV.put(
    indexKey,
    JSON.stringify(updated)
  );
}

async function getTradeOutcomes(env: Env): Promise<TradeOutcome[]> {
  const ids = await env.SIGNAL_KV.get<string[]>("elite:trade-outcomes:index", "json") || [];
  const outcomes: TradeOutcome[] = [];
  for (const id of ids) {
    const item = await env.SIGNAL_KV.get<TradeOutcome>(`elite:trade-outcome:${id}`, "json");
    if (item) outcomes.push(item);
  }
  return outcomes.sort((a, b) => Date.parse(a.closedAt) - Date.parse(b.closedAt));
}

async function getPerformanceSummary(env: Env) {
  const [analysis, signals, outcomes] = await Promise.all([
    getAnalysisHistory(env),
    env.SIGNAL_KV.get<Signal[]>("elite:signals:history", "json"),
    getTradeOutcomes(env)
  ]);

  const signalCount = signals?.length ?? 0;
  const signalAnalyses = analysis.filter(item => item.status === "SIGNAL").length;
  const waitCount = analysis.filter(item => item.status === "WAIT").length;
  const errorCount = analysis.filter(item => item.status === "ERROR").length;
  const wins = outcomes.filter(item => item.result === "WIN").length;
  const losses = outcomes.filter(item => item.result === "LOSS").length;
  const breakeven = outcomes.filter(item => item.result === "BREAKEVEN").length;
  const grossProfit = outcomes.filter(item => item.realizedPnl > 0).reduce((sum, item) => sum + item.realizedPnl, 0);
  const grossLoss = Math.abs(outcomes.filter(item => item.realizedPnl < 0).reduce((sum, item) => sum + item.realizedPnl, 0));
  const realizedPnl = outcomes.reduce((sum, item) => sum + item.realizedPnl, 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const item of outcomes) {
    equity += item.realizedPnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }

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
    closedTrades: outcomes.length,
    wins,
    losses,
    breakeven,
    winRatePercent: outcomes.length
      ? Number((wins / outcomes.length * 100).toFixed(1))
      : null,
    realizedPnl: Number(realizedPnl.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : null,
    maxDrawdown: Number(maxDrawdown.toFixed(2)),
    outcomeSource: "MANUALLY RECORDED MT5 CLOSED TRADES",
    note: "Performance is based only on closed MT5 outcomes explicitly recorded through the protected API. It is not automatically synchronized with the broker."
  };
}

async function recordTradeOutcome(env: Env, body: unknown): Promise<Response> {
  if (!body || typeof body !== "object") return json({ error: "INVALID JSON BODY" }, 400);
  const input = body as Record<string, unknown>;
  const signalCreatedAt = Number(input.signalCreatedAt);
  const realizedPnl = Number(input.realizedPnl);
  const result = input.result;
  const closedAtInput = typeof input.closedAt === "string" ? input.closedAt : "";
  const closedAt = closedAtInput ? new Date(closedAtInput) : new Date();

  if (!Number.isFinite(signalCreatedAt) || signalCreatedAt <= 0 ||
      !Number.isFinite(realizedPnl) ||
      !["WIN", "LOSS", "BREAKEVEN"].includes(String(result)) ||
      !Number.isFinite(closedAt.getTime())) {
    return json({ error: "REQUIRED: signalCreatedAt, result (WIN|LOSS|BREAKEVEN), realizedPnl, optional ISO closedAt" }, 400);
  }
  if ((result === "WIN" && realizedPnl <= 0) ||
      (result === "LOSS" && realizedPnl >= 0) ||
      (result === "BREAKEVEN" && realizedPnl !== 0)) {
    return json({ error: "RESULT MUST MATCH THE SIGN OF NET REALIZED PNL" }, 400);
  }

  const signals = await env.SIGNAL_KV.get<Signal[]>("elite:signals:history", "json") || [];
  const signal = signals.find(item => item.createdAt === signalCreatedAt);
  if (!signal) return json({ error: "SIGNAL NOT FOUND IN STORED XAUUSD HISTORY" }, 404);

  const id = `${signal.createdAt}-${signal.direction}-${signal.entry.toFixed(2)}`;
  const outcome: TradeOutcome = {
    id,
    signalCreatedAt: signal.createdAt,
    direction: signal.direction,
    entry: signal.entry,
    result: result as TradeOutcome["result"],
    realizedPnl: Number(realizedPnl.toFixed(2)),
    closedAt: closedAt.toISOString(),
    recordedAt: new Date().toISOString()
  };
  const indexKey = "elite:trade-outcomes:index";
  const existing = await env.SIGNAL_KV.get<string[]>(indexKey, "json") || [];
  const ids = [id, ...existing.filter(value => value !== id)].slice(0, 500);
  await env.SIGNAL_KV.put(`elite:trade-outcome:${id}`, JSON.stringify(outcome));
  await env.SIGNAL_KV.put(indexKey, JSON.stringify(ids));
  return json({ status: "RECORDED", outcome }, 201);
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
      timeframe: "M1",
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
      timeframe: "M1",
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
      timeframe: "M1",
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
      timeframe: "M1",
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

function deriveM1Bias(candles: Candle[]): "BUY" | "SELL" | null {
  const now = Math.floor(Date.now() / 1000);
  const closed = candles
    .filter(c =>
      c.isOpen !== true &&
      Number.isFinite(c.timestamp) &&
      c.timestamp + 60 <= now &&
      Number.isFinite(c.close) && c.close > 0 &&
      Number.isFinite(c.open) && c.open > 0
    )
    .sort((a, b) => a.timestamp - b.timestamp);

  if (closed.length < 21) return null;

  const recent = closed.slice(-21);
  const fast = recent.slice(-9);
  const fastMean = fast.reduce((sum, c) => sum + c.close, 0) / fast.length;
  const slowMean = recent.reduce((sum, c) => sum + c.close, 0) / recent.length;
  const relativeGap = (fastMean - slowMean) / slowMean;

  const latest = recent[recent.length - 1];
  const prior = recent[recent.length - 5];
  const momentum = (latest.close - prior.close) / prior.close;

  // Combine short-term trend, five-minute momentum and recent candle pressure.
  // This always selects the stronger side when valid closed M1 data exists;
  // it is a directional bias, never a standalone trade-entry confirmation.
  let buyScore = 0;
  let sellScore = 0;

  if (relativeGap > 0.00003) buyScore += 3;
  else if (relativeGap < -0.00003) sellScore += 3;

  if (momentum > 0.00005) buyScore += 3;
  else if (momentum < -0.00005) sellScore += 3;

  const pressure = recent.slice(-5).reduce((score, candle, index) => {
    const weight = index + 1;
    if (candle.close > candle.open) return score + weight;
    if (candle.close < candle.open) return score - weight;
    return score;
  }, 0);

  if (pressure > 0) buyScore += 2;
  else if (pressure < 0) sellScore += 2;

  if (latest.close > latest.open) buyScore += 1;
  else if (latest.close < latest.open) sellScore += 1;

  if (buyScore !== sellScore) {
    return buyScore > sellScore ? "BUY" : "SELL";
  }

  // Deterministic tie-break: use the net move across the 21 closed candles.
  const netMove = latest.close - recent[0].close;
  if (netMove !== 0) return netMove > 0 ? "BUY" : "SELL";

  // If the latest candle is flat, use the most recent non-flat candle
  // in the lookback. Completely flat data has no defensible direction.
  for (let i = recent.length - 1; i >= 0; i--) {
    const candle = recent[i];
    if (candle.close !== candle.open) {
      return candle.close > candle.open ? "BUY" : "SELL";
    }
  }
  return null;
}

async function runEngine(env: Env): Promise<unknown> {
  try {
    const news = await getEconomicNewsStatus(
      env.TRADING_ECONOMICS_API_KEY,
      env.SIGNAL_KV
    );

    const newsBlockedReason =
      news.configured && news.status !== "ACTIVE"
        ? "ECONOMIC CALENDAR UNAVAILABLE - ENTRY BLOCKED"
        : news.blocked
          ? news.reason
          : null;

    // M1 direction is calculated independently from quote/H1 availability.
    // Missing quote data must not suppress a directional read, but it must
    // never produce an actionable entry, SL or TP.
    const [h1Result, m1Result, quoteResult] = await Promise.allSettled([
      fetchCandles(env, "1h"),
      fetchCandles(env, "1m"),
      fetchQuote(env)
    ]);

    if (m1Result.status !== "fulfilled") {
      throw new Error("M1 DATA UNAVAILABLE: " + String(m1Result.reason));
    }

    const m1 = m1Result.value;
    const direction = deriveM1Bias(m1);
    if (!direction) {
      return {
        status: "DIRECTION_UNAVAILABLE",
        reason: "M1 nuk jep drejtim të qartë nga qirinjtë e mbyllur.",
        direction: null,
        directionType: "UNCONFIRMED",
        signal: null
      };
    }

    const quote = quoteResult.status === "fulfilled" ? quoteResult.value : null;
    const h1 = h1Result.status === "fulfilled" ? h1Result.value : null;
    const blockers = [
      newsBlockedReason,
      !h1 ? "H1 DATA UNAVAILABLE" : null,
      !quote ? "LIVE QUOTE UNAVAILABLE" : null
    ].filter((reason): reason is string => Boolean(reason));

    if (newsBlockedReason || !h1 || !quote) {
      return {
        status: "DIRECTION_ONLY",
        reason: blockers.join(" • "),
        direction,
        directionType: "M1_DIRECTIONAL_BIAS",
        bid: quote?.bid ?? null,
        ask: quote?.ask ?? null,
        spread: quote?.spread ?? null,
        newsFilter: news.configured,
        newsStatus: news.status,
        newsEvents: news.events,
        signal: null
      };
    }

    const result = generateSignal({
      h1,
      m1,
      spread: quote.spread,
      bid: quote.bid,
      ask: quote.ask
    });

    await processEngineResult(env, result, quote.spread);

    return {
      status: result.signal ? "SIGNAL" : "DIRECTION_ONLY",
      reason: result.reason,
      direction: result.signal?.direction ?? direction,
      directionType: result.signal ? "CONFIRMED_SIGNAL" : "M1_DIRECTIONAL_BIAS",
      bid: quote.bid,
      ask: quote.ask,
      spread: quote.spread,
      newsFilter: news.configured,
      newsStatus: news.status,
      newsEvents: news.events,
      signal: result.signal || null
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error
        ? error.message
        : "UNKNOWN ENGINE ERROR";
    const quoteUnavailable =
      /LIVE QUOTE UNAVAILABLE|QUOTE AGE|QUOTE TIMESTAMP MISSING/i.test(errorMessage);
    const record: AnalysisRecord = {
      id: `${Date.now()}-${crypto.randomUUID()}`,
      timestamp: new Date().toISOString(),
      symbol: CONFIG.SYMBOL,
      status: quoteUnavailable ? "WAIT" : "ERROR",
      timeframe: "M1",
      reason: errorMessage
    };

    // Persistence is best-effort: a KV quota error must not turn a clear
    // WAIT/ERROR response into another HTTP 500 for the dashboard.
    try {
      await saveAnalysis(env, record);
      await saveLatestResult(env, {
        status: record.status,
        reason: record.reason,
        timestamp: record.timestamp,
        signal: null
      });
    } catch (persistenceError) {
      console.error("Analysis persistence failed:", persistenceError);
    }

    console.error("Engine result:", error);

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

  if (path === "/api/access/verify" && request.method === "POST") {
    if (!env.ELITEPIPS_ACCESS_CODE) {
      return json({ error: "ACCESS CODE NOT CONFIGURED" }, 503);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "INVALID JSON BODY" }, 400);
    }
    const code =
      body && typeof body === "object" && "code" in body
        ? String((body as { code?: unknown }).code ?? "")
        : "";
    const configuredCode = env.ELITEPIPS_ACCESS_CODE.trim();
    const authorized = code.length > 0 && code === configuredCode;
    if (!authorized) return json({ authorized: false });
    const sessionToken = await createAccessSessionToken(env);
    return json({
      authorized: true,
      sessionToken,
      expiresIn: ACCESS_SESSION_TTL_SECONDS
    });
  }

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
      timeframes: ["H1", "M1"],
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

  if (path === "/api/trade-outcome" && request.method === "POST") {
    const authorization = request.headers.get("Authorization");
    if (!env.ADMIN_TOKEN || authorization !== `Bearer ${env.ADMIN_TOKEN}`) {
      return json({ error: "UNAUTHORIZED" }, 401);
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "INVALID JSON BODY" }, 400);
    }
    return recordTradeOutcome(env, body);
  }

  if (path === "/api/run" && request.method === "POST") {
    const authorization = request.headers.get("Authorization") || "";
    const sessionToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7).trim()
      : "";

    if (!sessionToken || !(await isValidAccessSessionToken(env, sessionToken))) {
      return json({ error: "SESSION_EXPIRED_OR_UNAUTHORIZED" }, 401);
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
