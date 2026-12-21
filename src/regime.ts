
/**
 * ELITEPIPS BOT PREMIUM
 * INTELLIGENCE 2.0
 * MARKET REGIME DETECTION ENGINE
 *
 * Detects:
 * - TREND
 * - RANGE
 * - HIGH_VOLATILITY
 * - UNCLEAR
 *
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
  ADX_PERIOD: 14,
  ATR_PERIOD: 14,
  EMA_FAST: 20,
  EMA_SLOW: 50,

  TREND_ADX_MIN: 22,
  RANGE_ADX_MAX: 17,

  HIGH_VOLATILITY_ATR_PERCENT: 0.45,
  MIN_TREND_EFFICIENCY: 0.30,
  MIN_TREND_SLOPE_PERCENT: 0.025,

  RANGE_EFFICIENCY_MAX: 0.25,
  RANGE_SLOPE_MAX: 0.015,

  RANGE_LOOKBACK: 20,
  MAX_CANDLES: 250
};

function validNumber(value: number): boolean {
  return Number.isFinite(value);
}

function cleanCandles(
  candles: RegimeCandle[]
): RegimeCandle[] {
  return candles
    .filter(c =>
      validNumber(c.timestamp) &&
      validNumber(c.open) &&
      validNumber(c.high) &&
      validNumber(c.low) &&
      validNumber(c.close) &&
      c.open > 0 &&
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

function calculateEMA(
  values: number[],
  period: number
): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let ema = values
    .slice(0, period)
    .reduce((sum, value) => sum + value, 0) / period;

  for (let i = period; i < values.length; i++) {
    ema =
      values[i] * multiplier +
      ema * (1 - multiplier);
  }

  return ema;
}

function calculateATR(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length <= period) return NaN;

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

  const recent = trueRanges.slice(-period);

  return recent.reduce((sum, value) => sum + value, 0) /
    recent.length;
}

function calculateADX(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length < period * 2 + 1) return NaN;

  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;

    plusDM.push(
      upMove > downMove && upMove > 0 ? upMove : 0
    );

    minusDM.push(
      downMove > upMove && downMove > 0 ? downMove : 0
    );

    tr.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  const dx: number[] = [];

  for (let i = period; i <= tr.length; i++) {
    const start = i - period;

    const sumTR = tr
      .slice(start, i)
      .reduce((a, b) => a + b, 0);

    if (sumTR <= 0) continue;

    const sumPlus = plusDM
      .slice(start, i)
      .reduce((a, b) => a + b, 0);

    const sumMinus = minusDM
      .slice(start, i)
      .reduce((a, b) => a + b, 0);

    const plusDI = (sumPlus / sumTR) * 100;
    const minusDI = (sumMinus / sumTR) * 100;

    const denominator = plusDI + minusDI;

    if (denominator === 0) {
      dx.push(0);
    } else {
      dx.push(
        Math.abs(plusDI - minusDI) /
        denominator * 100
      );
    }
  }

  if (dx.length < period) return NaN;

  return dx.slice(-period).reduce((a, b) => a + b, 0) /
    period;
}

function calculateEfficiencyRatio(
  closes: number[],
  period: number
): number {
  if (closes.length <= period) return NaN;

  const recent = closes.slice(-(period + 1));

  const netMovement = Math.abs(
    recent[recent.length - 1] - recent[0]
  );

  let totalMovement = 0;

  for (let i = 1; i < recent.length; i++) {
    totalMovement += Math.abs(recent[i] - recent[i - 1]);
  }

  if (totalMovement === 0) return 0;

  return netMovement / totalMovement;
}

function calculateRangePercent(
  candles: RegimeCandle[],
  period: number,
  price: number
): number {
  const recent = candles.slice(-period);

  const highest = Math.max(...recent.map(c => c.high));
  const lowest = Math.min(...recent.map(c => c.low));

  return ((highest - lowest) / price) * 100;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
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

  const emaFast = calculateEMA(
    closes,
    CONFIG.EMA_FAST
  );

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

  const previousFast = calculateEMA(
    closes.slice(0, -5),
    CONFIG.EMA_FAST
  );

  const efficiency = calculateEfficiencyRatio(
    closes,
    20
  );

  const atrPercent = (atr / last.close) * 100;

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
    atr <= 0
  ) {
    return unavailable(
      "INVALID OR UNSTABLE MARKET DATA"
    );
  }

  // Extreme volatility takes priority.
  if (
    atrPercent >=
    CONFIG.HIGH_VOLATILITY_ATR_PERCENT
  ) {
    return {
      regime: "HIGH_VOLATILITY",
      confidence: clamp(
        70 + atrPercent * 10,
        70,
        99
      ),
      allowTrading: false,
      reason:
        "VOLATILITY ABOVE SAFETY THRESHOLD",
      metrics
    };
  }

  const trending =
    adx >= CONFIG.TREND_ADX_MIN &&
    efficiency >= CONFIG.MIN_TREND_EFFICIENCY &&
    Math.abs(emaSlopePercent) >=
      CONFIG.MIN_TREND_SLOPE_PERCENT;

  if (trending) {
    const confidence = clamp(
      50 +
      (adx - CONFIG.TREND_ADX_MIN) * 1.2 +
      efficiency * 25,
      50,
      98
    );

    return {
      regime: "TREND",
      confidence: Math.round(confidence),
      allowTrading: true,
      reason:
        emaFast > emaSlow
          ? "BULLISH TREND CONDITIONS DETECTED"
          : emaFast < emaSlow
            ? "BEARISH TREND CONDITIONS DETECTED"
            : "TREND CONDITIONS DETECTED",
      metrics
    };
  }

  const ranging =
    adx <= CONFIG.RANGE_ADX_MAX &&
    efficiency <= CONFIG.RANGE_EFFICIENCY_MAX &&
    Math.abs(emaSlopePercent) <=
      CONFIG.RANGE_SLOPE_MAX;

  if (ranging) {
    return {
      regime: "RANGE",
      confidence: Math.round(
        clamp(60 + (CONFIG.RANGE_ADX_MAX - adx), 60, 95)
      ),
      allowTrading: false,
      reason:
        "LOW DIRECTIONAL STRENGTH - RANGE CONDITIONS",
      metrics
    };
  }

  return {
    regime: "UNCLEAR",
    confidence: 35,
    allowTrading: false,
    reason:
      "MIXED MARKET CONDITIONS - WAIT FOR CONFIRMATION",
    metrics
  };
}
