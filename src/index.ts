
import { evaluate, HTF, type C } from "./engine";

interface Env {
  DISCORD_WEBHOOK_URL: string;
  SIGNAL_KV: KVNamespace;
}

interface Quote {
  price: number;
  bid: number | null;
  ask: number | null;
  spread: number | null;
  timestamp: number;
}

const BOT_NAME = "PINJOLLI GOLD";
const EDITION = "QUANTUM ALGORITHMS PRO";
const SYMBOL = "XAUUSD";
const BASE_URL = "https://biquote.io/api/XAUUSD";
const SPREAD_LIMIT = 0.75;
const MAX_QUOTE_AGE = 120;

const TIMEFRAMES: Record<string, string> = {
  M1: "1m",
  M5: "5m",
  M15: "15m",
  M30: "30m",
  H1: "1h",
  H4: "4h",
  D1: "1d"
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });

async function fetchJSON(url: string): Promise<any> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    throw new Error(`Provider HTTP ${response.status}: ${url}`);
  }

  return response.json();
}

function findArray(data: any, depth = 0): any[] | null {
  if (depth > 6 || data == null) return null;
  if (Array.isArray(data)) return data;

  if (typeof data === "object") {
    for (const key of [
      "bars",
      "candles",
      "ohlc",
      "data",
      "results",
      "prices",
      "history"
    ]) {
      if (data[key] !== undefined) {
        const result = findArray(data[key], depth + 1);
        if (result) return result;
      }
    }
  }

  return null;
}

function numberValue(...values: any[]): number | null {
  for (const value of values) {
    if (value === null || value === undefined || value === "") {
      continue;
    }

    const n = Number(value);

    if (Number.isFinite(n)) return n;
  }

  return null;
}

function parseTimestamp(value: any): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value === "string" && !/^\d+(\.\d+)?$/.test(value)) {
    const parsed = Date.parse(value);

    if (Number.isFinite(parsed)) {
      return Math.floor(parsed / 1000);
    }
  }

  let timestamp = Number(value);

  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return null;
  }

  if (timestamp > 100000000000) {
    timestamp = Math.floor(timestamp / 1000);
  }

  return Math.floor(timestamp);
}

function normalizeCandles(data: any): C[] {
  const rows = findArray(data);

  if (!rows) {
    throw new Error("Biquote returned no candle array. Expected bars[].");
  }

  const output: C[] = [];

  for (const row of rows) {
    if (!row) continue;

    // Ignore the currently forming candle.
    if (
      row.isOpen === true ||
      row.isOpen === "true" ||
      row.is_open === true
    ) {
      continue;
    }

    let t: number | null = null;
    let o: number | null = null;
    let h: number | null = null;
    let l: number | null = null;
    let c: number | null = null;

    if (Array.isArray(row)) {
      t = parseTimestamp(row[0]);
      o = numberValue(row[1]);
      h = numberValue(row[2]);
      l = numberValue(row[3]);
      c = numberValue(row[4]);
    } else if (typeof row === "object") {
      t = parseTimestamp(
        row.openTime ??
        row.t ??
        row.time ??
        row.timestamp ??
        row.date ??
        row.ts
      );

      o = numberValue(row.open, row.o, row.Open);
      h = numberValue(row.high, row.h, row.High);
      l = numberValue(row.low, row.l, row.Low);
      c = numberValue(row.close, row.c, row.Close, row.price);
    }

    if (
      t === null ||
      o === null ||
      h === null ||
      l === null ||
      c === null
    ) {
      continue;
    }

    if (
      o <= 0 ||
      h <= 0 ||
      l <= 0 ||
      c <= 0 ||
      h < l ||
      h < Math.max(o, c) ||
      l > Math.min(o, c)
    ) {
      continue;
    }

    output.push({ t, o, h, l, c });
  }

  // Biquote returns newest candles first.
  output.sort((a, b) => a.t - b.t);

  // Remove duplicate timestamps.
  const unique = new Map<number, C>();

  for (const candle of output) {
    unique.set(candle.t, candle);
  }

  return Array.from(unique.values()).sort((a, b) => a.t - b.t);
}

function findNumber(
  data: any,
  keys: string[],
  depth = 0
): number | null {
  if (depth > 5 || data == null || typeof data !== "object") {
    return null;
  }

  for (const key of keys) {
    if (data[key] !== undefined) {
      const result = numberValue(data[key]);

      if (result !== null) return result;
    }
  }

  for (const key of ["data", "quote", "result", "ticker"]) {
    if (data[key] && typeof data[key] === "object") {
      const result = findNumber(data[key], keys, depth + 1);

      if (result !== null) return result;
    }
  }

  return null;
}

function findTimestamp(data: any, depth = 0): number | null {
  if (depth > 5 || data == null || typeof data !== "object") {
    return null;
  }

  for (const key of [
    "timestamp",
    "time",
    "ts",
    "updatedAt",
    "openTime"
  ]) {
    if (data[key] !== undefined) {
      const result = parseTimestamp(data[key]);

      if (result !== null) return result;
    }
  }

  for (const key of ["data", "quote", "result", "ticker"]) {
    if (data[key] && typeof data[key] === "object") {
      const result = findTimestamp(data[key], depth + 1);

      if (result !== null) return result;
    }
  }

  return null;
}

async function getQuote(): Promise<Quote> {
  const data = await fetchJSON(`${BASE_URL}?allowStale=false`);

  const bid = findNumber(data, ["bid", "Bid", "bestBid"]);
  const ask = findNumber(data, ["ask", "Ask", "bestAsk"]);

  const directPrice = findNumber(data, [
    "price",
    "last",
    "lastPrice",
    "close",
    "mid",
    "value"
  ]);

  const price =
    directPrice ??
    (bid !== null && ask !== null ? (bid + ask) / 2 : null);

  if (price === null || price <= 0) {
    throw new Error("Could not read XAUUSD price from Biquote.");
  }

  const timestamp =
    findTimestamp(data) ?? Math.floor(Date.now() / 1000);

  const spread =
    bid !== null && ask !== null
      ? Math.abs(ask - bid)
      : null;

  return { price, bid, ask, spread, timestamp };
}

async function getCandles(timeframe: string): Promise<C[]> {
  const interval = TIMEFRAMES[timeframe];

  if (!interval) {
    throw new Error(`Unsupported timeframe: ${timeframe}`);
  }

  const data = await fetchJSON(
    `${BASE_URL}/ohlc?interval=${interval}&limit=500`
  );

  const candles = normalizeCandles(data);

  if (candles.length < 60) {
    throw new Error(
      `${timeframe}: insufficient CLOSED candles (${candles.length}).`
    );
  }

  return candles;
}

async function getEvaluation(timeframe: string) {
  const higherTimeframe = HTF[timeframe] || "H1";

  const [candles, higherCandles, quote] = await Promise.all([
    getCandles(timeframe),
    getCandles(higherTimeframe),
    getQuote()
  ]);

  const result = evaluate(candles, higherCandles, timeframe);

  const now = Math.floor(Date.now() / 1000);
  const quoteAgeSeconds = Math.max(0, now - quote.timestamp);

  const spreadAllowed =
    quote.spread === null ||
    quote.spread <= SPREAD_LIMIT;

  const entryAllowed =
    result.signal !== "WAIT" &&
    spreadAllowed &&
    quoteAgeSeconds <= MAX_QUOTE_AGE;

  return {
    ...result,
    pair: "XAU/USD",
    symbol: SYMBOL,
    timeframe,
    confirmationTimeframe: higherTimeframe,
    currentPrice: quote.price,
    spread: quote.spread,
    spreadLimit: SPREAD_LIMIT,
    spreadAllowed,
    entryDeviation:
      result.entry === null
        ? null
        : Math.abs(quote.price - result.entry),
    entryAllowed,
    executionAllowed: entryAllowed,
    quoteTimestamp: quote.timestamp,
    quoteAgeSeconds,
    signalCandleTime: candles[candles.length - 1].t,
    closedCandleCount: candles.length,
    higherCandleCount: higherCandles.length,
    provider: "Biquote",
    fetchedAt: now
  };
}

async function sendDiscord(
  env: Env,
  content: string
): Promise<void> {
  if (!env.DISCORD_WEBHOOK_URL) {
    throw new Error("DISCORD_WEBHOOK_URL is missing.");
  }

  const response = await fetch(env.DISCORD_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: "PINJOLLI GOLD | QUANTUM",
      content
    })
  });

  if (!response.ok) {
    throw new Error(`Discord webhook error: ${response.status}`);
  }
}

async function sendOnce(
  env: Env,
  key: string,
  content: string,
  cooldownSeconds: number
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const previous = await env.SIGNAL_KV.get(key);

  if (previous) {
    const saved = Number(previous);

    if (
      Number.isFinite(saved) &&
      now - saved < cooldownSeconds
    ) {
      return false;
    }
  }

  await sendDiscord(env, content);

  await env.SIGNAL_KV.put(key, String(now), {
    expirationTtl: Math.max(cooldownSeconds * 3, 3600)
  });

  return true;
}

function formatPrice(value: number | null): string {
  return value === null ? "N/A" : value.toFixed(3);
}

function signalMessage(
  title: string,
  result: any,
  confirmed: boolean
): string {
  const direction =
    result.signal === "BUY"
      ? "BUY"
      : result.signal === "SELL"
        ? "SELL"
        : String(result.setup || "").includes("BUY")
          ? "BUY"
          : "SELL";

  const emoji = direction === "BUY" ? "🟢" : "🔴";

  const lines = [
    `**${emoji} ${BOT_NAME} — ${title}**`,
    `**System:** ${EDITION}`,
    `**Pair:** XAUUSD`,
    `**Direction:** ${direction}`,
    `**Timeframe:** ${result.timeframe}`,
    `**Price:** ${formatPrice(result.currentPrice)}`,
    `**Quality score:** ${result.qualityScore}/100`,
    `**BUY score:** ${result.buyScore}`,
    `**SELL score:** ${result.sellScore}`,
    `**RSI:** ${result.rsi}`,
    `**ADX:** ${result.adx}`,
    `**HTF:** ${result.htfTrend}`,
    `**Market structure:** ${result.marketStructure}`,
    `**Reason:** ${result.reason}`
  ];

  if (confirmed) {
    lines.push(
      "",
      `**ENTRY:** ${formatPrice(result.entry)}`,
      `**STOP LOSS:** ${formatPrice(result.sl)}`,
      `**TP1:** ${formatPrice(result.tp1)}`,
      `**TP2:** ${formatPrice(result.tp2)}`,
      `**TP3:** ${formatPrice(result.tp3)}`,
      `**Risk reference:** ${result.riskPercent}%`
    );
  } else {
    lines.push(
      "",
      "⚠️ Early setup only — wait for M15 confirmation.",
      "No confirmed entry."
    );
  }

  lines.push(
    "",
    "⚠️ Manual signal only. Verify spread and risk in MT5."
  );

  return lines.join("\n");
}

async function runQuantumCycle(env: Env): Promise<any> {
  const errors: string[] = [];
  const sent: string[] = [];

  const [m1, m15] = await Promise.allSettled([
    getEvaluation("M1"),
    getEvaluation("M15")
  ]);

  let m1Result: any = null;
  let m15Result: any = null;

  if (m1.status === "fulfilled") {
    m1Result = m1.value;
  } else {
    errors.push(`M1: ${String(m1.reason)}`);
  }

  if (m15.status === "fulfilled") {
    m15Result = m15.value;
  } else {
    errors.push(`M15: ${String(m15.reason)}`);
  }

  // M1 early warning is not a confirmed entry.
  if (
    m1Result &&
    m1Result.earlyWarning &&
    (
      m1Result.setup === "POTENTIAL BUY" ||
      m1Result.setup === "POTENTIAL SELL"
    )
  ) {
    const direction =
      m1Result.setup.includes("BUY") ? "BUY" : "SELL";

    const key = `early:${direction}:${m1Result.timeframe}`;

    try {
      const didSend = await sendOnce(
        env,
        key,
        signalMessage("EARLY WARNING", m1Result, false),
        300
      );

      if (didSend) sent.push(`EARLY ${direction}`);
    } catch (error) {
      errors.push(`Discord early warning: ${String(error)}`);
    }
  }

  // Only confirmed M15 signals can be sent as trade signals.
  if (
    m15Result &&
    (
      m15Result.signal === "BUY" ||
      m15Result.signal === "SELL"
    ) &&
    m15Result.entryAllowed
  ) {
    const direction = m15Result.signal;
    const candleTime = m15Result.signalCandleTime;
    const key = `confirmed:${direction}:M15:${candleTime}`;

    try {
      const didSend = await sendOnce(
        env,
        key,
        signalMessage("CONFIRMED SIGNAL", m15Result, true),
        900
      );

      if (didSend) sent.push(`CONFIRMED ${direction}`);
    } catch (error) {
      errors.push(`Discord confirmed signal: ${String(error)}`);
    }
  }

  const result = {
    status: errors.length ? "PARTIAL" : "OK",
    bot: BOT_NAME,
    edition: EDITION,
    symbol: SYMBOL,
    sent,
    errors,
    M1: m1Result,
    M15: m15Result,
    time: new Date().toISOString()
  };

  await env.SIGNAL_KV.put(
    "last-cycle",
    JSON.stringify(result),
    { expirationTtl: 60 * 60 * 24 * 7 }
  );

  return result;
}

async function getHistory(env: Env): Promise<any> {
  const value = await env.SIGNAL_KV.get("last-cycle");

  if (!value) {
    return {
      history: [],
      message: "No cycle stored yet."
    };
  }

  try {
    return { latest: JSON.parse(value) };
  } catch {
    return { latest: value };
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/" || path === "/api/health") {
        return json({
          status: "online",
          bot: BOT_NAME,
          edition: EDITION,
          symbol: SYMBOL,
          provider: "Biquote",
          discord: Boolean(env.DISCORD_WEBHOOK_URL),
          kv: Boolean(env.SIGNAL_KV),
          engine: "Quantum-Inspired Quantitative Engine",
          timeframes: ["M1", "M15", "H1"],
          mode: "MANUAL SIGNALS ONLY",
          time: new Date().toISOString()
        });
      }

      if (path === "/api/quote") {
        const quote = await getQuote();

        return json({
          symbol: SYMBOL,
          pair: "XAU/USD",
          ...quote,
          spreadAllowed:
            quote.spread === null ||
            quote.spread <= SPREAD_LIMIT
        });
      }

      if (path === "/api/candles") {
        const timeframe = (
          url.searchParams.get("tf") || "M15"
        ).toUpperCase();

        const candles = await getCandles(timeframe);

        return json({
          symbol: SYMBOL,
          timeframe,
          count: candles.length,
          firstCandle: candles[0],
          lastCandle: candles[candles.length - 1],
          candles
        });
      }

      if (path === "/api/signal") {
        const timeframe = (
          url.searchParams.get("tf") || "M15"
        ).toUpperCase();

        if (!TIMEFRAMES[timeframe]) {
          return json({
            error: "Unsupported timeframe.",
            supported: Object.keys(TIMEFRAMES)
          }, 400);
        }

        return json(await getEvaluation(timeframe));
      }

      if (path === "/api/history") {
        return json(await getHistory(env));
      }

      if (path === "/api/run") {
        const result = await runQuantumCycle(env);
        return json(result);
      }

      return json({
        error: "Not found",
        routes: [
          "/api/health",
          "/api/quote",
          "/api/candles?tf=M1",
          "/api/candles?tf=M15",
          "/api/signal?tf=M1",
          "/api/signal?tf=M15",
          "/api/history",
          "/api/run"
        ]
      }, 404);

    } catch (error) {
      return json({
        status: "error",
        bot: BOT_NAME,
        message:
          error instanceof Error
            ? error.message
            : String(error),
        time: new Date().toISOString()
      }, 500);
    }
  },

  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    await runQuantumCycle(env);
  }
};
