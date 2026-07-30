// Lectura de variables de entorno.
// Se limpian las comillas: una env var cargada como `"true"` llega con las
// comillas incluidas y rompe cualquier comparación por igualdad.
export const cleanEnv = (s: unknown): string => String(s ?? '').replace(/"/g, '').trim();

// Único lugar que decide testnet vs. real. Si esta lectura no fuera idéntica
// en todo el código, el bot podría creerse en testnet y operar con plata real.
export function isTestnet(env: { BYBIT_TESTNET?: string }): boolean {
  return cleanEnv(env.BYBIT_TESTNET) === 'true';
}
