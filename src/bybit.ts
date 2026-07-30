import type { Env, Kline } from './types';
import { isTestnet } from './env';

const RECV_WINDOW = '5000';

function getBaseUrl(env: Env): string {
  return isTestnet(env)
    ? 'https://api-testnet.bybit.com'
    : 'https://api.bybit.com';
}

// Bybit no siempre contesta JSON: un bloqueo geográfico, un 5xx o una página de
// mantenimiento hacen que res.json() tire un SyntaxError pelado, sin status ni
// cuerpo, y arriba no queda forma de saber qué pasó. Acá el error trae contexto.
async function parseJson<T>(res: Response, contexto: string): Promise<T> {
  const cuerpo = await res.text();
  try {
    return JSON.parse(cuerpo) as T;
  } catch {
    throw new Error(
      `${contexto}: respuesta no-JSON (HTTP ${res.status}) — ${cuerpo.slice(0, 200)}`
    );
  }
}

async function hmacSha256(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signedGet<T>(
  env: Env,
  path: string,
  params: Record<string, string>
): Promise<T> {
  const apiKey = env.BYBIT_API_KEY.trim();
  const apiSecret = env.BYBIT_API_SECRET.trim();
  const ts = Date.now().toString();
  const paramStr = new URLSearchParams(params).toString();
  const signStr = `${ts}${apiKey}${RECV_WINDOW}${paramStr}`;
  const sign = await hmacSha256(apiSecret, signStr);

  const res = await fetch(`${getBaseUrl(env)}${path}?${paramStr}`, {
    headers: {
      'X-BAPI-API-KEY': apiKey,
      'X-BAPI-TIMESTAMP': ts,
      'X-BAPI-SIGN': sign,
      'X-BAPI-RECV-WINDOW': RECV_WINDOW,
    },
  });

  const json = await parseJson<{ retCode: number; retMsg: string; result: T }>(res, `Bybit GET ${path}`);
  if (json.retCode !== 0) throw new Error(`Bybit GET ${path}: ${json.retCode} - ${json.retMsg}`);
  return json.result;
}

async function signedPost<T>(env: Env, path: string, body: object): Promise<T> {
  const apiKey = env.BYBIT_API_KEY.trim();
  const apiSecret = env.BYBIT_API_SECRET.trim();
  const ts = Date.now().toString();
  const bodyStr = JSON.stringify(body);
  const signStr = `${ts}${apiKey}${RECV_WINDOW}${bodyStr}`;
  const sign = await hmacSha256(apiSecret, signStr);

  const res = await fetch(`${getBaseUrl(env)}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-BAPI-API-KEY': apiKey,
      'X-BAPI-TIMESTAMP': ts,
      'X-BAPI-SIGN': sign,
      'X-BAPI-RECV-WINDOW': RECV_WINDOW,
    },
    body: bodyStr,
  });

  const json = await parseJson<{ retCode: number; retMsg: string; result: T }>(res, `Bybit POST ${path}`);
  if (json.retCode !== 0) throw new Error(`Bybit POST ${path}: ${json.retCode} - ${json.retMsg}`);
  return json.result;
}

// Spot klines — same format as linear but category=spot
export async function getKlines(
  env: Env,
  symbol: string,
  interval: string,
  limit: number
): Promise<Kline[]> {
  const url = `${getBaseUrl(env)}/v5/market/kline?category=spot&symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url);
  const json = await parseJson<{ retCode: number; result: { list: string[][] } }>(res, `Klines ${symbol}`);
  if (json.retCode !== 0) throw new Error(`Klines ${symbol}: ${json.retCode}`);

  return json.result.list.reverse().map(k => ({
    openTime: parseInt(k[0]),
    open: parseFloat(k[1]),
    high: parseFloat(k[2]),
    low: parseFloat(k[3]),
    close: parseFloat(k[4]),
    volume: parseFloat(k[5]),
  }));
}

export async function getUsdtBalance(env: Env): Promise<number> {
  type WalletResult = { list: Array<{ coin: Array<{ coin: string; walletBalance: string }> }> };
  const result = await signedGet<WalletResult>(env, '/v5/account/wallet-balance', {
    accountType: 'UNIFIED',
  });
  const usdt = result.list[0]?.coin.find(c => c.coin === 'USDT');
  return parseFloat(usdt?.walletBalance ?? '0');
}

// Buy qty coins at market price (category=spot, no SL, no leverage)
export async function placeBuyOrder(
  env: Env,
  symbol: string,
  qty: string
): Promise<string> {
  type OrderResult = { orderId: string };
  const result = await signedPost<OrderResult>(env, '/v5/order/create', {
    category: 'spot',
    symbol,
    side: 'Buy',
    orderType: 'Market',
    qty,
    // Bybit V5 interpreta qty de una Market BUY como quoteCoin (USDT) por default;
    // acá qty es cantidad BASE (spendUsdt/price), así que forzamos baseCoin.
    marketUnit: 'baseCoin',
  });
  return result.orderId;
}

// Sell qty coins at market price
export async function placeSellOrder(
  env: Env,
  symbol: string,
  qty: string
): Promise<string> {
  type OrderResult = { orderId: string };
  const result = await signedPost<OrderResult>(env, '/v5/order/create', {
    category: 'spot',
    symbol,
    side: 'Sell',
    orderType: 'Market',
    qty,
    // qty es cantidad BASE (holding.qty); explícito para blindar el default.
    marketUnit: 'baseCoin',
  });
  return result.orderId;
}
