// PayPal: abre la página de pago y cobra cuando la persona vuelve.
// El cobro se hace aquí (no en el navegador), así que si alguien cierra la
// página antes de volver, PayPal no le cobra nada.
// Secretos en Cloudflare: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET y
// PAYPAL_MODO ("live" para cobrar de verdad; cualquier otro valor = pruebas).

import { paraQuien } from './cuenta.js';
import { ErrorPago, NOMBRE_PRODUCTO, VENDEDOR, cantidadValida, dolares, precioCentavos } from './comun.js';

// Acepta "live" aunque venga con mayúsculas, comillas o espacios.
export function paypalEnVivo(env) {
  return String(env.PAYPAL_MODO || '').replace(/["'\s]/g, '').toLowerCase() === 'live';
}

export function apiPaypal(env) {
  return paypalEnVivo(env) ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

async function token(env, fetcher) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) throw new Error('Faltan las claves de PayPal');
  const r = await fetcher(`${apiPaypal(env)}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error(`PayPal token ${r.status}: ${await r.text()}`);
  return (await r.json()).access_token;
}

export function cuerpoOrden(env, cantidad, sitio, para = '', uid = '') {
  const precio = precioCentavos(env);
  return {
    intent: 'CAPTURE',
    purchase_units: [
      {
        // hv1:cantidad (códigos) o hv2:1:mi:uid (para la persona que compra).
        custom_id: para === 'mi' ? `hv2:${cantidad}:mi:${uid}` : `hv1:${cantidad}`,
        description: NOMBRE_PRODUCTO,
        amount: {
          currency_code: 'USD',
          value: dolares(precio * cantidad),
          breakdown: { item_total: { currency_code: 'USD', value: dolares(precio * cantidad) } },
        },
        items: [
          {
            name: NOMBRE_PRODUCTO,
            quantity: String(cantidad),
            unit_amount: { currency_code: 'USD', value: dolares(precio) },
            category: 'DIGITAL_GOODS',
          },
        ],
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: VENDEDOR,
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
          return_url: `${sitio}/comprar/listo/?pago=paypal`,
          cancel_url: `${sitio}/comprar/`,
        },
      },
    },
  };
}

export async function crearOrden(env, { cantidad, sitio, para = '', uid = '' }, fetcher = fetch) {
  const r = await fetcher(`${apiPaypal(env)}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await token(env, fetcher)}`,
      'content-type': 'application/json',
      prefer: 'return=minimal',
    },
    body: JSON.stringify(cuerpoOrden(env, cantidad, sitio, para, uid)),
  });
  if (!r.ok) throw new Error(`PayPal crear ${r.status}: ${await r.text()}`);
  const o = await r.json();
  const url = (o.links || []).find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href;
  if (!url) throw new Error(`PayPal ${o.id}: sin enlace para pagar`);
  return { url, id: o.id };
}

// Cobra la orden (o lee una ya cobrada) y devuelve la orden completa.
export async function cobrarOrden(env, id, fetcher = fetch) {
  if (!/^[A-Z0-9]{10,40}$/.test(id)) throw new ErrorPago('Pago no encontrado', 404);
  const t = await token(env, fetcher);
  const cab = { authorization: `Bearer ${t}`, 'content-type': 'application/json' };
  const r = await fetcher(`${apiPaypal(env)}/v2/checkout/orders/${id}/capture`, {
    method: 'POST',
    headers: { ...cab, 'paypal-request-id': `hv-cobro-${id}`, prefer: 'return=representation' },
  });
  if (r.ok) return r.json();
  const texto = await r.text();
  if (r.status === 404) throw new ErrorPago('Pago no encontrado', 404);
  if (r.status === 422 && /ORDER_ALREADY_CAPTURED/.test(texto)) {
    const g = await fetcher(`${apiPaypal(env)}/v2/checkout/orders/${id}`, { headers: cab });
    if (!g.ok) throw new Error(`PayPal leer ${g.status}: ${await g.text()}`);
    return g.json();
  }
  if (r.status === 422 && /INSTRUMENT_DECLINED|PAYER_ACTION_REQUIRED|ORDER_NOT_APPROVED/.test(texto)) {
    throw new ErrorPago('PayPal no aprobó el pago. Puedes intentar otra vez con otra tarjeta.', 402);
  }
  throw new Error(`PayPal cobrar ${r.status}: ${texto}`);
}

// Convierte una orden cobrada en los datos del pago, o null si no se completó.
export function pagoDeOrden(env, o) {
  if (o?.status !== 'COMPLETED') return null;
  const u = o.purchase_units?.[0];
  const m = /^hv(?:1:(\d+)|2:(\d+):(mi):([A-Za-z0-9]*))$/.exec(u?.custom_id || '');
  const cantidad = cantidadValida(m?.[1] ?? m?.[2]);
  if (!cantidad) return null; // no es una orden del himnario
  const cobro = u?.payments?.captures?.find((c) => c.status === 'COMPLETED');
  if (!cobro) return null;
  const centavos = Math.round(Number(cobro.amount?.value) * 100);
  const esperado = cantidad * precioCentavos(env);
  if (cobro.amount?.currency_code !== 'USD' || centavos !== esperado) {
    console.warn(`pagos: PayPal ${o.id} monto ${cobro.amount?.value} ${cobro.amount?.currency_code}, esperado ${dolares(esperado)} USD`);
  }
  return {
    proveedor: 'paypal',
    proveedorNombre: 'PayPal',
    orden: o.id,
    cantidad,
    ...paraQuien(m[3], m[4], cantidad),
    centavos,
    moneda: cobro.amount?.currency_code || 'USD',
    correo: o.payer?.email_address || o.payment_source?.paypal?.email_address || '',
  };
}
