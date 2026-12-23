
/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - INTELLIGENCE 4.8
 *
 * H1: Direction + market regime 4.8
 * M15: Liquidity sweep + confirmed BOS
 * M5: Displacement + FVG + retest + rejection
 *
 * XAUUSD | MANUAL MT5 ONLY
 * TP1: 2.5R | TP2: 4R
 *
 * No guaranteed profits.
 * No automatic trading.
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
  structureLevel: number;
  extreme: number;
  sweepQuality: number;
  bosStrength: number;
}

interface FVGSetup {
  direction: Direction;
  low: number;
  high: number;
  displacementIndex: number;
  formationIndex: number;
  retestIndex: number;
  gapATR: number;
  rejectionStrength: number;
}

const CONFIG = {
  MIN_H1_CANDLES: 120,
  MIN_M15_CANDLES: 120,
  MIN_M5_CANDLES: 120,

  EMA_FAST: 20,
  EMA_MIDDLE: 50,
  ATR_PERIOD: 14,

  // Must match regime.ts EARLY_ADX: 12.5
  MIN_H1_ADX: 12.5,
  MIN_REGIME_CONFIDENCE: 50,

  MAX_SPREAD: 0.75,

  MAX_H1_AGE: 7200,
  MAX_M15_AGE: 1800,
  MAX_M5_AGE: 600,
  MAX_FUTURE_SECONDS: 60,

  M15_SECONDS: 900,

  SWEEP_LOOKBACK: 20,
  STRUCTURE_LOOKBACK: 8,
  MAX_BOS_DELAY: 8,
  MAX_SWEEP_AGE: 16,

  MIN_DISPLACEMENT_ATR: 0.55,
  MIN_BODY_RATIO: 0.65,

  FVG_LOOKBACK: 16,
  MIN_FVG_ATR: 0.08,

  MAX_ENTRY_DISTANCE_ATR: 0.45,
  MAX_RETEST_AGE: 4,

  SL_ATR_BUFFER: 0.15,
  MIN_RISK_ATR: 0.50,
  MAX_RISK_ATR: 2.20,

  TP1_R: 2.5,
  TP2_R: 4.0,

  MIN_SCORE: 75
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
    : Math.floor(value);
}

function cleanCandles(input: Candle[]): Candle[] {
  const unique = new Map<number, Candle>();

  for (const candle of input) {
    if (
      !valid(candle.timestamp) ||
      !valid(candle.open) ||
      !valid(candle.high) ||
      !valid(candle.low) ||
      !valid(candle.close) ||
      candle.open <= 0 ||
      candle.high <= 0 ||
      candle.low <= 0 ||
      candle.close <= 0 ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.low > Math.min(candle.open, candle.close) ||
      candle.high < candle.low ||
      candle.isOpen === true
    ) continue;

    const timestamp = normalizeTimestamp(candle.timestamp);

    unique.set(timestamp, {
      ...candle,
      timestamp
    });
  }

  return [...unique.values()].sort(
    (a, b) => a.timestamp - b.timestamp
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
  if (!candles.length) return `${label} DATA MISSING`;

  const age = now - candles[candles.length - 1].timestamp;

  if (age < -CONFIG.MAX_FUTURE_SECONDS) {
    return `${label} CANDLE TIMESTAMP IS IN THE FUTURE`;
  }

  if (age > maxAge) return `${label} DATA TOO OLD`;

  return null;
}

function getH1Direction(candles: Candle[]): Direction | null {
  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const middle = ema(closes, CONFIG.EMA_MIDDLE);
  const previousFast = ema(
    closes.slice(0, -5),
    CONFIG.EMA_FAST
  );

  const last = candles[candles.length - 1];

  if (
    !valid(fast) ||
    !valid(middle) ||
    !valid(previousFast)
  ) return null;

  const slope = fast - previousFast;

  if (fast > middle && last.close > fast && slope > 0) {
    return "BUY";
  }

  if (fast < middle && last.close < fast && slope < 0) {
    return "SELL";
  }

  return null;
}

/**
 * H1 4.8 already validates the directional votes.
 * Use its approved bullish/bearish regime instead of
 * rejecting a valid 3/4 early trend with a second strict filter.
 */
function getApprovedRegimeDirection(
  reason: string
): Direction | null {
  const normalized = reason.trim().toUpperCase();

  if (
    normalized.startsWith("CONFIRMED BULLISH H1 TREND") ||
    normalized.startsWith("EARLY BULLISH H1 BIAS")
  ) {
    return "BUY";
  }

  if (
    normalized.startsWith("CONFIRMED BEARISH H1 TREND") ||
    normalized.startsWith("EARLY BEARISH H1 BIAS")
  ) {
    return "SELL";
  }

  return null;
}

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

    const external = candles.slice(
      sweepIndex - CONFIG.SWEEP_LOOKBACK,
      sweepIndex
    );

    const internal = candles.slice(
      sweepIndex - CONFIG.STRUCTURE_LOOKBACK,
      sweepIndex
    );

    if (
      external.length !== CONFIG.SWEEP_LOOKBACK ||
      internal.length !== CONFIG.STRUCTURE_LOOKBACK
    ) continue;

    const liquidityLow = Math.min(...external.map(c => c.low));
    const liquidityHigh = Math.max(...external.map(c => c.high));

    const internalHigh = Math.max(...internal.map(c => c.high));
    const internalLow = Math.min(...internal.map(c => c.low));

    const range = Math.max(sweep.high - sweep.low, 0.000001);

    const bullishSweep =
      sweep.low < liquidityLow &&
      sweep.close > liquidityLow &&
      isBullish(sweep);

    const bearishSweep =
      sweep.high > liquidityHigh &&
      sweep.close < liquidityHigh &&
      isBearish(sweep);

    if (!bullishSweep && !bearishSweep) continue;

    const direction: Direction = bullishSweep ? "BUY" : "SELL";

    const structureLevel =
      direction === "BUY" ? internalHigh : internalLow;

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

      const sweepWick =
        direction === "BUY"
          ? liquidityLow - sweep.low
          : sweep.high - liquidityHigh;

      const sweepQuality = Math.min(
        1,
        Math.max(0, sweepWick / range)
      );

      const bosDistance =
        direction === "BUY"
          ? bos.close - structureLevel
          : structureLevel - bos.close;

      const bosStrength = Math.max(
        0,
        bosDistance / Math.max(bos.high - bos.low, 0.000001)
      );

      return {
        direction,
        sweepIndex,
        bosIndex,
        structureLevel,
        extreme: direction === "BUY" ? sweep.low : sweep.high,
        sweepQuality,
        bosStrength
      };
    }
  }

  return null;
}

function findFVG(
  candles: Candle[],
  direction: Direction,
  bosCloseTimestamp: number,
  currentATR: number
): FVGSetup | null {
  const latest = candles.length - 1;
  const first = Math.max(2, latest - CONFIG.FVG_LOOKBACK);

  for (let i = latest - 1; i >= first; i--) {
    const firstCandle = candles[i - 2];
    const displacement = candles[i - 1];
    const formation = candles[i];

    if (displacement.timestamp < bosCloseTimestamp) continue;

    const body = Math.abs(
      displacement.close - displacement.open
    );

    const bodyRatio = candleBodyRatio(displacement);

    if (
      body < currentATR * CONFIG.MIN_DISPLACEMENT_ATR ||
      bodyRatio < CONFIG.MIN_BODY_RATIO
    ) continue;

    if (
      direction === "BUY" && !isBullish(displacement)
    ) continue;

    if (
      direction === "SELL" && !isBearish(displacement)
    ) continue;

    let low: number;
    let high: number;

    if (direction === "BUY") {
      low = firstCandle.high;
      high = formation.low;
      if (high <= low) continue;
    } else {
      low = formation.high;
      high = firstCandle.low;
      if (high <= low) continue;
    }

    const gapSize = high - low;

    if (gapSize < currentATR * CONFIG.MIN_FVG_ATR) continue;

    const gapATR = gapSize / currentATR;

    const earliestRetest = Math.max(
      i + 1,
      latest - CONFIG.MAX_RETEST_AGE
    );

    for (
      let retestIndex = latest;
      retestIndex >= earliestRetest;
      retestIndex--
    ) {
      const retest = candles[retestIndex];

      let invalidated = false;

      for (let j = i + 1; j <= retestIndex; j++) {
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

      const intersects =
        retest.low <= high &&
        retest.high >= low;

      if (!intersects) continue;

      const midpoint = (low + high) / 2;

      const rejection =
        direction === "BUY"
          ? isBullish(retest) && retest.close >= midpoint
          : isBearish(retest) && retest.close <= midpoint;

      if (!rejection) continue;

      const distance = Math.abs(retest.close - midpoint);

      if (distance > currentATR * CONFIG.MAX_ENTRY_DISTANCE_ATR) {
        continue;
      }

      return {
        direction,
        low,
        high,
        displacementIndex: i - 1,
        formationIndex: i,
        retestIndex,
        gapATR,
        rejectionStrength: candleBodyRatio(retest)
      };
    }
  }

  return null;
}

function calculateScore(
  regimeConfidence: number,
  sweep: SweepSetup,
  m5: Candle[],
  zone: FVGSetup,
  currentATR: number,
  spread: number
): number {
  const displacement = m5[zone.displacementIndex];

  const body = Math.abs(
    displacement.close - displacement.open
  );

  const bodyATR = body / currentATR;
  const bodyRatio = candleBodyRatio(displacement);
  const retestAge = m5.length - 1 - zone.retestIndex;

  const regimePoints = Math.min(
    20,
    Math.max(0, regimeConfidence * 0.20)
  );

  const sweepPoints = Math.min(
    12,
    Math.max(0, sweep.sweepQuality * 12)
  );

  const bosPoints = Math.min(
    12,
    Math.max(0, sweep.bosStrength * 12)
  );

  const displacementPoints = Math.min(
    18,
    Math.max(0, (bodyATR / 1.2) * 12) +
    Math.min(6, bodyRatio * 6)
  );

  const fvgPoints = Math.min(
    12,
    Math.max(0, (zone.gapATR / 0.25) * 12)
  );

  const rejectionPoints = Math.min(
    12,
    Math.max(0, zone.rejectionStrength * 12)
  );

  const freshnessPoints = retestAge === 0 ? 8 :
    retestAge <= 2 ? 6 : 4;

  const spreadPoints =
    spread <= 0.25 ? 6 :
    spread <= 0.45 ? 4 :
    spread <= 0.60 ? 2 : 0;

  const total =
    regimePoints +
    sweepPoints +
    bosPoints +
    displacementPoints +
    fvgPoints +
    rejectionPoints +
    freshnessPoints +
    spreadPoints;

  return Math.max(0, Math.min(100, Math.round(total)));
}

export function generateSignal(input: {
  h1: Candle[];
  m15: Candle[];
  m5: Candle[];
  spread: number;
  bid?: number;
  ask?: number;
}): EngineResult {
  const now = Math.floor(Date.now() / 1000);

  const h1 = cleanCandles(input.h1);
  const m15 = cleanCandles(input.m15);
  const m5 = cleanCandles(input.m5);

  if (
    h1.length < CONFIG.MIN_H1_CANDLES ||
    m15.length < CONFIG.MIN_M15_CANDLES ||
    m5.length < CONFIG.MIN_M5_CANDLES
  ) {
    return wait("INSUFFICIENT CLOSED CANDLE DATA");
  }

  const h1Fresh = checkFreshness(
    h1, CONFIG.MAX_H1_AGE, now, "H1"
  );
  if (h1Fresh) return wait(h1Fresh);

  const m15Fresh = checkFreshness(
    m15, CONFIG.MAX_M15_AGE, now, "M15"
  );
  if (m15Fresh) return wait(m15Fresh);

  const m5Fresh = checkFreshness(
    m5, CONFIG.MAX_M5_AGE, now, "M5"
  );
  if (m5Fresh) return wait(m5Fresh);

  if (
    !valid(input.spread) ||
    input.spread < 0 ||
    input.spread > CONFIG.MAX_SPREAD
  ) {
    return wait("SPREAD ABOVE MAXIMUM RISK LIMIT");
  }

  const hasBidAsk =
    valid(input.bid ?? NaN) &&
    valid(input.ask ?? NaN) &&
    (input.bid ?? 0) > 0 &&
    (input.ask ?? 0) >= (input.bid ?? 0);

  if (
    input.bid !== undefined ||
    input.ask !== undefined
  ) {
    if (!hasBidAsk) {
      return wait("INVALID BID/ASK QUOTE");
    }

    const quoteSpread = input.ask! - input.bid!;

    if (
      Math.abs(quoteSpread - input.spread) > 0.02
    ) {
      return wait("BID/ASK SPREAD VALIDATION FAILED");
    }
  }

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

  if (regime.confidence < CONFIG.MIN_REGIME_CONFIDENCE) {
    return wait("H1 REGIME CONFIDENCE TOO LOW");
  }

  if (
    !valid(regime.metrics.adx) ||
    regime.metrics.adx < CONFIG.MIN_H1_ADX
  ) {
    return wait("H1 TREND STRENGTH TOO WEAK");
  }

  // H1 4.8 directional decision.
  // Early 3/4 vote bias is accepted only when H1 regime approves it.
  const approvedDirection =
    getApprovedRegimeDirection(regime.reason);

  const h1Direction =
    approvedDirection ?? getH1Direction(h1);

  if (!h1Direction) {
    return wait("H1 DIRECTION NOT CLEAR");
  }

  const sweep = detectSweepAndBOS(m15);

  if (!sweep) {
    return wait("WAITING FOR M15 LIQUIDITY SWEEP + CONFIRMED BOS");
  }

  if (sweep.direction !== h1Direction) {
    return wait("M15 STRUCTURE CONFLICTS WITH H1 TREND");
  }

  const currentATR = atr(m5, CONFIG.ATR_PERIOD);

  if (!valid(currentATR) || currentATR <= 0) {
    return wait("M5 ATR DATA INVALID");
  }

  const bosCloseTimestamp =
    m15[sweep.bosIndex].timestamp + CONFIG.M15_SECONDS;

  const zone = findFVG(
    m5,
    sweep.direction,
    bosCloseTimestamp,
    currentATR
  );

  if (!zone) {
    return wait(
      "WAITING FOR POST-BOS M5 DISPLACEMENT + VALID FVG RETEST"
    );
  }

  const latestM5 = m5[m5.length - 1];

  // BUY enters at ASK; SELL enters at BID.
  // Close fallback is retained for backward compatibility.
  const entry = hasBidAsk
    ? sweep.direction === "BUY"
      ? input.ask!
      : input.bid!
    : latestM5.close;

  if (!valid(entry) || entry <= 0) {
    return wait("INVALID ENTRY PRICE");
  }

  const midpoint = (zone.low + zone.high) / 2;

  if (
    Math.abs(entry - midpoint) >
    currentATR * CONFIG.MAX_ENTRY_DISTANCE_ATR
  ) {
    return wait("LIVE ENTRY PRICE MOVED TOO FAR FROM FVG RETEST");
  }

  if (
    sweep.direction === "BUY" &&
    latestM5.close < zone.low
  ) {
    return wait("BUY FVG INVALIDATED");
  }

  if (
    sweep.direction === "SELL" &&
    latestM5.close > zone.high
  ) {
    return wait("SELL FVG INVALIDATED");
  }

  const stopLoss =
    sweep.direction === "BUY"
      ? Math.min(sweep.extreme, zone.low) -
        currentATR * CONFIG.SL_ATR_BUFFER
      : Math.max(sweep.extreme, zone.high) +
        currentATR * CONFIG.SL_ATR_BUFFER;

  if (
    (sweep.direction === "BUY" && stopLoss >= entry) ||
    (sweep.direction === "SELL" && stopLoss <= entry)
  ) {
    return wait("INVALID STRUCTURAL STOP LOSS");
  }

  const risk = Math.abs(entry - stopLoss);
  const riskATR = risk / currentATR;

  if (
    !valid(riskATR) ||
    riskATR < CONFIG.MIN_RISK_ATR ||
    riskATR > CONFIG.MAX_RISK_ATR
  ) {
    return wait("STOP LOSS DISTANCE OUTSIDE RISK LIMIT");
  }

  const takeProfit1 =
    sweep.direction === "BUY"
      ? entry + risk * CONFIG.TP1_R
      : entry - risk * CONFIG.TP1_R;

  const takeProfit2 =
    sweep.direction === "BUY"
      ? entry + risk * CONFIG.TP2_R
      : entry - risk * CONFIG.TP2_R;

  const score = calculateScore(
    regime.confidence,
    sweep,
    m5,
    zone,
    currentATR,
    input.spread
  );

  if (score < CONFIG.MIN_SCORE) {
    return wait(`SETUP QUALITY BELOW MINIMUM (${score}/100)`);
  }

  if (
    !valid(takeProfit1) ||
    !valid(takeProfit2) ||
    !valid(stopLoss) ||
    takeProfit1 <= 0 ||
    takeProfit2 <= 0
  ) {
    return wait("FINAL PRICE VALIDATION FAILED");
  }

  const signal: Signal = {
    bot: "ELITEPIPS PRO",
    symbol: "XAUUSD",
    direction: sweep.direction,
    entry: Number(entry.toFixed(2)),
    stopLoss: Number(stopLoss.toFixed(2)),
    takeProfit1: Number(takeProfit1.toFixed(2)),
    takeProfit2: Number(takeProfit2.toFixed(2)),
    riskReward: CONFIG.TP2_R,
    score,
    timeframe: "M5",
    strategy: [
      "QUANTUM GOLD INTELLIGENCE 4.8",
      "H1 REGIME 4.8 - FOUR VOTE DIRECTIONAL VALIDATION",
      "H1 EARLY TREND 3/4 VOTE APPROVAL",
      "H1 ADX STRENGTH VALIDATION",
      "M15 EXTERNAL LIQUIDITY SWEEP",
      "M15 CONFIRMED BREAK OF STRUCTURE",
      "M15 BOS CLOSE TIME VALIDATION",
      "M5 POST-BOS DISPLACEMENT",
      "M5 THREE-CANDLE FAIR VALUE GAP",
      "M5 EXTENDED FVG RETEST WINDOW",
      "M5 DIRECTIONAL REJECTION",
      hasBidAsk
        ? "LIVE BID ASK EXECUTION-SIDE ENTRY REFERENCE"
        : "CANDLE CLOSE ENTRY FALLBACK - QUOTE NOT PROVIDED",
      "EVIDENCE-BASED SETUP QUALITY SCORE",
      "STRUCTURAL STOP LOSS",
      "TP1 2.5R",
      "TP2 4R",
      "SPREAD AND DATA FRESHNESS PROTECTION",
      "MANUAL MT5 EXECUTION ONLY"
    ],
    createdAt: now
  };

  return {
    status: "SIGNAL",
    reason: "QUANTUM GOLD 4.8 SETUP CONFIRMED",
    signal
  };
}
