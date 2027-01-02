import { ACORDES } from '../../_lib/acordes_datos.js';
import { descifrar, guardarBorrador, leerLibro, publicarBorrador, revisarAdmin } from '../../_lib/acordes.js';
import { ErrorPago, json, manejar } from '../../_lib/comun.js';

// POST /api/panel/acordes: corregir los acordes desde el panel. Solo las
// cuentas de la lista "admins".
//   { idToken, accion: 'leer' }               → { base, publicado, numero, borrador }
//   { idToken, accion: 'guardar', nombre, cambios } → { borrador }
//   { idToken, accion: 'publicar', visto }    → { publicado, numero }
export const onRequestPost = manejar(async ({ request, env, datos = ACORDES, fetcher = fetch }) => {
  const pedido = (await request.json().catch(() => null)) || {};
  const uid = await revisarAdmin(env, pedido.idToken, Math.floor(Date.now() / 1000), fetcher);
  switch (pedido.accion) {
    case 'leer': {
      const [base, publicado, borrador] = await Promise.all([
        descifrar(env, datos),
        leerLibro(env, 'publicado', fetcher),
        leerLibro(env, 'borrador', fetcher),
      ]);
      const resto = JSON.stringify({ publicado: publicado.himnos, numero: publicado.numero, borrador: borrador.himnos });
      return new Response(`{"base":${base},${resto.slice(1)}`, {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    case 'guardar':
      return json({ borrador: await guardarBorrador(env, uid, pedido.nombre, pedido.cambios, fetcher) });
    case 'publicar': {
      const { himnos, numero } = await publicarBorrador(env, pedido.visto, fetcher);
      return json({ publicado: himnos, numero });
    }
    default:
      throw new ErrorPago('Pedido no válido.');
  }
});
