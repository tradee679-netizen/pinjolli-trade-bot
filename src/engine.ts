
/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - INTELLIGENCE 3.0
 *
 * H1  : Institutional trend + market regime
 * M15 : External liquidity sweep + BOS
 * M5  : Displacement + Fair Value Gap retest
 *
 * XAUUSD | MANUAL MT5 ONLY
 * TP1: 2.5R | TP2: 4R
 *
 * No guaranteed profits. No automatic trading.
 */

import {
  detectMarketRegime,
  type RegimeCandle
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

interface SweepSetup {
  direction: Direction;
  sweepIndex: number;
  bosIndex: number;
  liquidityLevel: number;
  structureLevel: number;
  extreme: number;
}

interface FVGSetup {
  direction: Direction;
  low: number;
  high: number;
  displacementIndex: number;
  formationIndex: number;
}

const CONFIG = {
  MIN_H1_CANDLES: 120,
  MIN_M15_CANDLES: 120,
  MIN_M5_CANDLES: 120,

  EMA_FAST: 20,
  EMA_MIDDLE: 50,
  EMA_SLOW: 100,

  ATR_PERIOD: 14,

  MIN_H1_ADX: 18,
  MIN_REGIME_CONFIDENCE: 50,

  MAX_SPREAD: 0.75,

  MAX_H1_AGE: 7200,
  MAX_M15_AGE: 1800,
  MAX_M5_AGE: 600,
  MAX_FUTURE_SECONDS: 60,

  SWEEP_LOOKBACK: 16,
  STRUCTURE_LOOKBACK: 8,
  MAX_BOS_DELAY: 7,
  MAX_SWEEP_AGE: 12,

  MIN_DISPLACEMENT_ATR: 0.60,
  MIN_BODY_RATIO: 0.65,

  FVG_LOOKBACK: 10,
  MIN_FVG_ATR: 0.08,

  MAX_ENTRY_DISTANCE_ATR: 0.65,

  SL_ATR_BUFFER: 0.15,
  MIN_RISK_ATR: 0.50,
  MAX_RISK_ATR: 2.20,

  TP1_R: 2.5,
  TP2_R: 4.0,

  MIN_SCORE: 85
};

function wait(reason: string): EngineResult {
  return { status: "WAIT", reason };
}

function valid(value: number): boolean {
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
      valid(c.timestamp) &&
      valid(c.open) &&
      valid(c.high) &&
      valid(c.low) &&
      valid(c.close) &&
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

function atr(candles: Candle[], period = 14): number {
  if (candles.length < period + 1) return NaN;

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

  let value = ranges
    .slice(0, period)
    .reduce((sum, item) => sum + item, 0) / period;

  for (let i = period; i < ranges.length; i++) {
    value =
      (value * (period - 1) + ranges[i]) / period;
  }

  return value;
}

function candleBodyRatio(candle: Candle): number {
  const range = candle.high - candle.low;
  if (range <= 0) return 0;

  return Math.abs(candle.close - candle.open) / range;
}

function isBullish(candle: Candle): boolean {
  return candle.close > candle.open;
}

function isBearish(candle: Candle): boolean {
  return candle.close < candle.open;
}

function checkFreshness(
  candles: Candle[],
  maxAge: number,
  now: number,
  label: string
): string | null {
  if (candles.length === 0) {
    return `${label} DATA MISSING`;
  }

  const age = now - candles[candles.length - 1].timestamp;

  if (age < -CONFIG.MAX_FUTURE_SECONDS) {
    return `${label} CANDLE TIMESTAMP IS IN THE FUTURE`;
  }

  if (age > maxAge) {
    return `${label} DATA TOO OLD`;
  }

  return null;
}

function getH1Direction(
  candles: Candle[]
): Direction | null {
  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const middle = ema(closes, CONFIG.EMA_MIDDLE);
  const slow = ema(closes, CONFIG.EMA_SLOW);

  const previousFast = ema(
    closes.slice(0, -5),
    CONFIG.EMA_FAST
  );

  const last = candles[candles.length - 1];

  if (
    !valid(fast) ||
    !valid(middle) ||
    !valid(slow) ||
    !valid(previousFast)
  ) {
    return null;
  }

  const slope = fast - previousFast;

  if (
    fast > middle &&
    middle > slow &&
    last.close > fast &&
    slope > 0
  ) {
    return "BUY";
  }

  if (
    fast < middle &&
    middle < slow &&
    last.close < fast &&
    slope < 0
  ) {
    return "SELL";
  }

  return null;
}

/**
 * Find a liquidity sweep followed by a confirmed
 * internal structure break on a CLOSED M15 candle.
 */
function detectSweepAndBOS(
  candles: Candle[]
): SweepSetup | null {
  const latest = candles.length - 1;
  const firstSweep = Math.max(
    CONFIG.SWEEP_LOOKBACK + CONFIG.STRUCTURE_LOOKBACK,
    latest - CONFIG.MAX_SWEEP_AGE
  );

  for (
    let sweepIndex = latest - 2;
    sweepIndex >= firstSweep;
    sweepIndex--
  ) {
    const sweep = candles[sweepIndex];

    const externalStart = Math.max(
      0,
      sweepIndex - CONFIG.SWEEP_LOOKBACK
    );

    const external = candles.slice(
      externalStart,
      sweepIndex
    );

    if (external.length < CONFIG.SWEEP_LOOKBACK) {
      continue;
    }

    const liquidityLow = Math.min(
      ...external.map(c => c.low)
    );

    const liquidityHigh = Math.max(
      ...external.map(c => c.high)
    );

    const internalStart = Math.max(
      0,
      sweepIndex - CONFIG.STRUCTURE_LOOKBACK
    );

    const internal = candles.slice(
      internalStart,
      sweepIndex
    );

    if (internal.length < CONFIG.STRUCTURE_LOOKBACK) {
      continue;
    }

    const internalHigh = Math.max(
      ...internal.map(c => c.high)
    );

    const internalLow = Math.min(
      ...internal.map(c => c.low)
    );

    const bullishSweep =
      sweep.low < liquidityLow &&
      sweep.close > liquidityLow &&
      isBullish(sweep);

    const bearishSweep =
      sweep.high > liquidityHigh &&
      sweep.close < liquidityHigh &&
      isBearish(sweep);

    if (!bullishSweep && !bearishSweep) {
      continue;
    }

    const direction: Direction =
      bullishSweep ? "BUY" : "SELL";

    const structureLevel =
      direction === "BUY"
        ? internalHigh
        : internalLow;

    const lastBosIndex = Math.min(
      latest,
      sweepIndex + CONFIG.MAX_BOS_DELAY
    );

    for (
      let bosIndex = sweepIndex + 1;
      bosIndex <= lastBosIndex;
      bosIndex++
    ) {
      const bos = candles[bosIndex];

      const confirmed =
        direction === "BUY"
          ? bos.close > structureLevel && isBullish(bos)
          : bos.close < structureLevel && isBearish(bos);

      if (!confirmed) continue;

      return {
        direction,
        sweepIndex,
        bosIndex,
        liquidityLevel:
          direction === "BUY"
            ? liquidityLow
            : liquidityHigh,
        structureLevel,
        extreme:
          direction === "BUY"
            ? sweep.low
            : sweep.high
      };
    }
  }

  return null;
}

/**
 * Find a fresh three-candle Fair Value Gap.
 * The middle candle must be a strong displacement candle.
 */
function findFVG(
  candles: Candle[],
  direction: Direction,
  bosTimestamp: number,
  currentATR: number
): FVGSetup | null {
  const latest = candles.length - 1;
  const first = Math.max(2, latest - CONFIG.FVG_LOOKBACK);

  for (let i = latest; i >= first; i--) {
    const firstCandle = candles[i - 2];
    const displacement = candles[i - 1];
    const thirdCandle = candles[i];

    if (displacement.timestamp < bosTimestamp) {
      continue;
    }

    const body = Math.abs(
      displacement.close - displacement.open
    );

    const bodyRatio = candleBodyRatio(displacement);

    if (
      body < currentATR * CONFIG.MIN_DISPLACEMENT_ATR ||
      bodyRatio < CONFIG.MIN_BODY_RATIO
    ) {
      continue;
    }

    if (
      direction === "BUY" &&
      !isBullish(displacement)
    ) {
      continue;
    }

    if (
      direction === "SELL" &&
      !isBearish(displacement)
    ) {
      continue;
    }

    let low: number;
    let high: number;

    if (direction === "BUY") {
      low = firstCandle.high;
      high = thirdCandle.low;

      if (high <= low) continue;
    } else {
      low = thirdCandle.high;
      high = firstCandle.low;

      if (high <= low) continue;
    }

    if (high - low < currentATR * CONFIG.MIN_FVG_ATR) {
      continue;
    }

    // Reject a zone that has already been invalidated.
    let invalidated = false;

    for (let j = i + 1; j <= latest; j++) {
      if (
        direction === "BUY" &&
        candles[j].close < low
      ) {
        invalidated = true;
        break;
      }

      if (
        direction === "SELL" &&
        candles[j].close > high
      ) {
        invalidated = true;
        break;
      }
    }

    if (invalidated) continue;

    return {
      direction,
      low,
      high,
      displacementIndex: i - 1,
      formationIndex: i
    };
  }

  return null;
}

function calculateScore(
  direction: Direction,
  regimeConfidence: number,
  h1: Candle[],
  m15: Candle[],
  m5: Candle[],
  sweep: SweepSetup,
  zone: FVGSetup,
  currentATR: number
): number {
  let score = 0;

  // H1 trend alignment.
  score += 20;

  // Regime quality.
  score += Math.min(
    15,
    Math.round(regimeConfidence * 0.15)
  );

  // Liquidity sweep and reclaim.
  score += 15;

  // Confirmed M15 BOS.
  score += 15;

  const displacement =
    m5[zone.displacementIndex];

  const bodyRatio = candleBodyRatio(displacement);
  const displacementSize =
    Math.abs(displacement.close - displacement.open);

  if (
    displacementSize >= currentATR * 0.8 &&
    bodyRatio >= 0.75
  ) {
    score += 15;
  } else {
    score += 12;
  }

  // FVG quality.
  const gapSize = zone.high - zone.low;

  if (gapSize >= currentATR * 0.15) {
    score += 10;
  } else {
    score += 7;
  }

  // Price must remain close to the FVG midpoint.
  const midpoint = (zone.low + zone.high) / 2;
  const distance = Math.abs(
    m5[m5.length - 1].close - midpoint
  );

  if (distance <= currentATR * 0.20) {
    score += 10;
  } else {
    score += 6;
  }

  return Math.max(0, Math.min(100, score));
}

export function generateSignal(input: {
  h1: Candle[];
  m15: Candle[];
  m5: Candle[];
  spread: number;
}): EngineResult {
  const now = Math.floor(Date.now() / 1000);

  const h1 = cleanCandles(input.h1);
  const m15 = cleanCandles(input.m15);
  const m5 = cleanCandles(input.m5);

  // 1. Data validation.
  if (
    h1.length < CONFIG.MIN_H1_CANDLES ||
    m15.length < CONFIG.MIN_M15_CANDLES ||
    m5.length < CONFIG.MIN_M5_CANDLES
  ) {
    return wait("INSUFFICIENT CLOSED CANDLE DATA");
  }

  // 2. Freshness validation.
  const h1Fresh = checkFreshness(
    h1,
    CONFIG.MAX_H1_AGE,
    now,
    "H1"
  );

  if (h1Fresh) return wait(h1Fresh);

  const m15Fresh = checkFreshness(
    m15,
    CONFIG.MAX_M15_AGE,
    now,
    "M15"
  );

  if (m15Fresh) return wait(m15Fresh);

  const m5Fresh = checkFreshness(
    m5,
    CONFIG.MAX_M5_AGE,
    now,
    "M5"
  );

  if (m5Fresh) return wait(m5Fresh);

  // 3. Spread protection.
  if (
    !valid(input.spread) ||
    input.spread < 0 ||
    input.spread > CONFIG.MAX_SPREAD
  ) {
    return wait("SPREAD ABOVE MAXIMUM RISK LIMIT");
  }

  // 4. H1 market regime.
  const regimeCandles: RegimeCandle[] = h1.map(c => ({
    timestamp: c.timestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close
  }));

  const regime = detectMarketRegime(regimeCandles);

  if (!regime.allowTrading) {
    return wait(`H1 REGIME BLOCKED: ${regime.reason}`);
  }

  if (
    regime.confidence <
    CONFIG.MIN_REGIME_CONFIDENCE
  ) {
    return wait("H1 REGIME CONFIDENCE TOO LOW");
  }

  if (regime.metrics.adx < CONFIG.MIN_H1_ADX) {
    return wait("H1 TREND STRENGTH TOO WEAK");
  }

  // 5. H1 institutional direction.
  const h1Direction = getH1Direction(h1);

  if (!h1Direction) {
    return wait("H1 DIRECTION NOT CLEAR");
  }

  // 6. M15 liquidity sweep + BOS.
  const sweep = detectSweepAndBOS(m15);

  if (!sweep) {
    return wait(
      "WAITING FOR M15 LIQUIDITY SWEEP + CONFIRMED BOS"
    );
  }

  if (sweep.direction !== h1Direction) {
    return wait("M15 STRUCTURE CONFLICTS WITH H1 TREND");
  }

  // 7. M5 volatility measurement.
  const currentATR = atr(m5, CONFIG.ATR_PERIOD);

  if (!valid(currentATR) || currentATR <= 0) {
    return wait("M5 ATR DATA INVALID");
  }

  // 8. M5 displacement + fresh FVG.
  const bosTimestamp = m15[sweep.bosIndex].timestamp;

  const zone = findFVG(
    m5,
    sweep.direction,
    bosTimestamp,
    currentATR
  );

  if (!zone) {
    return wait(
      "WAITING FOR FRESH M5 DISPLACEMENT + VALID FVG"
    );
  }

  const latestM5 = m5[m5.length - 1];

  // 9. Wait for price to return to the FVG.
  const intersectsZone =
    latestM5.low <= zone.high &&
    latestM5.high >= zone.low;

  if (!intersectsZone) {
    return wait("WAITING FOR PRICE TO RETEST M5 FVG");
  }

  const entry = (zone.low + zone.high) / 2;

  const entryDistance = Math.abs(
    latestM5.close - entry
  );

  if (
    entryDistance >
    currentATR * CONFIG.MAX_ENTRY_DISTANCE_ATR
  ) {
    return wait("ENTRY TOO FAR FROM FVG MIDPOINT");
  }

  // 10. Structural stop loss.
  const stopLoss =
    sweep.direction === "BUY"
      ? Math.min(sweep.extreme, zone.low) -
        currentATR * CONFIG.SL_ATR_BUFFER
      : Math.max(sweep.extreme, zone.high) +
        currentATR * CONFIG.SL_ATR_BUFFER;

  if (
    sweep.direction === "BUY" &&
    stopLoss >= entry
  ) {
    return wait("INVALID BUY STOP LOSS STRUCTURE");
  }

  if (
    sweep.direction === "SELL" &&
    stopLoss <= entry
  ) {
    return wait("INVALID SELL STOP LOSS STRUCTURE");
  }

  // 11. Risk validation.
  const risk = Math.abs(entry - stopLoss);
  const riskATR = risk / currentATR;

  if (
    !valid(riskATR) ||
    riskATR < CONFIG.MIN_RISK_ATR ||
    riskATR > CONFIG.MAX_RISK_ATR
  ) {
    return wait("STOP LOSS DISTANCE OUTSIDE RISK LIMIT");
  }

  // 12. Take profit levels.
  const takeProfit1 =
    sweep.direction === "BUY"
      ? entry + risk * CONFIG.TP1_R
      : entry - risk * CONFIG.TP1_R;

  const takeProfit2 =
    sweep.direction === "BUY"
      ? entry + risk * CONFIG.TP2_R
      : entry - risk * CONFIG.TP2_R;

  // 13. Setup quality score.
  const score = calculateScore(
    sweep.direction,
    regime.confidence,
    h1,
    m15,
    m5,
    sweep,
    zone,
    currentATR
  );

  if (score < CONFIG.MIN_SCORE) {
    return wait(
      `SETUP QUALITY BELOW MINIMUM (${score}/100)`
    );
  }

  // 14. Final signal.
  const decimals = 2;

  const signal: Signal = {
    bot: "ELITEPIPS PRO",
    symbol: "XAUUSD",
    direction: sweep.direction,
    entry: Number(entry.toFixed(decimals)),
    stopLoss: Number(stopLoss.toFixed(decimals)),
    takeProfit1: Number(takeProfit1.toFixed(decimals)),
    takeProfit2: Number(takeProfit2.toFixed(decimals)),
    riskReward: CONFIG.TP2_R,
    score,
    timeframe: "M5",
    strategy: [
      "QUANTUM GOLD INTELLIGENCE 3.0",
      "H1 INSTITUTIONAL TREND ALIGNMENT",
      "H1 MARKET REGIME FILTER",
      "M15 EXTERNAL LIQUIDITY SWEEP",
      "M15 CONFIRMED BREAK OF STRUCTURE",
      "M5 DISPLACEMENT CONFIRMATION",
      "M5 FAIR VALUE GAP RETRACEMENT",
      "STRUCTURAL STOP LOSS",
      "TP1 2.5R",
      "TP2 4R",
      "SPREAD AND DATA FRESHNESS PROTECTION"
    ],
    createdAt: now
  };

  return {
    status: "SIGNAL",
    reason: "QUANTUM GOLD 3.0 SETUP CONFIRMED",
    signal
  };
}
