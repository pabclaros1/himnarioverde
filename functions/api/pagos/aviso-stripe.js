import { json, sitio } from '../../_lib/comun.js';
import { avisoValido, pagoDeSesion } from '../../_lib/stripe.js';
import { entregar } from '../../_lib/entregar.js';

// POST /api/pagos/aviso-stripe: Stripe avisa aquí cuando alguien pagó.
// Sirve para que los códigos (y el correo) salgan aunque la persona cierre
// la página antes de llegar a "Listo".
const EVENTOS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);

export async function onRequestPost({ request, env, waitUntil }) {
  const cuerpo = await request.text();
  const ok = await avisoValido(env.STRIPE_WEBHOOK_SECRET, request.headers.get('stripe-signature'), cuerpo);
  if (!ok) return json({ error: 'firma' }, 400);
  let evento;
  try {
    evento = JSON.parse(cuerpo);
  } catch {
    return json({ error: 'json' }, 400);
  }
  if (!EVENTOS.has(evento.type)) return json({ recibido: true });
  try {
    const pago = pagoDeSesion(env, evento.data?.object);
    if (pago) await entregar(env, pago, sitio(env, request), waitUntil);
    return json({ recibido: true });
  } catch (e) {
    console.error('pagos: aviso Stripe', e && e.stack ? e.stack : e);
    return json({ error: 'reintentar' }, 500); // Stripe vuelve a intentar solo
  }
}
