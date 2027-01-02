// Enlaces de audio que vencen.
//
// El depósito de audios (Cloudflare R2) se puede cerrar al público: cada
// himno se abre solo con un enlace firmado (AWS Signature V4, el que acepta
// R2), que sirve para ese audio y vence. Firmar no gasta nada en R2, y el
// audio lo manda R2 directo: un himno cuesta un solo pedido a esta función,
// aunque el teléfono lo baje en muchas partes.
//
// Mientras no estén los secretos en Cloudflare, se entrega la dirección
// pública de siempre. Así se puede publicar primero y cerrar después.

import { ErrorPago } from './comun.js';
import { uidDeToken } from './cuenta.js';
import { leer } from './firestore.js';

export const DIRECCION_PUBLICA = 'https://audio.himnarioverde.com';
export const DEPOSITO = 'himnario-verde-audio';

// El himno más largo dura 4 minutos: cuatro horas alcanzan para pausar,
// adelantar y volver. Después, la app pide otro enlace sola.
export const DURA = 4 * 60 * 60;

// Lo que dura el permiso de una cuenta antes de volver a leerla en Firestore.
const DURA_PASE = 6 * 60 * 60;

// Igual que freeHymnLimit en lib/account/access_policy.dart.
export const HIMNOS_LIBRES = 40;
export const DIAS_PRUEBA_DE_ANTES = 30;

// Igual que assets/content/audio_catalog.json (lo revisa una prueba).
const HASTA = { es: 445, qu: 434 };
const SIN_AUDIO = { es: new Set([314, 336, 351, 366, 381, 396, 411, 426, 441]), qu: new Set() };
const NUMEROS = Array.from({ length: HASTA.es }, (_, i) => i + 1);

export const hayAudio = (n, lang) => n >= 1 && n <= HASTA[lang] && !SIN_AUDIO[lang].has(n);
export const archivoDe = (n, lang) => `${lang}/${String(n).padStart(3, '0')}.m4a`;

const ARCHIVO = /^(?:qu|es)\/(\d{3})[A-Za-z0-9_-]{0,40}\.m4a$/;

export function numeroDe(archivo) {
  const m = typeof archivo === 'string' ? ARCHIVO.exec(archivo) : null;
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

// ---- La firma ---------------------------------------------------------------
const texto = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function hmac(llave, mensaje) {
  const k = await crypto.subtle.importKey('raw', llave, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, texto.encode(mensaje));
}

const escapar = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// Devuelve una función que firma direcciones GET con la misma llave y hora.
export async function firmador({ id, secreto, region = 'auto', ahora, dura }) {
  const fecha = new Date(ahora * 1000).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const dia = fecha.slice(0, 8);
  const ambito = `${dia}/${region}/s3/aws4_request`;
  let llave = texto.encode(`AWS4${secreto}`);
  for (const parte of [dia, region, 's3', 'aws4_request']) llave = await hmac(llave, parte);
  return async (direccion) => {
    const url = new URL(direccion);
    const consulta = [
      ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
      ['X-Amz-Credential', `${id}/${ambito}`],
      ['X-Amz-Date', fecha],
      ['X-Amz-Expires', String(dura)],
      ['X-Amz-SignedHeaders', 'host'],
    ]
      .map(([k, v]) => `${k}=${escapar(v)}`)
      .join('&');
    const pedido = ['GET', url.pathname, consulta, `host:${url.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
    const huella = hex(await crypto.subtle.digest('SHA-256', texto.encode(pedido)));
    const firma = hex(await hmac(llave, ['AWS4-HMAC-SHA256', fecha, ambito, huella].join('\n')));
    return `${url.origin}${url.pathname}?${consulta}&X-Amz-Signature=${firma}`;
  };
}

export const cerrado = (env) =>
  Boolean(env.AUDIO_R2_CUENTA && env.AUDIO_R2_LLAVE_ID && env.AUDIO_R2_LLAVE_SECRETA);

// ---- La red de seguridad ------------------------------------------------------
// Antes de dar enlaces firmados se prueba uno con el depósito. Si rechaza la
// llave, se da la dirección pública, que deja de servir sola el día que se
// apague ese dominio. El permiso de los himnos 41+ se revisa antes, siempre.
let revision = null;
export const olvidarRevision = () => { revision = null; };

async function llaveSirve(env, direccion, ahora) {
  const huella = [env.AUDIO_R2_CUENTA, env.AUDIO_R2_LLAVE_ID, env.AUDIO_R2_LLAVE_SECRETA].join('|');
  if (revision?.huella === huella && ahora < revision.hasta) return revision.sirve;
  let sirve = true;
  try {
    const r = await fetch(direccion, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(3000) });
    await r.body?.cancel();
    // Un tropiezo del depósito (5xx, 429) no es culpa de la llave.
    sirve = r.ok || r.status >= 500 || r.status === 429;
    if (!sirve) console.error(`La llave de los audios no sirve: ${r.status}`);
  } catch {
    // Sin respuesta: se sigue con los enlaces firmados.
  }
  revision = { huella, sirve, hasta: ahora + (sirve ? 600 : 60) };
  return sirve;
}

// { 'qu/001.m4a': 'https://…', … }
export async function enlaces(env, archivos, ahora) {
  const publicos = () => Object.fromEntries(archivos.map((a) => [a, `${DIRECCION_PUBLICA}/${a}`]));
  if (!cerrado(env)) return publicos();
  // AUDIO_R2_DIRECCION solo se usa en las pruebas.
  const base = env.AUDIO_R2_DIRECCION || `https://${env.AUDIO_R2_CUENTA}.r2.cloudflarestorage.com`;
  const firmar = await firmador({
    id: env.AUDIO_R2_LLAVE_ID,
    secreto: env.AUDIO_R2_LLAVE_SECRETA,
    ahora,
    dura: DURA,
  });
  if (!(await llaveSirve(env, await firmar(`${base}/${DEPOSITO}/${archivoDe(1, 'es')}`), ahora))) return publicos();
  const pares = await Promise.all(archivos.map(async (a) => [a, await firmar(`${base}/${DEPOSITO}/${a}`)]));
  return Object.fromEntries(pares);
}

// ---- El permiso para los himnos después del 40 --------------------------------
export const DIA = 24 * 60 * 60;

export const segundos = (doc, campo) => {
  const t = Date.parse(doc.fields?.[campo]?.timestampValue || '');
  return Number.isFinite(t) ? t / 1000 : null;
};
const entero = (doc, campo) => Number(doc.fields?.[campo]?.integerValue ?? NaN);

// Hasta cuándo tiene todos los himnos (0 si no). Las mismas reglas que
// accessFor en lib/account/access_policy.dart. [telefono] vacío: es la web.
export function accesoHasta(doc, telefono) {
  const dueno = doc.fields?.deviceId?.stringValue;
  if (telefono && dueno && dueno !== telefono && doc.fields?.anyPhone?.booleanValue !== true) return 0;
  const empezo = segundos(doc, 'accessStart');
  const pagado = empezo === null ? 0 : empezo + (entero(doc, 'accessDays') || 0) * DIA;
  const probo = segundos(doc, 'trialStartedAt');
  const dias = entero(doc, 'trialDays');
  let prueba = probo === null ? 0 : probo + (dias >= 1 && dias <= 365 ? dias : DIAS_PRUEBA_DE_ANTES) * DIA;
  const termino = segundos(doc, 'trialEndedAt');
  if (termino !== null) prueba = Math.min(prueba, termino);
  return Math.max(pagado, prueba);
}

const firmaPase = async (env, vence, telefono) =>
  hex(await hmac(texto.encode(`pase-audio:${env.AUDIO_R2_LLAVE_SECRETA}`), `${vence}|${telefono}`));

export async function nuevoPase(env, vence, telefono) {
  return `${vence}.${await firmaPase(env, vence, telefono)}`;
}

export async function paseValido(env, pase, telefono, ahora) {
  // Sin la llave cualquiera podría armar un pase.
  if (!env.AUDIO_R2_LLAVE_SECRETA) return false;
  const m = typeof pase === 'string' ? /^(\d{10})\.([0-9a-f]{64})$/.exec(pase) : null;
  if (!m || Number(m[1]) <= ahora) return false;
  const bien = await firmaPase(env, m[1], telefono);
  let distinto = 0;
  for (let i = 0; i < bien.length; i++) distinto |= bien.charCodeAt(i) ^ m[2].charCodeAt(i);
  return distinto === 0;
}

// Revisa la cuenta y devuelve un pase nuevo, o falla si no tiene acceso.
export async function revisarCuenta(env, idToken, telefono, ahora, fetcher = fetch) {
  const uid = await uidDeToken(env, idToken, fetcher, ahora);
  if (!uid) throw new ErrorPago('Inicia sesión para escuchar este himno.', 401);
  const doc = await leer(env, fetcher, `users/${uid}`);
  let hasta = doc ? accesoHasta(doc, telefono) : 0;
  if (hasta <= ahora) {
    // El administrador los oye todos: desde el panel marca los tiempos.
    if (telefono || !(await leer(env, fetcher, `admins/${uid}`))) {
      throw new ErrorPago('Este himno no está abierto en tu cuenta.', 403);
    }
    hasta = ahora + DURA_PASE;
  }
  if (!env.AUDIO_R2_LLAVE_SECRETA) return undefined;
  return nuevoPase(env, Math.floor(Math.min(hasta, ahora + DURA_PASE)), telefono);
}

// ---- La radio -----------------------------------------------------------------
// Elige aquí y no en el teléfono: nadie puede pedir por la radio un himno
// cerrado en especial.
export const TANDA = 10;
const EVITAR_MAXIMO = 100;

export function tandaDeRadio(idioma, evitar) {
  const fuera = new Set(Array.isArray(evitar) ? evitar.slice(-EVITAR_MAXIMO) : []);
  const idiomas = idioma === 'both' ? ['qu', 'es'] : [idioma];
  const quedan = NUMEROS.filter((n) => !fuera.has(n) && idiomas.some((l) => hayAudio(n, l)));
  const azar = crypto.getRandomValues(new Uint32Array(TANDA * 2));
  const tanda = [];
  for (let i = 0; i < TANDA && quedan.length; i++) {
    const [n] = quedan.splice(azar[i * 2] % quedan.length, 1);
    const opciones = idiomas.filter((l) => hayAudio(n, l));
    tanda.push(archivoDe(n, opciones[azar[i * 2 + 1] % opciones.length]));
  }
  return tanda;
}
