
/**
 * ELITEPIPS PRO
 * ULTRA SELECTIVE GOLD SIGNAL ENGINE
 *
 * Instrument: XAUUSD
 * Execution: Manual MT5
 * Timeframes: H1 / M15 / M5
 *
 * No guaranteed profits.
 * Closed candles only.
 */

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  isOpen?: boolean;
};

export type Direction = "BUY" | "SELL";

export type Signal = {
  bot: "ELITEPIPS PRO";
  symbol: "XAUUSD";
  direction: Direction;
  entry: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskReward: number;
  score: number;
  timeframe: "M5";
  strategy: string[];
  createdAt: number;
};

export type EngineResult = {
  status: "SIGNAL" | "WAIT";
  reason: string;
  signal?: Signal;
};

type Analysis = {
  candles: Candle[];
  ema50: number;
  ema200: number;
  rsi: number;
  atr: number;
  adx: number;
};

const CONFIG = {
  MIN_SCORE: 85,
  MIN_RR: 2,
  EMA_FAST: 50,
  EMA_SLOW: 200,
  RSI_PERIOD: 14,
  ATR_PERIOD: 14,
  ADX_PERIOD: 14,
  SWING_LOOKBACK: 20,
  MAX_ENTRY_ATR: 0.35,
  SL_ATR_BUFFER: 0.20,
  MIN_ADX: 18,
  MAX_RSI_BUY: 72,
  MIN_RSI_SELL: 28,
  MIN_CANDLES: 220,
  MAX_SPREAD: 0.75,
  MAX_CANDLE_AGE_SECONDS: 600
};

const roundPrice = (value: number): number =>
  Number(value.toFixed(2));

function validCandles(input: Candle[]): Candle[] {
  if (!Array.isArray(input)) return [];

  const clean = input
    .filter(c =>
      Number.isFinite(c.time) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.high >= Math.max(c.open, c.close) &&
      c.low <= Math.min(c.open, c.close) &&
      c.isOpen !== true
    )
    .sort((a, b) => a.time - b.time);

  const unique = new Map<number, Candle>();

  for (const candle of clean) {
    unique.set(candle.time, candle);
  }

  return [...unique.values()];
}

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (const value of values.slice(period)) {
    result = value * multiplier +
      result * (1 - multiplier);
  }

  return result;
}

function rsi(values: number[], period = 14): number {
  if (values.length <= period) return NaN;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gains += change;
    else losses -= change;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    avgGain = (avgGain * (period - 1) +
      Math.max(change, 0)) / period;

    avgLoss = (avgLoss * (period - 1) +
      Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return 100;

  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atr(candles: Candle[], period = 14): number {
  if (candles.length <= period) return NaN;

  const ranges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
  }

  let result = ranges.slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (const value of ranges.slice(period)) {
    result = ((result * (period - 1)) + value) / period;
  }

  return result;
}

function adx(candles: Candle[], period = 14): number {
  if (candles.length < period * 2 + 1) return NaN;

  const tr: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const up = current.high - previous.high;
    const down = previous.low - current.low;

    tr.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));

    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
  }

  let smoothTR = tr.slice(0, period).reduce((a,b) => a+b, 0);
  let smoothPlus = plusDM.slice(0, period).reduce((a,b) => a+b, 0);
  let smoothMinus = minusDM.slice(0, period).reduce((a,b) => a+b, 0);

  const dx: number[] = [];

  for (let i = period; i < tr.length; i++) {
    if (i > period) {
      smoothTR = smoothTR - smoothTR / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDM[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDM[i];
    }

    const pdi = smoothTR ? 100 * smoothPlus / smoothTR : 0;
    const mdi = smoothTR ? 100 * smoothMinus / smoothTR : 0;
    const sum = pdi + mdi;

    dx.push(sum ? 100 * Math.abs(pdi - mdi) / sum : 0);
  }

  if (dx.length < period) return NaN;

  let result = dx.slice(0, period).reduce((a,b) => a+b, 0) / period;

  for (const value of dx.slice(period)) {
    result = ((result * (period - 1)) + value) / period;
  }

  return result;
}

function analyze(input: Candle[]): Analysis | null {
  const candles = validCandles(input);

  if (candles.length < CONFIG.MIN_CANDLES) return null;

  const closes = candles.map(c => c.close);

  const result: Analysis = {
    candles,
    ema50: ema(closes, CONFIG.EMA_FAST),
    ema200: ema(closes, CONFIG.EMA_SLOW),
    rsi: rsi(closes, CONFIG.RSI_PERIOD),
    atr: atr(candles, CONFIG.ATR_PERIOD),
    adx: adx(candles, CONFIG.ADX_PERIOD)
  };

  if (!Object.values(result).every(value =>
    typeof value !== "number" || Number.isFinite(value)
  )) return null;

  return result;
}

function liquiditySweep(
  candles: Candle[],
  direction: Direction
): boolean {
  const last = candles[candles.length - 1];
  const previous = candles.slice(-21, -1);

  if (previous.length < 20) return false;

  if (direction === "BUY") {
    const lowest = Math.min(...previous.map(c => c.low));

    return last.low < lowest && last.close > lowest;
  }

  const highest = Math.max(...previous.map(c => c.high));

  return last.high > highest && last.close < highest;
}

function structureBreak(
  candles: Candle[],
  direction: Direction
): boolean {
  const last = candles[candles.length - 1];
  const previous = candles.slice(-6, -1);

  if (direction === "BUY") {
    return last.close > Math.max(...previous.map(c => c.high));
  }

  return last.close < Math.min(...previous.map(c => c.low));
}

function fairValueGap(
  candles: Candle[],
  direction: Direction
): boolean {
  if (candles.length < 3) return false;

  const a = candles[candles.length - 3];
  const c = candles[candles.length - 1];

  return direction === "BUY"
    ? c.low > a.high
    : c.high < a.low;
}

function swingStop(
  candles: Candle[],
  direction: Direction,
  atrValue: number
): number {
  const recent = candles.slice(-10);

  if (direction === "BUY") {
    return Math.min(...recent.map(c => c.low)) -
      atrValue * CONFIG.SL_ATR_BUFFER;
  }

  return Math.max(...recent.map(c => c.high)) +
    atrValue * CONFIG.SL_ATR_BUFFER;
}

function scoreSetup(
  h1: Analysis,
  m15: Analysis,
  m5: Analysis,
  direction: Direction
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  const bullish = direction === "BUY";

  if (bullish
    ? h1.ema50 > h1.ema200
    : h1.ema50 < h1.ema200) {
    score += 20;
    reasons.push("H1 TREND CONFIRMED");
  }

  if (bullish
    ? m15.ema50 > m15.ema200
    : m15.ema50 < m15.ema200) {
    score += 15;
    reasons.push("M15 TREND CONFIRMED");
  }

  if (bullish
    ? m5.ema50 > m5.ema200
    : m5.ema50 < m5.ema200) {
    score += 10;
    reasons.push("M5 TREND ALIGNED");
  }

  if (m5.adx >= CONFIG.MIN_ADX) {
    score += 10;
    reasons.push("TREND STRENGTH CONFIRMED");
  }

  if (bullish
    ? m5.rsi > 50 && m5.rsi < CONFIG.MAX_RSI_BUY
    : m5.rsi < 50 && m5.rsi > CONFIG.MIN_RSI_SELL) {
    score += 10;
    reasons.push("RSI CONFIRMED");
  }

  if (liquiditySweep(m5.candles, direction)) {
    score += 20;
    reasons.push("LIQUIDITY SWEEP");
  }

  if (structureBreak(m5.candles, direction)) {
    score += 10;
    reasons.push("MARKET STRUCTURE BREAK");
  }

  if (fairValueGap(m5.candles, direction)) {
    score += 5;
    reasons.push("FAIR VALUE GAP");
  }

  return { score, reasons };
}

export function generateSignal(params: {
  h1: Candle[];
  m15: Candle[];
  m5: Candle[];
  spread: number;
  now?: number;
}): EngineResult {
  const now = params.now ?? Math.floor(Date.now() / 1000);

  if (!Number.isFinite(params.spread) ||
      params.spread < 0 ||
      params.spread > CONFIG.MAX_SPREAD) {
    return { status: "WAIT", reason: "SPREAD FILTER FAILED" };
  }

  const h1 = analyze(params.h1);
  const m15 = analyze(params.m15);
  const m5 = analyze(params.m5);

  if (!h1 || !m15 || !m5) {
    return { status: "WAIT", reason: "INSUFFICIENT OR INVALID MARKET DATA" };
  }

  const last = m5.candles[m5.candles.length - 1];

  if (now - last.time > CONFIG.MAX_CANDLE_AGE_SECONDS ||
      last.time > now + 60) {
    return { status: "WAIT", reason: "STALE OR FUTURE MARKET DATA" };
  }

  if (m5.atr <= 0) {
    return { status: "WAIT", reason: "INVALID VOLATILITY" };
  }

  const directions: Direction[] = ["BUY", "SELL"];

  for (const direction of directions) {
    const bullish = direction === "BUY";

    const trendAligned = bullish
      ? h1.ema50 > h1.ema200 &&
        m15.ema50 > m15.ema200
      : h1.ema50 < h1.ema200 &&
        m15.ema50 < m15.ema200;

    if (!trendAligned) continue;

    const setup = scoreSetup(h1, m15, m5, direction);

    if (setup.score < CONFIG.MIN_SCORE) continue;

    const entry = last.close;
    const stopLoss = swingStop(
      m5.candles,
      direction,
      m5.atr
    );

    const risk = direction === "BUY"
      ? entry - stopLoss
      : stopLoss - entry;

    if (risk <= 0 || risk > m5.atr * 2.5) continue;

    const takeProfit1 = direction === "BUY"
      ? entry + risk * 2
      : entry - risk * 2;

    const takeProfit2 = direction === "BUY"
      ? entry + risk * 3
      : entry - risk * 3;

    const rr = Math.abs(takeProfit1 - entry) / risk;

    if (rr < CONFIG.MIN_RR) continue;

    return {
      status: "SIGNAL",
      reason: "ALL ULTRA SELECTIVE FILTERS PASSED",
      signal: {
        bot: "ELITEPIPS PRO",
        symbol: "XAUUSD",
        direction,
        entry: roundPrice(entry),
        stopLoss: roundPrice(stopLoss),
        takeProfit1: roundPrice(takeProfit1),
        takeProfit2: roundPrice(takeProfit2),
        riskReward: Number(rr.toFixed(2)),
        score: setup.score,
        timeframe: "M5",
        strategy: setup.reasons,
        createdAt: now
      }
    };
  }

  return {
    status: "WAIT",
    reason: "NO ULTRA SELECTIVE SETUP"
  };
}
