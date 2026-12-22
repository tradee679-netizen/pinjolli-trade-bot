
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.2
 * QUANTUM GOLD ENGINE
 *
 * H1: Institutional Trend
 * M15: Liquidity Sweep + Market Structure Shift
 * M5: Displacement + Fair Value Gap Retracement
 *
 * XAUUSD | Manual MT5 ONLY
 * TP1: 2.5R | TP2: 4R
 *
 * No guaranteed profits. No automatic trading.
 */

import {
  detectMarketRegime,
  RegimeCandle
} from "./regime";

export interface Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  isOpen?: boolean;
}

export type Direction = "BUY" | "SELL";

export interface Signal {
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
}

export interface EngineResult {
  status: "SIGNAL" | "WAIT";
  reason: string;
  signal?: Signal;
}

interface FVGZone {
  direction: Direction;
  low: number;
  high: number;
  index: number;
  displacementIndex: number;
}

interface SweepResult {
  direction: Direction;
  sweepIndex: number;
  bosIndex: number;
  swingLevel: number;
}

const CONFIG = {
  MIN_H1_CANDLES: 120,
  MIN_M15_CANDLES: 120,
  MIN_M5_CANDLES: 120,

  EMA_FAST: 20,
  EMA_TREND: 50,
  EMA_SLOW: 100,

  ATR_PERIOD: 14,
  RSI_PERIOD: 14,
  ADX_PERIOD: 14,

  MIN_H1_ADX: 18,
  MIN_REGIME_CONFIDENCE: 50,

  MAX_SPREAD: 0.75,

  MAX_H1_AGE: 7200,
  MAX_M15_AGE: 1800,
  MAX_M5_AGE: 600,

  MAX_FUTURE_CANDLE_SECONDS: 60,

  MAX_ENTRY_DISTANCE_ATR: 0.65,

  SWEEP_LOOKBACK: 12,
  SWING_LOOKBACK: 12,
  MAX_BOS_DELAY: 6,

  MIN_DISPLACEMENT_ATR: 0.55,
  MIN_BODY_RATIO: 0.65,

  SL_ATR_BUFFER: 0.15,
  MIN_RISK_ATR: 0.50,
  MAX_RISK_ATR: 2.20,

  TP1_R: 2.5,
  TP2_R: 4.0,

  MIN_SCORE: 85,

  FVG_LOOKBACK: 10,
  MIN_FVG_ATR: 0.08
};

function wait(reason: string): EngineResult {
  return {
    status: "WAIT",
    reason
  };
}

function validNumber(value: number): boolean {
  return Number.isFinite(value);
}

function normalizeTimestamp(value: number): number {
  return value > 1e12
    ? Math.floor(value / 1000)
    : value;
}

function cleanCandles(input: Candle[]): Candle[] {
  return input
    .filter(c =>
      validNumber(c.timestamp) &&
      validNumber(c.open) &&
      validNumber(c.high) &&
      validNumber(c.low) &&
      validNumber(c.close) &&
      c.open > 0 &&
      c.high > 0 &&
      c.low > 0 &&
      c.close > 0 &&
      c.high >= Math.max(c.open, c.close) &&
      c.low <= Math.min(c.open, c.close) &&
      c.high >= c.low &&
      c.isOpen !== true
    )
    .map(c => ({
      ...c,
      timestamp: normalizeTimestamp(c.timestamp)
    }))
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((c, i, arr) =>
      i === 0 ||
      c.timestamp !== arr[i - 1].timestamp
    );
}

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let result =
    values.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < values.length; i++) {
    result =
      values[i] * multiplier +
      result * (1 - multiplier);
  }

  return result;
}

function emaSeries(
  values: number[],
  period: number
): number[] {
  const result = new Array<number>(
    values.length
  ).fill(NaN);

  if (values.length < period) return result;

  const multiplier = 2 / (period + 1);

  let current =
    values.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  result[period - 1] = current;

  for (let i = period; i < values.length; i++) {
    current =
      values[i] * multiplier +
      current * (1 - multiplier);

    result[i] = current;
  }

  return result;
}

function atr(
  candles: Candle[],
  period = CONFIG.ATR_PERIOD
): number {
  if (candles.length < period + 1) return NaN;

  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];

    tr.push(Math.max(
      c.high - c.low,
      Math.abs(c.high - p.close),
      Math.abs(c.low - p.close)
    ));
  }

  let value =
    tr.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < tr.length; i++) {
    value = (value * (period - 1) + tr[i]) / period;
  }

  return value;
}

function rsi(
  values: number[],
  period = CONFIG.RSI_PERIOD
): number {
  if (values.length < period + 1) return NaN;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];

    if (change > 0) gains += change;
    else losses += Math.abs(change);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    avgGain =
      (avgGain * (period - 1) + Math.max(change, 0)) /
      period;

    avgLoss =
      (avgLoss * (period - 1) + Math.max(-change, 0)) /
      period;
  }

  if (avgLoss === 0) return 100;

  const rs = avgGain / avgLoss;

  return 100 - 100 / (1 + rs);
}

function adx(
  candles: Candle[],
  period = CONFIG.ADX_PERIOD
): number {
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

  let smoothTR = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlus = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinus = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dx: number[] = [];

  for (let i = period - 1; i < tr.length; i++) {
    if (i >= period) {
      smoothTR = smoothTR - smoothTR / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDM[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDM[i];
    }

    if (smoothTR <= 0) {
      dx.push(0);
      continue;
    }

    const plusDI = smoothPlus / smoothTR * 100;
    const minusDI = smoothMinus / smoothTR * 100;
    const total = plusDI + minusDI;

    dx.push(
      total <= 0
        ? 0
        : Math.abs(plusDI - minusDI) / total * 100
    );
  }

  if (dx.length < period) return NaN;

  let result =
    dx.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < dx.length; i++) {
    result = (result * (period - 1) + dx[i]) / period;
  }

  return result;
}

function highest(
  candles: Candle[],
  start: number,
  end: number
): number {
  const values = candles
    .slice(start, end)
    .map(c => c.high);

  return values.length
    ? Math.max(...values)
    : NaN;
}

function lowest(
  candles: Candle[],
  start: number,
  end: number
): number {
  const values = candles
    .slice(start, end)
    .map(c => c.low);

  return values.length
    ? Math.min(...values)
    : NaN;
}

function detectH1Direction(
  candles: Candle[]
): Direction | null {
  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const trendSeries = emaSeries(
    closes,
    CONFIG.EMA_TREND
  );

  const slow = ema(closes, CONFIG.EMA_SLOW);

  const lastIndex = closes.length - 1;

  const trend = trendSeries[lastIndex];

  const previousTrend =
    trendSeries[lastIndex - 5];

  const strength = adx(candles);

  if (
    ![
      fast,
      trend,
      slow,
      previousTrend,
      strength
    ].every(validNumber)
  ) {
    return null;
  }

  const bullish =
    fast > trend &&
    trend > slow &&
    closes[lastIndex] > trend &&
    trend > previousTrend &&
    strength >= CONFIG.MIN_H1_ADX;

  const bearish =
    fast < trend &&
    trend < slow &&
    closes[lastIndex] < trend &&
    trend < previousTrend &&
    strength >= CONFIG.MIN_H1_ADX;

  if (bullish) return "BUY";
  if (bearish) return "SELL";

  return null;
}

function detectSweepAndBOS(
  candles: Candle[],
  direction: Direction
): SweepResult | null {
  const lastIndex = candles.length - 1;

  const start = Math.max(
    CONFIG.SWING_LOOKBACK,
    lastIndex -
      CONFIG.SWEEP_LOOKBACK -
      CONFIG.MAX_BOS_DELAY
  );

  for (
    let sweepIndex = lastIndex - 1;
    sweepIndex >= start;
    sweepIndex--
  ) {
    const swingStart = Math.max(
      0,
      sweepIndex - CONFIG.SWING_LOOKBACK
    );

    const swingEnd = sweepIndex;

    if (swingEnd - swingStart < 5) continue;

    const swingHigh = highest(
      candles,
      swingStart,
      swingEnd
    );

    const swingLow = lowest(
      candles,
      swingStart,
      swingEnd
    );

    const sweep = candles[sweepIndex];

    const validSweep =
      direction === "BUY"
        ? sweep.low < swingLow &&
          sweep.close > swingLow
        : sweep.high > swingHigh &&
          sweep.close < swingHigh;

    if (!validSweep) continue;

    const bosEnd = Math.min(
      lastIndex,
      sweepIndex + CONFIG.MAX_BOS_DELAY
    );

    for (
      let bosIndex = sweepIndex + 1;
      bosIndex <= bosEnd;
      bosIndex++
    ) {
      const bos = candles[bosIndex];

      const confirmed =
        direction === "BUY"
          ? bos.close > swingHigh
          : bos.close < swingLow;

      if (confirmed) {
        return {
          direction,
          sweepIndex,
          bosIndex,
          swingLevel:
            direction === "BUY"
              ? swingHigh
              : swingLow
        };
      }
    }
  }

  return null;
}

/**
 * Checks every closed M5 candle, including the latest one.
 * The displacement must occur after the M15 BOS.
 */
function findDisplacement(
  candles: Candle[],
  direction: Direction,
  afterTimestamp: number,
  currentATR: number
): number {
  for (
    let i = candles.length - 1;
    i >= 2;
    i--
  ) {
    const c = candles[i];

    if (c.timestamp <= afterTimestamp) continue;

    const range = c.high - c.low;
    const body = Math.abs(c.close - c.open);

    if (range <= 0) continue;

    const bodyRatio = body / range;
    const bodySize = body / currentATR;

    const bullishClosePosition =
      (c.close - c.low) / range;

    const bearishClosePosition =
      (c.high - c.close) / range;

    const valid =
      direction === "BUY"
        ? c.close > c.open &&
          bodySize >= CONFIG.MIN_DISPLACEMENT_ATR &&
          bodyRatio >= CONFIG.MIN_BODY_RATIO &&
          bullishClosePosition >= 0.75
        : c.close < c.open &&
          bodySize >= CONFIG.MIN_DISPLACEMENT_ATR &&
          bodyRatio >= CONFIG.MIN_BODY_RATIO &&
          bearishClosePosition >= 0.75;

    if (valid) return i;
  }

  return -1;
}

/**
 * Finds the newest valid FVG formed by or after
 * the displacement candle.
 */
function findFVG(
  candles: Candle[],
  direction: Direction,
  displacementIndex: number,
  currentATR: number
): FVGZone | null {
  const start = displacementIndex + 1;

  const end = Math.min(
    candles.length - 1,
    displacementIndex + CONFIG.FVG_LOOKBACK
  );

  // Search newest to oldest so the latest valid
  // FVG is preferred.
  for (let i = end; i >= start; i--) {
    const first = candles[i - 2];
    const middle = candles[i - 1];
    const third = candles[i];

    if (
      middle.timestamp <
      candles[displacementIndex].timestamp
    ) {
      continue;
    }

    const body = Math.abs(
      middle.close - middle.open
    );

    const range = middle.high - middle.low;

    if (
      range <= 0 ||
      body / range < CONFIG.MIN_BODY_RATIO
    ) {
      continue;
    }

    if (
      direction === "BUY" &&
      middle.close <= middle.open
    ) {
      continue;
    }

    if (
      direction === "SELL" &&
      middle.close >= middle.open
    ) {
      continue;
    }

    let low: number;
    let high: number;

    if (direction === "BUY") {
      if (third.low <= first.high) continue;

      low = first.high;
      high = third.low;
    } else {
      if (third.high >= first.low) continue;

      low = third.high;
      high = first.low;
    }

    if (
      high - low <
      currentATR * CONFIG.MIN_FVG_ATR
    ) {
      continue;
    }

    return {
      direction,
      low,
      high,
      index: i,
      displacementIndex
    };
  }

  return null;
}

/**
 * Rejects a zone if a later closed candle has
 * invalidated it. Requires the latest candle to
 * return into the zone.
 */
function validateRetracement(
  candles: Candle[],
  zone: FVGZone,
  currentATR: number
): boolean {
  const lastIndex = candles.length - 1;

  if (lastIndex <= zone.index) return false;

  for (
    let i = zone.index + 1;
    i <= lastIndex;
    i++
  ) {
    const candle = candles[i];

    if (
      zone.direction === "BUY" &&
      candle.close < zone.low
    ) {
      return false;
    }

    if (
      zone.direction === "SELL" &&
      candle.close > zone.high
    ) {
      return false;
    }
  }

  const last = candles[lastIndex];

  const intersects =
    last.low <= zone.high &&
    last.high >= zone.low;

  if (!intersects) return false;

  const midpoint = (zone.low + zone.high) / 2;

  return (
    Math.abs(last.close - midpoint) <=
    currentATR * CONFIG.MAX_ENTRY_DISTANCE_ATR
  );
}

function calculateScore(
  direction: Direction,
  h1: Candle[],
  m5: Candle[],
  sweep: SweepResult,
  displacementIndex: number,
  zone: FVGZone
): number {
  const h1Closes = h1.map(c => c.close);

  const h1Fast = ema(
    h1Closes,
    CONFIG.EMA_FAST
  );

  const h1Slow = ema(
    h1Closes,
    CONFIG.EMA_SLOW
  );

  const m5Closes = m5.map(c => c.close);

  const m5RSI = rsi(m5Closes);
  const m5ADX = adx(m5);

  let score = 0;

  if (
    direction === "BUY"
      ? h1Fast > h1Slow
      : h1Fast < h1Slow
  ) {
    score += 20;
  }

  if (
    sweep.sweepIndex < sweep.bosIndex
  ) {
    score += 20;
  }

  if (
    sweep.bosIndex > sweep.sweepIndex
  ) {
    score += 15;
  }

  if (displacementIndex >= 0) {
    score += 15;
  }

  if (zone.high > zone.low) {
    score += 15;
  }

  if (
    validNumber(m5ADX) &&
    m5ADX >= 16
  ) {
    score += 10;
  }

  if (
    validNumber(m5RSI) &&
    (
      direction === "BUY"
        ? m5RSI >= 45 && m5RSI <= 72
        : m5RSI >= 28 && m5RSI <= 55
    )
  ) {
    score += 5;
  }

  return score;
}

function getNowSeconds(now?: number): number {
  if (now === undefined) {
    return Math.floor(Date.now() / 1000);
  }

  return normalizeTimestamp(now);
}

function validateFreshness(
  candles: Candle[],
  maxAge: number,
  now: number,
  label: string
): string | null {
  const latest = candles[candles.length - 1];

  const age = now - latest.timestamp;

  if (
    age < -CONFIG.MAX_FUTURE_CANDLE_SECONDS
  ) {
    return `${label}: FUTURE CANDLE DATA`;
  }

  if (age > maxAge) {
    return `${label}: STALE DATA (${Math.round(age)}s)`;
  }

  return null;
}

export function generateSignal(input: {
  h1: Candle[];
  m15: Candle[];
  m5: Candle[];
  spread: number;
  now?: number;
}): EngineResult {
  const now = getNowSeconds(input.now);

  if (
    !validNumber(input.spread) ||
    input.spread < 0
  ) {
    return wait("INVALID SPREAD DATA");
  }

  if (input.spread > CONFIG.MAX_SPREAD) {
    return wait("SPREAD ABOVE MAXIMUM LIMIT");
  }

  const h1 = cleanCandles(input.h1);
  const m15 = cleanCandles(input.m15);
  const m5 = cleanCandles(input.m5);

  if (
    h1.length < CONFIG.MIN_H1_CANDLES ||
    m15.length < CONFIG.MIN_M15_CANDLES ||
    m5.length < CONFIG.MIN_M5_CANDLES
  ) {
    return wait("INSUFFICIENT CANDLE DATA");
  }

  const h1Stale = validateFreshness(
    h1,
    CONFIG.MAX_H1_AGE,
    now,
    "H1"
  );

  if (h1Stale) return wait(h1Stale);

  const m15Stale = validateFreshness(
    m15,
    CONFIG.MAX_M15_AGE,
    now,
    "M15"
  );

  if (m15Stale) return wait(m15Stale);

  const m5Stale = validateFreshness(
    m5,
    CONFIG.MAX_M5_AGE,
    now,
    "M5"
  );

  if (m5Stale) return wait(m5Stale);

  const h1Regime = detectMarketRegime(
    h1 as RegimeCandle[]
  );

  const m15Regime = detectMarketRegime(
    m15 as RegimeCandle[]
  );

  const m5Regime = detectMarketRegime(
    m5 as RegimeCandle[]
  );

  if (
    h1Regime.regime === "HIGH_VOLATILITY" ||
    m15Regime.regime === "HIGH_VOLATILITY" ||
    m5Regime.regime === "HIGH_VOLATILITY"
  ) {
    return wait(
      "HIGH VOLATILITY - TRADE BLOCKED"
    );
  }

  if (
    h1Regime.regime !== "TREND" ||
    !h1Regime.allowTrading ||
    h1Regime.confidence <
      CONFIG.MIN_REGIME_CONFIDENCE
  ) {
    return wait(
      "H1 TREND REGIME NOT CONFIRMED"
    );
  }

  const direction = detectH1Direction(h1);

  if (!direction) {
    return wait(
      "H1 DIRECTIONAL ALIGNMENT NOT CONFIRMED"
    );
  }

  const currentM5ATR = atr(m5);

  if (
    !validNumber(currentM5ATR) ||
    currentM5ATR <= 0
  ) {
    return wait("INVALID M5 ATR");
  }

  const sweep = detectSweepAndBOS(
    m15,
    direction
  );

  if (!sweep) {
    return wait(
      "M15 LIQUIDITY SWEEP + BOS NOT CONFIRMED"
    );
  }

  const bosTimestamp =
    m15[sweep.bosIndex].timestamp;

  const displacementIndex = findDisplacement(
    m5,
    direction,
    bosTimestamp,
    currentM5ATR
  );

  if (displacementIndex < 0) {
    return wait(
      "M5 DISPLACEMENT NOT CONFIRMED"
    );
  }

  const zone = findFVG(
    m5,
    direction,
    displacementIndex,
    currentM5ATR
  );

  if (!zone) {
    return wait(
      "VALID M5 FAIR VALUE GAP NOT FOUND"
    );
  }

  if (
    !validateRetracement(
      m5,
      zone,
      currentM5ATR
    )
  ) {
    return wait(
      "WAITING FOR VALID FVG RETRACEMENT"
    );
  }

  const entry = (zone.low + zone.high) / 2;

  const latestM5 = m5[m5.length - 1];

  const structureStart = Math.max(
    0,
    m5.length - CONFIG.SWING_LOOKBACK
  );

  const structureLow = lowest(
    m5,
    structureStart,
    m5.length
  );

  const structureHigh = highest(
    m5,
    structureStart,
    m5.length
  );

  const stopLoss =
    direction === "BUY"
      ? structureLow -
        currentM5ATR * CONFIG.SL_ATR_BUFFER
      : structureHigh +
        currentM5ATR * CONFIG.SL_ATR_BUFFER;

  if (
    !validNumber(stopLoss) ||
    (
      direction === "BUY" &&
      stopLoss >= entry
    ) ||
    (
      direction === "SELL" &&
      stopLoss <= entry
    )
  ) {
    return wait(
      "INVALID STOP LOSS STRUCTURE"
    );
  }

  const risk = Math.abs(entry - stopLoss);

  if (
    !validNumber(risk) ||
    risk <= 0
  ) {
    return wait(
      "INVALID STOP LOSS DISTANCE"
    );
  }

  const riskATR = risk / currentM5ATR;

  if (
    riskATR < CONFIG.MIN_RISK_ATR ||
    riskATR > CONFIG.MAX_RISK_ATR
  ) {
    return wait(
      "STOP LOSS DISTANCE OUTSIDE RISK LIMIT"
    );
  }

  const distance = Math.abs(
    latestM5.close - entry
  );

  if (
    distance >
    currentM5ATR * CONFIG.MAX_ENTRY_DISTANCE_ATR
  ) {
    return wait(
      "ENTRY PRICE TOO FAR FROM FVG"
    );
  }

  const takeProfit1 =
    direction === "BUY"
      ? entry + risk * CONFIG.TP1_R
      : entry - risk * CONFIG.TP1_R;

  const takeProfit2 =
    direction === "BUY"
      ? entry + risk * CONFIG.TP2_R
      : entry - risk * CONFIG.TP2_R;

  const score = calculateScore(
    direction,
    h1,
    m5,
    sweep,
    displacementIndex,
    zone
  );

  if (score < CONFIG.MIN_SCORE) {
    return wait(
      `SETUP QUALITY BELOW MINIMUM (${score}/100)`
    );
  }

  const decimals = 2;

  const signal: Signal = {
    bot: "ELITEPIPS PRO",
    symbol: "XAUUSD",
    direction,
    entry: Number(entry.toFixed(decimals)),
    stopLoss: Number(stopLoss.toFixed(decimals)),
    takeProfit1: Number(
      takeProfit1.toFixed(decimals)
    ),
    takeProfit2: Number(
      takeProfit2.toFixed(decimals)
    ),
    riskReward: CONFIG.TP2_R,
    score,
    timeframe: "M5",
    strategy: [
      "H1 INSTITUTIONAL TREND",
      "M15 LIQUIDITY SWEEP",
      "M15 MARKET STRUCTURE SHIFT",
      "M5 DISPLACEMENT",
      "M5 FAIR VALUE GAP RETRACEMENT",
      "RISK MANAGEMENT",
      "TP1 2.5R",
      "TP2 4R"
    ],
    createdAt: now
  };

  return {
    status: "SIGNAL",
    reason: "QUANTUM GOLD SETUP CONFIRMED",
    signal
  };
}
