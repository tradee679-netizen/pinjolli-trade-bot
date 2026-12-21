
/**
 * GOLD PRECISION ENGINE 2.0
 * Independent XAUUSD Signal Engine
 *
 * H1  = Higher timeframe direction
 * M15 = Setup detection
 * M5  = Entry confirmation
 *
 * Strategies:
 * 1. Trend Pullback
 * 2. Breakout + Retest
 * 3. Liquidity Sweep + Reversal
 * 4. Momentum Confirmation
 *
 * Manual MT5 only.
 * No guaranteed profits.
 */

export interface PrecisionCandle {
  openTime: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  isOpen?: boolean;
}

export type PrecisionStatus =
  | "BUY"
  | "SELL"
  | "EARLY_BUY"
  | "EARLY_SELL"
  | "WAIT";

export interface PrecisionInput {
  h1: PrecisionCandle[];
  m15: PrecisionCandle[];
  m5: PrecisionCandle[];
  spread: number;
  now?: number;
}

export interface PrecisionSignal {
  engine: "GOLD PRECISION ENGINE 2.0";
  symbol: "XAUUSD";
  status: PrecisionStatus;
  strategy: string;
  timeframe: "M5";
  entry: number | null;
  stopLoss: number | null;
  takeProfit1: number | null;
  takeProfit2: number | null;
  score: number;
  riskReward: number;
  reason: string;
  timestamp: string;
}

type Direction = "BUY" | "SELL";

interface Setup {
  direction: Direction;
  strategy: string;
  score: number;
  reason: string;
  structureLevel: number;
}

const CONFIG = {
  MIN_H1: 80,
  MIN_M15: 80,
  MIN_M5: 80,

  MIN_SCORE: 85,
  EARLY_SCORE: 72,

  MAX_SPREAD: 0.75,
  MAX_CANDLE_AGE_SECONDS: 600,

  EMA_FAST: 20,
  EMA_SLOW: 50,

  ATR_PERIOD: 14,
  RSI_PERIOD: 14,

  MIN_RISK_ATR: 0.5,
  MAX_RISK_ATR: 2.2,

  TP1_R: 2.5,
  TP2_R: 4.0,

  STRUCTURE_LOOKBACK: 12,
  SWEEP_LOOKBACK: 8
};

function validCandles(
  input: PrecisionCandle[]
): PrecisionCandle[] {
  return input
    .filter(c =>
      c &&
      c.isOpen !== true &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.high >= Math.max(c.open, c.close) &&
      c.low <= Math.min(c.open, c.close)
    )
    .sort((a, b) =>
      new Date(a.openTime).getTime() -
      new Date(b.openTime).getTime()
    );
}

function ema(
  values: number[],
  period: number
): number {
  if (values.length < period) return 0;

  const multiplier = 2 / (period + 1);

  let result = values
    .slice(0, period)
    .reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < values.length; i++) {
    result =
      values[i] * multiplier +
      result * (1 - multiplier);
  }

  return result;
}

function atr(
  candles: PrecisionCandle[],
  period = CONFIG.ATR_PERIOD
): number {
  if (candles.length < period + 1) return 0;

  const ranges: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const current = candles[i];
    const previous = candles[i - 1];

    ranges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close)
      )
    );
  }

  return ranges.slice(-period)
    .reduce((a, b) => a + b, 0) / period;
}

function rsi(
  candles: PrecisionCandle[],
  period = CONFIG.RSI_PERIOD
): number {
  if (candles.length <= period) return 50;

  let gains = 0;
  let losses = 0;

  const start = candles.length - period;

  for (let i = start; i < candles.length; i++) {
    const change =
      candles[i].close - candles[i - 1].close;

    if (change > 0) gains += change;
    if (change < 0) losses += Math.abs(change);
  }

  if (losses === 0) return 100;

  const rs = gains / losses;

  return 100 - 100 / (1 + rs);
}

function candleBody(c: PrecisionCandle): number {
  return Math.abs(c.close - c.open);
}

function candleRange(c: PrecisionCandle): number {
  return c.high - c.low;
}

function bullish(c: PrecisionCandle): boolean {
  return c.close > c.open;
}

function bearish(c: PrecisionCandle): boolean {
  return c.close < c.open;
}

function h1Direction(
  candles: PrecisionCandle[]
): Direction | null {
  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const slow = ema(closes, CONFIG.EMA_SLOW);

  const previousFast = ema(
    closes.slice(0, -5),
    CONFIG.EMA_FAST
  );

  const last = closes[closes.length - 1];

  if (
    fast > slow &&
    last > fast &&
    fast > previousFast
  ) {
    return "BUY";
  }

  if (
    fast < slow &&
    last < fast &&
    fast < previousFast
  ) {
    return "SELL";
  }

  return null;
}

function findLiquiditySweep(
  candles: PrecisionCandle[],
  direction: Direction
): number | null {
  if (candles.length < CONFIG.SWEEP_LOOKBACK + 2) {
    return null;
  }

  const current = candles[candles.length - 1];

  const previous = candles.slice(
    -(CONFIG.SWEEP_LOOKBACK + 1),
    -1
  );

  const previousLow = Math.min(
    ...previous.map(c => c.low)
  );

  const previousHigh = Math.max(
    ...previous.map(c => c.high)
  );

  if (
    direction === "BUY" &&
    current.low < previousLow &&
    current.close > previousLow
  ) {
    return previousLow;
  }

  if (
    direction === "SELL" &&
    current.high > previousHigh &&
    current.close < previousHigh
  ) {
    return previousHigh;
  }

  return null;
}

function findBreakoutRetest(
  candles: PrecisionCandle[],
  direction: Direction
): number | null {
  if (candles.length < 25) return null;

  const current = candles[candles.length - 1];
  const previous = candles.slice(-21, -1);

  const resistance = Math.max(
    ...previous.map(c => c.high)
  );

  const support = Math.min(
    ...previous.map(c => c.low)
  );

  if (
    direction === "BUY" &&
    current.low <= resistance &&
    current.close > resistance
  ) {
    return resistance;
  }

  if (
    direction === "SELL" &&
    current.high >= support &&
    current.close < support
  ) {
    return support;
  }

  return null;
}

function findTrendPullback(
  candles: PrecisionCandle[],
  direction: Direction
): number | null {
  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const slow = ema(closes, CONFIG.EMA_SLOW);

  const current = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  if (direction === "BUY") {
    if (
      fast > slow &&
      current.low <= fast &&
      current.close > fast &&
      bullish(current) &&
      previous.close <= fast * 1.003
    ) {
      return fast;
    }
  }

  if (direction === "SELL") {
    if (
      fast < slow &&
      current.high >= fast &&
      current.close < fast &&
      bearish(current) &&
      previous.close >= fast * 0.997
    ) {
      return fast;
    }
  }

  return null;
}

function detectM15Setup(
  candles: PrecisionCandle[],
  direction: Direction
): Setup | null {
  const sweep = findLiquiditySweep(candles, direction);

  if (sweep !== null) {
    return {
      direction,
      strategy: "LIQUIDITY SWEEP REVERSAL",
      score: 82,
      reason: "M15 liquidity sweep detected",
      structureLevel: sweep
    };
  }

  const breakout = findBreakoutRetest(
    candles,
    direction
  );

  if (breakout !== null) {
    return {
      direction,
      strategy: "BREAKOUT + RETEST",
      score: 80,
      reason: "M15 breakout and retest detected",
      structureLevel: breakout
    };
  }

  const pullback = findTrendPullback(
    candles,
    direction
  );

  if (pullback !== null) {
    return {
      direction,
      strategy: "TREND PULLBACK",
      score: 78,
      reason: "M15 trend pullback detected",
      structureLevel: pullback
    };
  }

  return null;
}

function confirmM5(
  candles: PrecisionCandle[],
  direction: Direction
): boolean {
  if (candles.length < 25) return false;

  const current = candles[candles.length - 1];
  const previous = candles[candles.length - 2];

  const closes = candles.map(c => c.close);

  const fast = ema(closes, CONFIG.EMA_FAST);
  const slow = ema(closes, CONFIG.EMA_SLOW);

  const volatility = atr(candles);

  if (volatility <= 0) return false;

  const strongBody =
    candleBody(current) >= volatility * 0.55;

  const momentum = rsi(candles);

  if (direction === "BUY") {
    return (
      fast > slow &&
      bullish(current) &&
      current.close > previous.high &&
      current.close > fast &&
      strongBody &&
      momentum >= 52 &&
      momentum <= 72
    );
  }

  return (
    fast < slow &&
    bearish(current) &&
    current.close < previous.low &&
    current.close < fast &&
    strongBody &&
    momentum <= 48 &&
    momentum >= 28
  );
}

function calculateLevels(
  candles: PrecisionCandle[],
  direction: Direction,
  structureLevel: number
): {
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
} | null {
  const current = candles[candles.length - 1];
  const volatility = atr(candles);

  if (volatility <= 0) return null;

  const entry = current.close;

  const recent = candles.slice(
    -CONFIG.STRUCTURE_LOOKBACK
  );

  const structuralLow = Math.min(
    ...recent.map(c => c.low)
  );

  const structuralHigh = Math.max(
    ...recent.map(c => c.high)
  );

  let stopLoss: number;

  if (direction === "BUY") {
    stopLoss = Math.min(
      structuralLow,
      structureLevel
    ) - volatility * 0.15;
  } else {
    stopLoss = Math.max(
      structuralHigh,
      structureLevel
    ) + volatility * 0.15;
  }

  const risk = Math.abs(entry - stopLoss);

  if (
    risk < volatility * CONFIG.MIN_RISK_ATR ||
    risk > volatility * CONFIG.MAX_RISK_ATR
  ) {
    return null;
  }

  const tp1Distance = risk * CONFIG.TP1_R;
  const tp2Distance = risk * CONFIG.TP2_R;

  return {
    entry,
    stopLoss,
    tp1: direction === "BUY"
      ? entry + tp1Distance
      : entry - tp1Distance,
    tp2: direction === "BUY"
      ? entry + tp2Distance
      : entry - tp2Distance
  };
}

function wait(
  reason: string,
  timestamp: string
): PrecisionSignal {
  return {
    engine: "GOLD PRECISION ENGINE 2.0",
    symbol: "XAUUSD",
    status: "WAIT",
    strategy: "NONE",
    timeframe: "M5",
    entry: null,
    stopLoss: null,
    takeProfit1: null,
    takeProfit2: null,
    score: 0,
    riskReward: 0,
    reason,
    timestamp
  };
}

export function generatePrecisionSignal(
  input: PrecisionInput
): PrecisionSignal {
  const now = input.now ?? Date.now();
  const timestamp = new Date(now).toISOString();

  const h1 = validCandles(input.h1);
  const m15 = validCandles(input.m15);
  const m5 = validCandles(input.m5);

  if (
    h1.length < CONFIG.MIN_H1 ||
    m15.length < CONFIG.MIN_M15 ||
    m5.length < CONFIG.MIN_M5
  ) {
    return wait(
      "INSUFFICIENT CLOSED CANDLES",
      timestamp
    );
  }

  if (
    !Number.isFinite(input.spread) ||
    input.spread < 0 ||
    input.spread > CONFIG.MAX_SPREAD
  ) {
    return wait("SPREAD FILTER BLOCKED", timestamp);
  }

  const latest = m5[m5.length - 1];

  const candleTime = new Date(
    latest.openTime
  ).getTime();

  if (
    !Number.isFinite(candleTime) ||
    now - candleTime >
      CONFIG.MAX_CANDLE_AGE_SECONDS * 1000
  ) {
    return wait("STALE M5 CANDLE", timestamp);
  }

  const direction = h1Direction(h1);

  if (!direction) {
    return wait(
      "H1 TREND NOT CLEAR",
      timestamp
    );
  }

  const setup = detectM15Setup(m15, direction);

  if (!setup) {
    return wait(
      "NO VALID M15 SETUP",
      timestamp
    );
  }

  const confirmed = confirmM5(m5, direction);

  if (!confirmed) {
    return {
      engine: "GOLD PRECISION ENGINE 2.0",
      symbol: "XAUUSD",
      status: direction === "BUY"
        ? "EARLY_BUY"
        : "EARLY_SELL",
      strategy: setup.strategy,
      timeframe: "M5",
      entry: null,
      stopLoss: null,
      takeProfit1: null,
      takeProfit2: null,
      score: setup.score,
      riskReward: 0,
      reason:
        "M15 SETUP FOUND - WAITING FOR M5 CONFIRMATION",
      timestamp
    };
  }

  const levels = calculateLevels(
    m5,
    direction,
    setup.structureLevel
  );

  if (!levels) {
    return wait(
      "STRUCTURAL RISK FILTER BLOCKED",
      timestamp
    );
  }

  const closes = m5.map(c => c.close);
  const momentum = rsi(m5);
  const volatility = atr(m5);

  let score = setup.score;

  score += 5;

  if (
    direction === "BUY" &&
    momentum >= 55 &&
    momentum <= 68
  ) score += 5;

  if (
    direction === "SELL" &&
    momentum <= 45 &&
    momentum >= 32
  ) score += 5;

  if (
    volatility > 0 &&
    candleBody(latest) >= volatility * 0.7
  ) score += 5;

  score = Math.min(score, 100);

  if (score < CONFIG.MIN_SCORE) {
    return wait(
      "CONFIRMATION SCORE BELOW MINIMUM",
      timestamp
    );
  }

  return {
    engine: "GOLD PRECISION ENGINE 2.0",
    symbol: "XAUUSD",
    status: direction,
    strategy: setup.strategy,
    timeframe: "M5",
    entry: levels.entry,
    stopLoss: levels.stopLoss,
    takeProfit1: levels.tp1,
    takeProfit2: levels.tp2,
    score,
    riskReward: CONFIG.TP1_R,
    reason:
      `${setup.reason}; H1 TREND + M5 CONFIRMATION`,
    timestamp
  };
}
