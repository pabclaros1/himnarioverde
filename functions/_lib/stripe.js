// Stripe: abre la página de pago y revisa que un pago esté hecho.
// Secretos en Cloudflare: STRIPE_SECRET_KEY (sk_test_… o sk_live_…) y
// STRIPE_WEBHOOK_SECRET (whsec_…).

import { paraQuien } from './cuenta.js';
import { ErrorPago, NOMBRE_PRODUCTO, cantidadValida, precioCentavos } from './comun.js';

const API = 'https://api.stripe.com/v1';

function llave(env) {
  if (!env.STRIPE_SECRET_KEY) throw new Error('Falta STRIPE_SECRET_KEY');
  return env.STRIPE_SECRET_KEY;
}

export async function crearSesion(env, { cantidad, sitio, para = '', uid = '' }, fetcher = fetch) {
  const precio = precioCentavos(env);
  const p = new URLSearchParams({
    mode: 'payment',
    locale: 'es',
    'line_items[0][quantity]': String(cantidad),
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(precio),
    'line_items[0][price_data][product_data][name]': NOMBRE_PRODUCTO,
    'line_items[0][price_data][product_data][description]':
      uid
        ? 'Se activa solo en tu cuenta al terminar el pago.'
        : 'Un código por persona. Se activa en la app: Mi cuenta → Activar código.',
    'metadata[cantidad]': String(cantidad),
    'metadata[producto]': 'himnario-verde-1-anio',
    'payment_intent_data[metadata][cantidad]': String(cantidad),
    success_url: `${sitio}/comprar/listo/?pago=stripe&id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${sitio}/comprar/`,
  });
  if (para === 'mi') p.set('metadata[para]', 'mi');
  // El aviso de Stripe trae esta cuenta: el año se activa aunque la persona
  // cierre la página justo después de pagar.
  if (uid) p.set('metadata[uid]', uid);
  const r = await fetcher(`${API}/checkout/sessions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${llave(env)}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: p,
  });
  if (!r.ok) throw new Error(`Stripe crear ${r.status}: ${await r.text()}`);
  const s = await r.json();
  return { url: s.url, id: s.id };
}

export async function leerSesion(env, id, fetcher = fetch) {
  if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(id)) throw new ErrorPago('Pago no encontrado', 404);
  const r = await fetcher(`${API}/checkout/sessions/${id}`, {
    headers: { authorization: `Bearer ${llave(env)}` },
  });
  if (r.status === 404) throw new ErrorPago('Pago no encontrado', 404);
  if (!r.ok) throw new Error(`Stripe leer ${r.status}: ${await r.text()}`);
  return r.json();
}

// Convierte una sesión de Stripe en los datos del pago, o null si aún no está pagada.
export function pagoDeSesion(env, s) {
  if (s?.object !== 'checkout.session' || s.payment_status !== 'paid') return null;
  if (s.metadata?.producto !== 'himnario-verde-1-anio') return null;
  const cantidad = cantidadValida(s.metadata?.cantidad);
  if (!cantidad) throw new Error(`Stripe ${s.id}: cantidad no válida`);
  const centavos = cantidad * precioCentavos(env);
  if ((s.currency || '').toLowerCase() !== 'usd' || s.amount_total !== centavos) {
    // Puede pasar si se cambió el precio entre abrir y pagar. Se avisa en el
    // registro y se entregan igual los códigos pagados (la cantidad es la de la sesión).
    console.warn(`pagos: Stripe ${s.id} monto ${s.amount_total} ${s.currency}, esperado ${centavos} usd`);
  }
  return {
    proveedor: 'stripe',
    proveedorNombre: 'Stripe',
    orden: s.id,
    cantidad,
    ...paraQuien(s.metadata?.para, s.metadata?.uid, cantidad),
    centavos: s.amount_total ?? centavos,
    moneda: (s.currency || 'usd').toUpperCase(),
    correo: s.customer_details?.email || s.customer_email || '',
  };
}

function hexDe(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function igualesSeguro(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

// Revisa la firma del aviso de Stripe (cabecera Stripe-Signature).
export async function avisoValido(secreto, cabecera, cuerpo, ahora = Math.floor(Date.now() / 1000), tolerancia = 300) {
  if (!secreto || !cabecera) return false;
  const partes = cabecera.split(',').map((p) => p.trim().split('='));
  const t = partes.find(([k]) => k === 't')?.[1];
  const firmas = partes.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || firmas.length === 0) return false;
  if (Math.abs(ahora - Number(t)) > tolerancia) return false;
  const llaveHmac = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secreto),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const esperada = hexDe(
    await crypto.subtle.sign('HMAC', llaveHmac, new TextEncoder().encode(`${t}.${cuerpo}`)),
  );
  return firmas.some((f) => igualesSeguro(f, esperada));
}
