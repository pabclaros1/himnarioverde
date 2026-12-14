import { CANTIDAD_MAXIMA, json, manejar, precioCentavos } from '../../_lib/comun.js';

// POST /api/pagos/precio → precio del año y si la visita viene de Bolivia.
// POST para que el guardado sin internet de la app web no lo guarde.
export const onRequest = manejar(async ({ request, env }) =>
  json({
    centavos: precioCentavos(env),
    moneda: 'USD',
    maximo: CANTIDAD_MAXIMA,
    bolivia: request.cf?.country === 'BO',
    // Con claves de prueba la página muestra un aviso de "modo de prueba".
    prueba: !String(env.STRIPE_SECRET_KEY || '').startsWith('sk_live_') || env.PAYPAL_MODO !== 'live',
  }),
);
