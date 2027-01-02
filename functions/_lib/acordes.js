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
import { guardar, leer, raiz } from './firestore.js';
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

// ---- Lo que Pablo corrige en el panel ----
// Dos documentos que solo toca el servidor. Las reglas de Firestore no los
// nombran, así que nadie los lee desde un teléfono ni desde el panel:
//   acordes/borrador   { texto }           guardado, falta publicar
//   acordes/publicado  { texto, numero }   lo que reciben los teléfonos
// El texto es { 'qu/13': { c, l, r } }: c, igual que en content/acordes.json;
// l, la letra sobre la que se pusieron; r, los que faltan revisar.

const LIBRO = 'acordes/';
// Un documento de Firestore llega a 1 MiB.
const MAXIMO = 900_000;

export async function leerLibro(env, cual, fetcher = fetch) {
  const doc = await leer(env, fetcher, LIBRO + cual);
  return {
    himnos: JSON.parse(doc?.fields?.texto?.stringValue || '{}'),
    numero: Number(doc?.fields?.numero?.integerValue || 0),
    updateTime: doc?.updateTime || '',
  };
}

function escribir(env, cual, antes, himnos, numero) {
  const texto = JSON.stringify(himnos);
  if (new TextEncoder().encode(texto).length > MAXIMO) throw new ErrorPago('Hay demasiados acordes corregidos.', 413);
  const fields = { texto: { stringValue: texto } };
  if (numero !== undefined) fields.numero = { integerValue: String(numero) };
  return {
    update: { name: `${raiz(env)}/${LIBRO}${cual}`, fields },
    currentDocument: antes.updateTime ? { updateTime: antes.updateTime } : { exists: false },
  };
}

// Los acordes con las correcciones encima. Se agregan al final sin abrir el
// archivo entero (en JSON vale el último de dos iguales): así el servidor casi
// no trabaja de más.
export function conCorrecciones(base, publicado) {
  const nuevos = Object.entries(publicado.himnos).map(([id, e]) => `${JSON.stringify(id)}:${JSON.stringify(e.c)}`);
  const m = /^\{"v":\s*"([^"]*)"/.exec(base);
  const fin = /\}\s*\}\s*$/.exec(base);
  if (!m || !fin) throw new Error('El archivo de acordes cambió de forma');
  const cabeza = `{"v":${JSON.stringify(versionDe(m[1], publicado.numero))}`;
  return `${cabeza}${base.slice(m[0].length, fin.index)}${nuevos.length ? `,${nuevos.join(',')}` : ''}}}`;
}

export const versionDe = (base, numero) => (numero ? `${base}.${numero}` : base);

// Solo las cuentas de la lista "admins", igual que en las reglas.
export async function revisarAdmin(env, idToken, ahora, fetcher = fetch) {
  const uid = await uidDeToken(env, idToken, fetcher, ahora);
  if (!uid) throw new ErrorPago('Inicia sesión otra vez.', 401);
  if (!(await leer(env, fetcher, `admins/${uid}`))) throw new ErrorPago('Esta cuenta no es de administrador.', 403);
  return uid;
}

const ACORDE = /^[A-G][#b]?(m|7|m7|sus4|dim)?$/;
const entero = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const texto = (t, max) => typeof t === 'string' && t.length <= max;
const lista = (l, max, bien) => Array.isArray(l) && l.length <= max && l.every(bien);

function himnoValido(e) {
  if (!e || !Array.isArray(e.c) || e.c.length !== 3) return false;
  const [tono, capo, secciones] = e.c;
  const linea = (l) =>
    lista(l, 80, () => true) &&
    l.length >= 2 &&
    l.length % 2 === 0 &&
    /^[0-9a-f]{8}$/.test(l[0]) &&
    entero(l[1], 400) &&
    l.slice(2).every((x, i) => (i % 2 ? typeof x === 'string' && ACORDE.test(x) : entero(x, 400)));
  return (
    typeof tono === 'string' &&
    /^[A-G][#b]?m?$/.test(tono) &&
    entero(capo, 11) &&
    lista(secciones, 40, (s) => lista(s, 60, linea)) &&
    lista(e.l, 40, (s) => lista(s, 60, (t) => texto(t, 400))) &&
    lista(e.r, 500, (r) => lista(r, 3, (n) => entero(n, 400)) && r.length === 3) &&
    Object.keys(e).every((k) => 'clr'.includes(k))
  );
}

const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const valor = (v) => ({ stringValue: v });

// El mismo registro de la letra y los tiempos (contentLog).
function anotar(env, uid, nombre, id, version, registro) {
  const [idioma, numero] = id.split('/');
  const r = registro || {};
  const cambios = Array.isArray(r.cambios) ? r.cambios.slice(0, 60) : [];
  const corto = (t) => String(t ?? '').slice(0, 600);
  return {
    update: {
      name: `${raiz(env)}/contentLog/${crypto.randomUUID()}`,
      fields: {
        kind: valor('acordes'),
        keys: { arrayValue: { values: [valor(`acordes/${id}`)] } },
        version: { integerValue: String(version) },
        number: { integerValue: numero },
        lang: valor(idioma),
        text: valor(corto(r.texto)),
        changes: {
          arrayValue: {
            values: cambios.map((c) => ({ mapValue: { fields: { n: valor(corto(c?.n)), a: valor(corto(c?.a)), b: valor(corto(c?.b)) } } })),
          },
        },
        uid: valor(uid),
        name: valor(String(nombre || '').trim().slice(0, 100) || 'Administrador'),
      },
    },
    currentDocument: { exists: false },
    updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
  };
}

const OTRO_APARATO = 'Hay cambios guardados desde otro aparato. Vuelve a abrir el himno.';

// cambios: { 'qu/13': { antes, ahora, registro } }. «antes» es lo que había en
// el borrador cuando se abrió; «ahora» en nulo lo quita del borrador.
export async function guardarBorrador(env, uid, nombre, cambios, fetcher = fetch) {
  const ids = Object.keys(cambios && typeof cambios === 'object' ? cambios : {});
  if (!ids.length || ids.length > 1000) throw new ErrorPago('No hay nada que guardar.');
  for (const id of ids) {
    const c = cambios[id];
    if (!/^(qu|es)\/[1-9]\d{0,3}$/.test(id) || !c || (c.ahora !== null && !himnoValido(c.ahora))) {
      throw new ErrorPago('Esos acordes no se pueden guardar.');
    }
  }
  for (let intento = 0; intento < 4; intento++) {
    const [borrador, publicado] = await Promise.all([leerLibro(env, 'borrador', fetcher), leerLibro(env, 'publicado', fetcher)]);
    const himnos = { ...borrador.himnos };
    for (const id of ids) {
      if (!igual(himnos[id], cambios[id].antes)) throw new ErrorPago(OTRO_APARATO, 409);
      if (cambios[id].ahora === null) delete himnos[id];
      else himnos[id] = cambios[id].ahora;
    }
    const writes = [
      escribir(env, 'borrador', borrador, himnos),
      ...ids.map((id) => anotar(env, uid, nombre, id, publicado.numero + 1, cambios[id].registro)),
    ];
    if (await guardar(env, fetcher, { writes })) return himnos;
  }
  throw new Error('No se pudo guardar el borrador de acordes');
}

// Pasa a los teléfonos lo guardado. [visto] es el borrador que Pablo miró.
export async function publicarBorrador(env, visto, fetcher = fetch) {
  const [borrador, publicado] = await Promise.all([leerLibro(env, 'borrador', fetcher), leerLibro(env, 'publicado', fetcher)]);
  const ids = Object.keys(borrador.himnos);
  const mismos = visto && typeof visto === 'object' && Object.keys(visto).length === ids.length && ids.every((id) => igual(visto[id], borrador.himnos[id]));
  if (!mismos) throw new ErrorPago(OTRO_APARATO, 409);
  if (!ids.length) return publicado;
  const himnos = { ...publicado.himnos, ...borrador.himnos };
  const numero = publicado.numero + 1;
  const writes = [escribir(env, 'publicado', publicado, himnos, numero), escribir(env, 'borrador', borrador, {})];
  if (!(await guardar(env, fetcher, { writes }))) throw new ErrorPago(OTRO_APARATO, 409);
  return { himnos, numero };
}
