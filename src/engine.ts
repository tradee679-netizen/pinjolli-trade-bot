
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0
 * QUANTUM GOLD ENGINE
 *
 * Instrument: XAUUSD
 * Execution: Manual MT5
 * Timeframes: H1 / M15 / M5
 *
 * Modules:
 * - Market Regime Detection
 * - Multi-Timeframe Trend Analysis
 * - Liquidity Sweep
 * - Break of Structure
 * - Displacement
 * - Fair Value Gap
 * - Smart Entry Validation
 * - Structural Stop Loss
 * - Dynamic Risk/Reward
 *
 * TP1: 2.5R
 * TP2: 4R
 *
 * No automatic trading.
 * No guaranteed profits.
 */

import {
  detectMarketRegime,
  type RegimeCandle
} from "./regime";

// =====================================================
// TYPES
// =====================================================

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
  ema20: number;
  ema50: number;
  ema200: number;
  rsi: number;
  atr: number;
  adx: number;
  plusDI: number;
  minusDI: number;
};

// =====================================================
// CONFIGURATION
// =====================================================

const CONFIG = {
  MIN_SCORE: 90,

  EMA_FAST: 50,
  EMA_MEDIUM: 20,
  EMA_SLOW: 200,

  RSI_PERIOD: 14,
  ATR_PERIOD: 14,
  ADX_PERIOD: 14,

  MIN_ADX: 20,

  MAX_RSI_BUY: 70,
  MIN_RSI_SELL: 30,

  MIN_CANDLES: 220,

  MAX_SPREAD: 0.75,

  MAX_CANDLE_AGE_SECONDS: 600,

  SWING_LOOKBACK: 12,

  SL_ATR_BUFFER: 0.15,
  MIN_RISK_ATR: 0.50,
  MAX_RISK_ATR: 2.20,

  MAX_ENTRY_DISTANCE_ATR: 1.50,

  MIN_DISPLACEMENT_ATR: 0.65,

  TP1_R: 2.5,
  TP2_R: 4.0,

  MIN_REGIME_CONFIDENCE: 50
};

const roundPrice = (value: number): number =>
  Number(value.toFixed(2));

// =====================================================
// DATA VALIDATION
// =====================================================

function validCandles(input: Candle[]): Candle[] {
  if (!Array.isArray(input)) return [];

  const clean = input
    .filter(c =>
      Number.isFinite(c.time) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.open > 0 &&
      c.close > 0 &&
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

function toRegimeCandles(
  candles: Candle[]
): RegimeCandle[] {
  return candles.map(c => ({
    timestamp: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close
  }));
}

// =====================================================
// TECHNICAL INDICATORS
// =====================================================

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (const value of values.slice(period)) {
    result =
      value * multiplier +
      result * (1 - multiplier);
  }

  return result;
}

function rsi(
  values: number[],
  period = 14
): number {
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

    avgGain = (
      avgGain * (period - 1) +
      Math.max(change, 0)
    ) / period;

    avgLoss = (
      avgLoss * (period - 1) +
      Math.max(-change, 0)
    ) / period;
  }

  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;

  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atr(
  candles: Candle[],
  period = 14
): number {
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

  let result = ranges
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (const value of ranges.slice(period)) {
    result = (
      result * (period - 1) + value
    ) / period;
  }

  return result;
}

function directionalStrength(
  candles: Candle[],
  period = 14
): {
  adx: number;
  plusDI: number;
  minusDI: number;
} {
  if (candles.length < period * 2 + 1) {
    return {
      adx: NaN,
      plusDI: NaN,
      minusDI: NaN
    };
  }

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

    plusDM.push(
      up > down && up > 0 ? up : 0
    );

    minusDM.push(
      down > up && down > 0 ? down : 0
    );
  }

  let smoothTR = tr
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothPlus = plusDM
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothMinus = minusDM
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  const dx: number[] = [];

  let latestPlusDI = 0;
  let latestMinusDI = 0;

  for (let i = period; i < tr.length; i++) {
    if (i > period) {
      smoothTR =
        smoothTR - smoothTR / period + tr[i];

      smoothPlus =
        smoothPlus - smoothPlus / period + plusDM[i];

      smoothMinus =
        smoothMinus - smoothMinus / period + minusDM[i];
    }

    const pdi = smoothTR
      ? 100 * smoothPlus / smoothTR
      : 0;

    const mdi = smoothTR
      ? 100 * smoothMinus / smoothTR
      : 0;

    latestPlusDI = pdi;
    latestMinusDI = mdi;

    const sum = pdi + mdi;

    dx.push(
      sum
        ? 100 * Math.abs(pdi - mdi) / sum
        : 0
    );
  }

  if (dx.length < period) {
    return {
      adx: NaN,
      plusDI: NaN,
      minusDI: NaN
    };
  }

  let adxValue = dx
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (const value of dx.slice(period)) {
    adxValue = (
      adxValue * (period - 1) + value
    ) / period;
  }

  return {
    adx: adxValue,
    plusDI: latestPlusDI,
    minusDI: latestMinusDI
  };
}

// =====================================================
// MULTI-TIMEFRAME ANALYSIS
// =====================================================

function analyze(input: Candle[]): Analysis | null {
  const candles = validCandles(input);

  if (candles.length < CONFIG.MIN_CANDLES) {
    return null;
  }

  const closes = candles.map(c => c.close);

  const strength = directionalStrength(
    candles,
    CONFIG.ADX_PERIOD
  );

  const result: Analysis = {
    candles,

    ema20: ema(closes, CONFIG.EMA_MEDIUM),
    ema50: ema(closes, CONFIG.EMA_FAST),
    ema200: ema(closes, CONFIG.EMA_SLOW),

    rsi: rsi(closes, CONFIG.RSI_PERIOD),
    atr: atr(candles, CONFIG.ATR_PERIOD),

    adx: strength.adx,
    plusDI: strength.plusDI,
    minusDI: strength.minusDI
  };

  const numericValues = [
    result.ema20,
    result.ema50,
    result.ema200,
    result.rsi,
    result.atr,
    result.adx,
    result.plusDI,
    result.minusDI
  ];

  if (!numericValues.every(Number.isFinite)) {
    return null;
  }

  return result;
}

// =====================================================
// MARKET STRUCTURE INTELLIGENCE
// =====================================================

function liquiditySweep(
  candles: Candle[],
  direction: Direction
): boolean {
  if (candles.length < 22) return false;

  const last = candles[candles.length - 1];
  const previous = candles.slice(-21, -1);

  if (direction === "BUY") {
    const lowest = Math.min(
      ...previous.map(c => c.low)
    );

    return (
      last.low < lowest &&
      last.close > lowest
    );
  }

  const highest = Math.max(
    ...previous.map(c => c.high)
  );

  return (
    last.high > highest &&
    last.close < highest
  );
}

function structureBreak(
  candles: Candle[],
  direction: Direction
): boolean {
  const last = candles[candles.length - 1];
  const previous = candles.slice(-6, -1);

  if (previous.length !== 5) return false;

  if (direction === "BUY") {
    return last.close > Math.max(
      ...previous.map(c => c.high)
    );
  }

  return last.close < Math.min(
    ...previous.map(c => c.low)
  );
}

function displacement(
  candles: Candle[],
  direction: Direction,
  atrValue: number
): boolean {
  const last = candles[candles.length - 1];

  const body = Math.abs(last.close - last.open);
  const range = last.high - last.low;

  if (range <= 0 || atrValue <= 0) return false;

  if (
    body <
    atrValue * CONFIG.MIN_DISPLACEMENT_ATR
  ) {
    return false;
  }

  const closePosition =
    (last.close - last.low) / range;

  return direction === "BUY"
    ? last.close > last.open &&
      closePosition >= 0.75
    : last.close < last.open &&
      closePosition <= 0.25;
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
  const recent = candles.slice(
    -CONFIG.SWING_LOOKBACK
  );

  if (direction === "BUY") {
    return Math.min(
      ...recent.map(c => c.low)
    ) - atrValue * CONFIG.SL_ATR_BUFFER;
  }

  return Math.max(
    ...recent.map(c => c.high)
  ) + atrValue * CONFIG.SL_ATR_BUFFER;
}

// =====================================================
// SMART ENTRY VALIDATION
// =====================================================

function entryIsValid(
  entry: number,
  emaValue: number,
  atrValue: number
): boolean {
  if (
    !Number.isFinite(entry) ||
    !Number.isFinite(emaValue) ||
    !Number.isFinite(atrValue) ||
    atrValue <= 0
  ) {
    return false;
  }

  const distance = Math.abs(entry - emaValue);

  return (
    distance <=
    atrValue * CONFIG.MAX_ENTRY_DISTANCE_ATR
  );
}

// =====================================================
// SETUP SCORING
// =====================================================

function scoreSetup(
  h1: Analysis,
  m15: Analysis,
  m5: Analysis,
  direction: Direction
): {
  score: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];

  const bullish = direction === "BUY";

  if (
    bullish
      ? h1.ema50 > h1.ema200
      : h1.ema50 < h1.ema200
  ) {
    score += 20;
    reasons.push("H1 INSTITUTIONAL TREND");
  }

  if (
    bullish
      ? m15.ema50 > m15.ema200
      : m15.ema50 < m15.ema200
  ) {
    score += 15;
    reasons.push("M15 TREND CONFIRMED");
  }

  if (
    bullish
      ? m5.ema50 > m5.ema200
      : m5.ema50 < m5.ema200
  ) {
    score += 10;
    reasons.push("M5 TREND ALIGNMENT");
  }

  if (m5.adx >= CONFIG.MIN_ADX) {
    score += 10;
    reasons.push("STRONG MARKET MOMENTUM");
  }

  if (
    bullish
      ? m5.rsi > 50 &&
        m5.rsi < CONFIG.MAX_RSI_BUY
      : m5.rsi < 50 &&
        m5.rsi > CONFIG.MIN_RSI_SELL
  ) {
    score += 10;
    reasons.push("RSI MOMENTUM CONFIRMED");
  }

  if (liquiditySweep(m5.candles, direction)) {
    score += 15;
    reasons.push("LIQUIDITY SWEEP CONFIRMED");
  }

  if (structureBreak(m5.candles, direction)) {
    score += 10;
    reasons.push("BREAK OF STRUCTURE");
  }

  if (
    displacement(
      m5.candles,
      direction,
      m5.atr
    )
  ) {
    score += 5;
    reasons.push("STRONG PRICE DISPLACEMENT");
  }

  if (fairValueGap(m5.candles, direction)) {
    score += 5;
    reasons.push("FAIR VALUE GAP");
  }

  const directionalAlignment = bullish
    ? m5.plusDI > m5.minusDI
    : m5.minusDI > m5.plusDI;

  if (directionalAlignment) {
    score += 5;
    reasons.push("DIRECTIONAL PRESSURE CONFIRMED");
  }

  return {
    score: Math.min(score, 100),
    reasons
  };
}

// =====================================================
// MAIN SIGNAL ENGINE
// =====================================================

export function generateSignal(params: {
  h1: Candle[];
  m15: Candle[];
  m5: Candle[];
  spread: number;
  now?: number;
}): EngineResult {
  const now = params.now ??
    Math.floor(Date.now() / 1000);

  // 1. Spread protection

  if (
    !Number.isFinite(params.spread) ||
    params.spread < 0 ||
    params.spread > CONFIG.MAX_SPREAD
  ) {
    return {
      status: "WAIT",
      reason: "SPREAD FILTER FAILED"
    };
  }

  // 2. Multi-timeframe analysis

  const h1 = analyze(params.h1);
  const m15 = analyze(params.m15);
  const m5 = analyze(params.m5);

  if (!h1 || !m15 || !m5) {
    return {
      status: "WAIT",
      reason: "INSUFFICIENT OR INVALID MARKET DATA"
    };
  }

  // 3. Closed candle freshness

  const last = m5.candles[
    m5.candles.length - 1
  ];

  if (
    now - last.time > CONFIG.MAX_CANDLE_AGE_SECONDS ||
    last.time > now + 60
  ) {
    return {
      status: "WAIT",
      reason: "STALE OR FUTURE MARKET DATA"
    };
  }

  // 4. Volatility protection

  if (
    m5.atr <= 0 ||
    m5.atr / last.close < 0.00008 ||
    m5.atr / last.close > 0.008
  ) {
    return {
      status: "WAIT",
      reason: "VOLATILITY OUTSIDE SAFE RANGE"
    };
  }

  // 5. MARKET REGIME DETECTION 2.0

  const h1Regime = detectMarketRegime(
    toRegimeCandles(h1.candles)
  );

  const m15Regime = detectMarketRegime(
    toRegimeCandles(m15.candles)
  );

  const m5Regime = detectMarketRegime(
    toRegimeCandles(m5.candles)
  );

  if (
    h1Regime.regime === "HIGH_VOLATILITY" ||
    m15Regime.regime === "HIGH_VOLATILITY" ||
    m5Regime.regime === "HIGH_VOLATILITY"
  ) {
    return {
      status: "WAIT",
      reason: "MARKET REGIME: HIGH VOLATILITY"
    };
  }

  if (
    m5Regime.regime !== "TREND" ||
    !m5Regime.allowTrading ||
    m5Regime.confidence <
      CONFIG.MIN_REGIME_CONFIDENCE
  ) {
    return {
      status: "WAIT",
      reason:
        "MARKET REGIME: M5 " +
        m5Regime.regime +
        " - WAIT FOR CONFIRMATION"
    };
  }

  // 6. Directional analysis

  const directions: Direction[] = [
    "BUY",
    "SELL"
  ];

  for (const direction of directions) {
    const bullish = direction === "BUY";

    // 7. Higher timeframe agreement

    const trendAligned = bullish
      ? h1.ema50 > h1.ema200 &&
        m15.ema50 > m15.ema200
      : h1.ema50 < h1.ema200 &&
        m15.ema50 < m15.ema200;

    if (!trendAligned) continue;

    // 8. Mandatory market structure confirmation

    const sweep = liquiditySweep(
      m5.candles,
      direction
    );

    const bos = structureBreak(
      m5.candles,
      direction
    );

    const impulse = displacement(
      m5.candles,
      direction,
      m5.atr
    );

    if (!sweep || !bos || !impulse) {
      continue;
    }

    // 9. Directional pressure

    const directionalAlignment = bullish
      ? m5.plusDI > m5.minusDI
      : m5.minusDI > m5.plusDI;

    if (
      m5.adx < CONFIG.MIN_ADX ||
      !directionalAlignment
    ) {
      continue;
    }

    // 10. Setup score

    const setup = scoreSetup(
      h1,
      m15,
      m5,
      direction
    );

    if (setup.score < CONFIG.MIN_SCORE) {
      continue;
    }

    // 11. Smart entry validation

    const entry = last.close;

    if (
      !entryIsValid(
        entry,
        m5.ema20,
        m5.atr
      )
    ) {
      continue;
    }

    // 12. Structural stop loss

    const stopLoss = swingStop(
      m5.candles,
      direction,
      m5.atr
    );

    const risk = direction === "BUY"
      ? entry - stopLoss
      : stopLoss - entry;

    if (
      !Number.isFinite(risk) ||
      risk < m5.atr * CONFIG.MIN_RISK_ATR ||
      risk > m5.atr * CONFIG.MAX_RISK_ATR
    ) {
      continue;
    }

    // 13. Dynamic reward targets

    const takeProfit1 = direction === "BUY"
      ? entry + risk * CONFIG.TP1_R
      : entry - risk * CONFIG.TP1_R;

    const takeProfit2 = direction === "BUY"
      ? entry + risk * CONFIG.TP2_R
      : entry - risk * CONFIG.TP2_R;

    const rr = Math.abs(
      takeProfit1 - entry
    ) / risk;

    if (rr < CONFIG.TP1_R) {
      continue;
    }

    // 14. Strategy information

    const strategy = [
      "MARKET REGIME: " + m5Regime.regime,
      "REGIME CONFIDENCE: " + m5Regime.confidence,
      "H1 REGIME: " + h1Regime.regime,
      "M15 REGIME: " + m15Regime.regime,
      ...setup.reasons
    ];

    // 15. Final signal

    return {
      status: "SIGNAL",
      reason:
        "INTELLIGENCE 2.0 - HIGH QUALITY SETUP CONFIRMED",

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
        strategy,

        createdAt: now
      }
    };
  }

  return {
    status: "WAIT",
    reason: "NO INTELLIGENCE 2.0 QUALITY SETUP"
  };
}
