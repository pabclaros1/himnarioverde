import { ErrorPago, cantidadValida, json, manejar, sitio } from '../../_lib/comun.js';
import { crearOrden } from '../../_lib/paypal.js';

// POST /api/pagos/paypal { cantidad } → { url } de la página de pago de PayPal.
export const onRequestPost = manejar(async ({ request, env }) => {
  const datos = await request.json().catch(() => ({}));
  const cantidad = cantidadValida(datos.cantidad);
  if (!cantidad) throw new ErrorPago('Cantidad no válida');
  const { url } = await crearOrden(env, { cantidad, sitio: sitio(env, request) });
  return json({ url });
});
