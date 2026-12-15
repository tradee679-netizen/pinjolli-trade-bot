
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

  for (let i = 1; i <= period; i++) {
    const change = values[i] - values[i - 1];
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i++) {
    const change = values[i] - values[i - 1];

    avgGain =
      (avgGain * (period - 1) + Math.max(change, 0)) / period;

    avgLoss =
      (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
  }

  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;

  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function trueRanges(candles: C[]): number[] {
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

  return ranges;
}

function atr(candles: C[], period = 14): number {
  const ranges = trueRanges(candles);
  if (ranges.length < period) return NaN;

  let result =
    ranges.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < ranges.length; i++) {
    result = (result * (period - 1) + ranges[i]) / period;
  }

  return result;
}

function adx(candles: C[], period = 14): number {
  if (candles.length < period * 2 + 1) return 0;

  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const ranges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    const up = current.h - previous.h;
    const down = previous.l - current.l;

    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);

    ranges.push(
      Math.max(
        current.h - current.l,
        Math.abs(current.h - previous.c),
        Math.abs(current.l - previous.c)
      )
    );
  }

  let tr = ranges.slice(0, period).reduce((a, b) => a + b, 0);
  let plus = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let minus = minusDM.slice(0, period).reduce((a, b) => a + b, 0);

  const dx: number[] = [];

  for (let i = period; i < ranges.length; i++) {
    if (i > period) {
      tr = tr - tr / period + ranges[i];
      plus = plus - plus / period + plusDM[i];
      minus = minus - minus / period + minusDM[i];
    }

    if (tr <= 0) continue;

    const plusDI = (plus / tr) * 100;
    const minusDI = (minus / tr) * 100;
    const denominator = plusDI + minusDI;

    dx.push(
      denominator === 0
        ? 0
        : (Math.abs(plusDI - minusDI) / denominator) * 100
    );
  }

  if (dx.length < period) return 0;

  let result =
    dx.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < dx.length; i++) {
    result = (result * (period - 1) + dx[i]) / period;
  }

  return result;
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
    candles.every(c =>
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
    overextended: false,
    trendStrength: "UNKNOWN",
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

  // Prevent duplicate or unordered candle timestamps.
  for (let i = 1; i < main.length; i++) {
    if (main[i].t <= main[i - 1].t) {
      return wait("Invalid candle sequence.");
    }
  }

  for (let i = 1; i < higher.length; i++) {
    if (higher[i].t <= higher[i - 1].t) {
      return wait("Invalid higher timeframe sequence.");
    }
  }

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
    !Number.isFinite(currentADX) ||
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

  const recent = main.slice(-21, -1);
  const previousHigh = Math.max(...recent.map(c => c.h));
  const previousLow = Math.min(...recent.map(c => c.l));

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

  const previousEMA = ema(closes.slice(0, -5), 20);

  const slopeUp =
    Number.isFinite(previousEMA) &&
    mainTrend.ema20 > previousEMA;

  const slopeDown =
    Number.isFinite(previousEMA) &&
    mainTrend.ema20 < previousEMA;

  // Momentum does not automatically disappear at extreme RSI.
  const momentumUp =
    last.c > previous.c &&
    last.c > mainTrend.ema20 &&
    currentRSI > 50 &&
    currentRSI < 80;

  const momentumDown =
    last.c < previous.c &&
    last.c < mainTrend.ema20 &&
    currentRSI < 50 &&
    currentRSI > 15;

  const pullbackBuy =
    last.l <= mainTrend.ema20 &&
    last.c > mainTrend.ema20 &&
    bullishCandle &&
    bullishRejection;

  const pullbackSell =
    last.h >= mainTrend.ema20 &&
    last.c < mainTrend.ema20 &&
    bearishCandle &&
    bearishRejection;

  const overextended =
    Math.abs(last.c - mainTrend.ema20) > currentATR * 2.2 ||
    candleRange > currentATR * 2.8;

  let buyScore = 0;
  let sellScore = 0;

  // 1. Main trend
  if (mainTrend.bullish) buyScore += 18;
  if (mainTrend.bearish) sellScore += 18;

  // 2. Higher timeframe
  if (higherTrend.bullish) buyScore += 20;
  if (higherTrend.bearish) sellScore += 20;

  // 3. EMA slope
  if (slopeUp) buyScore += 8;
  if (slopeDown) sellScore += 8;

  // 4. Momentum
  if (momentumUp) buyScore += 12;
  if (momentumDown) sellScore += 12;

  // 5. Pullback confirmation
  if (pullbackBuy) buyScore += 12;
  if (pullbackSell) sellScore += 12;

  // 6. Liquidity sweep
  if (bullishSweep) buyScore += 10;
  if (bearishSweep) sellScore += 10;

  // 7. Breakout
  if (bullishBreak) buyScore += 12;
  if (bearishBreak) sellScore += 12;

  // 8. Candle confirmation
  if (bullishCandle && bodyRatio >= 0.55) buyScore += 5;
  if (bearishCandle && bodyRatio >= 0.55) sellScore += 5;

  // 9. Trend strength
  if (currentADX >= 20) {
    if (mainTrend.bullish) buyScore += 5;
    if (mainTrend.bearish) sellScore += 5;
  }

  if (currentADX < 12) {
    buyScore -= 8;
    sellScore -= 8;
  }

  // Extreme RSI penalty only when it becomes unusually extreme.
  if (currentRSI >= 80) buyScore -= 10;
  if (currentRSI <= 20) sellScore -= 10;

  // Overextension penalty: do not chase an exhausted move.
  if (overextended) {
    buyScore -= 10;
    sellScore -= 10;
  }

  buyScore = Math.max(0, Math.min(100, buyScore));
  sellScore = Math.max(0, Math.min(100, sellScore));

  const marketStructure =
    bullishSweep ? "BULLISH LIQUIDITY SWEEP" :
    bearishSweep ? "BEARISH LIQUIDITY SWEEP" :
    bullishBreak ? "BULLISH BREAKOUT" :
    bearishBreak ? "BEARISH BREAKOUT" :
    mainTrend.bullish ? "BULLISH TREND" :
    mainTrend.bearish ? "BEARISH TREND" :
    "RANGE / NO BREAK";

  const volatility =
    candleRange > currentATR * 2
      ? "HIGH"
      : currentATR < ema(
          main.slice(-30).map(c => c.h - c.l),
          20
        )
      ? "LOW"
      : "NORMAL";

  const htfTrend =
    higherTrend.bullish ? "BULLISH" :
    higherTrend.bearish ? "BEARISH" :
    "NEUTRAL";

  const analysis = {
    buyScore,
    sellScore,
    adx: round(currentADX),
    ema200Available: mainTrend.ema200 !== null,
    marketStructure,
    rsi: round(currentRSI),
    atr: round(currentATR),
    htfTrend,
    volatility,
    overextended,
    trendStrength:
      currentADX >= 25 ? "STRONG" :
      currentADX >= 18 ? "MODERATE" :
      "WEAK",
  };

  if (currentADX < 12) {
    return wait("Market has insufficient trend strength.", analysis);
  }

  const difference = Math.abs(buyScore - sellScore);

  const buyDirection =
    buyScore > sellScore &&
    buyScore >= MIN_SCORE &&
    difference >= MIN_SCORE_GAP &&
    mainTrend.bullish &&
    higherTrend.bullish;

  const sellDirection =
    sellScore > buyScore &&
    sellScore >= MIN_SCORE &&
    difference >= MIN_SCORE_GAP &&
    mainTrend.bearish &&
    higherTrend.bearish;

  // Require an actual entry trigger, not score alone.
  const buyTrigger =
    momentumUp || bullishBreak || bullishSweep || pullbackBuy;

  const sellTrigger =
    momentumDown || bearishBreak || bearishSweep || pullbackSell;

  // An overextended market needs a fresh pullback confirmation.
  const buyConfirmed =
    buyDirection &&
    buyTrigger &&
    (!overextended || pullbackBuy);

  const sellConfirmed =
    sellDirection &&
    sellTrigger &&
    (!overextended || pullbackSell);

  const setup =
    buyScore >= 50 && buyScore - sellScore >= 12
      ? "POTENTIAL BUY"
      : sellScore >= 50 && sellScore - buyScore >= 12
      ? "POTENTIAL SELL"
      : "NONE";

  if (!buyConfirmed && !sellConfirmed) {
    const reason = overextended
      ? "Overextended market. Waiting for a confirmed pullback."
      : `No confirmed setup | BUY ${buyScore} | SELL ${sellScore}`;

    return {
      ...wait(reason, analysis),
      setup,
      qualityScore: Math.max(buyScore, sellScore),
    };
  }

  const signal: Signal = buyConfirmed ? "BUY" : "SELL";
  const entry = last.c;

  const recentSwing = main.slice(-8);
  const swingLow = Math.min(...recentSwing.map(c => c.l));
  const swingHigh = Math.max(...recentSwing.map(c => c.h));

  const minimumRisk = currentATR * 1.1;
  const maximumRisk = currentATR * 2.5;

  let riskDistance =
    signal === "BUY"
      ? Math.max(entry - swingLow, minimumRisk)
      : Math.max(swingHigh - entry, minimumRisk);

  if (riskDistance > maximumRisk) {
    return wait("Stop-loss distance is too large for this setup.", analysis);
  }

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
      `${signal} confirmed | Main + HTF aligned | ` +
      `ADX ${round(currentADX)} | RSI ${round(currentRSI)}`,
    warning:
      "Trading risk remains. Verify spread, position size and execution.",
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
