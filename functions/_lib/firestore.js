// Guarda cada pago y sus códigos en Firestore, una sola vez por pago.
//   pagos/{proveedor_orden}: quién pagó, cuánto y qué códigos recibió.
//   codes/{HV........}: { days: 365, note: 'Web Stripe …', createdAt }
// Los códigos se ven en el panel de administración como cualquier otro.

import { cuentaDeServicio, tokenGoogle } from './google.js';
import { DIAS_POR_CODIGO, nuevoCodigo } from './comun.js';

const ID_VALIDO = /^[A-Za-z0-9_-]{5,200}$/;

export function idPago(proveedor, orden) {
  const id = `${proveedor}_${orden}`;
  if (!ID_VALIDO.test(id)) throw new Error('Identificador de pago no válido');
  return id;
}

function raiz(env) {
  const p = cuentaDeServicio(env).project_id;
  return `projects/${p}/databases/(default)/documents`;
}

const API = 'https://firestore.googleapis.com/v1';

async function pedir(env, fetcher, ruta, opciones = {}) {
  const token = await tokenGoogle(env, fetcher);
  return fetcher(`${API}/${ruta}`, {
    ...opciones,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...(opciones.headers || {}),
    },
  });
}

function leerCodigos(doc) {
  const vals = doc?.fields?.codigos?.arrayValue?.values || [];
  return vals.map((v) => v.stringValue).filter(Boolean);
}

export async function buscarPago(env, id, fetcher = fetch) {
  const r = await pedir(env, fetcher, `${raiz(env)}/pagos/${id}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore lectura ${r.status}: ${await r.text()}`);
  const doc = await r.json();
  return {
    codigos: leerCodigos(doc),
    correo: doc.fields?.correo?.stringValue || '',
    correoEnviado: doc.fields?.correoEnviado?.booleanValue === true,
  };
}

export function armarEscritura(env, id, pago, codigos) {
  const base = raiz(env);
  const nota = `Web ${pago.proveedorNombre} ${pago.orden}`.slice(0, 100);
  const writes = [
    {
      update: {
        name: `${base}/pagos/${id}`,
        fields: {
          proveedor: { stringValue: pago.proveedor },
          orden: { stringValue: pago.orden },
          cantidad: { integerValue: String(pago.cantidad) },
          centavos: { integerValue: String(pago.centavos) },
          moneda: { stringValue: pago.moneda },
          correo: { stringValue: pago.correo || '' },
          correoEnviado: { booleanValue: false },
          codigos: { arrayValue: { values: codigos.map((c) => ({ stringValue: c })) } },
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ];
  for (const c of codigos) {
    writes.push({
      update: {
        name: `${base}/codes/${c}`,
        fields: {
          days: { integerValue: String(DIAS_POR_CODIGO) },
          note: { stringValue: nota },
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    });
  }
  return { writes };
}

function esConflicto(status, texto) {
  return status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION/.test(texto);
}

// Devuelve { codigos, nuevo }. Si el pago ya tenía códigos, devuelve esos.
// Todo se escribe junto: o se crean el pago y todos sus códigos, o nada.
export async function entregarCodigos(env, pago, fetcher = fetch) {
  const id = idPago(pago.proveedor, pago.orden);
  const previo = await buscarPago(env, id, fetcher);
  if (previo) return { codigos: previo.codigos, nuevo: false, previo };

  for (let intento = 0; intento < 3; intento++) {
    const codigos = new Set();
    while (codigos.size < pago.cantidad) codigos.add(nuevoCodigo());
    const lista = [...codigos];
    const r = await pedir(env, fetcher, `${raiz(env)}:commit`, {
      method: 'POST',
      body: JSON.stringify(armarEscritura(env, id, pago, lista)),
    });
    if (r.ok) return { codigos: lista, nuevo: true };
    const texto = await r.text();
    if (!esConflicto(r.status, texto)) {
      throw new Error(`Firestore escritura ${r.status}: ${texto}`);
    }
    // Otro aviso del mismo pago llegó primero, o (muy raro) un código ya existía.
    const ya = await buscarPago(env, id, fetcher);
    if (ya) return { codigos: ya.codigos, nuevo: false, previo: ya };
  }
  throw new Error('No se pudieron crear los códigos después de 3 intentos');
}

export async function marcarCorreoEnviado(env, proveedor, orden, fetcher = fetch) {
  const id = idPago(proveedor, orden);
  const r = await pedir(
    env,
    fetcher,
    `${raiz(env)}/pagos/${id}?updateMask.fieldPaths=correoEnviado`,
    { method: 'PATCH', body: JSON.stringify({ fields: { correoEnviado: { booleanValue: true } } }) },
  );
  if (!r.ok) console.error('pagos: no se marcó el correo', r.status, await r.text());
}

export async function leer(env, fetcher, ruta) {
  const r = await pedir(env, fetcher, `${raiz(env)}/${ruta}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore lectura ${r.status}: ${await r.text()}`);
  return r.json();
}
