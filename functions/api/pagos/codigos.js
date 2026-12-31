import { ErrorPago, conGuiones, json, manejar, sitio } from '../../_lib/comun.js';
import { correoConfigurado } from '../../_lib/correo.js';
import { uidDeToken } from '../../_lib/cuenta.js';
import { activarPago, buscarPago, idPago } from '../../_lib/firestore.js';
import { leerSesion, pagoDeSesion } from '../../_lib/stripe.js';
import { cobrarOrden, pagoDeOrden } from '../../_lib/paypal.js';
import { entregar } from '../../_lib/entregar.js';

// POST /api/pagos/codigos { pago: 'stripe'|'paypal', id, idToken?, activar? }
// → los códigos de ese pago, o { activado, mia, hasta } si el año ya quedó en
// una cuenta. Con activar: true (la persona pagó y después inició sesión) usa el
// código de ese pago en su cuenta.
// La página "Listo" llama aquí. Con PayPal, aquí es donde se cobra.
// Es POST (no GET) para que el guardado sin internet de la app web nunca lo guarde.
export const onRequestPost = manejar(async ({ request, env, waitUntil }) => {
  const pedido = await request.json().catch(() => ({}));
  const pago = pedido.pago;
  const id = typeof pedido.id === 'string' ? pedido.id : '';
  if (pago !== 'stripe' && pago !== 'paypal') throw new ErrorPago('Pago no encontrado', 404);
  let clave;
  try {
    clave = idPago(pago, id);
  } catch {
    throw new ErrorPago('Pago no encontrado', 404);
  }

  const uid = pedido.idToken ? await uidDeToken(env, pedido.idToken) : null;

  const responder = async (r) => {
    let fin = r;
    if (pedido.activar === true && uid && r.paraMi && !r.activadoPor) {
      const a = await activarPago(env, clave, uid);
      if (a.estado === 'activado') fin = { ...r, ...a };
    }
    if (fin.activadoPor) {
      // El código ya está usado: no se muestra, para que nadie lo intente.
      return json({ listo: true, activado: true, mia: fin.activadoPor === uid, hasta: fin.hasta });
    }
    return json({
      listo: true,
      codigos: fin.codigos.map(conGuiones),
      paraMi: Boolean(fin.paraMi),
      correo: correoConfigurado(env),
    });
  };

  const previo = await buscarPago(env, clave);
  if (previo) return responder(previo);

  let datos;
  if (pago === 'stripe') {
    const s = await leerSesion(env, id);
    datos = pagoDeSesion(env, s);
    if (!datos) {
      if (s.status === 'complete' && s.payment_status === 'unpaid') {
        return json({ listo: false, mensaje: 'Tu pago está en proceso. Esta página se actualiza sola.' }, 202);
      }
      throw new ErrorPago('Este pago no se completó.', 402);
    }
  } else {
    datos = pagoDeOrden(env, await cobrarOrden(env, id));
    if (!datos) throw new ErrorPago('Este pago no se completó.', 402);
  }
  return responder(await entregar(env, datos, sitio(env, request), waitUntil));
});
