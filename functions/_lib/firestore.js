// Guarda cada pago y sus códigos en Firestore, una sola vez por pago.
//   pagos/{proveedor_orden}: quién pagó, cuánto y qué códigos recibió.
//   codes/{HV........}: { days: 365, note: 'Web Stripe …', createdAt }
// Los códigos se ven en el panel de administración como cualquier otro.
//
// Si la persona compró para ella con su cuenta abierta, el año se activa solo:
// el código nace ya usado por su cuenta y el año se suma en users/{uid}, todo
// en una sola escritura. Un pago da un año: nunca queda un código libre además.

import { cuentaDeServicio, tokenGoogle } from './google.js';
import { DIAS_POR_CODIGO, nuevoCodigo } from './comun.js';

const ID_VALIDO = /^[A-Za-z0-9_-]{5,200}$/;

export function idPago(proveedor, orden) {
  const id = `${proveedor}_${orden}`;
  if (!ID_VALIDO.test(id)) throw new Error('Identificador de pago no válido');
  return id;
}

export function raiz(env) {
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

export async function leer(env, fetcher, ruta) {
  const r = await pedir(env, fetcher, `${raiz(env)}/${ruta}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore lectura ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function buscarPago(env, id, fetcher = fetch) {
  const doc = await leer(env, fetcher, `pagos/${id}`);
  if (!doc) return null;
  return {
    codigos: leerCodigos(doc),
    correo: doc.fields?.correo?.stringValue || '',
    correoEnviado: doc.fields?.correoEnviado?.booleanValue === true,
    paraMi: doc.fields?.para?.stringValue === 'mi',
    activadoPor: doc.fields?.activadoPor?.stringValue || '',
    hasta: doc.fields?.hasta?.timestampValue || '',
    updateTime: doc.updateTime,
  };
}

const DIA = 24 * 60 * 60 * 1000;

// Suma los días a la cuenta igual que las reglas de Firestore cuando alguien
// escribe un código: si el año sigue activo se suma; si no, empieza hoy.
export function escrituraCuenta(env, usuario, codigo, dias, ahora) {
  const inicio = Date.parse(usuario.fields?.accessStart?.timestampValue || '');
  const antes = Number(usuario.fields?.accessDays?.integerValue || 0);
  const activo = Number.isFinite(inicio) && inicio + antes * DIA > ahora;
  const total = activo ? antes + dias : dias;
  const write = {
    update: {
      name: usuario.name,
      fields: { accessDays: { integerValue: String(total) }, lastCode: { stringValue: codigo } },
    },
    updateMask: { fieldPaths: ['accessDays', 'lastCode'] },
    // Si la cuenta cambió entre leer y escribir, se vuelve a intentar.
    currentDocument: { updateTime: usuario.updateTime },
  };
  if (!activo) write.updateTransforms = [{ fieldPath: 'accessStart', setToServerValue: 'REQUEST_TIME' }];
  return { write, hasta: new Date((activo ? inicio : ahora) + total * DIA).toISOString() };
}

// [cuenta] (opcional): { uid, write, hasta } para activar el año al crear.
export function armarEscritura(env, id, pago, codigos, cuenta = null) {
  const base = raiz(env);
  const nota = `Web ${pago.proveedorNombre} ${pago.orden}`.slice(0, 100);
  const fields = {
    proveedor: { stringValue: pago.proveedor },
    orden: { stringValue: pago.orden },
    cantidad: { integerValue: String(pago.cantidad) },
    centavos: { integerValue: String(pago.centavos) },
    moneda: { stringValue: pago.moneda },
    correo: { stringValue: pago.correo || '' },
    correoEnviado: { booleanValue: false },
    codigos: { arrayValue: { values: codigos.map((c) => ({ stringValue: c })) } },
  };
  if (pago.paraMi) fields.para = { stringValue: 'mi' };
  if (cuenta) {
    fields.activadoPor = { stringValue: cuenta.uid };
    fields.hasta = { timestampValue: cuenta.hasta };
  }
  const writes = [
    {
      update: { name: `${base}/pagos/${id}`, fields },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    },
  ];
  for (const c of codigos) {
    const write = {
      update: {
        name: `${base}/codes/${c}`,
        fields: {
          days: { integerValue: String(DIAS_POR_CODIGO) },
          note: { stringValue: nota },
        },
      },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
    };
    if (cuenta) {
      write.update.fields.usedBy = { stringValue: cuenta.uid };
      write.updateTransforms.push({ fieldPath: 'usedAt', setToServerValue: 'REQUEST_TIME' });
    }
    writes.push(write);
  }
  if (cuenta) writes.push(cuenta.write);
  return { writes };
}

function esConflicto(status, texto) {
  return status === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION|ABORTED/.test(texto);
}

// Varias escrituras juntas: o todas, o ninguna. Falso si algo cambió antes.
export async function guardar(env, fetcher, cuerpo) {
  const r = await pedir(env, fetcher, `${raiz(env)}:commit`, { method: 'POST', body: JSON.stringify(cuerpo) });
  if (r.ok) return true;
  const texto = await r.text();
  if (esConflicto(r.status, texto)) return false;
  throw new Error(`Firestore escritura ${r.status}: ${texto}`);
}

const INTENTOS = 5;

// Devuelve { codigos, nuevo, activadoPor, hasta }. Si el pago ya tenía
// códigos, devuelve esos. Todo se escribe junto: o todo, o nada.
export async function entregarCodigos(env, pago, fetcher = fetch) {
  const id = idPago(pago.proveedor, pago.orden);
  const previo = await buscarPago(env, id, fetcher);
  if (previo) return { ...previo, nuevo: false };

  for (let intento = 0; intento < INTENTOS; intento++) {
    const codigos = new Set();
    while (codigos.size < pago.cantidad) codigos.add(nuevoCodigo());
    const lista = [...codigos];
    let cuenta = null;
    if (pago.uid && pago.cantidad === 1) {
      const usuario = await leer(env, fetcher, `users/${pago.uid}`);
      // Sin cuenta (la borró entre pagar y volver): recibe el código normal.
      if (usuario) {
        cuenta = { uid: pago.uid, ...escrituraCuenta(env, usuario, lista[0], DIAS_POR_CODIGO, Date.now()) };
      }
    }
    if (await guardar(env, fetcher, armarEscritura(env, id, pago, lista, cuenta))) {
      return {
        codigos: lista,
        nuevo: true,
        paraMi: Boolean(pago.paraMi),
        activadoPor: cuenta?.uid || '',
        hasta: cuenta?.hasta || '',
      };
    }
    // Otro aviso del mismo pago llegó primero, la cuenta cambió, o (muy raro)
    // un código ya existía.
    const ya = await buscarPago(env, id, fetcher);
    if (ya) return { ...ya, nuevo: false };
  }
  throw new Error(`No se pudieron crear los códigos después de ${INTENTOS} intentos`);
}

// Pagó sin iniciar sesión y después entró: usa su código en su cuenta.
// Devuelve { estado: 'activado' | 'usado' | 'sin-cuenta', activadoPor, hasta }.
export async function activarPago(env, id, uid, fetcher = fetch) {
  for (let intento = 0; intento < INTENTOS; intento++) {
    const pago = await buscarPago(env, id, fetcher);
    if (!pago || !pago.paraMi || pago.codigos.length !== 1) return { estado: 'usado' };
    if (pago.activadoPor) {
      return { estado: 'activado', activadoPor: pago.activadoPor, hasta: pago.hasta };
    }
    const codigo = pago.codigos[0];
    const doc = await leer(env, fetcher, `codes/${codigo}`);
    if (!doc || doc.fields?.voidedAt?.timestampValue || doc.fields?.usedBy?.stringValue) {
      return { estado: 'usado' };
    }
    const usuario = await leer(env, fetcher, `users/${uid}`);
    if (!usuario) return { estado: 'sin-cuenta' };
    const dias = Number(doc.fields?.days?.integerValue || DIAS_POR_CODIGO);
    const { write, hasta } = escrituraCuenta(env, usuario, codigo, dias, Date.now());
    const ok = await guardar(env, fetcher, {
      writes: [
        {
          update: {
            name: `${raiz(env)}/pagos/${id}`,
            fields: { activadoPor: { stringValue: uid }, hasta: { timestampValue: hasta } },
          },
          updateMask: { fieldPaths: ['activadoPor', 'hasta'] },
          currentDocument: { updateTime: pago.updateTime },
        },
        {
          update: { name: `${raiz(env)}/codes/${codigo}`, fields: { usedBy: { stringValue: uid } } },
          updateMask: { fieldPaths: ['usedBy'] },
          currentDocument: { updateTime: doc.updateTime },
          updateTransforms: [{ fieldPath: 'usedAt', setToServerValue: 'REQUEST_TIME' }],
        },
        write,
      ],
    });
    if (ok) return { estado: 'activado', activadoPor: uid, hasta };
  }
  throw new Error(`No se pudo activar el año después de ${INTENTOS} intentos`);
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
