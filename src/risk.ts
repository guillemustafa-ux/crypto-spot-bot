import type { SpotBotConfig, SymbolProfile, AltSector } from './types';

// Meme coins — NEVER buy these regardless of configuration
export const MEME_BLACKLIST = new Set([
  'DOGEUSDT', 'SHIBUSDT', 'PEPEUSDT', 'WIFUSDT', 'BONKUSDT', 'FLOKIUSDT',
  'MEMEUSDT', 'SATSUSDT', 'ORDIUSDT', 'BOMEUSDT', 'POPCAT', 'POPYUSDT',
  'NEIROUSDT', 'GOATUSDT', 'MOODENGUSDT', 'AIUSDT', 'FARTUSDT',
]);

// Bybit Spot quantity step sizes (minimum increment per symbol)
export const QTY_STEP: Record<string, number> = {
  // Core
  BTCUSDT:  0.000001,
  ETHUSDT:  0.0001,
  // Layer 1
  SOLUSDT:  0.01,
  AVAXUSDT: 0.01,
  ADAUSDT:  1,
  ATOMUSDT: 0.01,
  NEARUSDT: 0.1,
  DOTUSDT:  0.1,
  SUIUSDT:  0.1,
  APTUSDT:  0.01,
  BNBUSDT:  0.001,
  XRPUSDT:  0.1,
  TRXUSDT:  1,
  // Layer 2
  ARBUSDT:  0.1,
  OPUSDT:   0.1,
  INJUSDT:  0.01,
  MATICUSDT: 1,
  STXUSDT:  1,
  // Narrativas emergentes (IA + RWA + DeFi)
  FETUSDT:  0.1,
  RNDRUSDT: 0.01,
  ONDOUSDT: 0.1,
  LINKUSDT: 0.1,
  WLDUSDT:  0.01,
  GRTUSDT:  1,
  // Privacidad
  XMRUSDT:  0.001,
  ZECUSDT:  0.01,
  SCRTUSDT: 1,
  ROSEUSDT: 1,
  DUSKUSDT: 1,
  // Cuántica / descentralización
  AKTUSDT:  0.1,
  OCEANUSDT: 1,
  NEOUSDT:  0.01,
  QNTUSDT:  0.001,
  ZENUSDT:  0.01,
  IOTAUSDT: 1,
  // IA
  TAOUSDT:  0.001,
  // RWA
  OMUSDT:   0.1,
  // Narrativas emergentes
  TIAUSDT:  0.1,
  JUPUSDT:  1,
  STRKUSDT: 1,
  // Otros
  AAVEUSDT: 0.001,
  UNIUSDT:  0.01,
};

function getDecimals(step: number): number {
  const s = step.toString();
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

export function floorToQtyStep(value: number, step: number): string {
  const decimals = getDecimals(step);
  return (Math.floor(value / step) * step).toFixed(decimals);
}

export function isQtySufficient(qty: number, price: number): boolean {
  return qty * price >= 5; // Bybit minimum ~$1, use $5 as safe buffer
}

export function getQtyStep(symbol: string): number {
  return QTY_STEP[symbol] ?? 0.01;
}

// Returns profile for a given symbol (BTC/ETH = core, gems = user-defined, others = alts)
export function buildSymbolProfile(
  symbol: string,
  budgetPct: number,
  config: SpotBotConfig
): SymbolProfile {
  const isGem = config.gems.includes(symbol);

  if (symbol === 'BTCUSDT') {
    return { budgetPct, maxTranches: 10, dcaDipPct: 5,  stopLossPct: 0,  tpPct: 0,  isCore: true };
  }
  if (symbol === 'ETHUSDT') {
    return { budgetPct, maxTranches: 8,  dcaDipPct: 8,  stopLossPct: 0,  tpPct: 0,  isCore: true };
  }
  if (isGem) {
    return { budgetPct, maxTranches: 1,  dcaDipPct: 0,  stopLossPct: 3,  tpPct: 20, isCore: false };
  }
  // Default altcoin
  return { budgetPct, maxTranches: 5, dcaDipPct: 10, stopLossPct: 5, tpPct: 25, isCore: false };
}

// Calculate USDT amount for one tranche
export function trancheUsdt(totalBudget: number, profile: SymbolProfile): number {
  return (totalBudget * profile.budgetPct) / profile.maxTranches;
}

// Resolve BTC/ETH allocation percentages based on BTC market dominance
// BTC + ETH always sum to 70% of total budget
export function resolveCoreAllocation(btcDominance: number): { btc: number; eth: number } {
  if (btcDominance > 58) return { btc: 0.60, eth: 0.10 };
  if (btcDominance >= 53) return { btc: 0.52, eth: 0.18 };
  return { btc: 0.42, eth: 0.28 };
}

// Build final allocation map for all active symbols
// activeAltsBySector: map of sectorName → selected symbol for this cycle
export function resolveAllocation(
  btcDominance: number,
  activeAltsBySector: Record<string, string>,
  altSectors: AltSector[],
  gems: string[]
): Record<string, number> {
  const core = resolveCoreAllocation(btcDominance);
  const alloc: Record<string, number> = {
    BTCUSDT: core.btc,
    ETHUSDT: core.eth,
  };

  const ALT_TOTAL_PCT = 0.25; // total altcoin pool = 25% of budget (BTC+ETH=70%, gems=5%)
  altSectors.forEach(sector => {
    const sym = activeAltsBySector[sector.name];
    if (sym && !MEME_BLACKLIST.has(sym)) {
      alloc[sym] = (alloc[sym] ?? 0) + ALT_TOTAL_PCT * sector.pct;
    }
  });

  const validGems = gems.filter(g => !MEME_BLACKLIST.has(g));
  const gemPct = validGems.length > 0 ? 0.05 / validGems.length : 0;
  validGems.forEach(g => { alloc[g] = gemPct; });

  return alloc;
}

// Default sector configuration — total pct must sum to 1.0 — ordered by pct desc
export const DEFAULT_ALT_SECTORS: AltSector[] = [
  { name: 'IA',         pct: 0.20, coins: ['FETUSDT', 'TAOUSDT', 'RNDRUSDT', 'GRTUSDT'] },
  { name: 'RWA',        pct: 0.20, coins: ['ONDOUSDT', 'LINKUSDT', 'OMUSDT', 'TRXUSDT'] },
  { name: 'Layer1',     pct: 0.15, coins: ['SOLUSDT', 'AVAXUSDT', 'ADAUSDT', 'ATOMUSDT', 'NEARUSDT', 'APTUSDT'] },
  { name: 'Privacidad', pct: 0.15, coins: ['XMRUSDT', 'ZENUSDT', 'SCRTUSDT', 'ROSEUSDT'] },
  { name: 'Cuantica',   pct: 0.10, coins: ['NEOUSDT', 'QNTUSDT', 'AKTUSDT', 'OCEANUSDT', 'IOTAUSDT'] },
  { name: 'Layer2',     pct: 0.10, coins: ['ARBUSDT', 'OPUSDT', 'INJUSDT', 'MATICUSDT'] },
  { name: 'Narrativas', pct: 0.10, coins: ['TIAUSDT', 'JUPUSDT', 'STRKUSDT', 'WLDUSDT', 'SUIUSDT'] },
];
