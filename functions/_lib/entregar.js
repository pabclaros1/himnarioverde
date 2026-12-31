import { entregarCodigos, marcarCorreoEnviado } from './firestore.js';
import { mandarCodigos } from './correo.js';

// Crea los códigos del pago (una sola vez) y, si son nuevos, los manda por correo.
export async function entregar(env, pago, sitio, waitUntil = (p) => p, fetcher = fetch) {
  const r = await entregarCodigos(env, pago, fetcher);
  // Con el año ya activado en su cuenta no hay código que mandar.
  if (r.nuevo && pago.correo && !r.activadoPor) {
    waitUntil(
      (async () => {
        if (await mandarCodigos(env, pago.correo, r.codigos, sitio, fetcher)) {
          await marcarCorreoEnviado(env, pago.proveedor, pago.orden, fetcher);
        }
      })().catch((e) => console.error('pagos: correo', e)),
    );
  }
  return r;
}
