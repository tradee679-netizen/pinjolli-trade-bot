
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.2
 * QUANTUM GOLD REGIME ENGINE
 *
 * Detects:
 * - TREND
 * - RANGE
 * - HIGH_VOLATILITY
 * - UNCLEAR
 *
 * Instrument: XAUUSD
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

export interface RegimeResult {
  regime: MarketRegime;
  confidence: number;
  allowTrading: boolean;
  reason: string;
  metrics: {
    adx: number;
    atr: number;
    atrPercent: number;
    emaFast: number;
    emaSlow: number;
    emaSlopePercent: number;
    efficiencyRatio: number;
    rangePercent: number;
  };
}

const CONFIG = {
  MIN_CANDLES: 60,
  MAX_CANDLES: 250,

  ADX_PERIOD: 14,
  ATR_PERIOD: 14,

  EMA_FAST: 20,
  EMA_SLOW: 50,
  EMA_SLOPE_LOOKBACK: 5,

  TREND_ADX_MIN: 22,
  RANGE_ADX_MAX: 17,

  HIGH_VOLATILITY_ATR_PERCENT: 0.45,

  MIN_TREND_EFFICIENCY: 0.30,
  MIN_TREND_SLOPE_PERCENT: 0.025,

  RANGE_EFFICIENCY_MAX: 0.25,
  RANGE_SLOPE_MAX: 0.015,

  RANGE_LOOKBACK: 20
};

function validNumber(value: number): boolean {
  return Number.isFinite(value);
}

function cleanCandles(
  input: RegimeCandle[]
): RegimeCandle[] {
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
      c.high >= c.low
    )
    .sort((a, b) => a.timestamp - b.timestamp)
    .filter((c, i, arr) =>
      i === 0 ||
      c.timestamp !== arr[i - 1].timestamp
    )
    .slice(-CONFIG.MAX_CANDLES);
}

/**
 * Builds the complete EMA series from one consistent
 * starting point. This allows a fair comparison between
 * current EMA and previous EMA values.
 */
function calculateEMASeries(
  values: number[],
  period: number
): number[] {
  const result = new Array<number>(
    values.length
  ).fill(NaN);

  if (
    period <= 0 ||
    values.length < period
  ) {
    return result;
  }

  const multiplier = 2 / (period + 1);

  let currentEMA =
    values
      .slice(0, period)
      .reduce((sum, value) => sum + value, 0) /
    period;

  result[period - 1] = currentEMA;

  for (let i = period; i < values.length; i++) {
    currentEMA =
      values[i] * multiplier +
      currentEMA * (1 - multiplier);

    result[i] = currentEMA;
  }

  return result;
}

function calculateEMA(
  values: number[],
  period: number
): number {
  const series = calculateEMASeries(
    values,
    period
  );

  return series[series.length - 1] ?? NaN;
}

function calculateTrueRanges(
  candles: RegimeCandle[]
): number[] {
  const result: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    result.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  return result;
}

function calculateATR(
  candles: RegimeCandle[],
  period: number
): number {
  const tr = calculateTrueRanges(candles);

  if (tr.length < period) {
    return NaN;
  }

  let currentATR =
    tr.slice(0, period).reduce(
      (sum, value) => sum + value,
      0
    ) / period;

  for (let i = period; i < tr.length; i++) {
    currentATR =
      (
        currentATR * (period - 1) +
        tr[i]
      ) / period;
  }

  return currentATR;
}

function calculateADX(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length < period * 2 + 1) {
    return NaN;
  }

  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const upMove =
      current.high - previous.high;

    const downMove =
      previous.low - current.low;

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

    tr.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  let smoothedTR = tr
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothedPlusDM = plusDM
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothedMinusDM = minusDM
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  const dxValues: number[] = [];

  for (let i = period - 1; i < tr.length; i++) {
    if (i >= period) {
      smoothedTR =
        smoothedTR -
        smoothedTR / period +
        tr[i];

      smoothedPlusDM =
        smoothedPlusDM -
        smoothedPlusDM / period +
        plusDM[i];

      smoothedMinusDM =
        smoothedMinusDM -
        smoothedMinusDM / period +
        minusDM[i];
    }

    if (smoothedTR <= 0) {
      dxValues.push(0);
      continue;
    }

    const plusDI =
      (smoothedPlusDM / smoothedTR) * 100;

    const minusDI =
      (smoothedMinusDM / smoothedTR) * 100;

    const denominator = plusDI + minusDI;

    const dx =
      denominator <= 0
        ? 0
        : (
            Math.abs(plusDI - minusDI) /
            denominator
          ) * 100;

    dxValues.push(dx);
  }

  if (dxValues.length < period) {
    return NaN;
  }

  let currentADX =
    dxValues
      .slice(0, period)
      .reduce((a, b) => a + b, 0) /
    period;

  for (let i = period; i < dxValues.length; i++) {
    currentADX =
      (
        currentADX * (period - 1) +
        dxValues[i]
      ) / period;
  }

  return currentADX;
}

function calculateEfficiencyRatio(
  closes: number[],
  period: number
): number {
  if (closes.length <= period) {
    return NaN;
  }

  const recent = closes.slice(-(period + 1));

  const netMovement = Math.abs(
    recent[recent.length - 1] - recent[0]
  );

  let totalMovement = 0;

  for (let i = 1; i < recent.length; i++) {
    totalMovement += Math.abs(
      recent[i] - recent[i - 1]
    );
  }

  if (totalMovement <= 0) {
    return 0;
  }

  return netMovement / totalMovement;
}

function calculateRangePercent(
  candles: RegimeCandle[],
  period: number,
  price: number
): number {
  const recent = candles.slice(-period);

  if (
    recent.length < period ||
    price <= 0
  ) {
    return NaN;
  }

  const highest = Math.max(
    ...recent.map(c => c.high)
  );

  const lowest = Math.min(
    ...recent.map(c => c.low)
  );

  return ((highest - lowest) / price) * 100;
}

function clamp(
  value: number,
  min: number,
  max: number
): number {
  return Math.max(
    min,
    Math.min(max, value)
  );
}

export function detectMarketRegime(
  input: RegimeCandle[]
): RegimeResult {
  const candles = cleanCandles(input);

  const unavailable = (
    reason: string
  ): RegimeResult => ({
    regime: "UNCLEAR",
    confidence: 0,
    allowTrading: false,
    reason,
    metrics: {
      adx: 0,
      atr: 0,
      atrPercent: 0,
      emaFast: 0,
      emaSlow: 0,
      emaSlopePercent: 0,
      efficiencyRatio: 0,
      rangePercent: 0
    }
  });

  if (candles.length < CONFIG.MIN_CANDLES) {
    return unavailable(
      "INSUFFICIENT CANDLE DATA"
    );
  }

  const closes = candles.map(c => c.close);
  const last = candles[candles.length - 1];

  const emaFastSeries = calculateEMASeries(
    closes,
    CONFIG.EMA_FAST
  );

  const emaFast =
    emaFastSeries[emaFastSeries.length - 1];

  const previousIndex =
    emaFastSeries.length -
    1 -
    CONFIG.EMA_SLOPE_LOOKBACK;

  const previousFast =
    previousIndex >= 0
      ? emaFastSeries[previousIndex]
      : NaN;

  const emaSlow = calculateEMA(
    closes,
    CONFIG.EMA_SLOW
  );

  const atr = calculateATR(
    candles,
    CONFIG.ATR_PERIOD
  );

  const adx = calculateADX(
    candles,
    CONFIG.ADX_PERIOD
  );

  const efficiency = calculateEfficiencyRatio(
    closes,
    20
  );

  const atrPercent =
    (atr / last.close) * 100;

  const emaSlopePercent =
    ((emaFast - previousFast) / last.close) * 100;

  const rangePercent = calculateRangePercent(
    candles,
    CONFIG.RANGE_LOOKBACK,
    last.close
  );

  const metrics = {
    adx,
    atr,
    atrPercent,
    emaFast,
    emaSlow,
    emaSlopePercent,
    efficiencyRatio: efficiency,
    rangePercent
  };

  if (
    !Object.values(metrics).every(validNumber) ||
    atr <= 0 ||
    last.close <= 0
  ) {
    return unavailable(
      "INVALID OR UNSTABLE MARKET DATA"
    );
  }

  // 1. Extreme volatility safety filter.
  if (
    atrPercent >=
    CONFIG.HIGH_VOLATILITY_ATR_PERCENT
  ) {
    return {
      regime: "HIGH_VOLATILITY",
      confidence: Math.round(
        clamp(70 + atrPercent * 10, 70, 99)
      ),
      allowTrading: false,
      reason:
        "VOLATILITY ABOVE SAFETY THRESHOLD",
      metrics
    };
  }

  // 2. Directional trend confirmation.
  const bullishAlignment =
    emaFast > emaSlow &&
    last.close > emaFast &&
    emaSlopePercent >
      CONFIG.MIN_TREND_SLOPE_PERCENT;

  const bearishAlignment =
    emaFast < emaSlow &&
    last.close < emaFast &&
    emaSlopePercent <
      -CONFIG.MIN_TREND_SLOPE_PERCENT;

  const trending =
    adx >= CONFIG.TREND_ADX_MIN &&
    efficiency >= CONFIG.MIN_TREND_EFFICIENCY &&
    (bullishAlignment || bearishAlignment);

  if (trending) {
    const confidence = Math.round(
      clamp(
        50 +
        (adx - CONFIG.TREND_ADX_MIN) * 1.2 +
        efficiency * 25,
        50,
        98
      )
    );

    return {
      regime: "TREND",
      confidence,
      allowTrading: true,
      reason: bullishAlignment
        ? "BULLISH TREND - EMA AND PRICE ALIGNMENT CONFIRMED"
        : "BEARISH TREND - EMA AND PRICE ALIGNMENT CONFIRMED",
      metrics
    };
  }

  // 3. Range detection.
  const ranging =
    adx <= CONFIG.RANGE_ADX_MAX &&
    efficiency <= CONFIG.RANGE_EFFICIENCY_MAX &&
    Math.abs(emaSlopePercent) <=
      CONFIG.RANGE_SLOPE_MAX;

  if (ranging) {
    return {
      regime: "RANGE",
      confidence: Math.round(
        clamp(
          60 + (CONFIG.RANGE_ADX_MAX - adx),
          60,
          95
        )
      ),
      allowTrading: false,
      reason:
        "LOW DIRECTIONAL STRENGTH - RANGE CONDITIONS",
      metrics
    };
  }

  // 4. No clear directional advantage.
  return {
    regime: "UNCLEAR",
    confidence: 35,
    allowTrading: false,
    reason:
      "MIXED MARKET CONDITIONS - WAIT FOR CONFIRMATION",
    metrics
  };
}
