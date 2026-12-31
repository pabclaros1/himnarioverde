import { ErrorPago, json, manejar } from '../../_lib/comun.js';
import {
  DURA,
  HIMNOS_LIBRES,
  archivoDe,
  cerrado,
  enlaces,
  hayAudio,
  numeroDe,
  paseValido,
  revisarCuenta,
  tandaDeRadio,
} from '../../_lib/audios.js';

// POST /api/audio/enlace
//   { archivo: 'qu/123.m4a', idToken?, telefono?, pase? }
//     → { dura, enlaces: { archivo: dirección }, pase? }
//     Trae también el otro idioma del himno. Del 41 en adelante hace falta una
//     cuenta con acceso; el pase evita leerla otra vez en cada himno.
//   { radio: 'both'|'qu'|'es', evitar: [números que ya sonaron] }
//     → { dura, orden: [archivos], enlaces }
//     Para cualquiera, sin cuenta: 10 himnos al azar.
export const onRequestPost = manejar(async ({ request, env }) => {
  const pedido = (await request.json().catch(() => null)) || {};
  const ahora = Math.floor(Date.now() / 1000);

  if (pedido.radio !== undefined) {
    if (!['both', 'qu', 'es'].includes(pedido.radio)) throw new ErrorPago('Idioma no válido');
    const orden = tandaDeRadio(pedido.radio, pedido.evitar);
    return json({ dura: DURA, orden, enlaces: await enlaces(env, orden, ahora) });
  }

  const numero = numeroDe(pedido.archivo);
  if (!numero) throw new ErrorPago('Audio no encontrado', 404);
  const archivos = new Set([pedido.archivo]);
  for (const l of ['qu', 'es']) {
    if (!pedido.archivo.startsWith(l) && hayAudio(numero, l)) archivos.add(archivoDe(numero, l));
  }

  let pase;
  if (numero > HIMNOS_LIBRES && cerrado(env)) {
    const telefono = typeof pedido.telefono === 'string' ? pedido.telefono.slice(0, 200) : '';
    if (!(await paseValido(env, pedido.pase, telefono, ahora))) {
      pase = await revisarCuenta(env, pedido.idToken, telefono, ahora);
    }
  }
  return json({ dura: DURA, enlaces: await enlaces(env, [...archivos], ahora), ...(pase && { pase }) });
});
