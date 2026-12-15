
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

const BOT_NAME = "PINJOLLI GOLD";
const EDITION = "LIMITED EDITION PRO";
const SYMBOL = "XAUUSD";

const HISTORY_KEY = "signal_history";
const SIGNAL_KEY = "last_discord_signal";

const MAX_HISTORY = 50;
const SIGNAL_MIN_SCORE = 70;

// Execution protection
const MAX_SPREAD = 0.75;
const MAX_ENTRY_DEVIATION_ATR = 0.50;

// Deduplication
const SIGNAL_TTL = 2592000;
const EARLY_TTL = 2592000;

const INTERVALS: Record<string, string> = {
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
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

function timestamp(value: unknown): number {
  if (typeof value === "number") {
    return Math.floor(value > 1e12 ? value / 1000 : value);
  }

  const parsed = Date.parse(String(value));

  return Number.isFinite(parsed)
    ? Math.floor(parsed / 1000)
    : NaN;
}

function price(value: unknown): string {
  const n = Number(value);

  return Number.isFinite(n)
    ? n.toFixed(2)
    : "N/A";
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);

  return Number.isFinite(n) ? n : null;
}

async function biquote(endpoint: string): Promise<any> {
  const response = await fetch(
    `https://biquote.io/api/${endpoint}`,
    {
      headers: {
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    }
  );

  if (!response.ok) {
    throw new Error(`Biquote HTTP ${response.status}`);
  }

  const data = await response.json() as any;

  if (data.error) {
    throw new Error(
      data.message || data.error || "Gold data unavailable"
    );
  }

  return data;
}

async function getQuote() {
  const data = await biquote(
    `${SYMBOL}?allowStale=false`
  );

  const currentPrice = Number(data.mid);
  const spread = Number(data.spread);
  const quoteTimestamp = timestamp(data.timestamp);

  if (
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0 ||
    !Number.isFinite(spread) ||
    spread < 0 ||
    !Number.isFinite(quoteTimestamp)
  ) {
    throw new Error("Invalid XAUUSD quote");
  }

  const quoteAgeSeconds = Number(data.quoteAgeSeconds);

  if (
    data.stale === true ||
    (Number.isFinite(quoteAgeSeconds) &&
      quoteAgeSeconds > 120)
  ) {
    throw new Error("Gold quote is stale");
  }

  return {
    pair: "XAU/USD",
    symbol: SYMBOL,
    price: currentPrice,
    spread,
    timestamp: quoteTimestamp,
    stale: false,
    quoteAgeSeconds: Number.isFinite(quoteAgeSeconds)
      ? quoteAgeSeconds
      : null,
    provider: "Biquote"
  };
}

async function getCandles(tf: string): Promise<C[]> {
  const interval = INTERVALS[tf];

  if (!interval) {
    throw new Error("Invalid timeframe");
  }

  const data = await biquote(
    `${SYMBOL}/ohlc?interval=${interval}&limit=500`
  );

  if (!Array.isArray(data.bars)) {
    throw new Error("Gold candles unavailable");
  }

  const candles: C[] = data.bars
    .filter((item: any) => item.isOpen !== true)
    .map((item: any) => ({
      t: timestamp(item.openTime),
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
      Number.isFinite(c.c) &&
      c.h >= c.l &&
      c.h >= Math.max(c.o, c.c) &&
      c.l <= Math.min(c.o, c.c)
    )
    .sort((a: C, b: C) => a.t - b.t);

  const unique: C[] = [];

  for (const candle of candles) {
    if (
      unique.length === 0 ||
      candle.t > unique[unique.length - 1].t
    ) {
      unique.push(candle);
    }
  }

  if (unique.length < 60) {
    throw new Error("Insufficient Gold candles");
  }

  return unique;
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

  const raw: any = evaluate(
    candles,
    higherCandles,
    tf
  );

  const a = raw.analysis || {};
  const entry = numberOrNull(raw.entry);
  const atrValue = numberOrNull(a.atr);

  const spreadLimit =
    atrValue !== null && atrValue > 0
      ? Math.max(
          0.25,
          Math.min(MAX_SPREAD, atrValue * 0.20)
        )
      : MAX_SPREAD;

  const spreadAllowed =
    quote.spread <= spreadLimit;

  const entryDeviation =
    entry !== null
      ? Math.abs(quote.price - entry)
      : null;

  const entryAllowed =
    entry !== null &&
    atrValue !== null &&
    atrValue > 0 &&
    entryDeviation !== null &&
    entryDeviation <= atrValue * MAX_ENTRY_DEVIATION_ATR;

  const executionAllowed =
    spreadAllowed && entryAllowed;

  const analysisText = [
    `Market structure: ${a.marketStructure || "N/A"}`,
    `HTF trend: ${a.htfTrend || "N/A"}`,
    `BUY score: ${a.buyScore ?? 0}`,
    `SELL score: ${a.sellScore ?? 0}`,
    `ADX: ${a.adx ?? "N/A"}`,
    `RSI: ${a.rsi ?? "N/A"}`,
    `ATR: ${a.atr ?? "N/A"}`,
    `Volatility: ${a.volatility || "N/A"}`,
    `Spread check: ${spreadAllowed ? "PASS" : "REJECT"}`,
    `Entry deviation: ${entryAllowed ? "PASS" : "REJECT"}`,
    `Reason: ${raw.reason || "No additional information"}`
  ].join("\n");

  return {
    ...raw,

    // Engine to Discord compatibility
    stopLoss: raw.sl ?? null,
    takeProfit1: raw.tp1 ?? null,
    takeProfit2: raw.tp2 ?? null,
    takeProfit3: raw.tp3 ?? null,

    // Analysis information
    trend: a.marketStructure || "N/A",
    rsi: a.rsi ?? null,
    atr: a.atr ?? null,
    analysis: analysisText,

    // Execution checks
    spreadLimit: roundNumber(spreadLimit),
    spreadAllowed,
    entryAllowed,
    executionAllowed,
    entryDeviation: entryDeviation === null
      ? null
      : roundNumber(entryDeviation),

    pair: "XAU/USD",
    symbol: SYMBOL,
    timeframe: tf,
    confirmationTimeframe: higherTf,

    currentPrice: quote.price,
    spread: quote.spread,
    quoteTimestamp: quote.timestamp,
    quoteAgeSeconds: quote.quoteAgeSeconds,

    signalCandleTime: candles[candles.length - 1].t,
    provider: "Biquote",
    fetchedAt: Math.floor(Date.now() / 1000)
  };
}

function roundNumber(value: number): number {
  return Number(value.toFixed(2));
}

function validTrade(result: any): boolean {
  const signal = String(result.signal).toUpperCase();

  const entry = Number(result.entry);
  const sl = Number(result.stopLoss);
  const tp1 = Number(result.takeProfit1);
  const tp2 = Number(result.takeProfit2);
  const tp3 = Number(result.takeProfit3);
  const score = Number(result.qualityScore);

  if (
    ![entry, sl, tp1, tp2, tp3, score].every(
      Number.isFinite
    ) ||
    entry <= 0 ||
    score < SIGNAL_MIN_SCORE ||
    result.executionAllowed !== true
  ) {
    return false;
  }

  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp1 - entry);

  if (risk <= 0 || reward < risk * 0.95) {
    return false;
  }

  if (signal === "BUY") {
    return (
      sl < entry &&
      tp1 > entry &&
      tp2 > tp1 &&
      tp3 > tp2
    );
  }

  if (signal === "SELL") {
    return (
      sl > entry &&
      tp1 < entry &&
      tp2 < tp1 &&
      tp3 < tp2
    );
  }

  return false;
}

async function getHistory(
  env: Env
): Promise<any[]> {
  const stored = await env.SIGNAL_KV.get(HISTORY_KEY);

  if (!stored) return [];

  try {
    const parsed = JSON.parse(stored);

    return Array.isArray(parsed)
      ? parsed.slice(0, MAX_HISTORY)
      : [];
  } catch {
    console.error("Signal history parsing error");
    return [];
  }
}

async function discordPost(
  env: Env,
  payload: unknown
): Promise<void> {
  const response = await fetch(
    env.DISCORD_WEBHOOK_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10000)
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();

    throw new Error(
      `Discord HTTP ${response.status}: ${errorBody.slice(0, 300)}`
    );
  }
}

async function sendEarlyWarning(
  env: Env,
  result: any
): Promise<void> {
  const setup = String(
    result.setup || ""
  ).toUpperCase();

  const isBuy = setup === "POTENTIAL BUY";
  const isSell = setup === "POTENTIAL SELL";

  if (!isBuy && !isSell) return;

  const payload = {
    username: BOT_NAME,
    embeds: [{
      title: `${isBuy ? "🟡" : "🟠"} EARLY WARNING | ${setup}`,
      description:
        `**${EDITION}**\n` +
        "A potential Gold setup is developing.\n\n" +
        "**NOT AN ENTRY SIGNAL.**\n" +
        "Wait for full confirmation before considering a trade.",
      color: isBuy ? 16763904 : 16744448,
      fields: [
        {
          name: "Symbol",
          value: "XAU/USD",
          inline: true
        },
        {
          name: "Timeframe",
          value: String(result.timeframe),
          inline: true
        },
        {
          name: "Direction",
          value: setup,
          inline: true
        },
        {
          name: "Quality",
          value: `${Number(result.qualityScore) || 0}/100`,
          inline: true
        },
        {
          name: "Current Price",
          value: price(result.currentPrice),
          inline: true
        },
        {
          name: "Spread",
          value: price(result.spread),
          inline: true
        },
        {
          name: "Trend",
          value: String(result.trend || "N/A"),
          inline: true
        },
        {
          name: "RSI",
          value: price(result.rsi),
          inline: true
        },
        {
          name: "ATR",
          value: price(result.atr),
          inline: true
        },
        {
          name: "Analysis",
          value: String(result.analysis || result.reason || "No details")
            .slice(0, 1000),
          inline: false
        }
      ],
      footer: {
        text: `${BOT_NAME} • EARLY WARNING • Manual MT5`
      },
      timestamp: new Date().toISOString()
    }]
  };

  await discordPost(env, payload);
}

async function sendConfirmedSignal(
  env: Env,
  result: any
): Promise<void> {
  const signal = String(result.signal).toUpperCase();
  const isBuy = signal === "BUY";

  const payload = {
    username: BOT_NAME,
    embeds: [{
      title: `${isBuy ? "🟢" : "🔴"} CONFIRMED ${signal} | XAUUSD`,
      description:
        `**${EDITION}**\n` +
        "The configured confirmation filters passed.\n" +
        "Manual MT5 execution only. Risk is not eliminated.",
      color: isBuy ? 3066993 : 15158332,
      fields: [
        {
          name: "Timeframe",
          value: String(result.timeframe),
          inline: true
        },
        {
          name: "Confirmation",
          value: String(result.confirmationTimeframe),
          inline: true
        },
        {
          name: "Quality",
          value: `${result.qualityScore}/100`,
          inline: true
        },
        {
          name: "Entry",
          value: price(result.entry),
          inline: true
        },
        {
          name: "Stop Loss",
          value: price(result.stopLoss),
          inline: true
        },
        {
          name: "TP1",
          value: price(result.takeProfit1),
          inline: true
        },
        {
          name: "TP2",
          value: price(result.takeProfit2),
          inline: true
        },
        {
          name: "TP3",
          value: price(result.takeProfit3),
          inline: true
        },
        {
          name: "Current Price",
          value: price(result.currentPrice),
          inline: true
        },
        {
          name: "Spread",
          value: price(result.spread),
          inline: true
        },
        {
          name: "Trend",
          value: String(result.trend || "N/A"),
          inline: true
        },
        {
          name: "RSI",
          value: price(result.rsi),
          inline: true
        },
        {
          name: "ATR",
          value: price(result.atr),
          inline: true
        },
        {
          name: "Execution Check",
          value: "PASS",
          inline: true
        },
        {
          name: "Analysis",
          value: String(result.analysis || result.reason || "Filters passed.")
            .slice(0, 1000),
          inline: false
        }
      ],
      footer: {
        text: `${BOT_NAME} • ${EDITION} • Manual MT5`
      },
      timestamp: new Date().toISOString()
    }]
  };

  await discordPost(env, payload);
}

async function postNewDiscordSignal(
  env: Env
): Promise<void> {
  if (discordBusy) {
    console.log("Previous Discord execution still running");
    return;
  }

  discordBusy = true;

  try {
    if (!env.DISCORD_WEBHOOK_URL) {
      throw new Error("DISCORD_WEBHOOK_URL missing");
    }

    if (!env.SIGNAL_KV) {
      throw new Error("SIGNAL_KV binding missing");
    }

    const result = await buildSignal("M15");

    const signal = String(
      result.signal
    ).toUpperCase();

    const setup = String(
      result.setup || ""
    ).toUpperCase();

    const candleTime = Number(
      result.signalCandleTime
    );

    if (
      !Number.isFinite(candleTime) ||
      candleTime <= 0
    ) {
      throw new Error("Invalid signal candle timestamp");
    }

    console.log(
      "PINJOLLI GOLD:",
      signal,
      setup,
      result.qualityScore
    );

    // EARLY WARNING
    const isPotential =
      setup === "POTENTIAL BUY" ||
      setup === "POTENTIAL SELL";

    if (isPotential) {
      const earlyKey =
        `early_sent:M15:${candleTime}:${setup.replace(/\s+/g, "_")}`;

      const earlyAlreadySent =
        await env.SIGNAL_KV.get(earlyKey);

      if (earlyAlreadySent !== "sent") {
        await sendEarlyWarning(env, result);

        await env.SIGNAL_KV.put(
          earlyKey,
          "sent",
          { expirationTtl: EARLY_TTL }
        );

        console.log(
          "Early warning delivered:",
          setup
        );
      }
    }

    // CONFIRMED SIGNAL
    if (
      signal !== "BUY" &&
      signal !== "SELL"
    ) {
      console.log("WAIT: no confirmed setup");
      return;
    }

    if (!validTrade(result)) {
      console.log(
        "Trade rejected:",
        {
          quality: result.qualityScore,
          spreadAllowed: result.spreadAllowed,
          entryAllowed: result.entryAllowed
        }
      );
      return;
    }

    const candleKey =
      `discord_sent:M15:${candleTime}`;

    const alreadySent =
      await env.SIGNAL_KV.get(candleKey);

    if (alreadySent === "sent") {
      console.log(
        "Confirmed signal already sent for this candle"
      );
      return;
    }

    await sendConfirmedSignal(env, result);

    const history = await getHistory(env);

    const record = {
      signal,
      symbol: SYMBOL,
      timeframe: "M15",
      confirmationTimeframe: "H1",
      entry: Number(result.entry),
      stopLoss: Number(result.stopLoss),
      takeProfit1: Number(result.takeProfit1),
      takeProfit2: Number(result.takeProfit2),
      takeProfit3: Number(result.takeProfit3),
      qualityScore: Number(result.qualityScore),
      trend: result.trend,
      rsi: result.rsi,
      atr: result.atr,
      spread: result.spread,
      candleTime,
      sentAt: Math.floor(Date.now() / 1000)
    };

    history.unshift(record);

    const signature = [
      signal,
      candleTime,
      result.entry,
      result.stopLoss
    ].join("|");

    await Promise.all([
      env.SIGNAL_KV.put(
        candleKey,
        "sent",
        { expirationTtl: SIGNAL_TTL }
      ),
      env.SIGNAL_KV.put(
        SIGNAL_KEY,
        signature
      ),
      env.SIGNAL_KV.put(
        HISTORY_KEY,
        JSON.stringify(
          history.slice(0, MAX_HISTORY)
        )
      )
    ]);

    console.log(
      "PINJOLLI confirmed signal delivered:",
      signal
    );

  } finally {
    discordBusy = false;
  }
}

export default {
  async fetch(
    request: Request,
    env: Env
  ): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (!path.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    if (request.method !== "GET") {
      return json(
        { error: "Method not allowed" },
        405
      );
    }

    try {
      if (path === "/api/health") {
        return json({
          status: "online",
          bot: BOT_NAME,
          edition: EDITION,
          symbol: SYMBOL,
          provider: "Biquote",
          mode: "MANUAL MT5",
          discord: Boolean(env.DISCORD_WEBHOOK_URL),
          kv: Boolean(env.SIGNAL_KV),
          engine: "PINJOLLI GOLD",
          timeframes: Object.keys(INTERVALS)
        });
      }

      if (path === "/api/quote") {
        return json(await getQuote());
      }

      if (path === "/api/candles") {
        const tf =
          url.searchParams.get("tf") || "M15";

        if (!INTERVALS[tf]) {
          return json(
            { error: "Invalid timeframe" },
            400
          );
        }

        return json({
          symbol: SYMBOL,
          timeframe: tf,
          candles: await getCandles(tf)
        });
      }

      if (path === "/api/signal") {
        const tf =
          url.searchParams.get("tf") || "M15";

        if (!INTERVALS[tf]) {
          return json(
            { error: "Invalid timeframe" },
            400
          );
        }

        return json(
          await buildSignal(tf)
        );
      }

      if (path === "/api/history") {
        if (!env.SIGNAL_KV) {
          return json(
            { error: "KV unavailable" },
            503
          );
        }

        const history = await getHistory(env);

        return json({
          bot: BOT_NAME,
          edition: EDITION,
          symbol: SYMBOL,
          total: history.length,
          signals: history
        });
      }

      return json(
        { error: "API route not found" },
        404
      );

    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unknown server error";

      console.error(
        "PINJOLLI API error:",
        message
      );

      return json({
        status: "error",
        signal: "WAIT",
        error: message,
        symbol: SYMBOL
      }, 502);
    }
  },

  async scheduled(
    _controller: unknown,
    env: Env,
    ctx: {
      waitUntil(
        promise: Promise<unknown>
      ): void;
    }
  ) {
    ctx.waitUntil(
      postNewDiscordSignal(env).catch(error => {
        console.error(
          "PINJOLLI CRON ERROR:",
          error instanceof Error
            ? error.message
            : error
        );
      })
    );
  }
};
