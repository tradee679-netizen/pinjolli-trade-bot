
/**
 * ELITEPIPS BOT PREMIUM
 * QUANTUM GOLD - H1 REGIME ENGINE 5.2
 *
 * H1: Market regime and directional bias
 * Strong trend: 4/4 directional votes.
 * Early trend: 3/4 or 4/4 with quality filters.
 *
 * Direction is returned as structured data.
 * Manual MT5 only. No guaranteed profits.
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

export type RegimeDirection = "BUY" | "SELL";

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
  direction: RegimeDirection | null;
  confidence: number;
  allowTrading: boolean;
  reason: string;
  metrics: RegimeMetrics;
}

const CFG = {
  MIN_CANDLES: 60,
  MAX_CANDLES: 250,
  ADX_PERIOD: 14,
  ATR_PERIOD: 14,
  EMA_FAST: 20,
  EMA_SLOW: 50,
  SLOPE_LOOKBACK: 5,

  STRONG_ADX: 20,
  STRONG_EFFICIENCY: 0.25,
  STRONG_SLOPE: 0.015,

  EARLY_ADX: 12.5,
  EARLY_EFFICIENCY: 0.045,
  EARLY_SHORT_EFFICIENCY: 0.04,
  EARLY_PARTIAL_SHORT_EFFICIENCY: 0.08,
  EARLY_SLOPE: 0.006,
  EARLY_DI_GAP: 3,

  RANGE_ADX: 14,
  RANGE_EFFICIENCY: 0.12,
  RANGE_SLOPE: 0.006,

  HIGH_VOLATILITY_ATR_PERCENT: 0.55,
  RANGE_LOOKBACK: 20
};

const valid = (n: number): boolean => Number.isFinite(n);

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

function makeResult(
  regime: MarketRegime,
  confidence: number,
  allowTrading: boolean,
  reason: string,
  metrics: RegimeMetrics,
  direction: RegimeDirection | null = null
): RegimeResult {
  return {
    regime,
    type: regime,
    direction: allowTrading ? direction : null,
    confidence: Math.max(
      0,
      Math.min(100, Math.round(confidence))
    ),
    allowTrading,
    reason,
    metrics
  };
}

function clean(input: RegimeCandle[]): RegimeCandle[] {
  const map = new Map<number, RegimeCandle>();

  for (const c of input) {
    if (
      !valid(c.timestamp) ||
      !valid(c.open) ||
      !valid(c.high) ||
      !valid(c.low) ||
      !valid(c.close) ||
      c.open <= 0 ||
      c.close <= 0 ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) ||
      c.high < c.low
    ) {
      continue;
    }

    const timestamp = c.timestamp > 1e12
      ? Math.floor(c.timestamp / 1000)
      : Math.floor(c.timestamp);

    map.set(timestamp, { ...c, timestamp });
  }

  return [...map.values()]
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-CFG.MAX_CANDLES);
}

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const multiplier = 2 / (period + 1);

  let value = values
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    value =
      values[i] * multiplier +
      value * (1 - multiplier);
  }

  return value;
}

function atr(
  candles: RegimeCandle[],
  period: number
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

  let value = tr
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < tr.length; i++) {
    value =
      (value * (period - 1) + tr[i]) / period;
  }

  return value;
}

function adx(
  candles: RegimeCandle[],
  period: number
) {
  if (candles.length < period * 2 + 2) {
    return {
      adx: NaN,
      plusDI: NaN,
      minusDI: NaN
    };
  }

  const tr: number[] = [];
  const plus: number[] = [];
  const minus: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];

    const up = c.high - p.high;
    const down = p.low - c.low;

    tr.push(Math.max(
      c.high - c.low,
      Math.abs(c.high - p.close),
      Math.abs(c.low - p.close)
    ));

    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);
  }

  let smoothTR = tr
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothPlus = plus
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  let smoothMinus = minus
    .slice(0, period)
    .reduce((a, b) => a + b, 0);

  const dx: number[] = [];

  const getDX = (): number => {
    if (smoothTR <= 0) return 0;

    const p = 100 * smoothPlus / smoothTR;
    const m = 100 * smoothMinus / smoothTR;

    return p + m <= 0
      ? 0
      : 100 * Math.abs(p - m) / (p + m);
  };

  dx.push(getDX());

  for (let i = period; i < tr.length; i++) {
    smoothTR =
      smoothTR - smoothTR / period + tr[i];

    smoothPlus =
      smoothPlus - smoothPlus / period + plus[i];

    smoothMinus =
      smoothMinus - smoothMinus / period + minus[i];

    dx.push(getDX());
  }

  if (dx.length < period) {
    return {
      adx: NaN,
      plusDI: NaN,
      minusDI: NaN
    };
  }

  let value = dx
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < dx.length; i++) {
    value =
      (value * (period - 1) + dx[i]) / period;
  }

  return {
    adx: value,
    plusDI: smoothTR > 0
      ? 100 * smoothPlus / smoothTR
      : 0,
    minusDI: smoothTR > 0
      ? 100 * smoothMinus / smoothTR
      : 0
  };
}

function efficiency(
  candles: RegimeCandle[],
  period: number
): number {
  if (candles.length < period + 1) return 0;

  const recent = candles.slice(-(period + 1));

  const net = Math.abs(
    recent[recent.length - 1].close -
    recent[0].close
  );

  let movement = 0;

  for (let i = 1; i < recent.length; i++) {
    movement += Math.abs(
      recent[i].close - recent[i - 1].close
    );
  }

  return movement > 0
    ? Math.min(1, net / movement)
    : 0;
}

function slopePercent(
  candles: RegimeCandle[]
): number {
  const closes = candles.map(c => c.close);
  const lookback = CFG.SLOPE_LOOKBACK;

  if (
    closes.length <
    CFG.EMA_FAST + lookback + 1
  ) {
    return 0;
  }

  const current = ema(closes, CFG.EMA_FAST);
  const previous = ema(
    closes.slice(0, -lookback),
    CFG.EMA_FAST
  );

  if (
    !valid(current) ||
    !valid(previous) ||
    previous === 0
  ) {
    return 0;
  }

  return ((current - previous) / previous) * 100;
}

function calculateConfidence(
  adxValue: number,
  efficiencyValue: number,
  slope: number,
  aligned: boolean,
  strong: boolean
): number {
  return Math.min(
    100,
    30 +
    Math.min(
      100,
      Math.max(0, (adxValue - 12) * 5)
    ) * 0.25 +
    Math.min(
      100,
      efficiencyValue * 250
    ) * 0.30 +
    Math.min(
      100,
      Math.abs(slope) * 4000
    ) * 0.20 +
    (aligned ? 15 : 0) +
    (strong ? 10 : 0)
  );
}

export function detectMarketRegime(
  input: RegimeCandle[]
): RegimeResult {
  const candles = clean(input);

  if (candles.length < CFG.MIN_CANDLES) {
    return makeResult(
      "UNCLEAR",
      0,
      false,
      `INSUFFICIENT CANDLE DATA | RECEIVED=${candles.length}`,
      emptyMetrics()
    );
  }

  const closes = candles.map(c => c.close);
  const last = candles[candles.length - 1];

  const currentATR = atr(candles, CFG.ATR_PERIOD);
  const directional = adx(candles, CFG.ADX_PERIOD);

  const eff20 = efficiency(candles, 20);
  const eff10 = efficiency(candles, 10);
  const slope = slopePercent(candles);

  const fast = ema(closes, CFG.EMA_FAST);
  const slow = ema(closes, CFG.EMA_SLOW);

  const atrPercent =
    currentATR / last.close * 100;

  const recent = candles.slice(-CFG.RANGE_LOOKBACK);

  const rangePercent = (
    (
      Math.max(...recent.map(c => c.high)) -
      Math.min(...recent.map(c => c.low))
    ) / last.close
  ) * 100;

  const metrics: RegimeMetrics = {
    adx: directional.adx,
    atr: currentATR,
    atrPercent,
    efficiency: eff20,
    emaSlopePercent: slope,
    rangePercent,
    plusDI: directional.plusDI,
    minusDI: directional.minusDI
  };

  const allValid = [
    currentATR,
    directional.adx,
    directional.plusDI,
    directional.minusDI,
    eff20,
    eff10,
    slope,
    fast,
    slow,
    atrPercent,
    rangePercent
  ].every(valid);

  if (
    !allValid ||
    currentATR <= 0 ||
    last.close <= 0
  ) {
    return makeResult(
      "UNCLEAR",
      0,
      false,
      "INDICATOR CALCULATION INVALID",
      metrics
    );
  }

  const emaBullish = fast > slow;
  const emaBearish = fast < slow;

  const priceBullish = last.close > fast;
  const priceBearish = last.close < fast;

  const diBullish =
    directional.plusDI > directional.minusDI;

  const diBearish =
    directional.minusDI > directional.plusDI;

  const slopeBullish = slope > 0;
  const slopeBearish = slope < 0;

  const bullishVotes = [
    emaBullish,
    priceBullish,
    diBullish,
    slopeBullish
  ].filter(Boolean).length;

  const bearishVotes = [
    emaBearish,
    priceBearish,
    diBearish,
    slopeBearish
  ].filter(Boolean).length;

  const diagnostic = [
    `ADX=${directional.adx.toFixed(2)}`,
    `EFF20=${eff20.toFixed(3)}`,
    `EFF10=${eff10.toFixed(3)}`,
    `SLOPE=${slope.toFixed(4)}%`,
    `EMA20/50=${emaBullish
      ? "BULLISH"
      : emaBearish
        ? "BEARISH"
        : "FLAT"}`,
    `PRICE=${priceBullish
      ? "ABOVE_EMA20"
      : priceBearish
        ? "BELOW_EMA20"
        : "AT_EMA20"}`,
    `DI=+${directional.plusDI.toFixed(2)}/-${directional.minusDI.toFixed(2)}`,
    `H1_VOTES=BUY:${bullishVotes}/4 SELL:${bearishVotes}/4`,
    `ATR%=${atrPercent.toFixed(3)}`
  ].join(" | ");

  if (
    atrPercent >=
    CFG.HIGH_VOLATILITY_ATR_PERCENT
  ) {
    return makeResult(
      "HIGH_VOLATILITY",
      0,
      false,
      `HIGH VOLATILITY - CAPITAL PROTECTION | ${diagnostic}`,
      metrics
    );
  }

  const strongBullish = bullishVotes === 4;
  const strongBearish = bearishVotes === 4;
  const aligned = strongBullish || strongBearish;

  const strong =
    directional.adx >= CFG.STRONG_ADX &&
    eff20 >= CFG.STRONG_EFFICIENCY &&
    Math.abs(slope) >= CFG.STRONG_SLOPE &&
    aligned;

  if (strong) {
    const direction: RegimeDirection =
      strongBullish ? "BUY" : "SELL";

    return makeResult(
      "TREND",
      calculateConfidence(
        directional.adx,
        eff20,
        slope,
        true,
        true
      ),
      true,
      direction === "BUY"
        ? "CONFIRMED BULLISH H1 TREND"
        : "CONFIRMED BEARISH H1 TREND",
      metrics,
      direction
    );
  }

  const diGap = Math.abs(
    directional.plusDI - directional.minusDI
  );

  const earlyBullish = bullishVotes >= 3;
  const earlyBearish = bearishVotes >= 3;

  const fullAlignment =
    bullishVotes === 4 || bearishVotes === 4;

  /*
   * 4/4 alignment:
   * Existing efficiency confirmation is preserved.
   *
   * 3/4 alignment:
   * Allow either sufficient medium-term efficiency
   * or stronger short-term efficiency.
   * Other quality filters remain mandatory.
   */
  const efficiencyConfirmed = fullAlignment
    ? (
        eff20 >= CFG.EARLY_EFFICIENCY ||
        eff10 >= CFG.EARLY_SHORT_EFFICIENCY
      )
    : (
        eff20 >= CFG.EARLY_EFFICIENCY ||
        eff10 >= CFG.EARLY_PARTIAL_SHORT_EFFICIENCY
      );

  const earlyQuality =
    directional.adx >= CFG.EARLY_ADX &&
    efficiencyConfirmed &&
    Math.abs(slope) >= CFG.EARLY_SLOPE &&
    diGap >= CFG.EARLY_DI_GAP;

  if (
    earlyQuality &&
    (earlyBullish !== earlyBearish)
  ) {
    const direction: RegimeDirection =
      earlyBullish ? "BUY" : "SELL";

    const votes = earlyBullish
      ? bullishVotes
      : bearishVotes;

    return makeResult(
      "TREND",
      calculateConfidence(
        directional.adx,
        Math.max(eff20, eff10),
        slope,
        true,
        false
      ),
      true,
      direction === "BUY"
        ? `EARLY BULLISH H1 BIAS (${votes}/4 VOTES) - M15/M5 CONFIRMATION REQUIRED`
        : `EARLY BEARISH H1 BIAS (${votes}/4 VOTES) - M15/M5 CONFIRMATION REQUIRED`,
      metrics,
      direction
    );
  }

  if (
    directional.adx <= CFG.RANGE_ADX &&
    eff20 <= CFG.RANGE_EFFICIENCY &&
    Math.abs(slope) <= CFG.RANGE_SLOPE
  ) {
    return makeResult(
      "RANGE",
      0,
      false,
      `RANGE MARKET - TRADING BLOCKED | ${diagnostic}`,
      metrics
    );
  }

  return makeResult(
    "UNCLEAR",
    0,
    false,
    `MARKET STRUCTURE UNCLEAR - WAIT FOR CONFIRMATION | ${diagnostic}`,
    metrics
  );
}
