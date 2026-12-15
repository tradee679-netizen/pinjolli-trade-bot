
export interface C {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export const HTF: Record<string, string> = {
  M15: "H1",
  M30: "H1",
  H1: "H4",
  H4: "D1",
  D1: "D1"
};

type Signal = "BUY" | "SELL" | "WAIT";

const PERIODS: Record<string, number> = {
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400
};

function emaSeries(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  if (values.length < period) return out;

  let current =
    values.slice(0, period).reduce((a, b) => a + b, 0) / period;

  out[period - 1] = current;
  const multiplier = 2 / (period + 1);

  for (let i = period; i < values.length; i++) {
    current += (values[i] - current) * multiplier;
    out[i] = current;
  }

  return out;
}

function ema(values: number[], period: number): number | null {
  const result = emaSeries(values, period);
  return result[result.length - 1] ?? null;
}

function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;

  let gain = 0;
  let loss = 0;

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    gain += Math.max(change, 0);
    loss += Math.max(-change, 0);
  }

  let avgGain = gain / period;
  let avgLoss = loss / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  if (avgGain === 0) return 0;

  return 100 - 100 / (1 + avgGain / avgLoss);
}

function macd(values: number[]) {
  const fast = emaSeries(values, 12);
  const slow = emaSeries(values, 26);
  const line: number[] = [];

  for (let i = 0; i < values.length; i++) {
    if (fast[i] !== null && slow[i] !== null) {
      line.push(fast[i]! - slow[i]!);
    }
  }

  if (line.length < 35) return null;

  const signal = ema(line, 9);
  const previousSignal = ema(line.slice(0, -1), 9);

  if (signal === null || previousSignal === null) return null;

  const current = line[line.length - 1];
  const previous = line[line.length - 2];

  return {
    line: current,
    signal,
    histogram: current - signal,
    previousHistogram: previous - previousSignal
  };
}

function atr(candles: C[], period = 14): number | null {
  if (candles.length <= period) return null;

  const ranges: number[] = [];

  for (let i = candles.length - period; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(Math.max(
      current.h - current.l,
      Math.abs(current.h - previous.c),
      Math.abs(current.l - previous.c)
    ));
  }

  return ranges.reduce((a, b) => a + b, 0) / ranges.length;
}

function adx(candles: C[], period = 14): number | null {
  if (candles.length < period * 2 + 1) return null;

  const tr: number[] = [];
  const plusDM: number[] = [];
  const minusDM: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const up = current.h - previous.h;
    const down = previous.l - current.l;

    tr.push(Math.max(
      current.h - current.l,
      Math.abs(current.h - previous.c),
      Math.abs(current.l - previous.c)
    ));

    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
  }

  let smoothedTR = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothedPlus = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothedMinus = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dx: number[] = [];

  for (let i = period; i < tr.length; i++) {
    smoothedTR = smoothedTR - smoothedTR / period + tr[i];
    smoothedPlus = smoothedPlus - smoothedPlus / period + plusDM[i];
    smoothedMinus = smoothedMinus - smoothedMinus / period + minusDM[i];

    if (smoothedTR <= 0) continue;

    const pdi = 100 * smoothedPlus / smoothedTR;
    const mdi = 100 * smoothedMinus / smoothedTR;
    const denominator = pdi + mdi;

    dx.push(
      denominator === 0
        ? 0
        : 100 * Math.abs(pdi - mdi) / denominator
    );
  }

  if (dx.length < period) return null;

  let value =
    dx.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < dx.length; i++) {
    value = (value * (period - 1) + dx[i]) / period;
  }

  return value;
}

function validate(candles: C[], minimum: number): boolean {
  if (!Array.isArray(candles) || candles.length < minimum) return false;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];

    if (
      !Number.isFinite(c.t) ||
      !Number.isFinite(c.o) ||
      !Number.isFinite(c.h) ||
      !Number.isFinite(c.l) ||
      !Number.isFinite(c.c) ||
      c.o <= 0 ||
      c.l <= 0 ||
      c.h < c.l ||
      c.o < c.l ||
      c.o > c.h ||
      c.c < c.l ||
      c.c > c.h
    ) return false;

    if (i > 0 && c.t <= candles[i - 1].t) return false;
  }

  return true;
}

function wait(
  reason: string,
  score = 0,
  extra: Record<string, unknown> = {}
) {
  return {
    signal: "WAIT" as Signal,
    reason,
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: score,
    ...extra
  };
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe: string
) {
  if (!PERIODS[timeframe]) {
    return wait("Invalid timeframe");
  }

  // Real data only: 60 main candles and 50 higher-timeframe candles.
  if (!validate(candles, 60)) {
    return wait("Insufficient main timeframe history: 60 valid candles required");
  }

  if (!validate(higherCandles, 50)) {
    return wait("Insufficient higher timeframe history: 50 valid candles required");
  }

  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const age = Date.now() / 1000 - last.t;

  if (age > PERIODS[timeframe] * 3 || age < -60) {
    return wait("Market data is stale or timestamp is invalid");
  }

  const closes = candles.map(c => c.c);
  const higherCloses = higherCandles.map(c => c.c);

  const ema20Series = emaSeries(closes, 20);
  const ema50Series = emaSeries(closes, 50);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);

  // EMA200 is optional when the provider has insufficient history.
  const ema200 = ema(closes, 200);

  const higher20 = ema(higherCloses, 20);
  const higher50 = ema(higherCloses, 50);

  const currentRsi = rsi(closes);
  const currentMacd = macd(closes);
  const currentAtr = atr(candles);
  const currentAdx = adx(candles);

  if (
    ema20 === null ||
    ema50 === null ||
    higher20 === null ||
    higher50 === null ||
    currentRsi === null ||
    currentMacd === null ||
    currentAtr === null ||
    currentAdx === null ||
    currentAtr <= 0
  ) {
    return wait("Indicators are not ready");
  }

  const previousEma20 = ema20Series[ema20Series.length - 4];
  const previousEma50 = ema50Series[ema50Series.length - 4];

  if (previousEma20 == null || previousEma50 == null) {
    return wait("Trend history is not ready");
  }

  // EMA200 trend when available; EMA20/EMA50 fallback with score penalty.
  const bullishTrend = ema200 !== null
    ? ema20 > ema50 && ema50 > ema200 && last.c > ema20
    : ema20 > ema50 && last.c > ema20;

  const bearishTrend = ema200 !== null
    ? ema20 < ema50 && ema50 < ema200 && last.c < ema20
    : ema20 < ema50 && last.c < ema20;

  const bullishHigher = higher20 > higher50;
  const bearishHigher = higher20 < higher50;

  const bullishSlope = ema20 > previousEma20 && ema50 > previousEma50;
  const bearishSlope = ema20 < previousEma20 && ema50 < previousEma50;

  const structure = candles.slice(-21, -1);

  const recentHigh = Math.max(...structure.map(c => c.h));
  const recentLow = Math.min(...structure.map(c => c.l));

  const bullishBreak = last.c > recentHigh;
  const bearishBreak = last.c < recentLow;

  const sweepWindow = candles.slice(-12, -1);

  const liquidityHigh = Math.max(...sweepWindow.map(c => c.h));
  const liquidityLow = Math.min(...sweepWindow.map(c => c.l));

  const bullishSweep =
    last.l < liquidityLow &&
    last.c > liquidityLow &&
    last.c > last.o;

  const bearishSweep =
    last.h > liquidityHigh &&
    last.c < liquidityHigh &&
    last.c < last.o;

  const range = Math.max(last.h - last.l, 0.00001);
  const upperWick = last.h - Math.max(last.o, last.c);
  const lowerWick = Math.min(last.o, last.c) - last.l;

  const bullishRejection =
    lowerWick / range >= 0.45 &&
    last.c > last.o;

  const bearishRejection =
    upperWick / range >= 0.45 &&
    last.c < last.o;

  const bullishMomentum =
    currentRsi >= 50 &&
    currentRsi <= 68 &&
    currentMacd.histogram > 0 &&
    currentMacd.histogram >= currentMacd.previousHistogram;

  const bearishMomentum =
    currentRsi >= 32 &&
    currentRsi <= 50 &&
    currentMacd.histogram < 0 &&
    currentMacd.histogram <= currentMacd.previousHistogram;

  const bullishPullback =
    last.l <= ema20 + currentAtr * 0.25 &&
    last.c > ema20 &&
    last.c > last.o;

  const bearishPullback =
    last.h >= ema20 - currentAtr * 0.25 &&
    last.c < ema20 &&
    last.c < last.o;

  const distanceFromEma = Math.abs(last.c - ema20) / currentAtr;
  const overextended = distanceFromEma > 1.8;

  const normalVolatility =
    range >= currentAtr * 0.25 &&
    range <= currentAtr * 2.2;

  const bullishCandle =
    last.c > last.o &&
    last.c > previous.c &&
    normalVolatility;

  const bearishCandle =
    last.c < last.o &&
    last.c < previous.c &&
    normalVolatility;

  let buyScore = 0;
  let sellScore = 0;

  if (bullishTrend) buyScore += 15;
  if (bearishTrend) sellScore += 15;

  if (bullishHigher) buyScore += 15;
  if (bearishHigher) sellScore += 15;

  if (bullishSlope) buyScore += 8;
  if (bearishSlope) sellScore += 8;

  if (bullishMomentum) buyScore += 12;
  if (bearishMomentum) sellScore += 12;

  if (bullishPullback) buyScore += 12;
  if (bearishPullback) sellScore += 12;

  if (bullishSweep) buyScore += 15;
  if (bearishSweep) sellScore += 15;

  if (bullishBreak) buyScore += 10;
  if (bearishBreak) sellScore += 10;

  if (bullishRejection) buyScore += 8;
  if (bearishRejection) sellScore += 8;

  if (bullishCandle) buyScore += 5;
  if (bearishCandle) sellScore += 5;

  if (currentAdx >= 20) {
    if (bullishTrend) buyScore += 5;
    if (bearishTrend) sellScore += 5;
  }

  if (currentAdx < 12) {
    buyScore -= 8;
    sellScore -= 8;
  }

  // Missing EMA200 reduces confidence instead of inventing a value.
  if (ema200 === null) {
    buyScore -= 8;
    sellScore -= 8;
  }

  buyScore = Math.max(0, Math.min(100, buyScore));
  sellScore = Math.max(0, Math.min(100, sellScore));

  const difference = Math.abs(buyScore - sellScore);
  const bullish = buyScore > sellScore;
  const selectedScore = bullish ? buyScore : sellScore;

  const earlySetup = bullish
    ? bullishSweep || bullishPullback || bullishRejection
    : bearishSweep || bearishPullback || bearishRejection;

  const earlyDirection = bullish ? "POTENTIAL BUY" : "POTENTIAL SELL";

  const analysis = {
    buyScore,
    sellScore,
    adx: Number(currentAdx.toFixed(2)),
    ema200Available: ema200 !== null,
    marketStructure: bullishBreak
      ? "BULLISH BREAK"
      : bearishBreak
        ? "BEARISH BREAK"
        : "RANGE / NO BREAK",
    liquiditySweep: bullishSweep
      ? "BULLISH SWEEP"
      : bearishSweep
        ? "BEARISH SWEEP"
        : "NONE",
    overextended,
    earlySetup
  };

  // Early warnings are informational, never executable trades.
  if (selectedScore >= 45 && difference >= 12 && earlySetup) {
    if (selectedScore < 70 || difference < 20) {
      return wait(
        `${earlyDirection} | Waiting for entry confirmation | BUY ${buyScore} | SELL ${sellScore}`,
        selectedScore,
        {
          setup: earlyDirection,
          analysis,
          rsi: Number(currentRsi.toFixed(2)),
          atr: Number(currentAtr.toFixed(2)),
          trend: bullish ? "BULLISH" : "BEARISH"
        }
      );
    }
  }

  if (overextended) {
    return wait(
      "Price is extended from EMA20. Avoid chasing the move.",
      selectedScore,
      {
        setup: earlySetup ? earlyDirection : "NO SETUP",
        analysis
      }
    );
  }

  if (currentAdx < 12) {
    return wait(
      "Weak market direction. Waiting for stronger trend conditions.",
      selectedScore,
      { analysis }
    );
  }

  if (selectedScore < 70 || difference < 20) {
    return wait(
      `No high-quality setup | BUY ${buyScore} | SELL ${sellScore}`,
      selectedScore,
      { analysis }
    );
  }

  const direction = bullish ? 1 : -1;

  if (bullish && !bullishHigher) {
    return wait(
      "BUY setup detected, but higher timeframe is not aligned.",
      selectedScore,
      {
        setup: "POTENTIAL BUY",
        analysis
      }
    );
  }

  if (!bullish && !bearishHigher) {
    return wait(
      "SELL setup detected, but higher timeframe is not aligned.",
      selectedScore,
      {
        setup: "POTENTIAL SELL",
        analysis
      }
    );
  }

  const stopWindow = candles.slice(-8);
  const swingLow = Math.min(...stopWindow.map(c => c.l));
  const swingHigh = Math.max(...stopWindow.map(c => c.h));

  const entry = last.c;

  let stopLoss = bullish
    ? Math.min(swingLow - currentAtr * 0.15, entry - currentAtr * 1.1)
    : Math.max(swingHigh + currentAtr * 0.15, entry + currentAtr * 1.1);

  const risk = Math.abs(entry - stopLoss);

  if (risk < currentAtr * 0.8 || risk > currentAtr * 2.5) {
    return wait(
      "Risk distance is unsuitable. Waiting for a better entry.",
      selectedScore,
      { analysis }
    );
  }

  const takeProfit1 = entry + direction * risk;
  const takeProfit2 = entry + direction * risk * 1.5;
  const takeProfit3 = entry + direction * risk * 2;

  stopLoss = Number(stopLoss.toFixed(2));

  return {
    signal: (bullish ? "BUY" : "SELL") as Signal,

    reason: "PINJOLLI ELITE PRO: Trend, momentum, structure and entry filters aligned.",

    warning: "Manual MT5 only. Check spread, execution and position risk.",

    setup: bullish ? "CONFIRMED BUY" : "CONFIRMED SELL",

    qualityScore: selectedScore,

    entry: Number(entry.toFixed(2)),
    stopLoss,

    takeProfit1: Number(takeProfit1.toFixed(2)),
    takeProfit2: Number(takeProfit2.toFixed(2)),
    takeProfit3: Number(takeProfit3.toFixed(2)),

    riskPercent: 0.5,
    riskReward: "1:2",

    rsi: Number(currentRsi.toFixed(2)),
    macd: Number(currentMacd.histogram.toFixed(5)),
    atr: Number(currentAtr.toFixed(2)),

    trend: bullish ? "BULLISH" : "BEARISH",

    indicators: {
      EMA20: Number(ema20.toFixed(2)),
      EMA50: Number(ema50.toFixed(2)),
      EMA200: ema200 === null ? null : Number(ema200.toFixed(2)),
      HigherEMA20: Number(higher20.toFixed(2)),
      HigherEMA50: Number(higher50.toFixed(2)),
      ADX: Number(currentAdx.toFixed(2)),
      Structure: analysis.marketStructure,
      LiquiditySweep: analysis.liquiditySweep,
      BuyScore: buyScore,
      SellScore: sellScore
    },

    analysis
  };
}
