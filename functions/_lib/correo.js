// Manda los códigos por correo, solo si hay un servicio de correo configurado
// (RESEND_API_KEY y CORREO_DESDE en Cloudflare). Si no, no hace nada: los
// códigos igual salen en la pantalla de "Listo".

import { conGuiones } from './comun.js';

export function correoConfigurado(env) {
  return Boolean(env.RESEND_API_KEY && env.CORREO_DESDE);
}

export function textoCorreo(codigos, sitio) {
  const uno = codigos.length === 1;
  const lista = codigos.map((c) => `   ${conGuiones(c)}`).join('\n');
  return [
    '¡Gracias por tu compra!',
    '',
    uno ? 'Tu código del Himnario Verde (1 año):' : `Tus ${codigos.length} códigos del Himnario Verde (1 año cada uno, uno por persona):`,
    '',
    lista,
    '',
    'Cómo activarlo:',
    '1. Abre la app Himnario Verde.',
    '2. Inicia sesión (o crea tu cuenta).',
    '3. Ve a Mi cuenta y toca Activar código.',
    '4. Escribe el código y toca Activar.',
    '',
    'Si ya tienes un año, se suma otro.',
    '',
    `¿Algún problema? Escríbenos desde ${sitio}/comprar/`,
    '',
    'Producciones Diosmanta Yachaykuna',
  ].join('\n');
}

export async function mandarCodigos(env, correo, codigos, sitio, fetcher = fetch) {
  if (!correoConfigurado(env) || !correo) return false;
  const r = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.CORREO_DESDE,
      to: [correo],
      subject: codigos.length === 1 ? 'Tu código del Himnario Verde' : 'Tus códigos del Himnario Verde',
      text: textoCorreo(codigos, sitio),
    }),
  });
  if (!r.ok) {
    console.error('pagos: correo no enviado', r.status, await r.text());
    return false;
  }
  return true;
}
