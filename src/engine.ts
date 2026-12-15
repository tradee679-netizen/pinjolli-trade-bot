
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
  D1: "D1",
};

type Signal = "BUY" | "SELL" | "WAIT";

interface TrendData {
  ema20: number;
  ema50: number;
  ema200: number | null;
  bullish: boolean;
  bearish: boolean;
}

const MIN_CANDLES = 60;
const MIN_SCORE = 70;
const MIN_SCORE_GAP = 15;

function ema(values: number[], period: number): number {
  if (values.length < period) return NaN;

  const k = 2 / (period + 1);
  let result =
    values.slice(0, period).reduce((a, b) => a + b, 0) / period;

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
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function atr(candles: C[], period = 14): number {
  if (candles.length <= period) return NaN;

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

  return (
    ranges.slice(-period).reduce((a, b) => a + b, 0) / period
  );
}

function adx(candles: C[], period = 14): number {
  if (candles.length < period * 2 + 1) return 0;

  let plusSum = 0;
  let minusSum = 0;
  let trSum = 0;
  const dxValues: number[] = [];

  for (let i = candles.length - period; i < candles.length; i++) {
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

    plusSum += plusDM;
    minusSum += minusDM;
    trSum += tr;

    if (trSum > 0) {
      const plusDI = (plusSum / trSum) * 100;
      const minusDI = (minusSum / trSum) * 100;
      const denominator = plusDI + minusDI;

      dxValues.push(
        denominator === 0
          ? 0
          : (Math.abs(plusDI - minusDI) / denominator) * 100
      );
    }
  }

  return dxValues.length
    ? dxValues.reduce((a, b) => a + b, 0) / dxValues.length
    : 0;
}

function trendData(candles: C[]): TrendData {
  const closes = candles.map(c => c.c);

  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 =
    closes.length >= 200 ? ema(closes, 200) : null;

  const price = closes[closes.length - 1];

  return {
    ema20,
    ema50,
    ema200,
    bullish:
      price > ema20 &&
      ema20 > ema50 &&
      (ema200 === null || price > ema200),
    bearish:
      price < ema20 &&
      ema20 < ema50 &&
      (ema200 === null || price < ema200),
  };
}

function validCandles(candles: C[]): boolean {
  return (
    Array.isArray(candles) &&
    candles.length >= MIN_CANDLES &&
    candles.every(
      c =>
        Number.isFinite(c.t) &&
        Number.isFinite(c.o) &&
        Number.isFinite(c.h) &&
        Number.isFinite(c.l) &&
        Number.isFinite(c.c) &&
        c.h >= c.l &&
        c.h >= Math.max(c.o, c.c) &&
        c.l <= Math.min(c.o, c.c)
    )
  );
}

function round(value: number): number {
  return Number(value.toFixed(2));
}

export function evaluate(
  candles: C[],
  higherCandles: C[],
  timeframe = "M15"
) {
  const emptyAnalysis = {
    buyScore: 0,
    sellScore: 0,
    adx: 0,
    ema200Available: false,
    marketStructure: "INSUFFICIENT DATA",
    rsi: 50,
    atr: 0,
    htfTrend: "UNAVAILABLE",
    volatility: "UNKNOWN",
  };

  const wait = (reason: string, analysis = emptyAnalysis) => ({
    signal: "WAIT" as Signal,
    setup: "NONE",
    reason,
    warning: "No confirmed trade. Protect capital and wait.",
    qualityScore: 0,
    analysis,
    entry: null,
    sl: null,
    tp1: null,
    tp2: null,
    tp3: null,
    riskPercent: 0.5,
  });

  if (!validCandles(candles)) {
    return wait("Insufficient or invalid market data.");
  }

  if (!validCandles(higherCandles)) {
    return wait("Higher timeframe data unavailable.");
  }

  const main = [...candles].sort((a, b) => a.t - b.t);
  const higher = [...higherCandles].sort((a, b) => a.t - b.t);

  const last = main[main.length - 1];
  const previous = main[main.length - 2];
  const closes = main.map(c => c.c);

  const currentATR = atr(main);
  const currentADX = adx(main);
  const currentRSI = rsi(closes);
  const mainTrend = trendData(main);
  const higherTrend = trendData(higher);

  if (
    !Number.isFinite(currentATR) ||
    currentATR <= 0 ||
    !Number.isFinite(mainTrend.ema20) ||
    !Number.isFinite(mainTrend.ema50)
  ) {
    return wait("Indicator calculation failed.");
  }

  const candleRange = last.h - last.l;
  const body = Math.abs(last.c - last.o);
  const bodyRatio = candleRange > 0 ? body / candleRange : 0;

  const bullishCandle = last.c > last.o;
  const bearishCandle = last.c < last.o;

  const previousCloses = closes.slice(-21, -1);
  const previousHigh = Math.max(...main.slice(-21, -1).map(c => c.h));
  const previousLow = Math.min(...main.slice(-21, -1).map(c => c.l));

  const bullishBreak = last.c > previousHigh;
  const bearishBreak = last.c < previousLow;

  const bullishSweep =
    last.l < previousLow &&
    last.c > previousLow &&
    bullishCandle;

  const bearishSweep =
    last.h > previousHigh &&
    last.c < previousHigh &&
    bearishCandle;

  const bullishRejection =
    candleRange > 0 &&
    (Math.min(last.o, last.c) - last.l) / candleRange > 0.35;

  const bearishRejection =
    candleRange > 0 &&
    (last.h - Math.max(last.o, last.c)) / candleRange > 0.35;

  const momentumUp =
    last.c > previous.c &&
    last.c > mainTrend.ema20 &&
    currentRSI > 50 &&
    currentRSI < 72;

  const momentumDown =
    last.c < previous.c &&
    last.c < mainTrend.ema20 &&
    currentRSI < 50 &&
    currentRSI > 28;

  const pullbackBuy =
    last.l <= mainTrend.ema20 &&
    last.c > mainTrend.ema20 &&
    bullishCandle;

  const pullbackSell =
    last.h >= mainTrend.ema20 &&
    last.c < mainTrend.ema20 &&
    bearishCandle;

  const slopeUp =
    mainTrend.ema20 >
    ema(closes.slice(0, -3), 20);

  const slopeDown =
    mainTrend.ema20 <
    ema(closes.slice(0, -3), 20);

  let buyScore = 0;
  let sellScore = 0;

  // Main trend
  if (mainTrend.bullish) buyScore += 16;
  if (mainTrend.bearish) sellScore += 16;

  // Higher timeframe confirmation
  if (higherTrend.bullish) buyScore += 18;
  if (higherTrend.bearish) sellScore += 18;

  // EMA direction
  if (slopeUp) buyScore += 8;
  if (slopeDown) sellScore += 8;

  // Momentum
  if (momentumUp) buyScore += 12;
  if (momentumDown) sellScore += 12;

  // Pullback
  if (pullbackBuy) buyScore += 10;
  if (pullbackSell) sellScore += 10;

  // Liquidity sweep
  if (bullishSweep) buyScore += 12;
  if (bearishSweep) sellScore += 12;

  // Breakout
  if (bullishBreak) buyScore += 14;
  if (bearishBreak) sellScore += 14;

  // Rejection
  if (bullishRejection && bullishCandle) buyScore += 6;
  if (bearishRejection && bearishCandle) sellScore += 6;

  // Candle strength
  if (bullishCandle && bodyRatio >= 0.55) buyScore += 5;
  if (bearishCandle && bodyRatio >= 0.55) sellScore += 5;

  // Trend strength
  if (currentADX >= 20) {
    if (mainTrend.bullish) buyScore += 5;
    if (mainTrend.bearish) sellScore += 5;
  }

  if (currentADX < 12) {
    buyScore -= 8;
    sellScore -= 8;
  }

  // Avoid buying at extreme RSI or selling at extreme RSI
  if (currentRSI >= 75) buyScore -= 12;
  if (currentRSI <= 25) sellScore -= 12;

  // Avoid oversized candles / chasing price
  const overextended =
    Math.abs(last.c - mainTrend.ema20) > currentATR * 2.2 ||
    candleRange > currentATR * 2.8;

  if (overextended) {
    buyScore -= 12;
    sellScore -= 12;
  }

  buyScore = Math.max(0, Math.min(100, buyScore));
  sellScore = Math.max(0, Math.min(100, sellScore));

  const difference = Math.abs(buyScore - sellScore);

  const marketStructure =
    bullishBreak ? "BULLISH BREAKOUT" :
    bearishBreak ? "BEARISH BREAKOUT" :
    mainTrend.bullish ? "BULLISH TREND" :
    mainTrend.bearish ? "BEARISH TREND" :
    "RANGE / NO BREAK";

  const volatility =
    currentATR > 0 && candleRange > currentATR * 2
      ? "HIGH"
      : currentATR < ema(
          main.slice(-30).map(c => c.h - c.l),
          20
        )
      ? "LOW"
      : "NORMAL";

  const analysis = {
    buyScore,
    sellScore,
    adx: round(currentADX),
    ema200Available: mainTrend.ema200 !== null,
    marketStructure,
    rsi: round(currentRSI),
    atr: round(currentATR),
    htfTrend: higherTrend.bullish
      ? "BULLISH"
      : higherTrend.bearish
      ? "BEARISH"
      : "NEUTRAL",
    volatility,
  };

  if (overextended) {
    return wait("Price is overextended. Waiting for a better entry.", analysis);
  }

  if (currentADX < 12) {
    return wait("Market has insufficient trend strength.", analysis);
  }

  const buyConfirmed =
    buyScore >= MIN_SCORE &&
    buyScore - sellScore >= MIN_SCORE_GAP &&
    higherTrend.bullish &&
    mainTrend.bullish &&
    (momentumUp || bullishBreak || bullishSweep || pullbackBuy);

  const sellConfirmed =
    sellScore >= MIN_SCORE &&
    sellScore - buyScore >= MIN_SCORE_GAP &&
    higherTrend.bearish &&
    mainTrend.bearish &&
    (momentumDown || bearishBreak || bearishSweep || pullbackSell);

  const setup =
    buyScore >= 45 && buyScore - sellScore >= 12
      ? "POTENTIAL BUY"
      : sellScore >= 45 && sellScore - buyScore >= 12
      ? "POTENTIAL SELL"
      : "NONE";

  if (!buyConfirmed && !sellConfirmed) {
    return {
      ...wait(
        `No confirmed setup | BUY ${buyScore} | SELL ${sellScore}`,
        analysis
      ),
      setup,
      qualityScore: Math.max(buyScore, sellScore),
    };
  }

  const signal: Signal = buyConfirmed ? "BUY" : "SELL";
  const entry = last.c;

  const recent = main.slice(-8);
  const swingLow = Math.min(...recent.map(c => c.l));
  const swingHigh = Math.max(...recent.map(c => c.h));

  const minimumRisk = currentATR * 1.1;
  const maximumRisk = currentATR * 2.5;

  let riskDistance =
    signal === "BUY"
      ? Math.max(entry - swingLow, minimumRisk)
      : Math.max(swingHigh - entry, minimumRisk);

  if (riskDistance > maximumRisk) {
    return wait("Stop-loss distance is too large for this setup.", analysis);
  }

  // Small buffer beyond the recent swing
  const buffer = currentATR * 0.1;

  const sl =
    signal === "BUY"
      ? entry - riskDistance - buffer
      : entry + riskDistance + buffer;

  riskDistance = Math.abs(entry - sl);

  const tp1 =
    signal === "BUY"
      ? entry + riskDistance
      : entry - riskDistance;

  const tp2 =
    signal === "BUY"
      ? entry + riskDistance * 1.5
      : entry - riskDistance * 1.5;

  const tp3 =
    signal === "BUY"
      ? entry + riskDistance * 2
      : entry - riskDistance * 2;

  return {
    signal,
    setup: signal === "BUY" ? "CONFIRMED BUY" : "CONFIRMED SELL",
    reason:
      `${signal} confirmed | Main + HTF trend aligned | ` +
      `ADX ${round(currentADX)} | RSI ${round(currentRSI)}`,
    warning: "Risk is present. Position sizing and execution must be checked.",
    qualityScore: signal === "BUY" ? buyScore : sellScore,
    analysis,
    entry: round(entry),
    sl: round(sl),
    tp1: round(tp1),
    tp2: round(tp2),
    tp3: round(tp3),
    riskPercent: 0.5,
    signalCandleTime: last.t,
  };
}
