import { pedidoDeCompra } from '../../_lib/cuenta.js';
import { ErrorPago, cantidadValida, json, manejar, sitio } from '../../_lib/comun.js';
import { crearSesion } from '../../_lib/stripe.js';

// POST /api/pagos/stripe { cantidad, para, idToken } → { url } de la página de pago de Stripe.
export const onRequestPost = manejar(async ({ request, env }) => {
  const datos = await request.json().catch(() => ({}));
  const cantidad = cantidadValida(datos.cantidad);
  if (!cantidad) throw new ErrorPago('Cantidad no válida');
  const quien = await pedidoDeCompra(env, datos, cantidad);
  const { url } = await crearSesion(env, { cantidad, sitio: sitio(env, request), ...quien });
  return json({ url });
});
