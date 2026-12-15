
export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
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

type Signal = "BUY" | "SELL" | "WAIT";

interface TrendData {
  ema20: number;
  ema50: number;
  ema200: number | null;
  bullish: boolean;
  bearish: boolean;
}

interface Evaluation {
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
}

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

const avg = (values: number[]) =>
  values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : 0;

function ema(values: number[], period: number): number {
  if (values.length < period) return avg(values);
  const k = 2 / (period + 1);
  let result = avg(values.slice(0, period));

  for (let i = period; i < values.length; i++) {
    result = values[i] * k + result * (1 - k);
  }

  return result;
}

function rsi(values: number[], period = 14): number {
  if (values.length <= period) return 50;

  let gains = 0;
  let losses = 0;

  for (let i = values.length - period; i < values.length; i++) {
    const change = values[i] - values[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;
  if (gains === 0) return 0;

  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(candles: C[], period = 14): number {
  if (candles.length < 2) return 0;

  const ranges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(
      Math.max(
        current.h - current.l,
        Math.abs(current.h - previous.c),
        Math.abs(current.l - previous.c)
      )
    );
  }

  return avg(ranges.slice(-period));
}

function adx(candles: C[], period = 14): number {
  if (candles.length < period + 2) return 0;

  const plus: number[] = [];
  const minus: number[] = [];
  const tr: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];

    const up = c.h - p.h;
    const down = p.l - c.l;

    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);

    tr.push(
      Math.max(
        c.h - c.l,
        Math.abs(c.h - p.c),
        Math.abs(c.l - p.c)
      )
    );
  }

  const dx: number[] = [];

  for (let i = period; i < tr.length; i++) {
    const p = avg(plus.slice(i - period, i));
    const m = avg(minus.slice(i - period, i));
    const range = avg(tr.slice(i - period, i));

    if (range <= 0) continue;

    const pdi = (p / range) * 100;
    const mdi = (m / range) * 100;
    const denominator = pdi + mdi;

    dx.push(
      denominator === 0
        ? 0
        : (Math.abs(pdi - mdi) / denominator) * 100
    );
  }

  return clamp(avg(dx.slice(-period)), 0, 100);
}

function trendData(candles: C[]): TrendData {
  const closes = candles.map(c => c.c);

  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = closes.length >= 200
    ? ema(closes, 200)
    : null;

  return {
    ema20: e20,
    ema50: e50,
    ema200: e200,
    bullish: e20 > e50 && closes.at(-1)! > e20,
    bearish: e20 < e50 && closes.at(-1)! < e20
  };
}

function emptyResult(
  reason: string,
  trend = "UNKNOWN"
): Evaluation {
  return {
    signal: "WAIT",
    setup: "NONE",
    reason,
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: 0,
    analysis: reason,
    entry: null,
    sl: null,
    tp1: null,
    tp2: null,
    tp3: null,
    riskPercent: 0.5,
    trend,
    rsi: 50,
    atr: 0,
    adx: 0,
    buyScore: 0,
    sellScore: 0,
    marketStructure: "RANGE / NO BREAK",
    htfTrend: "UNKNOWN",
    overextended: false,
    earlyWarning: false
  };
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe = "M15"
): Evaluation {
  if (candles.length < 60 || higherCandles.length < 30) {
    return emptyResult("Not enough candle data.");
  }

  const closes = candles.map(c => c.c);
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const trend = trendData(candles);
  const higher = trendData(higherCandles);

  const currentRSI = rsi(closes);
  const currentATR = atr(candles);
  const currentADX = adx(candles);

  if (!currentATR || !Number.isFinite(currentATR)) {
    return emptyResult("Invalid ATR data.");
  }

  const recent = candles.slice(-20, -1);
  const recentHigh = Math.max(...recent.map(c => c.h));
  const recentLow = Math.min(...recent.map(c => c.l));

  const bullishCandle = last.c > last.o;
  const bearishCandle = last.c < last.o;

  const body = Math.abs(last.c - last.o);
  const candleRange = Math.max(last.h - last.l, 0.00001);
  const bodyStrength = body / candleRange;

  const previousRSI = rsi(closes.slice(0, -1));
  const rsiRising = currentRSI > previousRSI;
  const rsiFalling = currentRSI < previousRSI;

  const bullishSweep =
    last.l < recentLow &&
    last.c > recentLow &&
    bullishCandle;

  const bearishSweep =
    last.h > recentHigh &&
    last.c < recentHigh &&
    bearishCandle;

  const bullishBreakout =
    last.c > recentHigh &&
    bullishCandle;

  const bearishBreakout =
    last.c < recentLow &&
    bearishCandle;

  const pullbackBuy =
    last.l <= trend.ema20 &&
    last.c > trend.ema20 &&
    bullishCandle;

  const pullbackSell =
    last.h >= trend.ema20 &&
    last.c < trend.ema20 &&
    bearishCandle;

  const overextended =
    Math.abs(last.c - trend.ema20) > currentATR * 2.2 ||
    candleRange > currentATR * 2.8;

  const marketStructure =
    bullishBreakout ? "BULLISH BREAKOUT" :
    bearishBreakout ? "BEARISH BREAKOUT" :
    trend.bullish ? "BULLISH TREND" :
    trend.bearish ? "BEARISH TREND" :
    "RANGE / NO BREAK";

  const htfTrend =
    higher.bullish ? "BULLISH" :
    higher.bearish ? "BEARISH" :
    "NEUTRAL";

  // Quantum-inspired quantitative scoring.
  // Weighted independent evidence, not actual quantum computing.

  let buy = 0;
  let sell = 0;

  if (trend.bullish) buy += 18;
  if (trend.bearish) sell += 18;

  if (higher.bullish) buy += 18;
  if (higher.bearish) sell += 18;

  if (trend.ema20 > trend.ema50) buy += 8;
  if (trend.ema20 < trend.ema50) sell += 8;

  if (currentRSI > 52 && currentRSI < 72) buy += 10;
  if (currentRSI < 48 && currentRSI > 20) sell += 10;

  if (rsiRising) buy += 5;
  if (rsiFalling) sell += 5;

  if (bullishCandle && bodyStrength > 0.55) buy += 8;
  if (bearishCandle && bodyStrength > 0.55) sell += 8;

  if (bullishSweep) buy += 15;
  if (bearishSweep) sell += 15;

  if (bullishBreakout) buy += 12;
  if (bearishBreakout) sell += 12;

  if (pullbackBuy) buy += 12;
  if (pullbackSell) sell += 12;

  if (currentADX >= 20) {
    if (trend.bullish) buy += 5;
    if (trend.bearish) sell += 5;
  }

  // Penalize exhausted moves instead of forcing late entries.
  if (overextended) {
    buy -= 12;
    sell -= 12;
  }

  if (currentADX < 15) {
    buy -= 8;
    sell -= 8;
  }

  buy = clamp(Math.round(buy), 0, 100);
  sell = clamp(Math.round(sell), 0, 100);

  const gap = Math.abs(buy - sell);
  const bestScore = Math.max(buy, sell);

  const earlyBuy =
    buy >= 38 &&
    buy > sell + 12 &&
    (bullishSweep || pullbackBuy || rsiRising);

  const earlySell =
    sell >= 38 &&
    sell > buy + 12 &&
    (bearishSweep || pullbackSell || rsiFalling);

  const confirmedBuy =
    buy >= 70 &&
    gap >= 15 &&
    higher.bullish &&
    !overextended &&
    (bullishBreakout || bullishSweep || pullbackBuy);

  const confirmedSell =
    sell >= 70 &&
    gap >= 15 &&
    higher.bearish &&
    !overextended &&
    (bearishBreakout || bearishSweep || pullbackSell);

  let signal: Signal = "WAIT";
  let setup = "NONE";
  let reason = "No high-quality setup.";

  if (confirmedBuy) {
    signal = "BUY";
    setup = "CONFIRMED BUY";
    reason = "Bullish setup confirmed by multi-timeframe analysis.";
  } else if (confirmedSell) {
    signal = "SELL";
    setup = "CONFIRMED SELL";
    reason = "Bearish setup confirmed by multi-timeframe analysis.";
  } else if (earlyBuy) {
    setup = "POTENTIAL BUY";
    reason = "Early bullish momentum detected. Waiting for confirmation.";
  } else if (earlySell) {
    setup = "POTENTIAL SELL";
    reason = "Early bearish momentum detected. Waiting for confirmation.";
  } else if (overextended) {
    reason = "Overextended market. Waiting for a confirmed pullback.";
  } else if (gap < 15) {
    reason = "BUY and SELL evidence are too close.";
  } else if (currentADX < 15) {
    reason = "Market trend strength is weak.";
  }

  let entry: number | null = null;
  let sl: number | null = null;
  let tp1: number | null = null;
  let tp2: number | null = null;
  let tp3: number | null = null;

  if (signal !== "WAIT") {
    entry = last.c;

    const swing = candles.slice(-8);

    if (signal === "BUY") {
      const low = Math.min(...swing.map(c => c.l));
      sl = low - currentATR * 0.25;

      const risk = entry - sl;
      tp1 = entry + risk;
      tp2 = entry + risk * 1.5;
      tp3 = entry + risk * 2;
    } else {
      const high = Math.max(...swing.map(c => c.h));
      sl = high + currentATR * 0.25;

      const risk = sl - entry;
      tp1 = entry - risk;
      tp2 = entry - risk * 1.5;
      tp3 = entry - risk * 2;
    }

    if (
      !Number.isFinite(sl) ||
      !Number.isFinite(tp1) ||
      !Number.isFinite(tp2) ||
      !Number.isFinite(tp3)
    ) {
      signal = "WAIT";
      setup = "NONE";
      reason = "Invalid risk calculation.";
      entry = sl = tp1 = tp2 = tp3 = null;
    }
  }

  const analysis = [
    `Market structure: ${marketStructure}`,
    `HTF trend: ${htfTrend}`,
    `BUY score: ${buy}`,
    `SELL score: ${sell}`,
    `ADX: ${currentADX.toFixed(2)}`,
    `RSI: ${currentRSI.toFixed(2)}`,
    `ATR: ${currentATR.toFixed(2)}`,
    `Overextended: ${overextended}`,
    `Timeframe: ${timeframe}`,
    `Reason: ${reason}`
  ].join("\n");

  return {
    signal,
    setup,
    reason,
    warning:
      signal === "WAIT"
        ? "No confirmed trade. Protect capital and wait."
        : "Risk management required. No guaranteed outcome.",
    qualityScore: bestScore,
    analysis,
    entry,
    sl,
    tp1,
    tp2,
    tp3,
    riskPercent: 0.5,
    trend: marketStructure,
    rsi: Number(currentRSI.toFixed(2)),
    atr: Number(currentATR.toFixed(2)),
    adx: Number(currentADX.toFixed(2)),
    buyScore: buy,
    sellScore: sell,
    marketStructure,
    htfTrend,
    overextended,
    earlyWarning: earlyBuy || earlySell
  };
}
