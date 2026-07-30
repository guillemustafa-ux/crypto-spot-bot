// Accumulation strategy — LONG only (no shorts, Spot).
// Entry: RSI oversold AND price below BB lower → confirmed dip, good accumulation point.
// DCA tranches 2+ are triggered purely by price level (no signal required).

import type { Kline, Signal, Indicators, SpotBotConfig } from './types';

function calculateRSI(closes: number[], period: number): number {
  if (closes.length < period + 1) return 50;
  const changes = closes.slice(1).map((c, i) => c - closes[i]);
  let avgGain = 0, avgLoss = 0;
  for (let i = 0; i < period; i++) {
    if (changes[i] > 0) avgGain += changes[i];
    else avgLoss += Math.abs(changes[i]);
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period; i < changes.length; i++) {
    const g = changes[i] > 0 ? changes[i] : 0;
    const l = changes[i] < 0 ? Math.abs(changes[i]) : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function calculateBB(
  closes: number[],
  period: number,
  mult: number
): { upper: number; middle: number; lower: number } {
  const slice = closes.slice(-period);
  const sma = slice.reduce((a, b) => a + b, 0) / period;
  const std = Math.sqrt(slice.reduce((s, c) => s + (c - sma) ** 2, 0) / period);
  return { upper: sma + mult * std, middle: sma, lower: sma - mult * std };
}

function calculateATR(klines: Kline[], period: number): number {
  if (klines.length < period + 1) return 0;
  const trs = klines.slice(1).map((k, i) => {
    const p = klines[i].close;
    return Math.max(k.high - k.low, Math.abs(k.high - p), Math.abs(k.low - p));
  });
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

function calculateEMA(values: number[], period: number): number {
  if (values.length < period) return values[values.length - 1] ?? 0;
  const k = 2 / (period + 1);
  let ema = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function calculateADX(klines: Kline[], period: number): number {
  if (klines.length < period * 2) return 0;
  const trs: number[] = [], plusDMs: number[] = [], minusDMs: number[] = [];
  for (let i = 1; i < klines.length; i++) {
    const curr = klines[i], prev = klines[i - 1];
    const tr = Math.max(curr.high - curr.low, Math.abs(curr.high - prev.close), Math.abs(curr.low - prev.close));
    const up = curr.high - prev.high, down = prev.low - curr.low;
    trs.push(tr);
    plusDMs.push(up > down && up > 0 ? up : 0);
    minusDMs.push(down > up && down > 0 ? down : 0);
  }
  let sTR = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let sPDM = plusDMs.slice(0, period).reduce((a, b) => a + b, 0);
  let sMDM = minusDMs.slice(0, period).reduce((a, b) => a + b, 0);
  const dxValues: number[] = [];
  for (let i = period; i < trs.length; i++) {
    sTR = sTR - sTR / period + trs[i];
    sPDM = sPDM - sPDM / period + plusDMs[i];
    sMDM = sMDM - sMDM / period + minusDMs[i];
    const pDI = sTR > 0 ? (sPDM / sTR) * 100 : 0;
    const mDI = sTR > 0 ? (sMDM / sTR) * 100 : 0;
    const sum = pDI + mDI;
    dxValues.push(sum > 0 ? (Math.abs(pDI - mDI) / sum) * 100 : 0);
  }
  if (dxValues.length < period) return dxValues[dxValues.length - 1] ?? 0;
  let adx = dxValues.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxValues.length; i++) {
    adx = (adx * (period - 1) + dxValues[i]) / period;
  }
  return adx;
}

export function computeIndicators(
  klines5m: Kline[],
  klines1h: Kline[],
  config: SpotBotConfig
): Indicators {
  const closes5m = klines5m.map(k => k.close);
  const volumes = klines5m.map(k => k.volume);
  const price = closes5m[closes5m.length - 1];
  const volume = volumes[volumes.length - 1];
  const bb = calculateBB(closes5m, config.bbPeriod, config.bbStdDev);
  const rsi = calculateRSI(closes5m, 14);
  const atr = calculateATR(klines5m, config.atrPeriod);
  const adx = calculateADX(klines5m, config.adxPeriod);
  const ema50_1h = calculateEMA(klines1h.map(k => k.close), 50);
  const volumeSma20 = volumes.slice(-config.volumePeriod).reduce((a, b) => a + b, 0) / Math.min(config.volumePeriod, volumes.length);

  return {
    price,
    rsi,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    atr,
    ema50_1h,
    volume,
    volumeSma20,
    adx,
  };
}

// Determines if this is a good accumulation entry point.
// For first tranche: RSI oversold + price below BB lower (confirmed dip).
// Lenient by design — this is accumulation, not scalping.
export function findBuySignal(
  klines5m: Kline[],
  klines1h: Kline[],
  config: SpotBotConfig
): Signal {
  const ind = computeIndicators(klines5m, klines1h, config);
  const { price, rsi, bbLower, adx } = ind;

  const rsiOk = rsi < config.rsiOversold;
  const bbOk = price < bbLower;
  const adxNote = adx < config.adxThreshold ? 'mercado tranquilo' : `ADX ${adx.toFixed(1)} tendencia fuerte`;

  if (rsiOk && bbOk) {
    return {
      action: 'BUY',
      reason: `📉 DIP confirmado | RSI ${rsi.toFixed(1)} < ${config.rsiOversold} | precio < BB inferior | ${adxNote}`,
      indicators: ind,
    };
  }

  // Lenient fallback: strong RSI oversold alone is enough (RSI < 30)
  if (rsi < 30) {
    return {
      action: 'BUY',
      reason: `📉 RSI extremo ${rsi.toFixed(1)} — zona de acumulación | ${adxNote}`,
      indicators: ind,
    };
  }

  return {
    action: 'HOLD',
    reason: `Sin señal. RSI ${rsi.toFixed(1)} (necesita < ${config.rsiOversold}) | BB lower $${bbLower.toFixed(2)} | precio $${price.toFixed(2)}`,
    indicators: ind,
  };
}
