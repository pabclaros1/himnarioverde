import { json } from '../../_lib/comun.js';
import { enlaces } from '../../_lib/audios.js';

// Solo en la página de prueba: dice si la llave sirve. Nunca muestra un valor,
// solo si tiene la forma que debe tener y qué contestó Cloudflare.
const forma = (v, largo) => {
  if (!v) return 'falta';
  if (v !== v.trim()) return 'tiene un espacio de más';
  return new RegExp(`^[0-9a-f]{${largo}}$`).test(v) ? 'forma correcta' : 'forma rara';
};

const abre = async (u) => {
  const r = await fetch(u, { headers: { Range: 'bytes=0-1023' } });
  const t = r.ok ? '' : await r.text();
  if (r.ok) await r.arrayBuffer();
  return `${r.status}${t ? ` ${(t.match(/<Code>(\w+)<\/Code>/) || [])[1] || ''}` : ''}`;
};

export const onRequestGet = async ({ env }) => {
  const ahora = Math.floor(Date.now() / 1000);
  const s = {
    cuenta: forma(env.AUDIO_R2_CUENTA, 32),
    llave_id: forma(env.AUDIO_R2_LLAVE_ID, 32),
    llave_secreta: forma(env.AUDIO_R2_LLAVE_SECRETA, 64),
  };
  // Nombres casi iguales (espacios, minúsculas, una letra de más). No los muestra.
  const solo = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const claves = Object.keys(env).filter((k) => typeof env[k] === 'string' && !k.startsWith('CF_'));
  s.valores_en_esta_pagina = claves.length;
  s.nombre_mal_escrito = ['AUDIO_R2_CUENTA', 'AUDIO_R2_LLAVE_ID', 'AUDIO_R2_LLAVE_SECRETA'].filter(
    (n) => env[n] === undefined && claves.some((k) => solo(k) === solo(n)),
  );
  s.empiezan_con_audio = claves.filter((k) => solo(k).startsWith('AUDIO')).length;
  try {
    const u = (await enlaces(env, ['es/001.m4a'], ahora))['es/001.m4a'];
    s.con_firma = u.includes('X-Amz-Signature');
    if (s.con_firma) {
      s.bueno = await abre(u);
      s.otro_himno = await abre(u.replace('es/001', 'es/002'));
      s.sin_firma = await abre(u.split('?')[0]);
      s.vencido = await abre((await enlaces(env, ['es/001.m4a'], ahora - 5 * 3600))['es/001.m4a']);
      // La red de seguridad, con la llave cambiada a propósito.
      const mala = { ...env, AUDIO_R2_LLAVE_SECRETA: '0'.repeat(64) };
      const p = (await enlaces(mala, ['es/001.m4a'], ahora))['es/001.m4a'];
      s.con_llave_mala = p.includes('X-Amz') ? 'enlace firmado' : `dirección normal ${await abre(p)}`;
    }
  } catch (e) {
    s.error = e.name;
  }
  return json(s);
};
// 0303
