
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0
 * QUANTUM GOLD ENGINE
 *
 * Strategy:
 * H1 Institutional Trend
 * M15 Liquidity Sweep + Market Structure Shift
 * M5 Displacement + FVG Retracement
 *
 * Instrument: XAUUSD
 * Execution: Manual MT5 ONLY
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
  ema100: number;
  rsi: number;
  atr: number;
  adx: number;
  plusDI: number;
  minusDI: number;
};

type FVGZone = {
  low: number;
  high: number;
  midpoint: number;
  index: number;
};

type StructureResult = {
  confirmed: boolean;
  sweepIndex: number;
  bosIndex: number;
};

// =====================================================
// CONFIGURATION
// =====================================================

const CONFIG = {
  // Historical requirements
  MIN_H1_CANDLES: 120,
  MIN_M15_CANDLES: 120,
  MIN_M5_CANDLES: 120,

  // Indicators
  EMA_FAST: 20,
  EMA_TREND: 50,
  EMA_H1_SLOW: 100,

  RSI_PERIOD: 14,
  ATR_PERIOD: 14,
  ADX_PERIOD: 14,

  // Market quality
  MIN_M5_ADX: 16,
  MIN_REGIME_CONFIDENCE: 50,

  // Execution protection
  MAX_SPREAD: 0.75,
  MAX_CANDLE_AGE_SECONDS: 600,
  MAX_ENTRY_DISTANCE_ATR: 0.65,

  // Structure
  SWING_LOOKBACK: 12,
  SWEEP_LOOKBACK: 12,
  BOS_LOOKBACK: 5,
  MAX_BOS_DELAY: 6,

  // Displacement
  MIN_DISPLACEMENT_ATR: 0.55,
  MIN_BODY_RATIO: 0.65,

  // Risk
  SL_ATR_BUFFER: 0.15,
  MIN_RISK_ATR: 0.50,
  MAX_RISK_ATR: 2.20,

  // Targets
  TP1_R: 2.5,
  TP2_R: 4.0,

  // Selectivity
  MIN_SCORE: 85,

  // FVG
  FVG_LOOKBACK: 10,
  MIN_FVG_ATR: 0.08
};

const roundPrice = (value: number): number =>
  Number(value.toFixed(2));

// =====================================================
// DATA VALIDATION
// =====================================================

function validCandles(input: Candle[]): Candle[] {
  if (!Array.isArray(input)) return [];

  const unique = new Map<number, Candle>();

  for (const candle of input) {
    if (
      !Number.isFinite(candle.time) ||
      !Number.isFinite(candle.open) ||
      !Number.isFinite(candle.high) ||
      !Number.isFinite(candle.low) ||
      !Number.isFinite(candle.close) ||
      candle.open <= 0 ||
      candle.close <= 0 ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.low > Math.min(candle.open, candle.close) ||
      candle.high < candle.low ||
      candle.isOpen === true
    ) {
      continue;
    }

    unique.set(candle.time, candle);
  }

  return [...unique.values()]
    .sort((a, b) => a.time - b.time);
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
// INDICATORS
// =====================================================

function ema(
  values: number[],
  period: number
): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < values.length; i++) {
    result =
      values[i] * multiplier +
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

    avgGain =
      (avgGain * (period - 1) + Math.max(change, 0)) /
      period;

    avgLoss =
      (avgLoss * (period - 1) + Math.max(-change, 0)) /
      period;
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

  const recent = ranges.slice(-period);

  return recent.reduce((a, b) => a + b, 0) /
    recent.length;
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

    const plusDI = smoothTR > 0
      ? 100 * smoothPlus / smoothTR
      : 0;

    const minusDI = smoothTR > 0
      ? 100 * smoothMinus / smoothTR
      : 0;

    latestPlusDI = plusDI;
    latestMinusDI = minusDI;

    const sum = plusDI + minusDI;

    dx.push(
      sum > 0
        ? 100 * Math.abs(plusDI - minusDI) / sum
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
    adxValue =
      (adxValue * (period - 1) + value) / period;
  }

  return {
    adx: adxValue,
    plusDI: latestPlusDI,
    minusDI: latestMinusDI
  };
}

// =====================================================
// TIMEFRAME ANALYSIS
// =====================================================

function analyze(
  input: Candle[],
  minimumCandles: number
): Analysis | null {
  const candles = validCandles(input);

  if (candles.length < minimumCandles) {
    return null;
  }

  const closes = candles.map(c => c.close);
  const strength = directionalStrength(
    candles,
    CONFIG.ADX_PERIOD
  );

  const result: Analysis = {
    candles,

    ema20: ema(closes, CONFIG.EMA_FAST),
    ema50: ema(closes, CONFIG.EMA_TREND),
    ema100: ema(closes, CONFIG.EMA_H1_SLOW),

    rsi: rsi(closes, CONFIG.RSI_PERIOD),
    atr: atr(candles, CONFIG.ATR_PERIOD),

    adx: strength.adx,
    plusDI: strength.plusDI,
    minusDI: strength.minusDI
  };

  if (!Object.values(result)
    .filter(value => typeof value === "number")
    .every(Number.isFinite)) {
    return null;
  }

  return result;
}

// =====================================================
// H1 INSTITUTIONAL TREND
// =====================================================

function getTrend(
  analysis: Analysis
): Direction | null {
  const last = analysis.candles[
    analysis.candles.length - 1
  ];

  const bullish =
    analysis.ema50 > analysis.ema100 &&
    last.close > analysis.ema50;

  const bearish =
    analysis.ema50 < analysis.ema100 &&
    last.close < analysis.ema50;

  if (bullish) return "BUY";
  if (bearish) return "SELL";

  return null;
}

// =====================================================
// LIQUIDITY SWEEP
// =====================================================

function findLiquiditySweep(
  candles: Candle[],
  direction: Direction
): number {
  const start = Math.max(
    5,
    candles.length - CONFIG.SWEEP_LOOKBACK
  );

  // The latest candle is reserved for confirmation.
  for (
    let i = candles.length - 2;
    i >= start;
    i--
  ) {
    const current = candles[i];

    const previous = candles.slice(
      Math.max(0, i - 5),
      i
    );

    if (previous.length < 5) continue;

    if (direction === "BUY") {
      const previousLow = Math.min(
        ...previous.map(c => c.low)
      );

      if (
        current.low < previousLow &&
        current.close > previousLow
      ) {
        return i;
      }
    } else {
      const previousHigh = Math.max(
        ...previous.map(c => c.high)
      );

      if (
        current.high > previousHigh &&
        current.close < previousHigh
      ) {
        return i;
      }
    }
  }

  return -1;
}

// =====================================================
// MARKET STRUCTURE SHIFT
// =====================================================

function confirmStructureShift(
  candles: Candle[],
  direction: Direction
): StructureResult {
  const sweepIndex = findLiquiditySweep(
    candles,
    direction
  );

  if (sweepIndex < 0) {
    return {
      confirmed: false,
      sweepIndex: -1,
      bosIndex: -1
    };
  }

  const end = Math.min(
    candles.length - 1,
    sweepIndex + CONFIG.MAX_BOS_DELAY
  );

  for (
    let i = sweepIndex + 1;
    i <= end;
    i++
  ) {
    const previous = candles.slice(
      Math.max(sweepIndex + 1, i - CONFIG.BOS_LOOKBACK),
      i
    );

    if (previous.length < 2) continue;

    if (direction === "BUY") {
      const previousHigh = Math.max(
        ...previous.map(c => c.high)
      );

      if (candles[i].close > previousHigh) {
        return {
          confirmed: true,
          sweepIndex,
          bosIndex: i
        };
      }
    } else {
      const previousLow = Math.min(
        ...previous.map(c => c.low)
      );

      if (candles[i].close < previousLow) {
        return {
          confirmed: true,
          sweepIndex,
          bosIndex: i
        };
      }
    }
  }

  return {
    confirmed: false,
    sweepIndex,
    bosIndex: -1
  };
}

// =====================================================
// DISPLACEMENT
// =====================================================

function hasDisplacement(
  candles: Candle[],
  direction: Direction,
  atrValue: number
): boolean {
  const start = Math.max(
    0,
    candles.length - 5
  );

  for (let i = start; i < candles.length; i++) {
    const candle = candles[i];

    const range = candle.high - candle.low;
    const body = Math.abs(
      candle.close - candle.open
    );

    if (range <= 0) continue;

    const bodyRatio = body / range;

    if (
      body < atrValue * CONFIG.MIN_DISPLACEMENT_ATR ||
      bodyRatio < CONFIG.MIN_BODY_RATIO
    ) {
      continue;
    }

    const closePosition =
      (candle.close - candle.low) / range;

    if (
      direction === "BUY" &&
      candle.close > candle.open &&
      closePosition >= 0.75
    ) {
      return true;
    }

    if (
      direction === "SELL" &&
      candle.close < candle.open &&
      closePosition <= 0.25
    ) {
      return true;
    }
  }

  return false;
}

// =====================================================
// FAIR VALUE GAP
// =====================================================

function findFVG(
  candles: Candle[],
  direction: Direction,
  atrValue: number
): FVGZone | null {
  const lastIndex = candles.length - 1;

  const start = Math.max(
    2,
    lastIndex - CONFIG.FVG_LOOKBACK
  );

  // Find a recent gap. The latest candle must
  // retrace into the zone before an entry is allowed.
  for (
    let i = lastIndex - 1;
    i >= start;
    i--
  ) {
    const first = candles[i - 2];
    const third = candles[i];

    let low: number;
    let high: number;

    if (direction === "BUY") {
      low = first.high;
      high = third.low;
    } else {
      low = third.high;
      high = first.low;
    }

    const gapSize = high - low;

    if (
      !Number.isFinite(gapSize) ||
      gapSize < atrValue * CONFIG.MIN_FVG_ATR ||
      high <= low
    ) {
      continue;
    }

    const current = candles[lastIndex];

    const intersects =
      current.low <= high &&
      current.high >= low;

    if (!intersects) continue;

    const midpoint = (low + high) / 2;

    // Avoid chasing a price that has already
    // moved too far from the FVG midpoint.
    if (
      Math.abs(current.close - midpoint) >
      atrValue * CONFIG.MAX_ENTRY_DISTANCE_ATR
    ) {
      continue;
    }

    return {
      low,
      high,
      midpoint,
      index: i
    };
  }

  return null;
}

// =====================================================
// STRUCTURAL STOP LOSS
// =====================================================

function calculateStopLoss(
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
// SETUP SCORE
// =====================================================

function scoreSetup(params: {
  direction: Direction;
  h1: Analysis;
  m15: Analysis;
  m5: Analysis;
  structure: StructureResult;
  displacement: boolean;
  fvg: FVGZone;
}): {
  score: number;
  reasons: string[];
} {
  const {
    direction,
    h1,
    m15,
    m5,
    structure,
    displacement,
    fvg
  } = params;

  let score = 0;
  const reasons: string[] = [];

  const bullish = direction === "BUY";

  const h1Aligned = bullish
    ? h1.ema50 > h1.ema100
    : h1.ema50 < h1.ema100;

  const m15Aligned = bullish
    ? m15.ema50 > m15.ema100
    : m15.ema50 < m15.ema100;

  const pressureAligned = bullish
    ? m5.plusDI > m5.minusDI
    : m5.minusDI > m5.plusDI;

  if (h1Aligned) {
    score += 20;
    reasons.push("H1 INSTITUTIONAL TREND");
  }

  if (m15Aligned) {
    score += 15;
    reasons.push("M15 TREND CONFIRMATION");
  }

  if (structure.confirmed) {
    score += 20;
    reasons.push("LIQUIDITY SWEEP + STRUCTURE SHIFT");
  }

  if (displacement) {
    score += 15;
    reasons.push("M5 DISPLACEMENT CONFIRMED");
  }

  if (fvg) {
    score += 15;
    reasons.push("FVG RETRACEMENT ENTRY");
  }

  if (
    m5.adx >= CONFIG.MIN_M5_ADX &&
    pressureAligned
  ) {
    score += 10;
    reasons.push("DIRECTIONAL MOMENTUM");
  }

  if (
    bullish
      ? m5.rsi >= 45 && m5.rsi <= 68
      : m5.rsi <= 55 && m5.rsi >= 32
  ) {
    score += 5;
    reasons.push("RSI MOMENTUM FILTER");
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

  // 2. Analyze all timeframes

  const h1 = analyze(
    params.h1,
    CONFIG.MIN_H1_CANDLES
  );

  const m15 = analyze(
    params.m15,
    CONFIG.MIN_M15_CANDLES
  );

  const m5 = analyze(
    params.m5,
    CONFIG.MIN_M5_CANDLES
  );

  if (!h1 || !m15 || !m5) {
    return {
      status: "WAIT",
      reason: "HISTORY WARMUP - INSUFFICIENT VALID CANDLES"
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

  // 5. Market regime detection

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
      reason: "HIGH VOLATILITY - CAPITAL PROTECTION"
    };
  }

  if (
    h1Regime.regime === "UNCLEAR" ||
    m15Regime.regime === "UNCLEAR" ||
    h1Regime.confidence < CONFIG.MIN_REGIME_CONFIDENCE
  ) {
    return {
      status: "WAIT",
      reason: "HIGHER TIMEFRAME REGIME UNCLEAR"
    };
  }

  // 6. H1 directional bias

  const h1Direction = getTrend(h1);

  if (!h1Direction) {
    return {
      status: "WAIT",
      reason: "H1 TREND NOT CONFIRMED"
    };
  }

  // 7. M15 confirmation

  const m15Direction = getTrend(m15);

  if (m15Direction !== h1Direction) {
    return {
      status: "WAIT",
      reason: "H1 / M15 DIRECTIONAL CONFLICT"
    };
  }

  const direction = h1Direction;

  // 8. M15 liquidity and structure

  const structure = confirmStructureShift(
    m15.candles,
    direction
  );

  if (!structure.confirmed) {
    return {
      status: "WAIT",
      reason: "WAITING FOR M15 LIQUIDITY + STRUCTURE SHIFT"
    };
  }

  // 9. M5 displacement

  const displacementConfirmed = hasDisplacement(
    m5.candles,
    direction,
    m5.atr
  );

  if (!displacementConfirmed) {
    return {
      status: "WAIT",
      reason: "WAITING FOR M5 DISPLACEMENT"
    };
  }

  // 10. M5 FVG retracement

  const fvg = findFVG(
    m5.candles,
    direction,
    m5.atr
  );

  if (!fvg) {
    return {
      status: "WAIT",
      reason: "WAITING FOR VALID FVG RETRACEMENT"
    };
  }

  // 11. Entry at FVG midpoint

  const entry = fvg.midpoint;

  if (
    !Number.isFinite(entry) ||
    entry <= 0
  ) {
    return {
      status: "WAIT",
      reason: "INVALID FVG ENTRY"
    };
  }

  // Do not create an entry far from current price.

  if (
    Math.abs(last.close - entry) >
    m5.atr * CONFIG.MAX_ENTRY_DISTANCE_ATR
  ) {
    return {
      status: "WAIT",
      reason: "ENTRY TOO FAR FROM CURRENT PRICE"
    };
  }

  // 12. Structural stop loss

  const stopLoss = calculateStopLoss(
    m5.candles,
    direction,
    m5.atr
  );

  const risk = direction === "BUY"
    ? entry - stopLoss
    : stopLoss - entry;

  if (
    !Number.isFinite(risk) ||
    risk <= 0 ||
    risk < m5.atr * CONFIG.MIN_RISK_ATR ||
    risk > m5.atr * CONFIG.MAX_RISK_ATR
  ) {
    return {
      status: "WAIT",
      reason: "STRUCTURAL RISK OUTSIDE SAFE LIMITS"
    };
  }

  // 13. Score

  const setup = scoreSetup({
    direction,
    h1,
    m15,
    m5,
    structure,
    displacement: displacementConfirmed,
    fvg
  });

  if (setup.score < CONFIG.MIN_SCORE) {
    return {
      status: "WAIT",
      reason: "SETUP QUALITY BELOW MINIMUM SCORE"
    };
  }

  // 14. Reward targets

  const takeProfit1 = direction === "BUY"
    ? entry + risk * CONFIG.TP1_R
    : entry - risk * CONFIG.TP1_R;

  const takeProfit2 = direction === "BUY"
    ? entry + risk * CONFIG.TP2_R
    : entry - risk * CONFIG.TP2_R;

  const riskReward =
    Math.abs(takeProfit1 - entry) / risk;

  if (
    !Number.isFinite(takeProfit1) ||
    !Number.isFinite(takeProfit2) ||
    riskReward < CONFIG.TP1_R
  ) {
    return {
      status: "WAIT",
      reason: "RISK / REWARD VALIDATION FAILED"
    };
  }

  // 15. Strategy details

  const strategy = [
    "ELITEPIPS INTELLIGENCE 2.0",
    "H1 INSTITUTIONAL TREND",
    "M15 LIQUIDITY SWEEP",
    "M15 MARKET STRUCTURE SHIFT",
    "M5 DISPLACEMENT",
    "M5 FVG RETRACEMENT",
    "FVG MIDPOINT ENTRY",
    "STRUCTURAL STOP LOSS",
    "TP1: 2.5R",
    "TP2: 4R",
    "H1 REGIME: " + h1Regime.regime,
    "M15 REGIME: " + m15Regime.regime,
    "M5 REGIME: " + m5Regime.regime,
    ...setup.reasons
  ];

  // 16. Final signal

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

      riskReward: Number(riskReward.toFixed(2)),
      score: setup.score,

      timeframe: "M5",
      strategy,

      createdAt: now
    }
  };
}
