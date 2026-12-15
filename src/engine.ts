
export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export type Signal = "BUY" | "SELL" | "WAIT";
export type Timeframe = "M1" | "M5" | "M15" | "M30" | "H1" | "H4" | "D1";

export interface Evaluation {
  signal: Signal;
  setup: string;
  reason: string;
  warning: string;
  qualityScore: number;
  analysis: string;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  riskPercent: number;
  trend: string;
  rsi: number;
  atr: number;
  adx: number;
  buyScore: number;
  sellScore: number;
  marketStructure: string;
  htfTrend: string;
  overextended: boolean;
  earlyWarning: boolean;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  takeProfit3: number | null;
  timeframe: string;
  confirmationTimeframe: string;
  currentPrice: number;
}

export const HTF: Record<string, string> = {
  M1: "M15",
  M5: "M15",
  M15: "H1",
  M30: "H1",
  H1: "H4",
  H4: "D1",
  D1: "D1"
};

const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));

const round = (n: number, digits = 2) =>
  Number(n.toFixed(digits));

function validCandles(input: C[]): C[] {
  if (!Array.isArray(input)) return [];

  return input
    .filter(x =>
      x &&
      Number.isFinite(x.t) &&
      Number.isFinite(x.o) &&
      Number.isFinite(x.h) &&
      Number.isFinite(x.l) &&
      Number.isFinite(x.c) &&
      x.h >= x.l &&
      x.h >= Math.max(x.o, x.c) &&
      x.l <= Math.min(x.o, x.c)
    )
    .sort((a, b) => a.t - b.t)
    .filter((x, i, arr) => i === 0 || x.t !== arr[i - 1].t);
}

function ema(values: number[], period: number): number {
  if (values.length < period) return 0;

  const multiplier = 2 / (period + 1);
  let result = values[0];

  for (let i = 1; i < values.length; i++) {
    result = values[i] * multiplier + result * (1 - multiplier);
  }

  return result;
}

function rsi(values: number[], period = 14): number {
  if (values.length <= period) return 50;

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
    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return 100;

  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atr(candles: C[], period = 14): number {
  if (candles.length < period + 1) return 0;

  const trs: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    trs.push(Math.max(
      current.h - current.l,
      Math.abs(current.h - previous.c),
      Math.abs(current.l - previous.c)
    ));
  }

  let value = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < trs.length; i++) {
    value = (value * (period - 1) + trs[i]) / period;
  }

  return value;
}

function adx(candles: C[], period = 14): number {
  if (candles.length < period * 2 + 1) return 0;

  const dxValues: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const up = current.h - previous.h;
    const down = previous.l - current.l;

    const plusDM = up > down && up > 0 ? up : 0;
    const minusDM = down > up && down > 0 ? down : 0;

    const tr = Math.max(
      current.h - current.l,
      Math.abs(current.h - previous.c),
      Math.abs(current.l - previous.c)
    );

    if (tr <= 0) continue;

    const plusDI = 100 * plusDM / tr;
    const minusDI = 100 * minusDM / tr;
    const denominator = plusDI + minusDI;

    dxValues.push(
      denominator === 0
        ? 0
        : 100 * Math.abs(plusDI - minusDI) / denominator
    );
  }

  if (dxValues.length < period) return 0;

  let result =
    dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < dxValues.length; i++) {
    result = (result * (period - 1) + dxValues[i]) / period;
  }

  return result;
}

function getTrend(candles: C[]): string {
  if (candles.length < 30) return "NEUTRAL";

  const closes = candles.map(x => x.c);
  const fast = ema(closes.slice(-60), 9);
  const slow = ema(closes.slice(-100), 21);
  const last = closes[closes.length - 1];

  if (fast > slow && last > fast) return "BULLISH";
  if (fast < slow && last < fast) return "BEARISH";

  return "NEUTRAL";
}

function getStructure(candles: C[]): string {
  if (candles.length < 25) return "RANGE / NO BREAK";

  const recent = candles.slice(-4);
  const previous = candles.slice(-20, -4);

  if (!previous.length) return "RANGE / NO BREAK";

  const previousHigh = Math.max(...previous.map(x => x.h));
  const previousLow = Math.min(...previous.map(x => x.l));

  const last = recent[recent.length - 1];

  if (last.c > previousHigh) return "BULLISH BREAKOUT";
  if (last.c < previousLow) return "BEARISH BREAKOUT";

  const highs = recent.map(x => x.h);
  const lows = recent.map(x => x.l);

  if (
    highs[highs.length - 1] > highs[0] &&
    lows[lows.length - 1] > lows[0]
  ) return "BULLISH TREND";

  if (
    highs[highs.length - 1] < highs[0] &&
    lows[lows.length - 1] < lows[0]
  ) return "BEARISH TREND";

  return "RANGE / NO BREAK";
}

function getCandleMomentum(candles: C[]) {
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const body = Math.abs(last.c - last.o);
  const range = Math.max(last.h - last.l, 0.000001);
  const bodyRatio = body / range;

  const bullish = last.c > last.o;
  const bearish = last.c < last.o;

  const bullishEngulf =
    bullish &&
    previous.c < previous.o &&
    last.c > previous.o &&
    last.o < previous.c;

  const bearishEngulf =
    bearish &&
    previous.c > previous.o &&
    last.c < previous.o &&
    last.o > previous.c;

  const upperWick = last.h - Math.max(last.o, last.c);
  const lowerWick = Math.min(last.o, last.c) - last.l;

  return {
    bullish,
    bearish,
    bodyRatio,
    bullishEngulf,
    bearishEngulf,
    bullishRejection: lowerWick > body * 1.3 && bullish,
    bearishRejection: upperWick > body * 1.3 && bearish
  };
}

function emptyResult(timeframe: string): Evaluation {
  return {
    signal: "WAIT",
    setup: "NONE",
    reason: "Not enough valid market data.",
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: 0,
    analysis: "Insufficient candle history.",
    entry: null,
    sl: null,
    tp1: null,
    tp2: null,
    tp3: null,
    riskPercent: 0.5,
    trend: "NEUTRAL",
    rsi: 50,
    atr: 0,
    adx: 0,
    buyScore: 0,
    sellScore: 0,
    marketStructure: "RANGE / NO BREAK",
    htfTrend: "NEUTRAL",
    overextended: false,
    earlyWarning: false,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    takeProfit3: null,
    timeframe,
    confirmationTimeframe: HTF[timeframe] || "H1",
    currentPrice: 0
  };
}

export function evaluate(
  inputCandles: C[],
  inputHigherCandles: C[],
  timeframe: string
): Evaluation {
  const candles = validCandles(inputCandles);
  const higher = validCandles(inputHigherCandles);

  if (candles.length < 60) return emptyResult(timeframe);

  const closes = candles.map(x => x.c);
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const price = last.c;
  const fastEMA = ema(closes.slice(-80), 9);
  const midEMA = ema(closes.slice(-120), 21);
  const slowEMA = ema(closes.slice(-180), 50);

  const rsiValue = rsi(closes);
  const atrValue = atr(candles);
  const adxValue = adx(candles);

  const htfTrend = getTrend(higher);
  const trend = getTrend(candles);
  const structure = getStructure(candles);
  const candle = getCandleMomentum(candles);

  if (atrValue <= 0) return emptyResult(timeframe);

  const previousRSI = rsi(closes.slice(0, -1));
  const rsiRising = rsiValue > previousRSI;
  const rsiFalling = rsiValue < previousRSI;

  const emaBullish = fastEMA > midEMA && midEMA > slowEMA;
  const emaBearish = fastEMA < midEMA && midEMA < slowEMA;

  const priceAboveFast = price > fastEMA;
  const priceBelowFast = price < fastEMA;

  const recent = candles.slice(-12);
  const recentHigh = Math.max(...recent.map(x => x.h));
  const recentLow = Math.min(...recent.map(x => x.l));

  const bullishSweep =
    last.l < Math.min(...candles.slice(-8, -1).map(x => x.l)) &&
    last.c > last.l + (last.h - last.l) * 0.55;

  const bearishSweep =
    last.h > Math.max(...candles.slice(-8, -1).map(x => x.h)) &&
    last.c < last.l + (last.h - last.l) * 0.45;

  const bullishBreak = structure === "BULLISH BREAKOUT";
  const bearishBreak = structure === "BEARISH BREAKOUT";

  const overextended =
    Math.abs(price - fastEMA) > atrValue * 2.2 ||
    Math.abs(rsiValue - 50) > 38;

  // QUANTUM-INSPIRED MULTI-FACTOR SCORING
  // Combines independent market evidence into directional scores.

  let buy = 0;
  let sell = 0;

  // 1. EMA trend alignment
  if (emaBullish) buy += 18;
  if (emaBearish) sell += 18;

  if (priceAboveFast) buy += 7;
  if (priceBelowFast) sell += 7;

  // 2. Higher timeframe context
  if (htfTrend === "BULLISH") buy += 12;
  if (htfTrend === "BEARISH") sell += 12;

  // 3. RSI momentum
  if (rsiValue >= 52 && rsiValue <= 68) buy += 12;
  if (rsiValue <= 48 && rsiValue >= 32) sell += 12;

  if (rsiRising && rsiValue < 48) buy += 7;
  if (rsiFalling && rsiValue > 52) sell += 7;

  if (rsiValue < 25 && rsiRising) buy += 9;
  if (rsiValue > 75 && rsiFalling) sell += 9;

  // 4. Market structure
  if (structure.includes("BULLISH")) buy += 14;
  if (structure.includes("BEARISH")) sell += 14;

  if (bullishBreak) buy += 8;
  if (bearishBreak) sell += 8;

  // 5. Candle confirmation
  if (candle.bullish) buy += candle.bodyRatio > 0.55 ? 9 : 4;
  if (candle.bearish) sell += candle.bodyRatio > 0.55 ? 9 : 4;

  if (candle.bullishEngulf) buy += 9;
  if (candle.bearishEngulf) sell += 9;

  if (candle.bullishRejection || bullishSweep) buy += 8;
  if (candle.bearishRejection || bearishSweep) sell += 8;

  // 6. ADX trend strength
  if (adxValue >= 20) {
    if (emaBullish) buy += 6;
    if (emaBearish) sell += 6;
  }

  // 7. Early reversal detection
  const bullishWeakening =
    trend === "BEARISH" &&
    rsiRising &&
    (bullishSweep || candle.bullishRejection || priceAboveFast);

  const bearishWeakening =
    trend === "BULLISH" &&
    rsiFalling &&
    (bearishSweep || candle.bearishRejection || priceBelowFast);

  if (bullishWeakening) buy += 12;
  if (bearishWeakening) sell += 12;

  // 8. Avoid chasing exhausted moves
  if (overextended) {
    if (buy > sell) buy -= 12;
    if (sell > buy) sell -= 12;
  }

  // Normalize
  buy = clamp(Math.round(buy), 0, 100);
  sell = clamp(Math.round(sell), 0, 100);

  const difference = Math.abs(buy - sell);
  const direction = buy > sell ? "BUY" : "SELL";
  const winningScore = Math.max(buy, sell);

  const bullishTrigger =
    bullishBreak ||
    bullishSweep ||
    candle.bullishEngulf ||
    candle.bullishRejection ||
    (priceAboveFast && rsiRising);

  const bearishTrigger =
    bearishBreak ||
    bearishSweep ||
    candle.bearishEngulf ||
    candle.bearishRejection ||
    (priceBelowFast && rsiFalling);

  // EARLY SIGNALS: lower threshold, clearly separated from confirmation.
  const earlyBuy =
    buy >= 37 &&
    buy - sell >= 7 &&
    bullishTrigger &&
    !overextended;

  const earlySell =
    sell >= 37 &&
    sell - buy >= 7 &&
    bearishTrigger &&
    !overextended;

  const earlyWarning = earlyBuy || earlySell;

  // CONFIRMED SIGNALS
  // HTF disagreement reduces confidence but does not automatically block.
  const htfConflict =
    (direction === "BUY" && htfTrend === "BEARISH") ||
    (direction === "SELL" && htfTrend === "BULLISH");

  let confirmationThreshold = timeframe === "M1" ? 68 : 61;

  if (timeframe === "M1") confirmationThreshold += 4;
  if (htfConflict) confirmationThreshold += 9;

  const hasTrigger = direction === "BUY" ? bullishTrigger : bearishTrigger;

  const confirmed =
    winningScore >= confirmationThreshold &&
    difference >= 13 &&
    hasTrigger &&
    !overextended &&
    (adxValue >= 12 || bullishSweep || bearishSweep);

  let signal: Signal = "WAIT";
  let setup = "NONE";
  let reason = "No sufficiently strong directional setup.";

  if (confirmed) {
    signal = direction as Signal;
    setup = `CONFIRMED ${direction}`;
    reason = `${direction} confirmed by multi-factor market analysis.`;
  } else if (earlyBuy) {
    setup = "POTENTIAL BUY";
    reason = "Early bullish momentum detected. Waiting for confirmation.";
  } else if (earlySell) {
    setup = "POTENTIAL SELL";
    reason = "Early bearish momentum detected. Waiting for confirmation.";
  } else if (overextended) {
    reason = "Price is extended. Avoid chasing the move.";
  } else if (difference < 7) {
    reason = "BUY and SELL evidence are too close.";
  }

  // ATR-BASED TRADE LEVELS
  let entry: number | null = null;
  let sl: number | null = null;
  let tp1: number | null = null;
  let tp2: number | null = null;
  let tp3: number | null = null;

  if (signal !== "WAIT") {
    entry = price;

    const stopDistance = atrValue * 1.35;

    if (signal === "BUY") {
      sl = entry - stopDistance;
      tp1 = entry + stopDistance * 1.0;
      tp2 = entry + stopDistance * 1.6;
      tp3 = entry + stopDistance * 2.3;
    } else {
      sl = entry + stopDistance;
      tp1 = entry - stopDistance * 1.0;
      tp2 = entry - stopDistance * 1.6;
      tp3 = entry - stopDistance * 2.3;
    }

    entry = round(entry, 3);
    sl = round(sl, 3);
    tp1 = round(tp1, 3);
    tp2 = round(tp2, 3);
    tp3 = round(tp3, 3);
  }

  const qualityScore = clamp(
    Math.round(winningScore * 0.7 + Math.min(difference, 30)),
    0,
    100
  );

  const warning =
    signal === "WAIT"
      ? "No confirmed trade. Protect capital and wait."
      : htfConflict
        ? "Counter-trend signal. Use reduced risk and extra confirmation."
        : "Check spread, execution and risk before entering.";

  const analysis = [
    `Market structure: ${structure}`,
    `HTF trend: ${htfTrend}`,
    `BUY score: ${buy}`,
    `SELL score: ${sell}`,
    `ADX: ${round(adxValue)}`,
    `RSI: ${round(rsiValue)}`,
    `ATR: ${round(atrValue, 3)}`,
    `Overextended: ${overextended}`,
    `Early reversal watch: ${bullishWeakening || bearishWeakening}`,
    `Early warning: ${earlyWarning}`,
    `Timeframe: ${timeframe}`,
    `Reason: ${reason}`
  ].join("\n");

  return {
    signal,
    setup,
    reason,
    warning,
    qualityScore,
    analysis,
    entry,
    sl,
    tp1,
    tp2,
    tp3,
    riskPercent: htfConflict ? 0.25 : 0.5,
    trend,
    rsi: round(rsiValue),
    atr: round(atrValue, 3),
    adx: round(adxValue),
    buyScore: buy,
    sellScore: sell,
    marketStructure: structure,
    htfTrend,
    overextended,
    earlyWarning,
    stopLoss: sl,
    takeProfit1: tp1,
    takeProfit2: tp2,
    takeProfit3: tp3,
    timeframe,
    confirmationTimeframe: HTF[timeframe] || "H1",
    currentPrice: price
  };
}
