
/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - REGIME ENGINE 4.2
 *
 * H1 MARKET REGIME + FULL DIAGNOSTICS
 *
 * Detects:
 * - TREND (confirmed)
 * - TREND (early development)
 * - RANGE
 * - HIGH_VOLATILITY
 * - UNCLEAR
 *
 * XAUUSD
 * Analysis only. No automatic trading.
 *
 * Confidence is a technical quality score,
 * NOT a probability of winning.
 *
 * 4.2:
 * - Adds detailed H1 WAIT diagnostics.
 * - Keeps all existing 4.1 trading thresholds.
 * - Does not force BUY or SELL signals.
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

  // Confirmed trend
  STRONG_ADX_MIN: 20,
  STRONG_EFFICIENCY_MIN: 0.25,
  STRONG_SLOPE_MIN: 0.015,

  // Earlier trend detection
  EARLY_ADX_MIN: 17,
  EARLY_EFFICIENCY_MIN: 0.18,
  EARLY_SLOPE_MIN: 0.006,

  // Range protection
  RANGE_ADX_MAX: 17,
  MAX_RANGE_EFFICIENCY: 0.25,
  MAX_RANGE_SLOPE_PERCENT: 0.012,

  HIGH_VOLATILITY_ATR_PERCENT: 0.55,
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
  return {
    regime,
    type: regime,
    confidence: Math.max(
      0,
      Math.min(100, Math.round(confidence))
    ),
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
      upMove > downMove && upMove > 0 ? upMove : 0
    );

    minusDM.push(
      downMove > upMove && downMove > 0 ? downMove : 0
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

  function getDX(): number {
    if (smoothedTR <= 0) return 0;

    const plus = 100 * smoothedPlus / smoothedTR;
    const minus = 100 * smoothedMinus / smoothedTR;

    const denominator = plus + minus;

    if (denominator <= 0) return 0;

    return 100 * Math.abs(plus - minus) / denominator;
  }

  dxValues.push(getDX());

  for (let i = period; i < tr.length; i++) {
    smoothedTR =
      smoothedTR - smoothedTR / period + tr[i];

    smoothedPlus =
      smoothedPlus - smoothedPlus / period + plusDM[i];

    smoothedMinus =
      smoothedMinus - smoothedMinus / period + minusDM[i];

    dxValues.push(getDX());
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
    adx =
      (adx * (period - 1) + dxValues[i]) / period;
  }

  return {
    adx,
    plusDI:
      smoothedTR > 0
        ? 100 * smoothedPlus / smoothedTR
        : 0,
    minusDI:
      smoothedTR > 0
        ? 100 * smoothedMinus / smoothedTR
        : 0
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

  const highest = Math.max(...recent.map(c => c.high));
  const lowest = Math.min(...recent.map(c => c.low));
  const close = recent[recent.length - 1].close;

  if (close <= 0) return 0;

  return ((highest - lowest) / close) * 100;
}

function calculateSlopePercent(
  candles: RegimeCandle[]
): number {
  const closes = candles.map(c => c.close);
  const lookback = CONFIG.EMA_SLOPE_LOOKBACK;

  if (closes.length < CONFIG.EMA_FAST + lookback + 1) {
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
    (currentEMA - previousEMA) / previousEMA
  ) * 100;
}

function calculateConfidence(
  adx: number,
  efficiency: number,
  slopePercent: number,
  aligned: boolean,
  strong: boolean
): number {
  const adxScore = Math.min(
    100,
    Math.max(0, (adx - 12) * 5)
  );

  const efficiencyScore = Math.min(
    100,
    efficiency * 250
  );

  const slopeScore = Math.min(
    100,
    Math.abs(slopePercent) * 4000
  );

  const alignmentBonus = aligned ? 15 : 0;
  const strongBonus = strong ? 10 : 0;

  return Math.min(
    100,
    30 +
    adxScore * 0.25 +
    efficiencyScore * 0.30 +
    slopeScore * 0.20 +
    alignmentBonus +
    strongBonus
  );
}

/**
 * H1 diagnostic report.
 * Displays measured indicator values when regime is blocked.
 */
function diagnosticSummary(
  metrics: RegimeMetrics,
  fastEMA: number,
  slowEMA: number,
  latestClose: number
): string {
  const emaState =
    fastEMA > slowEMA
      ? "BULLISH"
      : fastEMA < slowEMA
        ? "BEARISH"
        : "FLAT";

  const priceState =
    latestClose > fastEMA
      ? "ABOVE_EMA20"
      : latestClose < fastEMA
        ? "BELOW_EMA20"
        : "AT_EMA20";

  const diState =
    metrics.plusDI > metrics.minusDI
      ? "BUY"
      : metrics.minusDI > metrics.plusDI
        ? "SELL"
        : "EVEN";

  const slopeState =
    metrics.emaSlopePercent > 0
      ? "UP"
      : metrics.emaSlopePercent < 0
        ? "DOWN"
        : "FLAT";

  const alignment =
    emaState === "BULLISH" &&
    priceState === "ABOVE_EMA20" &&
    diState === "BUY" &&
    slopeState === "UP"
      ? "BULLISH"
      : emaState === "BEARISH" &&
        priceState === "BELOW_EMA20" &&
        diState === "SELL" &&
        slopeState === "DOWN"
        ? "BEARISH"
        : "NOT ALIGNED";

  return [
    `ADX=${metrics.adx.toFixed(2)} (early>=17)`,
    `EFF=${metrics.efficiency.toFixed(3)} (early>=0.180)`,
    `SLOPE=${metrics.emaSlopePercent.toFixed(4)}% (early abs>=0.0060%)`,
    `EMA20/50=${emaState}`,
    `PRICE=${priceState}`,
    `DI=${diState} (+${metrics.plusDI.toFixed(2)}/-${metrics.minusDI.toFixed(2)})`,
    `SLOPE_DIRECTION=${slopeState}`,
    `ALIGNMENT=${alignment}`,
    `ATR%=${metrics.atrPercent.toFixed(3)}`
  ].join(" | ");
}

/**
 * Main market regime detector.
 *
 * The 4.1 entry filters remain unchanged.
 * This version adds diagnostics only.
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
      `INSUFFICIENT CANDLE DATA | RECEIVED=${candles.length} | REQUIRED=${CONFIG.MIN_CANDLES}`,
      emptyMetrics()
    );
  }

  const closes = candles.map(c => c.close);
  const latest = candles[candles.length - 1];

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

  // 1. Protect capital during extreme volatility.
  if (
    atrPercent >= CONFIG.HIGH_VOLATILITY_ATR_PERCENT
  ) {
    return result(
      "HIGH_VOLATILITY",
      0,
      false,
      `HIGH VOLATILITY - CAPITAL PROTECTION MODE | ${diagnosticSummary(metrics, fastEMA, slowEMA, latest.close)}`,
      metrics
    );
  }

  // 2. Directional alignment.
  const bullishAlignment =
    fastEMA > slowEMA &&
    latest.close > fastEMA &&
    adxData.plusDI > adxData.minusDI &&
    slopePercent > 0;

  const bearishAlignment =
    fastEMA < slowEMA &&
    latest.close < fastEMA &&
    adxData.minusDI > adxData.plusDI &&
    slopePercent < 0;

  const directionalAlignment =
    bullishAlignment || bearishAlignment;

  // 3. Strong confirmed trend.
  const strongTrend =
    adxData.adx >= CONFIG.STRONG_ADX_MIN &&
    efficiency >= CONFIG.STRONG_EFFICIENCY_MIN &&
    Math.abs(slopePercent) >=
      CONFIG.STRONG_SLOPE_MIN &&
    directionalAlignment;

  if (strongTrend) {
    const confidence = calculateConfidence(
      adxData.adx,
      efficiency,
      slopePercent,
      true,
      true
    );

    return result(
      "TREND",
      confidence,
      true,
      bullishAlignment
        ? "CONFIRMED BULLISH TREND - H1 STRUCTURE ALIGNED"
        : "CONFIRMED BEARISH TREND - H1 STRUCTURE ALIGNED",
      metrics
    );
  }

  // 4. Earlier trend development.
  const earlyTrend =
    adxData.adx >= CONFIG.EARLY_ADX_MIN &&
    efficiency >= CONFIG.EARLY_EFFICIENCY_MIN &&
    Math.abs(slopePercent) >=
      CONFIG.EARLY_SLOPE_MIN &&
    directionalAlignment;

  if (earlyTrend) {
    const confidence = calculateConfidence(
      adxData.adx,
      efficiency,
      slopePercent,
      true,
      false
    );

    return result(
      "TREND",
      confidence,
      true,
      bullishAlignment
        ? "EARLY BULLISH TREND - DIRECTIONAL ALIGNMENT DEVELOPING"
        : "EARLY BEARISH TREND - DIRECTIONAL ALIGNMENT DEVELOPING",
      metrics
    );
  }

  // 5. Sideways market protection.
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
      `RANGE MARKET - TREND STRATEGY DISABLED | ${diagnosticSummary(metrics, fastEMA, slowEMA, latest.close)}`,
      metrics
    );
  }

  // 6. No reliable direction.
  return result(
    "UNCLEAR",
    0,
    false,
    `MARKET STRUCTURE UNCLEAR - WAIT FOR CONFIRMATION | ${diagnosticSummary(metrics, fastEMA, slowEMA, latest.close)}`,
    metrics
  );
}
