// Auth de administración del Worker de spot.
// Este dashboard se arma en el servidor (el HTML ya trae balance y holdings),
// así que no alcanza con un Bearer en los fetch: la navegación tiene que ir
// autenticada. Se admiten dos vías, ambas contra el mismo ADMIN_TOKEN:
//   - `Authorization: Bearer <token>`  → curl y llamadas de API
//   - cookie `admin` (HttpOnly)        → el navegador, tras pasar por /login
import { cleanEnv } from './env';

export const COOKIE = 'admin';

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function tokenDeLaSolicitud(req: Request): string {
  const header = req.headers.get('Authorization') ?? '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  const cookie = req.headers.get('Cookie') ?? '';
  const m = cookie.match(/(?:^|;\s*)admin=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

export function tokenValido(req: Request, rawToken: unknown): boolean {
  const esperado = cleanEnv(rawToken);
  if (!esperado) return false;
  return constantTimeEqual(tokenDeLaSolicitud(req), esperado);
}

// Devuelve la Response de rechazo, o null si el pedido está autorizado.
export function adminGuard(req: Request, rawToken: unknown): Response | null {
  // Sin token configurado se cierra el paso: nunca se abre por omisión.
  if (!cleanEnv(rawToken)) {
    return Response.json({ error: 'ADMIN_TOKEN no configurado' }, { status: 503 });
  }
  if (tokenValido(req, rawToken)) return null;
  return Response.json({ error: 'no autorizado' }, { status: 401 });
}

export function cookieDeSesion(token: string): string {
  // HttpOnly: no la lee el JS. SameSite=Strict: no viaja desde otros sitios,
  // así que ningún POST /exit-all ajeno puede colarse con la sesión abierta.
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`;
}

// Pantalla de acceso: pide el token, lo cambia por la cookie y recarga.
export function paginaLogin(): string {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spot Bot — acceso</title>
<style>
  body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;
       background:#0d0d0d;color:#eee;font-family:system-ui,sans-serif}
  form{display:flex;flex-direction:column;gap:12px;width:min(320px,90vw)}
  h1{font-size:18px;margin:0 0 4px;font-weight:600}
  input{padding:12px;border-radius:8px;border:1px solid #333;background:#1a1a1a;color:#eee;font-size:15px}
  button{padding:12px;border-radius:8px;border:1px solid #16c784;background:transparent;
         color:#16c784;font-size:15px;cursor:pointer}
  button:hover{background:rgba(22,199,132,.12)}
  .err{color:#ff5b5b;font-size:13px;min-height:18px}
</style></head><body>
<form id="f">
  <h1>Spot Bot</h1>
  <input id="t" type="password" placeholder="token de administración" autofocus>
  <button type="submit">entrar</button>
  <span class="err" id="e"></span>
</form>
<script>
document.getElementById('f').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const r = await fetch('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: document.getElementById('t').value })
  });
  if (r.ok) location.reload();
  else document.getElementById('e').textContent = 'Token incorrecto.';
});
</script>
</body></html>`;
}
