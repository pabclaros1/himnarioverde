import { json, manejar } from '../_lib/comun.js';
import { ACORDES } from '../_lib/acordes_datos.js';
import { conCorrecciones, descifrar, leerLibro, revisarCodigo, versionDe } from '../_lib/acordes.js';

// POST /api/acordes
//   { idToken, telefono?, version? }
//     → { v, h: { 'qu/13': [...] } }, o { igual: true } si ya tiene esa versión.
//     Solo con un código activo. Trae encima lo que se publicó en el panel.
export const onRequestPost = manejar(async ({ request, env }) => {
  const pedido = (await request.json().catch(() => null)) || {};
  const telefono = typeof pedido.telefono === 'string' ? pedido.telefono.slice(0, 200) : '';
  await revisarCodigo(env, pedido.idToken, telefono, Math.floor(Date.now() / 1000));
  const publicado = await leerLibro(env, 'publicado');
  if (pedido.version === versionDe(ACORDES.version, publicado.numero)) return json({ igual: true });
  return new Response(conCorrecciones(await descifrar(env), publicado), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
});

// GET /api/acordes → { listo, himnos }: solo dice si la llave del sitio abre el
// archivo. No da ningún acorde ni explica el error. Lo recuerda, para no
// descifrar en cada visita.
let estado;
export const olvidarEstado = () => (estado = undefined);
export const onRequestGet = manejar(async ({ env }) => {
  if (!estado?.listo) {
    try {
      const d = JSON.parse(await descifrar(env));
      estado = { listo: d.v === ACORDES.version, himnos: Object.keys(d.h).length };
    } catch {
      estado = { listo: false, himnos: 0 };
    }
  }
  return json(estado, estado.listo ? 200 : 503);
});
