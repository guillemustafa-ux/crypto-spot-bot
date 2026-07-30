export type Timeframe = '5m' | '1h';

export interface Kline {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Indicators {
  price: number;
  rsi: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  atr: number;
  ema50_1h: number;
  volume: number;
  volumeSma20: number;
  adx: number;
}

export interface Signal {
  action: 'BUY' | 'HOLD';
  reason: string;
  indicators: Indicators;
}

// Accumulated holding for one symbol
export interface SpotHolding {
  symbol: string;
  avgEntryPrice: number;    // weighted average across all tranches
  qty: number;              // total coins held
  totalCost: number;        // total USDT spent
  tranchesDeployed: number; // how many tranches have been bought
  lastBuyPrice: number;     // price of the most recent buy (DCA threshold reference)
  openedAt: number;
  lastDcaAt: number;
}

// Per-symbol DCA and risk configuration
export interface SymbolProfile {
  budgetPct: number;     // fraction of totalBudget allocated (e.g. 0.60 for BTC)
  maxTranches: number;   // BTC=10, ETH=8, alts=5, gems=1
  dcaDipPct: number;     // % drop from lastBuyPrice to trigger next tranche (0 = no DCA)
  stopLossPct: number;   // % drop from avgEntry to auto-sell (0 = no SL — BTC/ETH)
  tpPct: number;         // % rise from avgEntry to auto-sell (0 = no TP — BTC/ETH)
  isCore: boolean;       // true for BTC/ETH — no SL/TP, hold for bull market
}

// Altcoin sector/narrative configuration
export interface AltSector {
  name: string;          // display name
  pct: number;           // fraction of total altcoin budget (e.g. 0.20 = 20%)
  coins: string[];       // candidate symbols on Bybit Spot (USDT pairs)
}

export interface SpotBotConfig {
  paused: boolean;
  capitalCap: number;        // max USDT the bot can use, regardless of account balance
  totalBudgetPct: number;    // fraction of capitalCap to deploy (e.g. 0.95)
  altSectors: AltSector[];   // sector-based altcoin allocation
  gems: string[];            // manually configured gem symbols (no meme coins)
  // Technical indicators
  rsiOversold: number;       // 35 — more lenient for accumulation
  bbPeriod: number;          // 20
  bbStdDev: number;          // 2
  atrPeriod: number;         // 14
  adxPeriod: number;         // 14
  adxThreshold: number;      // 25
  volumePeriod: number;      // 20
  alertDropPct: number;      // alert (no sell) if BTC/ETH drops this % below avgEntry
  blockedDays: number[];     // UTC weekdays to skip (0=Sun, 6=Sat)
}

export interface Metrics {
  totalBuys: number;
  totalSells: number;
  totalSpentUsdt: number;
  totalReceivedUsdt: number;
  realizedPnl: number;
  initialBalance: number;
  startDate: number;
}

export interface TradeLog {
  id: string;
  symbol: string;
  action: 'BUY' | 'SELL';
  price: number;
  qty: number;
  usdtAmount: number;
  tranche: number;
  reason: string;
  timestamp: number;
  pnl?: number;
  pnlPct?: number;
}

export interface MarketContext {
  btcDominance: number;
  activeAlts: string[];                     // unique list for display
  activeAltsBySector: Record<string, string>; // sectorName → symbol
  cachedAt: number;
}

export interface ExitLevel {
  btcPrice: number;   // BTC USD price that triggers this exit
  sellPct: number;    // fraction of each holding to sell (e.g. 0.20 = 20%)
}

export interface ExitState {
  executedLevels: number[];  // btcPrice values already executed
  totalSoldPct: number;      // cumulative fraction sold (0–1)
  bearMarketTriggered: boolean;
}

export interface Env {
  BYBIT_API_KEY: string;
  BYBIT_API_SECRET: string;
  BYBIT_TESTNET: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
  ADMIN_TOKEN: string; // Bearer o cookie de sesión para todo lo que no sea /ping
  SPOT_BOT_KV: KVNamespace;
}
