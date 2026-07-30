import type { Metrics, SpotHolding, ExitLevel } from './types';
import type { PartialSellResult } from './exits';

async function send(token: string, chatId: string, text: string): Promise<void> {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`[Telegram] sendMessage failed ${res.status}: ${body}`);
  }
}

function modeTag(isTestnet: boolean): string {
  return isTestnet ? '🧪 <b>TESTNET</b>' : '💰 <b>REAL</b>';
}

function fmt(n: number): string {
  if (n >= 1000) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (n >= 1) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(6)}`;
}

export async function notifyBuy(
  token: string,
  chatId: string,
  symbol: string,
  price: number,
  qty: string,
  tranche: number,
  spentUsdt: number,
  avgEntry: number,
  isTestnet: boolean
): Promise<void> {
  const emoji = tranche === 1 ? '🟢' : '🔄';
  const label = tranche === 1 ? 'COMPRA INICIAL' : `DCA TRANCHE ${tranche}`;
  const text =
    `${modeTag(isTestnet)} — ${emoji} <b>${label}</b>\n\n` +
    `🪙 Par: <code>${symbol}</code>\n` +
    `💵 Precio: <code>${fmt(price)}</code>\n` +
    `🔢 Qty: <code>${qty}</code>\n` +
    `💰 USDT gastado: <code>$${spentUsdt.toFixed(2)}</code>\n` +
    `📊 Precio promedio acumulado: <code>${fmt(avgEntry)}</code>`;
  await send(token, chatId, text);
}

export async function notifySell(
  token: string,
  chatId: string,
  symbol: string,
  price: number,
  qty: string,
  receivedUsdt: number,
  pnl: number,
  pnlPct: number,
  reason: string,
  isTestnet: boolean
): Promise<void> {
  const win = pnl >= 0;
  const emoji = win ? '✅' : '❌';
  const reasonMap: Record<string, string> = {
    STOP_LOSS: '🛡️ Stop Loss',
    TAKE_PROFIT: '🎯 Take Profit',
    MANUAL: '✋ Salida Manual (EXIT ALL)',
    BEAR_MARKET: '🐻 Mercado bajista',
  };
  if (reason.startsWith('EXIT_LEVEL_')) {
    reasonMap[reason] = `🎯 Salida escalonada (BTC ${reason.replace('EXIT_LEVEL_', '$')})`;
  }
  const text =
    `${modeTag(isTestnet)} — ${emoji} <b>VENTA</b>\n\n` +
    `🪙 Par: <code>${symbol}</code>\n` +
    `💵 Precio salida: <code>${fmt(price)}</code>\n` +
    `🔢 Qty: <code>${qty}</code>\n` +
    `💰 USDT recibido: <code>$${receivedUsdt.toFixed(2)}</code>\n` +
    `${win ? '📈' : '📉'} P&L: <code>${win ? '+' : ''}$${pnl.toFixed(4)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%)</code>\n` +
    `📋 Razón: ${reasonMap[reason] ?? reason}`;
  await send(token, chatId, text);
}

export async function notifyPriceAlert(
  token: string,
  chatId: string,
  symbol: string,
  price: number,
  avgEntry: number,
  dropPct: number,
  isTestnet: boolean
): Promise<void> {
  const text =
    `${modeTag(isTestnet)} — ⚠️ <b>ALERTA PRECIO ${symbol}</b>\n\n` +
    `📉 Caída de <code>${dropPct.toFixed(1)}%</code> desde promedio de entrada\n` +
    `💵 Precio actual: <code>${fmt(price)}</code>\n` +
    `📊 Promedio de entrada: <code>${fmt(avgEntry)}</code>\n\n` +
    `<i>Sin acción automática — posición CORE (acumulación bull market)</i>`;
  await send(token, chatId, text);
}

export async function sendDailyReport(
  token: string,
  chatId: string,
  metrics: Metrics,
  balance: number,
  holdings: SpotHolding[],
  isTestnet: boolean
): Promise<void> {
  const pnl = metrics.realizedPnl;
  const startDate = new Date(metrics.startDate).toLocaleDateString('es-AR');

  const holdingsText = holdings.length > 0
    ? holdings.map(h => {
        const cost = h.totalCost.toFixed(2);
        return `• ${h.symbol}: ${h.qty.toFixed(6)} @ ${fmt(h.avgEntryPrice)} | costo $${cost} | tranche ${h.tranchesDeployed}/${10}`;
      }).join('\n')
    : 'Sin holdings activos';

  const text =
    `${modeTag(isTestnet)} — 📊 <b>REPORTE DIARIO — BOT ACUMULACIÓN</b>\n\n` +
    `💰 Balance USDT: <code>$${balance.toFixed(2)}</code>\n` +
    `📈 P&L realizado: <code>${pnl >= 0 ? '+' : ''}$${pnl.toFixed(4)}</code>\n` +
    `🛒 Compras: <code>${metrics.totalBuys}</code> | Ventas: <code>${metrics.totalSells}</code>\n` +
    `💸 Total invertido: <code>$${metrics.totalSpentUsdt.toFixed(2)}</code>\n` +
    `📅 Activo desde: ${startDate}\n\n` +
    `<b>Holdings actuales:</b>\n${holdingsText}`;
  await send(token, chatId, text);
}

export async function sendTestNotification(
  token: string,
  chatId: string,
  isTestnet: boolean
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `${modeTag(isTestnet)} — 🔔 <b>Test de diagnóstico</b>\n\nSi ves esto el bot envía notificaciones ahora.\n\n🤖 Crypto Spot Bot — Acumulación Bull Market`,
        parse_mode: 'HTML',
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `HTTP ${res.status}: ${body}` };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function notifyExitLevel(
  token: string,
  chatId: string,
  level: ExitLevel,
  totalSoldPct: number,
  results: PartialSellResult[],
  nextLevel: ExitLevel | null,
  isTestnet: boolean
): Promise<void> {
  const btcFmt = `$${(level.btcPrice / 1000).toFixed(0)}k`;
  const pct = (level.sellPct * 100).toFixed(0);
  const totalPct = (totalSoldPct * 100).toFixed(0);

  const lines = results.map(r => {
    const win = r.pnl >= 0;
    return `• <code>${r.symbol.replace('USDT', '')}</code>: ${r.qty.toPrecision(4)} @ ${fmt(r.price)} → <code>$${r.received.toFixed(2)}</code> ${win ? '📈' : '📉'} <code>${r.pnlPct >= 0 ? '+' : ''}${r.pnlPct.toFixed(1)}%</code>`;
  });

  const totalReceived = results.reduce((s, r) => s + r.received, 0);
  const nextLine = nextLevel
    ? `⏭️ Próximo nivel: <b>$${(nextLevel.btcPrice / 1000).toFixed(0)}k</b> (−${(nextLevel.sellPct * 100).toFixed(0)}%)`
    : `🏁 Todos los niveles ejecutados`;

  const text =
    `${modeTag(isTestnet)} — 🎯 <b>SALIDA ESCALONADA — BTC ${btcFmt}</b>\n\n` +
    `📊 Vendido en este nivel: <b>${pct}%</b> de cada posición\n` +
    `📈 Total vendido del portafolio: <b>${totalPct}%</b>\n\n` +
    `<b>Ventas ejecutadas:</b>\n${lines.join('\n')}\n\n` +
    `💵 Total recibido: <code>$${totalReceived.toFixed(2)}</code>\n` +
    nextLine;

  await send(token, chatId, text);
}

export async function notifyBearMarket(
  token: string,
  chatId: string,
  results: PartialSellResult[],
  isTestnet: boolean
): Promise<void> {
  const lines = results.map(r => {
    const win = r.pnl >= 0;
    return `• <code>${r.symbol.replace('USDT', '')}</code> @ ${fmt(r.price)} → <code>$${r.received.toFixed(2)}</code> ${win ? '📈' : '📉'} <code>${r.pnlPct >= 0 ? '+' : ''}${r.pnlPct.toFixed(1)}%</code>`;
  });

  const totalReceived = results.reduce((s, r) => s + r.received, 0);

  const text =
    `${modeTag(isTestnet)} — 🐻 <b>BEAR MARKET — LIQUIDACIÓN ETH + ALTS</b>\n\n` +
    `<b>Posiciones liquidadas:</b>\n${lines.join('\n') || '— Sin posiciones abiertas —'}\n\n` +
    `💵 Total recibido: <code>$${totalReceived.toFixed(2)}</code>\n\n` +
    `₿ <b>BTC se holdea indefinidamente.</b>`;

  await send(token, chatId, text);
}

export async function notifyError(
  token: string,
  chatId: string,
  symbol: string,
  error: string
): Promise<void> {
  const text = `⚠️ <b>Error en Spot Bot</b> — ${symbol}\n<code>${error.slice(0, 300)}</code>`;
  await send(token, chatId, text);
}
