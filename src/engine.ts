
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.1
 * QUANTUM GOLD ENGINE
 *
 * H1: Institutional Trend
 * M15: Liquidity Sweep + Market Structure Shift
 * M5: Displacement + FVG Retracement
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

type StructureResult = {
  confirmed: boolean;
  sweepIndex: number;
  bosIndex: number;
  bosTime: number;
  swingLevel: number;
};

type FVGZone = {
  low: number;
  high: number;
  midpoint: number;
  index: number;
};

// =====================================================
// CONFIGURATION
// =====================================================

const CONFIG = {
  MIN_H1_CANDLES: 120,
  MIN_M15_CANDLES: 120,
  MIN_M5_CANDLES: 120,

  EMA_FAST: 20,
  EMA_TREND: 50,
  EMA_SLOW: 100,

  RSI_PERIOD: 14,
  ATR_PERIOD: 14,
  ADX_PERIOD: 14,

  MIN_M5_ADX: 16,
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

const roundPrice = (value: number): number =>
  Number(value.toFixed(2));

const wait = (reason: string): EngineResult => ({
  status: "WAIT",
  reason
});

// =====================================================
// DATA VALIDATION
// =====================================================

function validCandles(input: Candle[]): Candle[] {
  if (!Array.isArray(input)) return [];

  const unique = new Map<number, Candle>();

  for (const candle of input) {
    if (
      !candle ||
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

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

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

function trueRanges(candles: Candle[]): number[] {
  const result: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    result.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close)
    ));
  }

  return result;
}

function atr(
  candles: Candle[],
  period = 14
): number {
  const ranges = trueRanges(candles);

  if (ranges.length < period) return NaN;

  let value =
    ranges.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < ranges.length; i++) {
    value =
      (value * (period - 1) + ranges[i]) / period;
  }

  return value;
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

  for (let i = period - 1; i < tr.length; i++) {
    if (i >= period) {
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

    const total = plusDI + minusDI;

    dx.push(
      total > 0
        ? 100 * Math.abs(plusDI - minusDI) / total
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

  let adxValue =
    dx.slice(0, period).reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < dx.length; i++) {
    adxValue =
      (adxValue * (period - 1) + dx[i]) / period;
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

  if (candles.length < minimumCandles) return null;

  const closes = candles.map(c => c.close);

  const strength = directionalStrength(
    candles,
    CONFIG.ADX_PERIOD
  );

  const result: Analysis = {
    candles,
    ema20: ema(closes, CONFIG.EMA_FAST),
    ema50: ema(closes, CONFIG.EMA_TREND),
    ema100: ema(closes, CONFIG.EMA_SLOW),
    rsi: rsi(closes, CONFIG.RSI_PERIOD),
    atr: atr(candles, CONFIG.ATR_PERIOD),
    adx: strength.adx,
    plusDI: strength.plusDI,
    minusDI: strength.minusDI
  };

  const numbers = [
    result.ema20,
    result.ema50,
    result.ema100,
    result.rsi,
    result.atr,
    result.adx,
    result.plusDI,
    result.minusDI
  ];

  if (!numbers.every(Number.isFinite)) return null;

  return result;
}

// =====================================================
// H1 TREND
// =====================================================

function getTrend(
  analysis: Analysis
): Direction | null {
  const last = analysis.candles[
    analysis.candles.length - 1
  ];

  if (
    analysis.ema50 > analysis.ema100 &&
    analysis.ema20 > analysis.ema50 &&
    last.close > analysis.ema50
  ) {
    return "BUY";
  }

  if (
    analysis.ema50 < analysis.ema100 &&
    analysis.ema20 < analysis.ema50 &&
    last.close < analysis.ema50
  ) {
    return "SELL";
  }

  return null;
}

// =====================================================
// M15 LIQUIDITY SWEEP + BOS
// =====================================================

function confirmStructureShift(
  candles: Candle[],
  direction: Direction
): StructureResult {
  const failed: StructureResult = {
    confirmed: false,
    sweepIndex: -1,
    bosIndex: -1,
    bosTime: 0,
    swingLevel: 0
  };

  const minimumIndex = Math.max(
    CONFIG.SWING_LOOKBACK,
    candles.length - CONFIG.SWEEP_LOOKBACK - CONFIG.MAX_BOS_DELAY - 1
  );

  for (
    let sweepIndex = candles.length - 2;
    sweepIndex >= minimumIndex;
    sweepIndex--
  ) {
    const sweep = candles[sweepIndex];

    const prior = candles.slice(
      Math.max(0, sweepIndex - CONFIG.SWING_LOOKBACK),
      sweepIndex
    );

    if (prior.length < CONFIG.SWING_LOOKBACK) continue;

    const swingHigh = Math.max(...prior.map(c => c.high));
    const swingLow = Math.min(...prior.map(c => c.low));

    const swept = direction === "BUY"
      ? sweep.low < swingLow && sweep.close > swingLow
      : sweep.high > swingHigh && sweep.close < swingHigh;

    if (!swept) continue;

    const end = Math.min(
      candles.length - 1,
      sweepIndex + CONFIG.MAX_BOS_DELAY
    );

    for (let i = sweepIndex + 1; i <= end; i++) {
      const confirmed = direction === "BUY"
        ? candles[i].close > swingHigh
        : candles[i].close < swingLow;

      if (confirmed) {
        return {
          confirmed: true,
          sweepIndex,
          bosIndex: i,
          bosTime: candles[i].time,
          swingLevel: direction === "BUY"
            ? swingHigh
            : swingLow
        };
      }
    }
  }

  return failed;
}

// =====================================================
// M5 DISPLACEMENT AFTER M15 BOS
// =====================================================

function findDisplacement(
  candles: Candle[],
  direction: Direction,
  atrValue: number,
  bosTime: number
): number {
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];

    if (candle.time <= bosTime) continue;

    const range = candle.high - candle.low;
    if (range <= 0) continue;

    const body = Math.abs(candle.close - candle.open);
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
      return i;
    }

    if (
      direction === "SELL" &&
      candle.close < candle.open &&
      closePosition <= 0.25
    ) {
      return i;
    }
  }

  return -1;
}

// =====================================================
// FVG AFTER DISPLACEMENT
// =====================================================

function findFVG(
  candles: Candle[],
  direction: Direction,
  atrValue: number,
  displacementIndex: number
): FVGZone | null {
  const lastIndex = candles.length - 1;

  const start = Math.max(
    displacementIndex + 1,
    lastIndex - CONFIG.FVG_LOOKBACK
  );

  for (
    let i = lastIndex - 1;
    i >= start;
    i--
  ) {
    if (i < 2) continue;

    const first = candles[i - 2];
    const middle = candles[i - 1];
    const third = candles[i];

    // Middle candle must be directional displacement.
    const middleRange = middle.high - middle.low;
    if (middleRange <= 0) continue;

    const middleBody =
      Math.abs(middle.close - middle.open);

    const middleRatio = middleBody / middleRange;

    const directionalDisplacement =
      direction === "BUY"
        ? middle.close > middle.open &&
          middleRatio >= CONFIG.MIN_BODY_RATIO
        : middle.close < middle.open &&
          middleRatio >= CONFIG.MIN_BODY_RATIO;

    if (!directionalDisplacement) continue;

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

    // Price must return into the FVG after it forms.
    if (
      lastIndex <= i ||
      current.low > high ||
      current.high < low
    ) {
      continue;
    }

    const midpoint = (low + high) / 2;

    if (
      Math.abs(current.close - midpoint) >
      atrValue * CONFIG.MAX_ENTRY_DISTANCE_ATR
    ) {
      continue;
    }

    // Reject a completely invalidated FVG.
    const intervening = candles.slice(i + 1, lastIndex);

    const invalidated = direction === "BUY"
      ? intervening.some(c => c.close < low)
      : intervening.some(c => c.close > high);

    if (invalidated) continue;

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
// STOP LOSS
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
// QUALITY SCORE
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
    reasons.push("M15 TREND ALIGNMENT");
  }

  if (structure.confirmed) {
    score += 20;
    reasons.push("M15 LIQUIDITY SWEEP + BOS");
  }

  if (displacement) {
    score += 15;
    reasons.push("M5 DISPLACEMENT AFTER BOS");
  }

  if (fvg) {
    score += 15;
    reasons.push("M5 FVG RETRACEMENT");
  }

  if (
    m5.adx >= CONFIG.MIN_M5_ADX &&
    pressureAligned
  ) {
    score += 10;
    reasons.push("M5 DIRECTIONAL PRESSURE");
  }

  if (
    bullish
      ? m5.rsi >= 45 && m5.rsi <= 68
      : m5.rsi >= 32 && m5.rsi <= 55
  ) {
    score += 5;
    reasons.push("RSI MOMENTUM CONFIRMATION");
  }

  return {
    score,
    reasons
  };
}

// =====================================================
// MAIN ENGINE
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

  // 1. Spread protection.

  if (
    !Number.isFinite(params.spread) ||
    params.spread < 0 ||
    params.spread > CONFIG.MAX_SPREAD
  ) {
    return wait("SPREAD FILTER FAILED");
  }

  // 2. Analyze all timeframes.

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
    return wait("INSUFFICIENT VALID CANDLE HISTORY");
  }

  // 3. Validate data freshness.

  const lastH1 = h1.candles[h1.candles.length - 1];
  const lastM15 = m15.candles[m15.candles.length - 1];
  const lastM5 = m5.candles[m5.candles.length - 1];

  if (
    now - lastH1.time > CONFIG.MAX_H1_AGE ||
    now - lastM15.time > CONFIG.MAX_M15_AGE ||
    now - lastM5.time > CONFIG.MAX_M5_AGE ||
    lastH1.time > now + CONFIG.MAX_FUTURE_CANDLE_SECONDS ||
    lastM15.time > now + CONFIG.MAX_FUTURE_CANDLE_SECONDS ||
    lastM5.time > now + CONFIG.MAX_FUTURE_CANDLE_SECONDS
  ) {
    return wait("STALE OR FUTURE MARKET DATA");
  }

  // 4. Volatility protection.

  if (
    m5.atr <= 0 ||
    m5.atr / lastM5.close < 0.00008 ||
    m5.atr / lastM5.close > 0.008
  ) {
    return wait("M5 VOLATILITY OUTSIDE SAFE RANGE");
  }

  // 5. Market regime detection.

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
    return wait("HIGH VOLATILITY - CAPITAL PROTECTION");
  }

  if (
    !h1Regime.allowTrading ||
    !m15Regime.allowTrading ||
    h1Regime.regime !== "TREND" ||
    m15Regime.regime !== "TREND" ||
    h1Regime.confidence < CONFIG.MIN_REGIME_CONFIDENCE ||
    m15Regime.confidence < CONFIG.MIN_REGIME_CONFIDENCE
  ) {
    return wait(
      "H1 / M15 TREND REGIME NOT CONFIRMED"
    );
  }

  // 6. H1 institutional direction.

  const h1Direction = getTrend(h1);

  if (!h1Direction) {
    return wait("H1 INSTITUTIONAL TREND NOT CONFIRMED");
  }

  // 7. M15 directional alignment.

  const m15Direction = getTrend(m15);

  if (m15Direction !== h1Direction) {
    return wait("H1 / M15 DIRECTIONAL CONFLICT");
  }

  const direction = h1Direction;

  // 8. M15 liquidity sweep and actual BOS.

  const structure = confirmStructureShift(
    m15.candles,
    direction
  );

  if (!structure.confirmed) {
    return wait(
      "WAITING FOR M15 LIQUIDITY SWEEP + STRUCTURE SHIFT"
    );
  }

  // 9. M5 displacement must happen after M15 BOS.

  const displacementIndex = findDisplacement(
    m5.candles,
    direction,
    m5.atr,
    structure.bosTime
  );

  if (displacementIndex < 0) {
    return wait(
      "WAITING FOR M5 DISPLACEMENT AFTER M15 BOS"
    );
  }

  // 10. FVG must form after displacement and be retested.

  const fvg = findFVG(
    m5.candles,
    direction,
    m5.atr,
    displacementIndex
  );

  if (!fvg) {
    return wait(
      "WAITING FOR VALID M5 FVG RETRACEMENT"
    );
  }

  // 11. Entry at FVG midpoint.

  const entry = fvg.midpoint;

  if (
    !Number.isFinite(entry) ||
    entry <= 0 ||
    Math.abs(lastM5.close - entry) >
      m5.atr * CONFIG.MAX_ENTRY_DISTANCE_ATR
  ) {
    return wait("ENTRY INVALID OR TOO FAR FROM PRICE");
  }

  // 12. Structural stop loss.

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
    return wait("STRUCTURAL RISK OUTSIDE SAFE LIMITS");
  }

  // 13. Setup quality.

  const setup = scoreSetup({
    direction,
    h1,
    m15,
    m5,
    structure,
    displacement: true,
    fvg
  });

  if (setup.score < CONFIG.MIN_SCORE) {
    return wait("SETUP QUALITY BELOW MINIMUM SCORE");
  }

  // 14. Targets.

  const takeProfit1 = direction === "BUY"
    ? entry + risk * CONFIG.TP1_R
    : entry - risk * CONFIG.TP1_R;

  const takeProfit2 = direction === "BUY"
    ? entry + risk * CONFIG.TP2_R
    : entry - risk * CONFIG.TP2_R;

  if (
    !Number.isFinite(takeProfit1) ||
    !Number.isFinite(takeProfit2)
  ) {
    return wait("INVALID TARGET CALCULATION");
  }

  // 15. Final validation.

  const roundedEntry = roundPrice(entry);
  const roundedSL = roundPrice(stopLoss);
  const roundedTP1 = roundPrice(takeProfit1);
  const roundedTP2 = roundPrice(takeProfit2);

  const roundedRisk = direction === "BUY"
    ? roundedEntry - roundedSL
    : roundedSL - roundedEntry;

  if (
    roundedRisk <= 0 ||
    (direction === "BUY" &&
      !(roundedSL < roundedEntry &&
        roundedEntry < roundedTP1 &&
        roundedTP1 < roundedTP2)) ||
    (direction === "SELL" &&
      !(roundedSL > roundedEntry &&
        roundedEntry > roundedTP1 &&
        roundedTP1 > roundedTP2))
  ) {
    return wait("FINAL PRICE VALIDATION FAILED");
  }

  // 16. Strategy description.

  const strategy = [
    "ELITEPIPS INTELLIGENCE 2.1",
    "H1 INSTITUTIONAL TREND",
    "M15 LIQUIDITY SWEEP",
    "M15 MARKET STRUCTURE SHIFT",
    "M5 DISPLACEMENT AFTER BOS",
    "M5 FAIR VALUE GAP",
    "FVG MIDPOINT ENTRY",
    "STRUCTURAL STOP LOSS",
    "TP1: 2.5R",
    "TP2: 4R",
    "H1 REGIME: " + h1Regime.regime,
    "M15 REGIME: " + m15Regime.regime,
    "M5 REGIME: " + m5Regime.regime,
    ...setup.reasons
  ];

  // 17. Confirmed analytical signal.

  return {
    status: "SIGNAL",
    reason:
      "INTELLIGENCE 2.1 - ALL STRATEGY CONDITIONS CONFIRMED",

    signal: {
      bot: "ELITEPIPS PRO",
      symbol: "XAUUSD",
      direction,

      entry: roundedEntry,
      stopLoss: roundedSL,
      takeProfit1: roundedTP1,
      takeProfit2: roundedTP2,

      riskReward: Number(
        (Math.abs(roundedTP1 - roundedEntry) / roundedRisk)
          .toFixed(2)
      ),

      score: setup.score,
      timeframe: "M5",
      strategy,
      createdAt: now
    }
  };
}
