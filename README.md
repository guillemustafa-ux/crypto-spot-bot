# crypto-spot-bot

Bot de acumulación en **spot** sobre Bybit, corriendo como Cloudflare Worker con
un cron cada 5 minutos. Compra en las caídas (DCA por tramos), reparte el
presupuesto por sectores y liquida por niveles de precio de BTC.

> ⚠️ **Experimento educativo, en testnet.** El bot opera contra
> `api-testnet.bybit.com` (`BYBIT_TESTNET=true`). No gestiona dinero de terceros
> y esto no es asesoramiento financiero. Si lo apuntás a mainnet, la
> responsabilidad es enteramente tuya — y antes leé la sección de
> [límites conocidos](#límites-conocidos).

Es parte del canal [PULSO](https://pulso-envozalta.vercel.app) — se construye en
voz alta, con los errores a la vista.

---

## Qué hace

**Presupuesto.** Toma el balance USDT, lo topea en `capitalCap` y despliega el
`totalBudgetPct` de eso. El reparto depende de la dominancia de BTC (que consulta
a CoinGecko y cachea 1 hora):

| Dominancia BTC | BTC | ETH | Alts | Gems |
|---|---|---|---|---|
| > 58% | 60% | 10% | 25% | 5% |
| 53–58% | 52% | 18% | 25% | 5% |
| < 53% | 42% | 28% | 25% | 5% |

**Selección de alts.** El 25% de alts se divide en siete sectores (IA, RWA,
Layer1, Privacidad, Cuántica, Layer2, Narrativas). Cada ciclo elige **una sola
moneda por sector**: la de RSI más bajo en velas de 1 hora, es decir la más
sobrevendida. Hay una blacklist de memecoins que nunca se compran, pase lo que
pase.

**Entrada.** El primer tramo pide señal técnica en velas de 5 minutos: RSI por
debajo de `rsiOversold` **y** precio por debajo de la banda de Bollinger
inferior. Como excepción, un RSI menor a 30 alcanza solo. Los tramos siguientes
son puro DCA: se disparan cuando el precio cae un `dcaDipPct` por debajo de la
última compra, sin pedir señal.

**Salida.** Depende de qué sea la moneda:

| Tipo | Tramos | DCA | Stop-loss | Take-profit |
|---|---|---|---|---|
| BTC | 10 | −5% | — | — |
| ETH | 8 | −8% | — | — |
| Alt | 5 | −10% | −5% | +25% |
| Gem | 1 | — | −3% | +20% |

BTC y ETH **nunca se auto-venden**: son la posición de fondo. Si caen más de
`alertDropPct` bajo el precio promedio de entrada, avisa por Telegram y nada más.

**Toma de ganancias escalonada.** Aparte del stop/TP por moneda, hay una escalera
global atada al precio de BTC en dólares: a $126k vende el 20% de cada holding, y
después va sumando tramos hasta liquidar el 100% a $240k. El endpoint
`/bear-market` hace lo inverso: liquida todo menos BTC.

Por defecto los sábados no opera (`blockedDays`, en días UTC).

Todo lo que hace lo avisa por Telegram: compras, ventas, alertas de caída,
niveles de salida y un reporte diario a las 09:00 UTC.

---

## Cómo correrlo

Necesitás una cuenta de Cloudflare y claves de API de Bybit **testnet**.

```bash
npm install
npx wrangler kv namespace create SPOT_BOT_KV   # pegá el id en wrangler.jsonc
cp .dev.vars.example .dev.vars                 # completá los valores
npm run dev
```

Para producción, los secrets van uno por uno (nunca al repo):

```bash
npx wrangler secret put BYBIT_API_KEY
npx wrangler secret put BYBIT_API_SECRET
npx wrangler secret put BYBIT_TESTNET      # "true"
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put ADMIN_TOKEN        # ver abajo
npm run deploy
```

`.dev.vars` está en el `.gitignore` y nunca se versionó.

---

## Acceso

**Todo exige `ADMIN_TOKEN`, menos `GET /ping`.** No es opcional: si la variable no
está cargada, la API responde `503` y no abre nada — falla cerrada, nunca abierta.

Generá el token con algo como `openssl rand -base64 32` y guardalo en un gestor
de contraseñas.

- **La API** acepta `Authorization: Bearer <token>`.
- **El dashboard** se arma en el servidor (el HTML ya viene con el balance y los
  holdings adentro), así que ahí la sesión va por cookie: entrás, te muestra una
  pantalla de acceso, y `POST /login` cambia el token por una cookie `HttpOnly` +
  `Secure` + `SameSite=Strict`. Ese `SameSite=Strict` es el que además corta un
  CSRF contra `/exit-all`.

| Ruta | Qué hace |
|---|---|
| `GET /ping` | Lo único público. Devuelve `{ok:true}`. |
| `GET /` | Dashboard. |
| `GET /status` | Balance, holdings, métricas, contexto de mercado. |
| `GET /log` | Últimas 100 operaciones. |
| `GET /exit-state` | Qué niveles de la escalera ya se ejecutaron. |
| `POST /login` | Cambia el token por una cookie de sesión. |
| `POST /pause` · `/resume` | Frena o reanuda el ciclo. |
| `POST /config` | Ajusta configuración. Solo acepta claves conocidas y del mismo tipo. |
| `POST /test-notify` | Prueba el canal de Telegram. |
| `POST /bear-market` | Liquida todo menos BTC. |
| `POST /exit-all` | **Vende todos los holdings a mercado.** |

---

## Límites conocidos

Este bot fue auditado y la auditoría es
[pública, en el repo hermano](https://github.com/guillemustafa-ux/crypto-trading-bot/blob/master/AUDITORIA-SEGURIDAD.md).
Lo que **sigue abierto** acá:

- **Compras sin lock (A5).** Dos ejecuciones solapadas del cron pueden leer el
  mismo estado y comprar el mismo tramo dos veces; el KV guarda uno solo y el
  excedente queda sin registrar. Lo mismo si el isolate muere entre la orden y el
  guardado. El arreglo de verdad pide un Durable Object por símbolo más un
  `orderLinkId` idempotente: KV es eventualmente consistente y un lock ahí no
  alcanza.
- **`/exit-all` compitiendo con el cron (A6).** No están serializados: se puede
  vender dos veces, o que el ciclo vuelva a comprar lo que se acaba de liquidar.
- **Precios asumidos, no ejecutados.** El bot registra el precio del último kline
  en vez de leer el fill real de la orden. Con órdenes de mercado eso arrastra
  slippage a las métricas.

Lo que **ya está cerrado**: la API abierta (todos los endpoints exigían cero
autenticación, incluido `/exit-all`), el CORS abierto que filtraba balance y
holdings, `/config` sin validación, la lectura de `BYBIT_TESTNET` dispersa en
siete lugares (con comillas en la variable, el bot podía creerse en testnet), la
unidad equivocada en las órdenes de compra a mercado, y los holdings que quedaban
sin stop-loss cuando su moneda rotaba fuera del sector.

---

## Estructura

| Archivo | Qué tiene |
|---|---|
| `src/index.ts` | Ciclo de trading, rutas HTTP, helpers de KV. |
| `src/strategy.ts` | RSI, Bollinger, ATR, ADX, EMA y la señal de compra. |
| `src/risk.ts` | Perfiles por moneda, reparto por sector, pasos de cantidad, blacklist. |
| `src/exits.ts` | Escalera de salida por precio de BTC y bear market. |
| `src/bybit.ts` | Cliente firmado de la API v5. |
| `src/auth.ts` | Guard de `ADMIN_TOKEN`, cookie de sesión, pantalla de acceso. |
| `src/env.ts` | Lectura limpia de variables de entorno. |
| `src/telegram.ts` | Notificaciones. |
| `src/dashboard.ts` · `src/unified.ts` | HTML del panel. |

---

Guillermo Mustafa · [PULSO](https://pulso-envozalta.vercel.app)
