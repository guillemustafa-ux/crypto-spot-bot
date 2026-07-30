// Scaled exit strategy — triggered by BTC USD price levels.
// Each level sells a fixed fraction of every holding proportionally.
// Bear market endpoint liquidates ETH + alts; BTC is held indefinitely.

import type { Env, SpotHolding, ExitLevel, ExitState, TradeLog } from './types';
import { getKlines, placeSellOrder } from './bybit';
import { floorToQtyStep, getQtyStep, isQtySufficient } from './risk';

// Exit schedule — cumulative sold %:
// $126k=20% | $135–175k=+5% each (→50%) | $190k=+15% | $200k=+15% (→80%) | $210–240k=+5% each (→100%)
export const EXIT_LEVELS: ExitLevel[] = [
  { btcPrice: 126_000, sellPct: 0.20 },
  { btcPrice: 135_000, sellPct: 0.05 },
  { btcPrice: 145_000, sellPct: 0.05 },
  { btcPrice: 155_000, sellPct: 0.05 },
  { btcPrice: 165_000, sellPct: 0.05 },
  { btcPrice: 175_000, sellPct: 0.05 },
  { btcPrice: 180_000, sellPct: 0.05 },
  { btcPrice: 190_000, sellPct: 0.15 },
  { btcPrice: 200_000, sellPct: 0.15 },
  { btcPrice: 210_000, sellPct: 0.05 },
  { btcPrice: 220_000, sellPct: 0.05 },
  { btcPrice: 230_000, sellPct: 0.05 },
  { btcPrice: 240_000, sellPct: 0.05 },
];

// ── KV helpers (local to this module) ────────────────────────────────────────

export async function loadExitState(env: Env): Promise<ExitState> {
  return (await env.SPOT_BOT_KV.get<ExitState>('exit_state', 'json'))
    ?? { executedLevels: [], totalSoldPct: 0, bearMarketTriggered: false };
}

async function saveExitState(env: Env, state: ExitState): Promise<void> {
  await env.SPOT_BOT_KV.put('exit_state', JSON.stringify(state));
}

async function loadHolding(env: Env, symbol: string): Promise<SpotHolding | null> {
  return env.SPOT_BOT_KV.get<SpotHolding>(`holding_${symbol}`, 'json');
}

async function saveHolding(env: Env, h: SpotHolding): Promise<void> {
  await env.SPOT_BOT_KV.put(`holding_${h.symbol}`, JSON.stringify(h));
}

async function deleteHolding(env: Env, symbol: string): Promise<void> {
  await env.SPOT_BOT_KV.delete(`holding_${symbol}`);
}

// ── Partial sell — sells `sellPct` fraction of a holding ─────────────────────

export interface PartialSellResult {
  symbol: string;
  qty: number;
  received: number;
  pnl: number;
  pnlPct: number;
  price: number;
}

async function executePartialSell(
  env: Env,
  symbol: string,
  sellPct: number,
  reason: string
): Promise<PartialSellResult | null> {
  const holding = await loadHolding(env, symbol);
  if (!holding || holding.qty <= 0) return null;

  const klines = await getKlines(env, symbol, '5', 1).catch(() => null);
  if (!klines) return null;
  const price = klines[klines.length - 1].close;

  const step = getQtyStep(symbol);
  const rawSellQty = holding.qty * sellPct;
  const qty = floorToQtyStep(rawSellQty, step);
  const qtyNum = parseFloat(qty);

  if (!isQtySufficient(qtyNum, price)) return null;

  await placeSellOrder(env, symbol, qty);

  const received = qtyNum * price;
  const costBasis = (holding.totalCost / holding.qty) * qtyNum;
  const pnl = received - costBasis;
  const pnlPct = (pnl / costBasis) * 100;

  const remainingQty = holding.qty - qtyNum;
  const remainingCost = holding.totalCost - costBasis;

  if (remainingQty * price < 5) {
    await deleteHolding(env, symbol);
  } else {
    await saveHolding(env, { ...holding, qty: remainingQty, totalCost: remainingCost });
  }

  const metrics = await env.SPOT_BOT_KV.get<{ totalSells: number; totalReceivedUsdt: number; realizedPnl: number; totalBuys: number; totalSpentUsdt: number; initialBalance: number; startDate: number }>('metrics', 'json');
  if (metrics) {
    await env.SPOT_BOT_KV.put('metrics', JSON.stringify({
      ...metrics,
      totalSells: metrics.totalSells + 1,
      totalReceivedUsdt: metrics.totalReceivedUsdt + received,
      realizedPnl: metrics.realizedPnl + pnl,
    }));
  }

  const trade: TradeLog = {
    id: crypto.randomUUID(),
    symbol,
    action: 'SELL',
    price,
    qty: qtyNum,
    usdtAmount: received,
    tranche: 0,
    reason,
    timestamp: Date.now(),
    pnl,
    pnlPct,
  };
  const trades = (await env.SPOT_BOT_KV.get<TradeLog[]>('trade_log', 'json')) ?? [];
  trades.unshift(trade);
  await env.SPOT_BOT_KV.put('trade_log', JSON.stringify(trades.slice(0, 100)));

  return { symbol, qty: qtyNum, received, pnl, pnlPct, price };
}

// ── Check and execute pending exit levels ─────────────────────────────────────

export async function checkExitLevels(
  env: Env,
  allSymbols: string[],
  token: string,
  chatId: string,
  isTestnet: boolean
): Promise<void> {
  // Get current BTC price
  const btcKlines = await getKlines(env, 'BTCUSDT', '5', 1).catch(() => null);
  if (!btcKlines) return;
  const btcPrice = btcKlines[btcKlines.length - 1].close;

  const state = await loadExitState(env);

  const pendingLevels = EXIT_LEVELS.filter(
    l => btcPrice >= l.btcPrice && !state.executedLevels.includes(l.btcPrice)
  );
  if (pendingLevels.length === 0) return;

  for (const level of pendingLevels) {
    const results: PartialSellResult[] = [];

    for (const symbol of allSymbols) {
      const result = await executePartialSell(
        env, symbol, level.sellPct, `EXIT_LEVEL_${Math.round(level.btcPrice / 1000)}K`
      ).catch(() => null);
      if (result) results.push(result);
    }

    state.executedLevels.push(level.btcPrice);
    state.totalSoldPct = Math.min(1, state.totalSoldPct + level.sellPct);
    await saveExitState(env, state);

    const nextLevel = EXIT_LEVELS.find(l => !state.executedLevels.includes(l.btcPrice));

    const { notifyExitLevel } = await import('./telegram');
    await notifyExitLevel(token, chatId, level, state.totalSoldPct, results, nextLevel ?? null, isTestnet);
  }
}

// ── Bear market: liquidate ETH + alts, hold BTC ───────────────────────────────

export async function executeBearMarket(
  env: Env,
  allSymbols: string[],
  token: string,
  chatId: string,
  isTestnet: boolean
): Promise<PartialSellResult[]> {
  const nonBtcSymbols = allSymbols.filter(s => s !== 'BTCUSDT');
  const results: PartialSellResult[] = [];

  for (const symbol of nonBtcSymbols) {
    const result = await executePartialSell(env, symbol, 1.0, 'BEAR_MARKET').catch(() => null);
    if (result) results.push(result);
  }

  const state = await loadExitState(env);
  await saveExitState(env, { ...state, bearMarketTriggered: true });

  const { notifyBearMarket } = await import('./telegram');
  await notifyBearMarket(token, chatId, results, isTestnet);

  return results;
}
