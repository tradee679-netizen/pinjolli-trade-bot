
import { C, evaluate, HTF } from "./engine";

interface Env {
  ASSETS: Fetcher;
  DISCORD_WEBHOOK_URL: string;
  SIGNAL_KV: {
    get(key: string): Promise<string | null>;
    put(
      key: string,
      value: string,
      options?: { expirationTtl?: number }
    ): Promise<void>;
  };
}

interface Quote {
  mid: number;
  bid: number | null;
  ask: number | null;
  spread: number;
  timestamp: number;
  ageSeconds: number;
}

interface TradeSignal {
  signal: "BUY" | "SELL" | "WAIT";
  setup: string;
  reason: string;
  warning: string;
  qualityScore: number;
  analysis: string;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  riskPercent: number;
  trend: string;
  rsi: number;
  atr: number;
  adx: number;
  buyScore: number;
  sellScore: number;
  marketStructure: string;
  htfTrend: string;
  overextended: boolean;
  earlyWarning: boolean;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  takeProfit3: number | null;
  pair: string;
  symbol: string;
  timeframe: string;
  confirmationTimeframe: string;
  currentPrice: number;
  spread: number;
  spreadLimit: number;
  spreadAllowed: boolean;
  entryDeviation: number | null;
  entryAllowed: boolean;
  executionAllowed: boolean;
  quoteTimestamp: number;
  quoteAgeSeconds: number;
  signalCandleTime: number;
  provider: string;
  fetchedAt: number;
}

const BOT_NAME = "PINJOLLI GOLD";
const EDITION = "QUANTUM-INSPIRED PRO";
const SYMBOL = "XAUUSD";

const HISTORY_KEY = "signal_history";
const SIGNAL_KEY = "last_discord_signal";
const MAX_HISTORY = 50;
const SIGNAL_MIN_SCORE = 70;
const MAX_SPREAD = 0.75;
const MAX_ENTRY_DEVIATION_ATR = 0.50;
const TTL = 60 * 60 * 24 * 30;

const INTERVALS: Record<string, string> = {
  M1: "1m",
  M15: "15m",
  M30: "30m",
  H1: "1h",
  H4: "4h",
  D1: "1d"
};

let discordBusy = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*"
    }
  });
}

function timestamp(): number {
  return Math.floor(Date.now() / 1000);
}

function roundNumber(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function price(value: unknown): number | null {
  const n = numberOrNull(value);
  return n !== null && n > 0 ? n : null;
}

async function biquote(endpoint: string): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(
      `https://biquote.io/api/${endpoint}`,
      {
        headers: { accept: "application/json" },
        signal: controller.signal
      }
    );

    if (!response.ok) {
      throw new Error(`Biquote HTTP ${response.status}`);
    }

    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function findNumber(
  object: any,
  keys: string[]
): number | null {
  if (!object || typeof object !== "object") return null;

  for (const key of keys) {
    const value = price(object[key]);
    if (value !== null) return value;
  }

  for (const key of ["data", "quote", "result", "ticker"]) {
    if (object[key] && typeof object[key] === "object") {
      const found = findNumber(object[key], keys);
      if (found !== null) return found;
    }
  }

  return null;
}

function findTimestamp(object: any): number {
  const raw =
    object?.timestamp ??
    object?.time ??
    object?.updatedAt ??
    object?.quoteTimestamp ??
    object?.data?.timestamp ??
    object?.data?.time;

  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return Math.floor(parsed / 1000);
    }
  }

  const numeric = numberOrNull(raw);
  if (numeric !== null) {
    return Math.floor(numeric > 1e12 ? numeric / 1000 : numeric);
  }

  return timestamp();
}

async function getQuote(): Promise<Quote> {
  const data = await biquote("XAUUSD");

  const bid = findNumber(data, ["bid", "buy", "bidPrice"]);
  const ask = findNumber(data, ["ask", "sell", "askPrice"]);
  const directPrice = findNumber(
    data,
    ["mid", "price", "last", "close", "rate", "value"]
  );

  const mid =
    bid !== null && ask !== null
      ? (bid + ask) / 2
      : directPrice;

  if (mid === null) {
    throw new Error("Biquote did not return a valid market price.");
  }

  const spread =
    bid !== null && ask !== null
      ? Math.abs(ask - bid)
      : numberOrNull(data?.spread) ?? 0;

  const quoteTime = findTimestamp(data);
  const ageSeconds = Math.max(0, timestamp() - quoteTime);

  if (ageSeconds > 90) {
    throw new Error(`Stale quote: ${ageSeconds} seconds old.`);
  }

  return {
    mid,
    bid,
    ask,
    spread,
    timestamp: quoteTime,
    ageSeconds
  };
}

async function getCandles(
  tf: string,
  includeOpen = false
): Promise<C[]> {
  const interval = INTERVALS[tf];

  if (!interval) {
    throw new Error(`Unsupported timeframe: ${tf}`);
  }

  const data = await biquote(
    `XAUUSD/ohlc?interval=${interval}&limit=500`
  );

  if (!Array.isArray(data?.bars)) {
    throw new Error(`No OHLC bars returned for ${tf}.`);
  }

  const candles: C[] = data.bars
    .filter((bar: any) => includeOpen || bar.isOpen !== true)
    .map((bar: any): C | null => {
      const time = Date.parse(bar.openTime);

      const o = price(bar.open);
      const h = price(bar.high);
      const l = price(bar.low);
      const c = price(bar.close);

      if (
        !Number.isFinite(time) ||
        o === null ||
        h === null ||
        l === null ||
        c === null ||
        h < l
      ) {
        return null;
      }

      return {
        t: time,
        o,
        h,
        l,
        c
      };
    })
    .filter((c: C | null): c is C => c !== null)
    .sort((a: C, b: C) => a.t - b.t);

  const unique = candles.filter(
    (candle, index, array) =>
      index === 0 || candle.t !== array[index - 1].t
  );

  if (unique.length < 60) {
    throw new Error(
      `Not enough closed ${tf} candles: ${unique.length}.`
    );
  }

  return unique;
}

function emptyTrade(
  reason: string,
  quote: Quote,
  tf: string
): TradeSignal {
  return {
    signal: "WAIT",
    setup: "NONE",
    reason,
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: 0,
    analysis: reason,
    entry: null,
    sl: null,
    tp1: null,
    tp2: null,
    tp3: null,
    riskPercent: 0.5,
    trend: "UNKNOWN",
    rsi: 50,
    atr: 0,
    adx: 0,
    buyScore: 0,
    sellScore: 0,
    marketStructure: "UNKNOWN",
    htfTrend: "UNKNOWN",
    overextended: false,
    earlyWarning: false,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    takeProfit3: null,
    pair: "XAU/USD",
    symbol: SYMBOL,
    timeframe: tf,
    confirmationTimeframe: HTF[tf] ?? "H1",
    currentPrice: quote.mid,
    spread: quote.spread,
    spreadLimit: MAX_SPREAD,
    spreadAllowed: quote.spread <= MAX_SPREAD,
    entryDeviation: null,
    entryAllowed: false,
    executionAllowed: false,
    quoteTimestamp: quote.timestamp,
    quoteAgeSeconds: quote.ageSeconds,
    signalCandleTime: 0,
    provider: "Biquote",
    fetchedAt: timestamp()
  };
}

async function buildSignal(tf: string): Promise<TradeSignal> {
  const higherTf = HTF[tf];

  if (!higherTf) {
    throw new Error(`No higher timeframe configured for ${tf}.`);
  }

  const [candles, higherCandles, quote] = await Promise.all([
    getCandles(tf),
    getCandles(higherTf),
    getQuote()
  ]);

  const raw = evaluate(candles, higherCandles, tf);
  const spreadAllowed = quote.spread <= MAX_SPREAD;

  const entryDeviation =
    raw.entry !== null
      ? Math.abs(quote.mid - raw.entry)
      : null;

  const deviationAllowed =
    entryDeviation !== null &&
    raw.atr > 0 &&
    entryDeviation <= raw.atr * MAX_ENTRY_DEVIATION_ATR;

  const validDirection =
    raw.signal === "BUY" || raw.signal === "SELL";

  const executionAllowed =
    validDirection &&
    raw.qualityScore >= SIGNAL_MIN_SCORE &&
    spreadAllowed &&
    deviationAllowed;

  let signal: "BUY" | "SELL" | "WAIT" =
    executionAllowed ? raw.signal : "WAIT";

  let reason = raw.reason;

  if (validDirection && !spreadAllowed) {
    reason = "Spread exceeds the permitted limit.";
  } else if (validDirection && !deviationAllowed) {
    reason = "Entry price moved too far from the setup.";
  } else if (validDirection && raw.qualityScore < SIGNAL_MIN_SCORE) {
    reason = "Signal quality is below the required threshold.";
  }

  const entry = signal === "WAIT" ? null : raw.entry;
  const sl = signal === "WAIT" ? null : raw.sl;
  const tp1 = signal === "WAIT" ? null : raw.tp1;
  const tp2 = signal === "WAIT" ? null : raw.tp2;
  const tp3 = signal === "WAIT" ? null : raw.tp3;

  return {
    ...raw,
    signal,
    reason,
    warning:
      signal === "WAIT"
        ? "No confirmed trade. Protect capital and wait."
        : "Manage risk. Trade outcome is not guaranteed.",
    entry,
    sl,
    tp1,
    tp2,
    tp3,
    stopLoss: sl,
    takeProfit1: tp1,
    takeProfit2: tp2,
    takeProfit3: tp3,
    pair: "XAU/USD",
    symbol: SYMBOL,
    timeframe: tf,
    confirmationTimeframe: higherTf,
    currentPrice: quote.mid,
    spread: quote.spread,
    spreadLimit: MAX_SPREAD,
    spreadAllowed,
    entryDeviation,
    entryAllowed: executionAllowed,
    executionAllowed,
    quoteTimestamp: quote.timestamp,
    quoteAgeSeconds: quote.ageSeconds,
    signalCandleTime: Math.floor(
      candles[candles.length - 1].t / 1000
    ),
    provider: "Biquote",
    fetchedAt: timestamp()
  };
}

async function buildEarlyAnalysis(): Promise<any> {
  const [m1, m15, quote] = await Promise.all([
    getCandles("M1"),
    getCandles("M15"),
    getQuote()
  ]);

  const result = evaluate(m1, m15, "M1");

  return {
    ...result,
    timeframe: "M1",
    currentPrice: quote.mid,
    quoteTimestamp: quote.timestamp,
    quoteAgeSeconds: quote.ageSeconds,
    signalCandleTime: Math.floor(
      m1[m1.length - 1].t / 1000
    )
  };
}

async function getHistory(env: Env): Promise<any[]> {
  try {
    const value = await env.SIGNAL_KV.get(HISTORY_KEY);
    return value ? JSON.parse(value) : [];
  } catch {
    return [];
  }
}

async function saveHistory(
  env: Env,
  signal: TradeSignal
): Promise<void> {
  const history = await getHistory(env);

  history.unshift({
    ...signal,
    recordedAt: timestamp()
  });

  await env.SIGNAL_KV.put(
    HISTORY_KEY,
    JSON.stringify(history.slice(0, MAX_HISTORY)),
    { expirationTtl: TTL }
  );
}

async function discordPost(
  env: Env,
  content: string
): Promise<void> {
  if (!env.DISCORD_WEBHOOK_URL) {
    throw new Error("Discord webhook is not configured.");
  }

  const response = await fetch(env.DISCORD_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      username: BOT_NAME,
      content,
      allowed_mentions: { parse: [] }
    })
  });

  if (!response.ok) {
    throw new Error(`Discord HTTP ${response.status}`);
  }
}

async function sendEarlyWarning(
  env: Env,
  early: any
): Promise<void> {
  const potential =
    early.setup === "POTENTIAL BUY" ||
    early.setup === "POTENTIAL SELL";

  if (!potential) return;

  const key =
    `early_${early.timeframe}_${early.setup}_` +
    early.signalCandleTime;

  if (await env.SIGNAL_KV.get(key)) return;

  const message = [
    `⚠️ **${BOT_NAME} – EARLY WARNING**`,
    `**${early.setup}**`,
    `Symbol: ${SYMBOL}`,
    `Timeframe: M1`,
    `Price: ${early.currentPrice}`,
    `BUY score: ${early.buyScore}`,
    `SELL score: ${early.sellScore}`,
    `Reason: ${early.reason}`,
    "",
    "This is an early warning, NOT an entry signal.",
    "Waiting for M15 confirmation."
  ].join("\n");

  await discordPost(env, message);

  await env.SIGNAL_KV.put(key, "sent", {
    expirationTtl: TTL
  });
}

function validTrade(signal: TradeSignal): boolean {
  if (
    signal.signal !== "BUY" &&
    signal.signal !== "SELL"
  ) {
    return false;
  }

  if (
    signal.qualityScore < SIGNAL_MIN_SCORE ||
    !signal.executionAllowed ||
    signal.entry === null ||
    signal.stopLoss === null ||
    signal.takeProfit1 === null ||
    signal.takeProfit2 === null ||
    signal.takeProfit3 === null
  ) {
    return false;
  }

  const entry = signal.entry;
  const sl = signal.stopLoss;
  const tp1 = signal.takeProfit1;
  const tp2 = signal.takeProfit2;
  const tp3 = signal.takeProfit3;

  if (signal.signal === "BUY") {
    return sl < entry && tp1 > entry && tp2 > tp1 && tp3 > tp2;
  }

  return sl > entry && tp1 < entry && tp2 < tp1 && tp3 < tp2;
}

async function sendConfirmedSignal(
  env: Env,
  signal: TradeSignal
): Promise<void> {
  if (!validTrade(signal)) return;

  const key =
    `confirmed_${signal.timeframe}_` +
    signal.signalCandleTime;

  if (await env.SIGNAL_KV.get(key)) return;

  const message = [
    `🚨 **${BOT_NAME} – ${EDITION}**`,
    "",
    `**${signal.signal} ${SYMBOL}**`,
    `Timeframe: ${signal.timeframe}`,
    `HTF confirmation: ${signal.confirmationTimeframe}`,
    `Quality score: ${signal.qualityScore}/100`,
    "",
    `Entry: ${signal.entry}`,
    `Stop Loss: ${signal.stopLoss}`,
    `TP1: ${signal.takeProfit1}`,
    `TP2: ${signal.takeProfit2}`,
    `TP3: ${signal.takeProfit3}`,
    "",
    `RSI: ${signal.rsi}`,
    `ADX: ${signal.adx}`,
    `ATR: ${signal.atr}`,
    `Spread: ${signal.spread}`,
    `Trend: ${signal.trend}`,
    "",
    "Risk management is essential. No guaranteed profit."
  ].join("\n");

  await discordPost(env, message);

  await env.SIGNAL_KV.put(key, "sent", {
    expirationTtl: TTL
  });

  await env.SIGNAL_KV.put(
    SIGNAL_KEY,
    JSON.stringify(signal),
    { expirationTtl: TTL }
  );

  await saveHistory(env, signal);
}

async function scheduledAnalysis(env: Env): Promise<void> {
  if (discordBusy) return;
  discordBusy = true;

  try {
    const early = await buildEarlyAnalysis();
    await sendEarlyWarning(env, early);

    const confirmed = await buildSignal("M15");
    await sendConfirmedSignal(env, confirmed);
  } finally {
    discordBusy = false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "Content-Type"
          }
        });
      }

      if (path === "/api/health") {
        let kv = false;

        try {
          await env.SIGNAL_KV.put("health_check", "ok", {
            expirationTtl: 60
          });
          kv = (await env.SIGNAL_KV.get("health_check")) === "ok";
        } catch {
          kv = false;
        }

        return json({
          status: "online",
          bot: BOT_NAME,
          edition: EDITION,
          symbol: SYMBOL,
          discord: Boolean(env.DISCORD_WEBHOOK_URL),
          kv,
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
          ...quote,
          provider: "Biquote"
        });
      }

      if (path === "/api/candles") {
        const tf = (url.searchParams.get("tf") || "M15").toUpperCase();
        const candles = await getCandles(tf);

        return json({
          symbol: SYMBOL,
          timeframe: tf,
          count: candles.length,
          candles,
          provider: "Biquote"
        });
      }

      if (path === "/api/signal") {
        const tf = (url.searchParams.get("tf") || "M15").toUpperCase();

        if (!INTERVALS[tf]) {
          return json({ error: "Unsupported timeframe." }, 400);
        }

        const signal = await buildSignal(tf);
        return json(signal);
      }

      if (path === "/api/early") {
        const early = await buildEarlyAnalysis();
        return json(early);
      }

      if (path === "/api/history") {
        return json({
          symbol: SYMBOL,
          history: await getHistory(env)
        });
      }

      if (path === "/" || path === "/index.html") {
        return env.ASSETS.fetch(request);
      }

      return json({
        error: "Not found",
        endpoints: [
          "/api/health",
          "/api/quote",
          "/api/candles?tf=M1",
          "/api/signal?tf=M15",
          "/api/early",
          "/api/history"
        ]
      }, 404);
    } catch (error) {
      return json({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unknown worker error",
        time: new Date().toISOString()
      }, 500);
    }
  },

  async scheduled(
    _controller: unknown,
    env: Env,
    ctx: { waitUntil(promise: Promise<unknown>): void }
  ): Promise<void> {
    ctx.waitUntil(scheduledAnalysis(env));
  }
};
