import { getKlines, getUsdtBalance, placeBuyOrder, placeSellOrder } from './bybit';
import { checkExitLevels, executeBearMarket, loadExitState } from './exits';
import { findBuySignal } from './strategy';
import {
  buildSymbolProfile, resolveAllocation, trancheUsdt,
  floorToQtyStep, getQtyStep, isQtySufficient, MEME_BLACKLIST, DEFAULT_ALT_SECTORS,
} from './risk';
import {
  notifyBuy, notifySell, notifyPriceAlert,
  sendDailyReport, sendTestNotification, notifyError,
} from './telegram';
import { getDashboard } from './dashboard';
import { getUnifiedDashboard } from './unified';
import { adminGuard, constantTimeEqual, cookieDeSesion, paginaLogin } from './auth';
import { cleanEnv, isTestnet } from './env';
import type {
  Env, SpotBotConfig, SpotHolding, Metrics, TradeLog, MarketContext, AltSector,
} from './types';

// ── Default config ────────────────────────────────────────────────────────────

const DEFAULT_CONFIG: SpotBotConfig = {
  paused: false,
  capitalCap: 1000,
  totalBudgetPct: 0.95,
  altSectors: DEFAULT_ALT_SECTORS,
  gems: [],
  rsiOversold: 35,
  bbPeriod: 20,
  bbStdDev: 2,
  atrPeriod: 14,
  adxPeriod: 14,
  adxThreshold: 25,
  volumePeriod: 20,
  alertDropPct: 15,
  blockedDays: [6],
};

const DEFAULT_METRICS: Metrics = {
  totalBuys: 0,
  totalSells: 0,
  totalSpentUsdt: 0,
  totalReceivedUsdt: 0,
  realizedPnl: 0,
  initialBalance: 0,
  startDate: Date.now(),
};

// ── KV helpers ────────────────────────────────────────────────────────────────

async function loadConfig(env: Env): Promise<SpotBotConfig> {
  const saved = await env.SPOT_BOT_KV.get<SpotBotConfig>('config', 'json');
  return saved ? { ...DEFAULT_CONFIG, ...saved } : DEFAULT_CONFIG;
}

async function loadMetrics(env: Env): Promise<Metrics> {
  return (await env.SPOT_BOT_KV.get<Metrics>('metrics', 'json')) ?? { ...DEFAULT_METRICS };
}

async function loadTrades(env: Env): Promise<TradeLog[]> {
  return (await env.SPOT_BOT_KV.get<TradeLog[]>('trade_log', 'json')) ?? [];
}

async function loadHolding(env: Env, symbol: string): Promise<SpotHolding | null> {
  return env.SPOT_BOT_KV.get<SpotHolding>(`holding_${symbol}`, 'json');
}

async function saveHolding(env: Env, holding: SpotHolding): Promise<void> {
  await env.SPOT_BOT_KV.put(`holding_${holding.symbol}`, JSON.stringify(holding));
}

async function deleteHolding(env: Env, symbol: string): Promise<void> {
  await env.SPOT_BOT_KV.delete(`holding_${symbol}`);
}

// Todo símbolo con holding guardado en KV, esté o no en la selección del ciclo.
// Es la ÚNICA fuente completa: derivar la lista de mktCtx.activeAlts deja afuera
// a las monedas que rotaron fuera de su sector y todavía tienen posición abierta.
async function listHeldSymbols(env: Env): Promise<string[]> {
  const { keys } = await env.SPOT_BOT_KV.list({ prefix: 'holding_' });
  return keys.map(k => k.name.slice('holding_'.length)).filter(Boolean);
}

async function addTrade(env: Env, trade: TradeLog): Promise<void> {
  const trades = await loadTrades(env);
  trades.unshift(trade);
  await env.SPOT_BOT_KV.put('trade_log', JSON.stringify(trades.slice(0, 100)));
}

async function updateMetrics(env: Env, update: Partial<Metrics>): Promise<void> {
  const m = await loadMetrics(env);
  await env.SPOT_BOT_KV.put('metrics', JSON.stringify({ ...m, ...update }));
}

// ── Market context (cached 1h) ────────────────────────────────────────────────

async function getBtcDominance(): Promise<number> {
  try {
    const res = await fetch('https://api.coingecko.com/api/v3/global');
    if (!res.ok) return 55;
    const g = await res.json() as { data: { market_cap_percentage: Record<string, number> } };
    return g.data.market_cap_percentage['btc'] ?? 55;
  } catch {
    return 55;
  }
}

// For each sector, pick the coin with the lowest RSI (most oversold = best DCA entry).
// Falls back to the first coin in the list if data is unavailable.
async function selectBestCoinForSector(
  env: Env,
  sector: AltSector,
  _config: SpotBotConfig
): Promise<string> {
  const validCoins = sector.coins.filter(c => !MEME_BLACKLIST.has(c));
  if (validCoins.length === 0) return '';
  if (validCoins.length === 1) return validCoins[0];

  let bestCoin = validCoins[0];
  let lowestRsi = Infinity;

  await Promise.allSettled(validCoins.map(async sym => {
    try {
      const klines = await getKlines(env, sym, '60', 30);
      const closes = klines.map(k => k.close);
      if (closes.length < 15) return;

      // Quick RSI calculation
      const period = 14;
      const changes = closes.slice(1).map((c, i) => c - closes[i]);
      let avgGain = 0, avgLoss = 0;
      for (let i = 0; i < period; i++) {
        if (changes[i] > 0) avgGain += changes[i]; else avgLoss += Math.abs(changes[i]);
      }
      avgGain /= period; avgLoss /= period;
      for (let i = period; i < changes.length; i++) {
        const g = changes[i] > 0 ? changes[i] : 0;
        const l = changes[i] < 0 ? Math.abs(changes[i]) : 0;
        avgGain = (avgGain * (period - 1) + g) / period;
        avgLoss = (avgLoss * (period - 1) + l) / period;
      }
      const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

      if (rsi < lowestRsi) { lowestRsi = rsi; bestCoin = sym; }
    } catch {
      // skip unavailable coins
    }
  }));

  return bestCoin;
}

async function getMarketContext(env: Env, config: SpotBotConfig): Promise<MarketContext> {
  const cached = await env.SPOT_BOT_KV.get<MarketContext>('market_ctx', 'json');
  if (cached && Date.now() - cached.cachedAt < 60 * 60 * 1000) return cached;

  const btcDominance = await getBtcDominance();

  // Select best coin per sector (most oversold on 1h)
  const activeAltsBySector: Record<string, string> = {};
  await Promise.allSettled(
    config.altSectors.map(async sector => {
      const best = await selectBestCoinForSector(env, sector, config);
      if (best) activeAltsBySector[sector.name] = best;
    })
  );

  // activeAlts = unique set of selected coins (for dashboard display)
  const activeAlts = [...new Set(Object.values(activeAltsBySector))];

  const ctx: MarketContext = { btcDominance, activeAlts, activeAltsBySector, cachedAt: Date.now() };
  await env.SPOT_BOT_KV.put('market_ctx', JSON.stringify(ctx), { expirationTtl: 3600 });
  return ctx;
}

// ── Execute buy ───────────────────────────────────────────────────────────────

async function executeBuy(
  env: Env,
  symbol: string,
  price: number,
  tranche: number,
  spendUsdt: number,
  holding: SpotHolding | null,
  _config: SpotBotConfig,
  reason: string
): Promise<void> {
  const step = getQtyStep(symbol);
  const rawQty = spendUsdt / price;
  const qty = floorToQtyStep(rawQty, step);

  if (!isQtySufficient(parseFloat(qty), price)) {
    console.log(`[${symbol}] Tranche ${tranche}: budget insuficiente ($${spendUsdt.toFixed(2)})`);
    return;
  }

  await placeBuyOrder(env, symbol, qty);

  const qtyNum = parseFloat(qty);
  const actualCost = qtyNum * price;
  const newQty = (holding?.qty ?? 0) + qtyNum;
  const newCost = (holding?.totalCost ?? 0) + actualCost;

  const updated: SpotHolding = {
    symbol,
    avgEntryPrice: newCost / newQty,
    qty: newQty,
    totalCost: newCost,
    tranchesDeployed: tranche,
    lastBuyPrice: price,
    openedAt: holding?.openedAt ?? Date.now(),
    lastDcaAt: Date.now(),
  };

  await saveHolding(env, updated);

  const metrics = await loadMetrics(env);
  await updateMetrics(env, {
    totalBuys: metrics.totalBuys + 1,
    totalSpentUsdt: metrics.totalSpentUsdt + actualCost,
    initialBalance: metrics.initialBalance || (await getUsdtBalance(env)),
    startDate: metrics.startDate || Date.now(),
  });

  await addTrade(env, {
    id: crypto.randomUUID(),
    symbol,
    action: 'BUY',
    price,
    qty: qtyNum,
    usdtAmount: actualCost,
    tranche,
    reason,
    timestamp: Date.now(),
  });

  const token = env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = env.TELEGRAM_CHAT_ID.trim();
  const enTestnet = isTestnet(env);
  await notifyBuy(token, chatId, symbol, price, qty, tranche, actualCost, updated.avgEntryPrice, enTestnet);
}

// ── Execute sell ──────────────────────────────────────────────────────────────

async function executeSell(
  env: Env,
  symbol: string,
  holding: SpotHolding,
  price: number,
  reason: string
): Promise<void> {
  const step = getQtyStep(symbol);
  const qty = floorToQtyStep(holding.qty, step);

  await placeSellOrder(env, symbol, qty);

  const qtyNum = parseFloat(qty);
  const received = qtyNum * price;
  const pnl = received - holding.totalCost;
  const pnlPct = (pnl / holding.totalCost) * 100;

  await deleteHolding(env, symbol);

  const metrics = await loadMetrics(env);
  await updateMetrics(env, {
    totalSells: metrics.totalSells + 1,
    totalReceivedUsdt: metrics.totalReceivedUsdt + received,
    realizedPnl: metrics.realizedPnl + pnl,
  });

  await addTrade(env, {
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
  });

  const token = env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = env.TELEGRAM_CHAT_ID.trim();
  const enTestnet = isTestnet(env);
  await notifySell(token, chatId, symbol, price, qty, received, pnl, pnlPct, reason, enTestnet);
}

// ── Process one symbol ────────────────────────────────────────────────────────

async function processSymbol(
  env: Env,
  symbol: string,
  budgetPct: number,
  totalBudget: number,
  config: SpotBotConfig,
  soloGestion = false
): Promise<void> {
  if (MEME_BLACKLIST.has(symbol)) {
    console.warn(`[${symbol}] Meme coin en blacklist — ignorado`);
    return;
  }

  const holding = await loadHolding(env, symbol);
  const profile = buildSymbolProfile(symbol, budgetPct, config);

  const [klines5m, klines1h] = await Promise.all([
    getKlines(env, symbol, '5', 100),
    getKlines(env, symbol, '60', 100),
  ]);
  const price = klines5m[klines5m.length - 1].close;

  const token = env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = env.TELEGRAM_CHAT_ID.trim();
  const enTestnet = isTestnet(env);

  // ── EXIT LOGIC (altcoins & gems only — core coins never auto-sell) ──────────
  if (holding && !profile.isCore) {
    const slPrice = holding.avgEntryPrice * (1 - profile.stopLossPct / 100);
    const tpPrice = profile.tpPct > 0 ? holding.avgEntryPrice * (1 + profile.tpPct / 100) : Infinity;

    if (price <= slPrice) {
      await executeSell(env, symbol, holding, price, 'STOP_LOSS');
      return;
    }
    if (price >= tpPrice) {
      await executeSell(env, symbol, holding, price, 'TAKE_PROFIT');
      return;
    }
  }

  // ── ALERT for BTC/ETH deep drop (no sell) ──────────────────────────────────
  if (holding && profile.isCore) {
    const dropPct = ((holding.avgEntryPrice - price) / holding.avgEntryPrice) * 100;
    if (dropPct >= config.alertDropPct) {
      const alertKey = `alert_${symbol}_${Math.floor(Date.now() / (24 * 3600 * 1000))}`;
      const alreadyAlerted = await env.SPOT_BOT_KV.get(alertKey);
      if (!alreadyAlerted) {
        await notifyPriceAlert(token, chatId, symbol, price, holding.avgEntryPrice, dropPct, enTestnet);
        await env.SPOT_BOT_KV.put(alertKey, '1', { expirationTtl: 86400 });
      }
    }
  }

  // Símbolo huérfano: tiene posición en KV pero ya no está en la selección del
  // ciclo. Se le gestiona la salida — todo lo de arriba — pero NUNCA se le abre
  // una compra nueva: si no, el bot acumularía en monedas que ya descartó.
  // El corte es explícito y no depende del mínimo de $5 de isQtySufficient.
  if (soloGestion) return;

  // ── ENTRY LOGIC ────────────────────────────────────────────────────────────
  const nextTranche = (holding?.tranchesDeployed ?? 0) + 1;
  if (nextTranche > profile.maxTranches) return; // all tranches deployed

  let shouldBuy = false;
  let buyReason = '';

  if (nextTranche === 1) {
    // First tranche: requires technical signal (RSI oversold + BB dip)
    const signal = findBuySignal(klines5m, klines1h, config);
    if (signal.action !== 'BUY') return;
    shouldBuy = true;
    buyReason = signal.reason;
  } else {
    // DCA tranches: trigger when price drops dcaDipPct% below last buy price
    if (profile.dcaDipPct <= 0) return;
    const dcaThreshold = holding!.lastBuyPrice * (1 - profile.dcaDipPct / 100);
    if (price <= dcaThreshold) {
      shouldBuy = true;
      buyReason = `DCA −${profile.dcaDipPct}% desde $${holding!.lastBuyPrice.toFixed(2)} → precio actual $${price.toFixed(2)}`;
    }
  }

  if (!shouldBuy) return;

  const spend = trancheUsdt(totalBudget, profile);
  await executeBuy(env, symbol, price, nextTranche, spend, holding, config, buyReason);
}

// ── Daily report ──────────────────────────────────────────────────────────────

async function maybeSendDailyReport(env: Env, balance: number): Promise<void> {
  const key = `daily_report_${new Date().toISOString().slice(0, 10)}`;
  const sent = await env.SPOT_BOT_KV.get(key);
  if (sent) return;

  const metrics = await loadMetrics(env);
  const holdings: SpotHolding[] = (
    await Promise.all((await listHeldSymbols(env)).map(s => loadHolding(env, s)))
  ).filter((h): h is SpotHolding => h !== null);

  const token = env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = env.TELEGRAM_CHAT_ID.trim();
  const enTestnet = isTestnet(env);
  await sendDailyReport(token, chatId, metrics, balance, holdings, enTestnet);
  await env.SPOT_BOT_KV.put(key, '1', { expirationTtl: 86400 });
}

// ── Exit all positions ────────────────────────────────────────────────────────

async function exitAllPositions(env: Env): Promise<string[]> {
  // Sobre los holdings reales de KV: "vender todo" tiene que vender TODO,
  // incluidas las monedas que ya no están en la selección del ciclo.
  const allSymbols = await listHeldSymbols(env);
  const results: string[] = [];

  for (const symbol of allSymbols) {
    const holding = await loadHolding(env, symbol);
    if (!holding || holding.qty <= 0) continue;
    try {
      const [klines] = await Promise.all([getKlines(env, symbol, '5', 1)]);
      const price = klines[klines.length - 1].close;
      await executeSell(env, symbol, holding, price, 'MANUAL');
      results.push(`✅ ${symbol} vendido a $${price.toFixed(2)}`);
    } catch (e) {
      results.push(`❌ ${symbol}: ${String(e).slice(0, 100)}`);
    }
  }
  return results;
}

// ── Main trading cycle ────────────────────────────────────────────────────────

async function runTradingCycle(env: Env): Promise<void> {
  const config = await loadConfig(env);
  if (config.paused) return;

  const now = new Date();
  if (config.blockedDays.includes(now.getUTCDay())) return;

  const balance = await getUsdtBalance(env);
  const effectiveBalance = Math.min(balance, config.capitalCap);
  const totalBudget = effectiveBalance * config.totalBudgetPct;

  const mktCtx = await getMarketContext(env, config);
  const alloc = resolveAllocation(mktCtx.btcDominance, mktCtx.activeAltsBySector, config.altSectors, config.gems);

  // Toda moneda con holding abierto debe monitorearse aunque haya rotado fuera
  // del alloc del ciclo (si no, su SL/TP nunca se evalúa). Los que quedaron
  // afuera van en modo solo-gestión: evalúan salida, no abren compras.
  const activos = Object.keys(alloc);
  const heldSymbols = await listHeldSymbols(env).catch(() => [] as string[]);
  const huerfanos = heldSymbols.filter(s => !activos.includes(s));
  const symbols = [...activos, ...huerfanos];
  const token = env.TELEGRAM_BOT_TOKEN.trim();
  const chatId = env.TELEGRAM_CHAT_ID.trim();
  const enTestnet = isTestnet(env);

  // Check exit levels before buying — exits take priority
  await checkExitLevels(env, symbols, token, chatId, enTestnet).catch(e =>
    console.error('[exits] checkExitLevels error:', e)
  );

  await Promise.allSettled(
    symbols.map(async sym => {
      try {
        await processSymbol(env, sym, alloc[sym] ?? 0, totalBudget, config, huerfanos.includes(sym));
      } catch (e) {
        const token = env.TELEGRAM_BOT_TOKEN.trim();
        const chatId = env.TELEGRAM_CHAT_ID.trim();
        await notifyError(token, chatId, sym, String(e));
      }
    })
  );

  if (now.getUTCHours() === 9 && now.getUTCMinutes() < 5) {
    await maybeSendDailyReport(env, balance);
  }
}

// ── Aviso de ciclo caído ──────────────────────────────────────────────────────

// notifyError vive DENTRO del loop de símbolos, así que una falla anterior —el
// balance, el contexto de mercado— mataba el ciclo en absoluto silencio: el bot
// podía estar días sin operar sin que sonara nada. Avisa una vez por hora como
// mucho: si no, una caída sostenida son 288 mensajes por día.
async function avisarCicloCaido(env: Env, error: unknown): Promise<void> {
  console.error('[ciclo] falló antes de procesar símbolos:', error);
  try {
    if (await env.SPOT_BOT_KV.get('cycle_error_alert')) return;
    await env.SPOT_BOT_KV.put('cycle_error_alert', '1', { expirationTtl: 3600 });
    const token = env.TELEGRAM_BOT_TOKEN.trim();
    const chatId = env.TELEGRAM_CHAT_ID.trim();
    await notifyError(token, chatId, 'ciclo completo', String(error));
  } catch (e) {
    console.error('[ciclo] tampoco se pudo avisar:', e);
  }
}

// ── HTTP handler ──────────────────────────────────────────────────────────────

async function handleFetch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method;
  // Sin CORS abierto: el dashboard es del mismo origen y estas respuestas
  // llevan balance y holdings.
  const json = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

  if (method === 'GET' && url.pathname === '/ping') {
    return json({ ok: true });
  }

  if (url.pathname === '/favicon.ico') {
    return new Response(null, { status: 404 });
  }

  // Cambia el token por una cookie de sesión (la usa la pantalla de acceso).
  if (method === 'POST' && url.pathname === '/login') {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    const enviado = String(body?.token ?? '');
    const esperado = cleanEnv(env.ADMIN_TOKEN);
    if (!esperado) return json({ error: 'ADMIN_TOKEN no configurado' }, 503);
    if (!constantTimeEqual(enviado, esperado)) return json({ error: 'no autorizado' }, 401);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': cookieDeSesion(enviado) },
    });
  }

  // De acá en adelante todo exige token: hasta el HTML del dashboard trae
  // balance y holdings adentro, y los POST liquidan posiciones.
  const rechazo = adminGuard(request, env.ADMIN_TOKEN);
  if (rechazo) {
    // Si es una navegación del navegador, mostrar la pantalla de acceso en
    // lugar de un JSON crudo.
    const esNavegacion =
      method === 'GET' && (request.headers.get('Accept') ?? '').includes('text/html');
    if (esNavegacion && rechazo.status === 401) {
      return new Response(paginaLogin(), {
        status: 401,
        headers: { 'Content-Type': 'text/html;charset=UTF-8' },
      });
    }
    return rechazo;
  }

  // Dashboard
  if (method === 'GET' && url.pathname === '/') {
    const config = await loadConfig(env);
    const balance = await getUsdtBalance(env).catch(() => 0);
    const metrics = await loadMetrics(env);
    const trades = await loadTrades(env);
    const mktCtx = (await env.SPOT_BOT_KV.get<MarketContext>('market_ctx', 'json')) ?? {
      btcDominance: 55, activeAlts: [], activeAltsBySector: {}, cachedAt: 0,
    };

    const holdings = (
      await Promise.all((await listHeldSymbols(env)).map(s => loadHolding(env, s)))
    ).filter((h): h is SpotHolding => h !== null);

    // Fetch current prices for holdings
    const prices: Record<string, number> = {};
    await Promise.allSettled(holdings.map(async h => {
      const k = await getKlines(env, h.symbol, '5', 1).catch(() => null);
      if (k) prices[h.symbol] = k[k.length - 1].close;
    }));

    const html = getDashboard({
      balance, holdings, prices, metrics, trades, mktCtx,
      paused: config.paused,
      isTestnet: isTestnet(env),
      workerUrl: url.origin,
    });
    return new Response(html, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
  }

  if (method === 'GET' && url.pathname === '/all') {
    const html = getUnifiedDashboard();
    return new Response(html, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
  }

  if (method === 'GET' && url.pathname === '/status') {
    const config = await loadConfig(env);
    const balance = await getUsdtBalance(env).catch(() => 0);
    const metrics = await loadMetrics(env);
    const mktCtx = (await env.SPOT_BOT_KV.get<MarketContext>('market_ctx', 'json'))
      ?? { btcDominance: 55, activeAlts: [], activeAltsBySector: {}, cachedAt: 0 };
    const holdings = (
      await Promise.all((await listHeldSymbols(env)).map(s => loadHolding(env, s)))
    ).filter((h): h is SpotHolding => h !== null);
    return json({ balance, paused: config.paused, capitalCap: config.capitalCap, holdings, metrics, mktCtx, isTestnet: isTestnet(env) });
  }

  if (method === 'GET' && url.pathname === '/log') {
    const trades = await loadTrades(env);
    return json(trades);
  }

  if (method === 'POST' && url.pathname === '/pause') {
    const config = await loadConfig(env);
    await env.SPOT_BOT_KV.put('config', JSON.stringify({ ...config, paused: true }));
    return json({ ok: true, paused: true });
  }

  if (method === 'POST' && url.pathname === '/resume') {
    const config = await loadConfig(env);
    await env.SPOT_BOT_KV.put('config', JSON.stringify({ ...config, paused: false }));
    return json({ ok: true, paused: false });
  }

  if (method === 'POST' && url.pathname === '/test-notify') {
    const token = env.TELEGRAM_BOT_TOKEN.trim();
    const chatId = env.TELEGRAM_CHAT_ID.trim();
    const enTestnet = isTestnet(env);
    const result = await sendTestNotification(token, chatId, enTestnet);
    return json(result, result.ok ? 200 : 400);
  }

  // Bear market — liquidate ETH + alts, hold BTC
  if (method === 'POST' && url.pathname === '/bear-market') {
    // Sobre los holdings reales: executeBearMarket ya deja BTC afuera.
    const allSymbols = await listHeldSymbols(env);
    const tkn = env.TELEGRAM_BOT_TOKEN.trim();
    const cid = env.TELEGRAM_CHAT_ID.trim();
    const testnet = isTestnet(env);
    const results = await executeBearMarket(env, allSymbols, tkn, cid, testnet);
    return json({ ok: true, liquidated: results.length, results });
  }

  // Exit state — current exit progress
  if (method === 'GET' && url.pathname === '/exit-state') {
    const state = await loadExitState(env);
    return json(state);
  }

  // Master exit — sells all holdings at market
  if (method === 'POST' && url.pathname === '/exit-all') {
    const results = await exitAllPositions(env);
    return json({ ok: true, results });
  }

  if (method === 'POST' && url.pathname === '/config') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'body JSON inválido' }, 400);
    }
    const current = await loadConfig(env);
    // Solo claves conocidas y del mismo tipo: ni un typo ni una clave de más
    // pueden inyectarle configuración arbitraria al bot.
    const invalidas = Object.keys(body).filter(k => {
      if (!(k in current)) return true;
      const actual = (current as unknown as Record<string, unknown>)[k];
      const nuevo = body[k];
      return (
        typeof actual !== typeof nuevo ||
        Array.isArray(actual) !== Array.isArray(nuevo) ||
        (actual === null) !== (nuevo === null)
      );
    });
    if (invalidas.length > 0) {
      return json({ error: `claves inválidas: ${invalidas.join(', ')}` }, 400);
    }
    const updated = { ...current, ...(body as Partial<SpotBotConfig>) };
    await env.SPOT_BOT_KV.put('config', JSON.stringify(updated));
    return json({ ok: true, config: updated });
  }

  return json({ error: 'Not found' }, 404);
}

// ── Worker entry point ────────────────────────────────────────────────────────

export default {
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runTradingCycle(env).catch(e => avisarCicloCaido(env, e)));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    return handleFetch(request, env);
  },
};
