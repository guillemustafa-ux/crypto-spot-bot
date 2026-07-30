export function getUnifiedDashboard(): string {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Musta Bots — Panel Unificado</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0a0f;color:#e0e0e0;font-family:'Segoe UI',sans-serif;padding:20px}
  h1{font-size:22px;margin-bottom:4px}
  .sub{color:#888;font-size:13px;margin-bottom:24px}
  .bots{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}
  .bot-card{background:#13131a;border:1px solid #222;border-radius:12px;padding:18px}
  .bot-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
  .bot-title{font-size:15px;font-weight:700}
  .bot-link{font-size:11px;color:#6366f1;text-decoration:none}
  .bot-link:hover{text-decoration:underline}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
  .stat{background:#0d0d14;border:1px solid #1a1a28;border-radius:8px;padding:10px}
  .stat .label{font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;margin-bottom:3px}
  .stat .val{font-size:17px;font-weight:700}
  .pos{color:#00d88a}
  .neg{color:#ff4d4d}
  .status-row{font-size:12px;color:#aaa;margin-bottom:12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .dot{display:inline-block;width:7px;height:7px;border-radius:50%}
  .dot-green{background:#00d88a}
  .dot-red{background:#ff4d4d}
  .dot-gray{background:#555}
  .tag{display:inline-block;padding:2px 7px;border-radius:4px;font-size:10px;font-weight:600}
  .tag-testnet{background:#1e3a5f;color:#60a5fa}
  .tag-real{background:#1a3a2a;color:#00d88a}
  .rows{margin-top:10px}
  .rows h3{font-size:10px;color:#666;text-transform:uppercase;letter-spacing:1px;margin-bottom:6px}
  .row{display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid #1a1a24;font-size:12px}
  .row:last-child{border-bottom:none}
  .loading{color:#555;font-size:12px;padding:12px 0}
  .error-msg{color:#ff6b6b;font-size:12px;padding:6px 0}
  .refresh-row{display:flex;align-items:center;gap:12px;margin-top:16px}
  .refresh-btn{background:#1a1a28;border:1px solid #2a2a3a;color:#aaa;padding:6px 14px;border-radius:6px;cursor:pointer;font-size:12px}
  .refresh-btn:hover{background:#22223a}
  .last-update{font-size:11px;color:#555}
</style>
</head>
<body>

<h1>🤖 Musta Bots — Panel Unificado</h1>

<div class="bots">
  <div class="bot-card" id="card-futures">
    <div class="bot-header">
      <span class="bot-title">📉 Bot de Futuros</span>
      <a class="bot-link" href="https://crypto-trading-bot.guille-mustafa.workers.dev/" target="_blank">Dashboard →</a>
    </div>
    <div class="loading">Cargando...</div>
  </div>

  <div class="bot-card" id="card-agent">
    <div class="bot-header">
      <span class="bot-title">🧠 Agente de Análisis</span>
      <span class="bot-link" style="color:#555">Cloudflare Worker</span>
    </div>
    <div class="loading">Cargando...</div>
  </div>

  <div class="bot-card" id="card-wa">
    <div class="bot-header">
      <span class="bot-title">💬 Bot de WhatsApp</span>
      <a class="bot-link" href="https://sweet-perfection-production-6493.up.railway.app" target="_blank">Railway →</a>
    </div>
    <div class="loading">Cargando...</div>
  </div>
</div>

<div class="refresh-row">
  <button class="refresh-btn" onclick="loadAll()">🔄 Actualizar</button>
  <span class="last-update" id="last-update"></span>
</div>

<script>
const BOTS = {
  futures: {
    url: 'https://crypto-trading-bot.guille-mustafa.workers.dev/status',
    render: (d) => {
      const bal = typeof d.balance === 'number' ? d.balance : parseFloat(String(d.balance).replace(/[^0-9.]/g, '')) || 0;
      const m = d.metrics ?? {};
      const pnl = m.totalPnlUsdt ?? 0;
      const winRate = m.totalTrades > 0 ? ((m.wins / m.totalTrades) * 100).toFixed(1) + '%' : '—';
      const testnet = d.testnet ?? false;
      return {
        status: \`<span class="dot \${d.paused ? 'dot-red' : 'dot-green'}"></span>\${d.paused ? 'PAUSADO' : 'ACTIVO'} <span class="tag \${testnet ? 'tag-testnet' : 'tag-real'}">\${testnet ? '🧪 TESTNET' : '💰 REAL'}</span>\`,
        stats: \`<div class="grid">
          <div class="stat"><div class="label">Balance</div><div class="val">$\${bal.toFixed(2)}</div></div>
          <div class="stat"><div class="label">P&L</div><div class="val \${pnl >= 0 ? 'pos' : 'neg'}">\${pnl >= 0 ? '+' : ''}$\${pnl.toFixed(4)}</div></div>
          <div class="stat"><div class="label">Win Rate</div><div class="val">\${winRate}</div></div>
          <div class="stat"><div class="label">Trades</div><div class="val">\${m.totalTrades ?? 0}</div></div>
        </div>\`,
        rows: (d.recentTrades ?? []).slice(0, 4).map(t => {
          const w = (t.pnl ?? 0) >= 0;
          return \`<div class="row"><span><b>\${(t.symbol||'').replace('USDT','')}</b> \${t.side??''}</span><span class="\${w?'pos':'neg'}">\${t.pnl!=null?(w?'+':'')+'$'+t.pnl.toFixed(4):'—'}</span></div>\`;
        }).join(''),
        rowsTitle: 'Últimas operaciones',
      };
    },
  },
  agent: {
    url: 'https://crypto-musta-agent.guille-mustafa.workers.dev/status',
    render: (d) => {
      const lastRun = d.lastRun ? new Date(d.lastRun).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' }) : 'Nunca';
      const crons = (d.crons ?? []).map(c => \`<div class="row"><span style="color:#a78bfa;font-family:monospace;font-size:11px">\${c}</span><span style="color:#555">UTC</span></div>\`).join('');
      return {
        status: \`<span class="dot dot-green"></span>ACTIVO <span class="tag tag-testnet">☁️ Cloudflare</span>\`,
        stats: \`<div class="grid">
          <div class="stat" style="grid-column:span 2"><div class="label">Último análisis</div><div class="val" style="font-size:14px">\${lastRun}</div></div>
        </div>\`,
        rows: crons,
        rowsTitle: 'Crons (L-V)',
      };
    },
  },
  wa: {
    url: 'https://sweet-perfection-production-6493.up.railway.app/stats',
    render: (d) => {
      return {
        status: \`<span class="dot \${d.status==='online'?'dot-green':'dot-red'}"></span>\${d.status==='online'?'CONECTADO':'OFFLINE'} <span class="tag" style="background:#1a2a1a;color:#4ade80">🚂 Railway</span>\`,
        stats: \`<div class="grid">
          <div class="stat"><div class="label">Whitelist</div><div class="val">\${d.whitelist??0}</div></div>
          <div class="stat"><div class="label">Promos prog.</div><div class="val">\${d.promos??0}</div></div>
          <div class="stat"><div class="label">Franco mode</div><div class="val">\${d.franco?'🔴 ON':'🟢 OFF'}</div></div>
          <div class="stat"><div class="label">Listas dif.</div><div class="val">\${d.difTotal??0}</div></div>
        </div>\`,
        rows: '',
        rowsTitle: '',
      };
    },
  },
};

async function loadBot(key, cardId) {
  const { url, render } = BOTS[key];
  const card = document.getElementById(cardId);
  const header = card.querySelector('.bot-header').outerHTML;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const { status, stats, rows, rowsTitle } = render(d);
    card.innerHTML = header + \`
      <div class="status-row">\${status}</div>
      \${stats}
      \${rows ? \`<div class="rows"><h3>\${rowsTitle}</h3>\${rows}</div>\` : ''}
    \`;
  } catch (e) {
    card.innerHTML = header + \`<div class="error-msg">⚠️ Sin datos: \${String(e).slice(0, 80)}</div>\`;
  }
}

async function loadAll() {
  await Promise.all([
    loadBot('futures', 'card-futures'),
    loadBot('agent', 'card-agent'),
    loadBot('wa', 'card-wa'),
  ]);
  document.getElementById('last-update').textContent =
    'Actualizado: ' + new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
}

loadAll();
setInterval(loadAll, 60000);
</script>
</body>
</html>`;
}
