// Revisa quién inició sesión en el Himnario (cuenta de Firebase).
// El navegador manda un permiso firmado por Google ("idToken"). Aquí se
// comprueba la firma con las llaves públicas de Google, así nadie puede
// decir que es otra persona. No necesita secretos nuevos.

import { ErrorPago } from './comun.js';
import { cuentaDeServicio } from './google.js';

export const LLAVES =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export const UID_VALIDO = /^[A-Za-z0-9]{1,80}$/;

let guardadas = null; // { llaves, vence }

export function olvidarLlaves() {
  guardadas = null;
}

function bytesDe(texto) {
  const b = atob(texto.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function jsonDe(texto) {
  return JSON.parse(new TextDecoder().decode(bytesDe(texto)));
}

async function llavePublica(kid, fetcher, ahora) {
  if (!guardadas || guardadas.vence <= ahora || !guardadas.llaves.has(kid)) {
    const r = await fetcher(LLAVES);
    if (!r.ok) throw new Error(`Llaves de Google ${r.status}`);
    const dura = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') || '')?.[1]) || 3600;
    const { keys } = await r.json();
    guardadas = { llaves: new Map(keys.map((k) => [k.kid, k])), vence: ahora + dura };
  }
  return guardadas.llaves.get(kid) || null;
}

// Devuelve el uid de la persona, o null si el permiso no es válido.
export async function uidDeToken(env, token, fetcher = fetch, ahora = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > 5000) return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  let cabecera, datos, firma;
  try {
    cabecera = jsonDe(partes[0]);
    datos = jsonDe(partes[1]);
    firma = bytesDe(partes[2]);
  } catch {
    return null;
  }
  if (cabecera?.alg !== 'RS256' || typeof cabecera.kid !== 'string') return null;
  const proyecto = cuentaDeServicio(env).project_id;
  if (datos?.aud !== proyecto || datos.iss !== `https://securetoken.google.com/${proyecto}`) return null;
  if (!(datos.exp > ahora) || !(datos.iat <= ahora + 300)) return null;
  if (typeof datos.sub !== 'string' || !UID_VALIDO.test(datos.sub)) return null;
  const jwk = await llavePublica(cabecera.kid, fetcher, ahora);
  if (!jwk) return null;
  const llave = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    llave,
    firma,
    new TextEncoder().encode(`${partes[0]}.${partes[1]}`),
  );
  return ok ? datos.sub : null;
}

// Lee de un pago (Stripe o PayPal) para quién es.
export function paraQuien(para, uid, cantidad) {
  const paraMi = para === 'mi' && cantidad === 1;
  return { paraMi, uid: paraMi && UID_VALIDO.test(uid || '') ? uid : '' };
}

// Lo que pide la página de compra: { para, uid }.
// "para: 'mi'" con sesión iniciada se activa solo; lo demás entrega códigos.
export async function pedidoDeCompra(env, datos, cantidad, fetcher = fetch) {
  if (datos.para !== 'mi') return { para: '', uid: '' };
  if (cantidad !== 1) throw new ErrorPago('Cantidad no válida');
  if (!datos.idToken) return { para: 'mi', uid: '' };
  const uid = await uidDeToken(env, datos.idToken, fetcher);
  // Mejor avisar antes de cobrar que cobrar sin saber para quién es.
  if (!uid) throw new ErrorPago('Tu sesión venció. Vuelve a cargar la página e intenta otra vez.', 401);
  return { para: 'mi', uid };
}
