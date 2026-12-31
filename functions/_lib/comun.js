// Cosas que usan todas las funciones de pago.

export const PRECIO_CENTAVOS_POR_DEFECTO = 999; // US$ 9,99 por un año
export const DIAS_POR_CODIGO = 365;
export const CANTIDAD_MAXIMA = 50;
export const NOMBRE_PRODUCTO = 'Himnario Verde · 1 año de acceso';
export const VENDEDOR = 'Producciones Diosmanta Yachaykuna';

// Las mismas letras que aceptan las reglas de Firestore: HV[2-9A-HJ-NP-Z]{8}.
// Sin 0, 1, I ni O para que no se confundan al escribirlas.
const LETRAS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 letras

export function nuevoCodigo() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let s = 'HV';
  for (const b of bytes) s += LETRAS[b & 31]; // 256 / 32 = parejo
  return s;
}

export function conGuiones(codigo) {
  return `${codigo.slice(0, 2)}-${codigo.slice(2, 6)}-${codigo.slice(6, 10)}`;
}

export function precioCentavos(env) {
  const n = Number.parseInt(env.PRECIO_CENTAVOS ?? '', 10);
  return Number.isInteger(n) && n > 0 ? n : PRECIO_CENTAVOS_POR_DEFECTO;
}

export function cantidadValida(valor) {
  const n = Number(valor);
  return Number.isInteger(n) && n >= 1 && n <= CANTIDAD_MAXIMA ? n : null;
}

export function dolares(centavos) {
  return (centavos / 100).toFixed(2);
}

export function sitio(env, request) {
  const base = env.SITIO_URL || new URL(request.url).origin;
  return base.replace(/\/+$/, '');
}

export function json(datos, status = 200) {
  return new Response(JSON.stringify(datos), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export class ErrorPago extends Error {
  constructor(mensaje, status = 400) {
    super(mensaje);
    this.status = status;
  }
}

// Envuelve una función para que cualquier error salga como JSON sin detalles
// internos (los detalles quedan en el registro de Cloudflare).
export function manejar(fn) {
  return async (context) => {
    try {
      return await fn(context);
    } catch (e) {
      if (e instanceof ErrorPago) return json({ error: e.message }, e.status);
      console.error('pagos:', e && e.stack ? e.stack : e);
      return json({ error: 'Algo falló. Intenta de nuevo en un momento.' }, 500);
    }
  };
}
