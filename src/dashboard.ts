import type { SpotHolding, Metrics, TradeLog, MarketContext } from './types';

interface DashboardData {
  balance: number;
  holdings: SpotHolding[];
  prices: Record<string, number>;
  metrics: Metrics;
  trades: TradeLog[];
  mktCtx: MarketContext;
  paused: boolean;
  isTestnet: boolean;
  workerUrl: string;
}

export function getDashboard(d: DashboardData): string {
  const mode = d.isTestnet ? '🧪 TESTNET' : '💰 REAL';
  const statusDot = d.paused ? '🔴' : '🟢';
  const totalCost = d.holdings.reduce((s, h) => s + h.totalCost, 0);
  const totalValue = d.holdings.reduce((s, h) => {
    const price = d.prices[h.symbol] ?? h.avgEntryPrice;
    return s + h.qty * price;
  }, 0);
  const unrealizedPnl = totalValue - totalCost;
  const unrealizedPct = totalCost > 0 ? (unrealizedPnl / totalCost) * 100 : 0;

  const holdingRows = d.holdings.map(h => {
    const price = d.prices[h.symbol] ?? h.avgEntryPrice;
    const value = h.qty * price;
    const pnl = value - h.totalCost;
    const pnlPct = h.totalCost > 0 ? (pnl / h.totalCost) * 100 : 0;
    const pnlClass = pnl >= 0 ? 'pos' : 'neg';
    const bar = '█'.repeat(h.tranchesDeployed) + '░'.repeat(Math.max(0, 10 - h.tranchesDeployed));
    const maxT = h.symbol === 'BTCUSDT' ? 10 : h.symbol === 'ETHUSDT' ? 8 : 5;
    return `
      <tr>
        <td><b>${h.symbol.replace('USDT','')}</b></td>
        <td>$${fmtPrice(price)}</td>
        <td>$${fmtPrice(h.avgEntryPrice)}</td>
        <td>${h.qty.toFixed(6)}</td>
        <td>$${value.toFixed(2)}</td>
        <td class="${pnlClass}">${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%)</td>
        <td><code title="${h.tranchesDeployed}/${maxT}">${bar.slice(0,maxT)}</code> ${h.tranchesDeployed}/${maxT}</td>
      </tr>`;
  }).join('') || '<tr><td colspan="7" style="text-align:center;color:#666">Sin holdings activos</td></tr>';

  const tradeRows = d.trades.slice(0, 20).map(t => {
    const cls = t.action === 'BUY' ? 'pos' : (t.pnl ?? 0) >= 0 ? 'pos' : 'neg';
    const pnlStr = t.pnl !== undefined ? ` | P&L: ${t.pnl >= 0 ? '+' : ''}$${t.pnl.toFixed(4)}` : '';
    const date = new Date(t.timestamp).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
    return `
      <tr>
        <td>${date}</td>
        <td>${t.symbol.replace('USDT','')}</td>
        <td class="${cls}">${t.action}${t.tranche > 0 ? ` T${t.tranche}` : ''}</td>
        <td>$${fmtPrice(t.price)}</td>
        <td>$${t.usdtAmount.toFixed(2)}${pnlStr}</td>
        <td style="color:#888;font-size:11px">${t.reason}</td>
      </tr>`;
  }).join('') || '<tr><td colspan="6" style="text-align:center;color:#666">Sin operaciones</td></tr>';

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Crypto Spot Bot</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0a0f;color:#e0e0e0;font-family:'Segoe UI',sans-serif;padding:20px}
  h1{font-size:22px;margin-bottom:4px}
  .sub{color:#888;font-size:13px;margin-bottom:20px}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:24px}
  .card{background:#13131a;border:1px solid #222;border-radius:10px;padding:16px}
  .card .label{font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px}
  .card .val{font-size:22px;font-weight:700}
  .pos{color:#00d88a}
  .neg{color:#ff4d4d}
  .neutral{color:#aaa}
  table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}
  th{text-align:left;color:#888;font-weight:500;padding:8px 6px;border-bottom:1px solid #222}
  td{padding:7px 6px;border-bottom:1px solid #1a1a24}
  tr:hover td{background:#15151f}
  .section{background:#13131a;border:1px solid #222;border-radius:10px;padding:16px;margin-bottom:20px}
  .section h2{font-size:14px;color:#aaa;margin-bottom:12px;text-transform:uppercase;letter-spacing:1px}
  .btns{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px}
  button{padding:9px 18px;border:none;border-radius:8px;cursor:pointer;font-size:13px;font-weight:600}
  .btn-pause{background:#f59e0b;color:#000}
  .btn-resume{background:#10b981;color:#000}
  .btn-exit{background:#ef4444;color:#fff}
  .btn-test{background:#6366f1;color:#fff}
  button:hover{opacity:.85}
  .dom-bar{height:8px;border-radius:4px;background:#222;margin-top:6px;overflow:hidden}
  .dom-fill{height:100%;background:linear-gradient(90deg,#f7931a,#627eea)}
  code{font-family:monospace;font-size:11px;color:#a78bfa}
</style>
</head>
<body>

<h1>🤖 Crypto Spot Bot — Acumulación</h1>
<div class="sub">${mode} &nbsp;|&nbsp; ${statusDot} ${d.paused ? 'PAUSADO' : 'ACTIVO'} &nbsp;|&nbsp; BTC Dominance: ${d.mktCtx.btcDominance.toFixed(1)}%</div>

<div class="btns">
  <button class="btn-pause" onclick="postAction('/pause')">⏸ Pausar</button>
  <button class="btn-resume" onclick="postAction('/resume')">▶️ Reanudar</button>
  <button class="btn-exit" onclick="if(confirm('¿Cerrar TODO el portfolio?')) postAction('/exit-all')">🚪 Exit All</button>
  <button class="btn-test" onclick="postAction('/test-notify')">🔔 Test Telegram</button>
</div>

<div class="grid">
  <div class="card">
    <div class="label">Balance USDT</div>
    <div class="val">$${d.balance.toFixed(2)}</div>
  </div>
  <div class="card">
    <div class="label">Capital Invertido</div>
    <div class="val">$${totalCost.toFixed(2)}</div>
  </div>
  <div class="card">
    <div class="label">Valor Portfolio</div>
    <div class="val">$${totalValue.toFixed(2)}</div>
  </div>
  <div class="card">
    <div class="label">P&L No Realizado</div>
    <div class="val ${unrealizedPnl >= 0 ? 'pos' : 'neg'}">${unrealizedPnl >= 0 ? '+' : ''}$${unrealizedPnl.toFixed(2)}</div>
    <div style="font-size:12px;color:#888;margin-top:4px">${unrealizedPct >= 0 ? '+' : ''}${unrealizedPct.toFixed(2)}%</div>
  </div>
  <div class="card">
    <div class="label">P&L Realizado</div>
    <div class="val ${d.metrics.realizedPnl >= 0 ? 'pos' : 'neg'}">${d.metrics.realizedPnl >= 0 ? '+' : ''}$${d.metrics.realizedPnl.toFixed(4)}</div>
  </div>
  <div class="card">
    <div class="label">BTC Dominance</div>
    <div class="val">${d.mktCtx.btcDominance.toFixed(1)}%</div>
    <div class="dom-bar"><div class="dom-fill" style="width:${Math.min(d.mktCtx.btcDominance, 100)}%"></div></div>
  </div>
</div>

<div class="section">
  <h2>📦 Holdings Actuales</h2>
  <table>
    <tr><th>Par</th><th>Precio</th><th>Prom. Entrada</th><th>Qty</th><th>Valor</th><th>P&L</th><th>Tranches DCA</th></tr>
    ${holdingRows}
  </table>
</div>

<div class="section">
  <h2>📋 Últimas Operaciones</h2>
  <table>
    <tr><th>Fecha (AR)</th><th>Par</th><th>Acción</th><th>Precio</th><th>USDT</th><th>Razón</th></tr>
    ${tradeRows}
  </table>
</div>

<div class="section">
  <h2>🌐 Altcoins Activas (CoinGecko Top)</h2>
  <p style="color:#aaa;font-size:13px">${d.mktCtx.activeAlts.map(a => a.replace('USDT','')).join(' · ') || 'Cargando...'}</p>
</div>

<script>
async function postAction(path) {
  const r = await fetch(path, { method: 'POST' });
  const j = await r.json();
  alert(JSON.stringify(j));
  location.reload();
}
setInterval(() => location.reload(), 60000);
</script>
</body>
</html>`;
}

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(4);
  return n.toFixed(6);
}
