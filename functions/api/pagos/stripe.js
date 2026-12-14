import { ErrorPago, cantidadValida, json, manejar, sitio } from '../../_lib/comun.js';
import { crearSesion } from '../../_lib/stripe.js';

// POST /api/pagos/stripe { cantidad } → { url } de la página de pago de Stripe.
export const onRequestPost = manejar(async ({ request, env }) => {
  const datos = await request.json().catch(() => ({}));
  const cantidad = cantidadValida(datos.cantidad);
  if (!cantidad) throw new ErrorPago('Cantidad no válida');
  const { url } = await crearSesion(env, { cantidad, sitio: sitio(env, request) });
  return json({ url });
});
