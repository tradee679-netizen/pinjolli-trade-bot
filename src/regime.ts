
/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - REGIME ENGINE 4.0
 *
 * Detects:
 * - TREND
 * - RANGE
 * - HIGH_VOLATILITY
 * - UNCLEAR
 *
 * XAUUSD
 * Analysis only. No automatic trading.
 */

export interface RegimeCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type MarketRegime =
  | "TREND"
  | "RANGE"
  | "HIGH_VOLATILITY"
  | "UNCLEAR";

export interface RegimeMetrics {
  adx: number;
  atr: number;
  atrPercent: number;
  efficiency: number;
  emaSlopePercent: number;
  rangePercent: number;
  plusDI: number;
  minusDI: number;
}

export interface RegimeResult {
  regime: MarketRegime;
  type: MarketRegime;
  confidence: number;
  allowTrading: boolean;
  reason: string;
  metrics: RegimeMetrics;
}

const CONFIG = {
  MIN_CANDLES: 60,
  MAX_CANDLES: 250,

  ADX_PERIOD: 14,
  ATR_PERIOD: 14,

  EMA_FAST: 20,
  EMA_SLOW: 50,
  EMA_SLOPE_LOOKBACK: 5,

  TREND_ADX_MIN: 20,
  RANGE_ADX_MAX: 18,

  HIGH_VOLATILITY_ATR_PERCENT: 0.55,

  MIN_TREND_EFFICIENCY: 0.25,
  MIN_TREND_SLOPE_PERCENT: 0.015,

  MAX_RANGE_EFFICIENCY: 0.28,
  MAX_RANGE_SLOPE_PERCENT: 0.020,

  RANGE_LOOKBACK: 20
};

function isValid(value: number): boolean {
  return Number.isFinite(value);
}

function emptyMetrics(): RegimeMetrics {
  return {
    adx: 0,
    atr: 0,
    atrPercent: 0,
    efficiency: 0,
    emaSlopePercent: 0,
    rangePercent: 0,
    plusDI: 0,
    minusDI: 0
  };
}

function result(
  regime: MarketRegime,
  confidence: number,
  allowTrading: boolean,
  reason: string,
  metrics: RegimeMetrics
): RegimeResult {
  const safeConfidence = Math.max(
    0,
    Math.min(100, Math.round(confidence))
  );

  return {
    regime,
    type: regime,
    confidence: safeConfidence,
    allowTrading,
    reason,
    metrics
  };
}

function cleanCandles(
  input: RegimeCandle[]
): RegimeCandle[] {
  const unique = new Map<number, RegimeCandle>();

  for (const candle of input) {
    if (
      !isValid(candle.timestamp) ||
      !isValid(candle.open) ||
      !isValid(candle.high) ||
      !isValid(candle.low) ||
      !isValid(candle.close) ||
      candle.open <= 0 ||
      candle.high <= 0 ||
      candle.low <= 0 ||
      candle.close <= 0 ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.low > Math.min(candle.open, candle.close) ||
      candle.high < candle.low
    ) {
      continue;
    }

    const timestamp =
      candle.timestamp > 1e12
        ? Math.floor(candle.timestamp / 1000)
        : Math.floor(candle.timestamp);

    unique.set(timestamp, {
      ...candle,
      timestamp
    });
  }

  return [...unique.values()]
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-CONFIG.MAX_CANDLES);
}

function calculateEMA(
  values: number[],
  period: number
): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let value = values
    .slice(0, period)
    .reduce((sum, item) => sum + item, 0) / period;

  for (let i = period; i < values.length; i++) {
    value =
      values[i] * multiplier +
      value * (1 - multiplier);
  }

  return value;
}

function calculateATR(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length < period + 1) return NaN;

  const trueRanges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    trueRanges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  let value = trueRanges
    .slice(0, period)
    .reduce((sum, item) => sum + item, 0) / period;

  for (let i = period; i < trueRanges.length; i++) {
    value =
      (value * (period - 1) + trueRanges[i]) / period;
  }

  return value;
}

function calculateADX(
  candles: RegimeCandle[],
  period: number
): {
  adx: number;
  plusDI: number;
  minusDI: number;
} {
  if (candles.length < period * 2 + 2) {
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

    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;

    tr.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );

    plusDM.push(
      upMove > downMove && upMove > 0
        ? upMove
        : 0
    );

    minusDM.push(
      downMove > upMove && downMove > 0
        ? downMove
        : 0
    );
  }

  let smoothedTR = tr
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0);

  let smoothedPlus = plusDM
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0);

  let smoothedMinus = minusDM
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0);

  const dxValues: number[] = [];

  function calculateDX(): number {
    if (smoothedTR <= 0) return 0;

    const plus = 100 * smoothedPlus / smoothedTR;
    const minus = 100 * smoothedMinus / smoothedTR;

    const denominator = plus + minus;

    if (denominator <= 0) return 0;

    return 100 * Math.abs(plus - minus) / denominator;
  }

  dxValues.push(calculateDX());

  for (let i = period; i < tr.length; i++) {
    smoothedTR =
      smoothedTR - smoothedTR / period + tr[i];

    smoothedPlus =
      smoothedPlus - smoothedPlus / period + plusDM[i];

    smoothedMinus =
      smoothedMinus - smoothedMinus / period + minusDM[i];

    dxValues.push(calculateDX());
  }

  if (dxValues.length < period) {
    return {
      adx: NaN,
      plusDI: NaN,
      minusDI: NaN
    };
  }

  let adx = dxValues
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < dxValues.length; i++) {
    adx = (
      adx * (period - 1) + dxValues[i]
    ) / period;
  }

  const plusDI =
    smoothedTR > 0
      ? 100 * smoothedPlus / smoothedTR
      : 0;

  const minusDI =
    smoothedTR > 0
      ? 100 * smoothedMinus / smoothedTR
      : 0;

  return {
    adx,
    plusDI,
    minusDI
  };
}

function calculateEfficiency(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length < period + 1) return 0;

  const recent = candles.slice(-(period + 1));

  const netMove = Math.abs(
    recent[recent.length - 1].close -
    recent[0].close
  );

  let totalMovement = 0;

  for (let i = 1; i < recent.length; i++) {
    totalMovement += Math.abs(
      recent[i].close - recent[i - 1].close
    );
  }

  if (totalMovement <= 0) return 0;

  return Math.min(1, netMove / totalMovement);
}

function calculateRangePercent(
  candles: RegimeCandle[],
  period: number
): number {
  const recent = candles.slice(-period);

  if (!recent.length) return 0;

  const highest = Math.max(
    ...recent.map(c => c.high)
  );

  const lowest = Math.min(
    ...recent.map(c => c.low)
  );

  const close = recent[recent.length - 1].close;

  if (close <= 0) return 0;

  return ((highest - lowest) / close) * 100;
}

function calculateSlopePercent(
  candles: RegimeCandle[]
): number {
  const closes = candles.map(c => c.close);

  const lookback = CONFIG.EMA_SLOPE_LOOKBACK;

  if (
    closes.length <
    CONFIG.EMA_FAST + lookback + 1
  ) {
    return 0;
  }

  const currentEMA = calculateEMA(
    closes,
    CONFIG.EMA_FAST
  );

  const previousEMA = calculateEMA(
    closes.slice(0, -lookback),
    CONFIG.EMA_FAST
  );

  if (
    !isValid(currentEMA) ||
    !isValid(previousEMA) ||
    previousEMA === 0
  ) {
    return 0;
  }

  return (
    (currentEMA - previousEMA) /
    previousEMA
  ) * 100;
}

function calculateTrendConfidence(
  adx: number,
  efficiency: number,
  slopePercent: number
): number {
  const adxScore = Math.min(
    100,
    Math.max(0, (adx - 15) * 3)
  );

  const efficiencyScore = Math.min(
    100,
    efficiency * 200
  );

  const slopeScore = Math.min(
    100,
    Math.abs(slopePercent) * 2000
  );

  return (
    adxScore * 0.40 +
    efficiencyScore * 0.35 +
    slopeScore * 0.25
  );
}

/**
 * Main market regime detector.
 *
 * confidence is a technical quality score,
 * NOT a probability of winning a trade.
 */
export function detectMarketRegime(
  input: RegimeCandle[]
): RegimeResult {
  const candles = cleanCandles(input);

  if (candles.length < CONFIG.MIN_CANDLES) {
    return result(
      "UNCLEAR",
      0,
      false,
      "INSUFFICIENT CANDLE DATA",
      emptyMetrics()
    );
  }

  const closes = candles.map(c => c.close);

  const currentATR = calculateATR(
    candles,
    CONFIG.ATR_PERIOD
  );

  const adxData = calculateADX(
    candles,
    CONFIG.ADX_PERIOD
  );

  const efficiency = calculateEfficiency(
    candles,
    CONFIG.RANGE_LOOKBACK
  );

  const slopePercent = calculateSlopePercent(candles);

  const rangePercent = calculateRangePercent(
    candles,
    CONFIG.RANGE_LOOKBACK
  );

  const fastEMA = calculateEMA(
    closes,
    CONFIG.EMA_FAST
  );

  const slowEMA = calculateEMA(
    closes,
    CONFIG.EMA_SLOW
  );

  const latest = candles[candles.length - 1];

  const atrPercent =
    latest.close > 0
      ? (currentATR / latest.close) * 100
      : 0;

  const metrics: RegimeMetrics = {
    adx: adxData.adx,
    atr: currentATR,
    atrPercent,
    efficiency,
    emaSlopePercent: slopePercent,
    rangePercent,
    plusDI: adxData.plusDI,
    minusDI: adxData.minusDI
  };

  const values = [
    currentATR,
    adxData.adx,
    adxData.plusDI,
    adxData.minusDI,
    efficiency,
    slopePercent,
    rangePercent,
    fastEMA,
    slowEMA,
    atrPercent
  ];

  if (!values.every(isValid)) {
    return result(
      "UNCLEAR",
      0,
      false,
      "INDICATOR CALCULATION INVALID",
      metrics
    );
  }

  if (currentATR <= 0 || latest.close <= 0) {
    return result(
      "UNCLEAR",
      0,
      false,
      "INVALID ATR OR MARKET PRICE",
      metrics
    );
  }

  // 1. Extreme volatility protection.
  if (
    atrPercent >=
    CONFIG.HIGH_VOLATILITY_ATR_PERCENT
  ) {
    return result(
      "HIGH_VOLATILITY",
      Math.min(100, 70 + atrPercent * 20),
      false,
      "HIGH VOLATILITY - CAPITAL PROTECTION MODE",
      metrics
    );
  }

  // 2. Trend structure.
  const bullishAlignment =
    fastEMA > slowEMA &&
    latest.close > fastEMA &&
    adxData.plusDI > adxData.minusDI;

  const bearishAlignment =
    fastEMA < slowEMA &&
    latest.close < fastEMA &&
    adxData.minusDI > adxData.plusDI;

  const directionalAlignment =
    bullishAlignment || bearishAlignment;

  const trendConfidence = calculateTrendConfidence(
    adxData.adx,
    efficiency,
    slopePercent
  );

  if (
    adxData.adx >= CONFIG.TREND_ADX_MIN &&
    efficiency >= CONFIG.MIN_TREND_EFFICIENCY &&
    Math.abs(slopePercent) >=
      CONFIG.MIN_TREND_SLOPE_PERCENT &&
    directionalAlignment
  ) {
    return result(
      "TREND",
      trendConfidence,
      true,
      bullishAlignment
        ? "BULLISH TREND - EMA + ADX + DIRECTION CONFIRMED"
        : "BEARISH TREND - EMA + ADX + DIRECTION CONFIRMED",
      metrics
    );
  }

  // 3. Range detection.
  if (
    adxData.adx <= CONFIG.RANGE_ADX_MAX &&
    efficiency <= CONFIG.MAX_RANGE_EFFICIENCY &&
    Math.abs(slopePercent) <=
      CONFIG.MAX_RANGE_SLOPE_PERCENT
  ) {
    return result(
      "RANGE",
      Math.max(
        0,
        100 - adxData.adx * 2 - efficiency * 50
      ),
      false,
      "RANGE MARKET - TREND STRATEGY DISABLED",
      metrics
    );
  }

  // 4. No reliable market structure.
  return result(
    "UNCLEAR",
    Math.min(60, trendConfidence),
    false,
    "MARKET STRUCTURE UNCLEAR - WAIT FOR CONFIRMATION",
    metrics
  );
}
