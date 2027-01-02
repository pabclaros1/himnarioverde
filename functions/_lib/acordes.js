// Los acordes de los himnos, para quien tiene un código activo.
//
// El repositorio de la página es público, así que los acordes van cifrados
// (acordes_datos.js): un candado AES con una llave que solo abre la llave
// privada de la cuenta de servicio (secreto GOOGLE_SERVICE_ACCOUNT, que ya
// está en Cloudflare). Los cifra tool/acordes/cifrar.mjs.

import { ACORDES } from './acordes_datos.js';
import { DIA, segundos } from './audios.js';
import { ErrorPago } from './comun.js';
import { uidDeToken } from './cuenta.js';
import { leer } from './firestore.js';
import { cuentaDeServicio, pemABytes } from './google.js';

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function descifrar(env, datos = ACORDES) {
  const privada = await crypto.subtle.importKey(
    'pkcs8',
    pemABytes(cuentaDeServicio(env).private_key),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt'],
  );
  const cruda = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privada, bytes(datos.llave));
  const llave = await crypto.subtle.importKey('raw', cruda, 'AES-GCM', false, ['decrypt']);
  const abierto = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(datos.iv) }, llave, bytes(datos.texto));
  return new Response(new Blob([abierto]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

// Hasta cuándo dura el código (0 si no tiene). La prueba no cuenta. Las mismas
// reglas que accessFor en lib/account/access_policy.dart.
export function codigoHasta(doc, telefono) {
  const dueno = doc.fields?.deviceId?.stringValue;
  if (telefono && dueno && dueno !== telefono && doc.fields?.anyPhone?.booleanValue !== true) return 0;
  const empezo = segundos(doc, 'accessStart');
  return empezo === null ? 0 : empezo + Number(doc.fields?.accessDays?.integerValue || 0) * DIA;
}

export async function revisarCodigo(env, idToken, telefono, ahora, fetcher = fetch) {
  const uid = await uidDeToken(env, idToken, fetcher, ahora);
  if (!uid) throw new ErrorPago('Inicia sesión para ver los acordes.', 401);
  const doc = await leer(env, fetcher, `users/${uid}`);
  if (!doc || codigoHasta(doc, telefono) <= ahora) {
    throw new ErrorPago('Los acordes son para quien tiene un código activo.', 403);
  }
}
