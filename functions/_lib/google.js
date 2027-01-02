// Pide a Google un permiso de una hora para escribir en Firestore, usando la
// llave de la cuenta de servicio (secreto GOOGLE_SERVICE_ACCOUNT en Cloudflare).
// Así no hace falta el plan Blaze de Firebase.

let guardado = null; // { token, vence, correo }

function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function texto64(obj) {
  return base64url(new TextEncoder().encode(JSON.stringify(obj)));
}

export function pemABytes(pem) {
  const limpio = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\\n/g, '')
    .replace(/\s+/g, '');
  const bin = atob(limpio);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function cuentaDeServicio(env) {
  if (!env.GOOGLE_SERVICE_ACCOUNT) throw new Error('Falta GOOGLE_SERVICE_ACCOUNT');
  const c = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT);
  if (!c.client_email || !c.private_key || !c.project_id) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT incompleta');
  }
  return c;
}

export async function firmarJwt(cuenta, ahora = Math.floor(Date.now() / 1000)) {
  const cabecera = { alg: 'RS256', typ: 'JWT' };
  const datos = {
    iss: cuenta.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: ahora,
    exp: ahora + 3600,
  };
  const sinFirma = `${texto64(cabecera)}.${texto64(datos)}`;
  const llave = await crypto.subtle.importKey(
    'pkcs8',
    pemABytes(cuenta.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const firma = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    llave,
    new TextEncoder().encode(sinFirma),
  );
  return `${sinFirma}.${base64url(new Uint8Array(firma))}`;
}

export async function tokenGoogle(env, fetcher = fetch) {
  const cuenta = cuentaDeServicio(env);
  const ahora = Math.floor(Date.now() / 1000);
  if (guardado && guardado.correo === cuenta.client_email && guardado.vence > ahora + 60) {
    return guardado.token;
  }
  const r = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: await firmarJwt(cuenta, ahora),
    }),
  });
  if (!r.ok) throw new Error(`Google token ${r.status}: ${await r.text()}`);
  const d = await r.json();
  guardado = { token: d.access_token, vence: ahora + (d.expires_in || 3600), correo: cuenta.client_email };
  return guardado.token;
}

export function olvidarToken() {
  guardado = null;
}
