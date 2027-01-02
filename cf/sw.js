// Guarda la aplicación en el teléfono para volver a abrirla sin internet.
const CACHE = 'himnario-verde-v39';

const PRECACHE = [
  './',
  './index.html',
  './main.dart.js',
  './flutter.js',
  './flutter_bootstrap.js',
  './manifest.json',
  './favicon.png',
  './version.json',
  './icons/Icon-192.png',
  './icons/Icon-512.png',
  './icons/Icon-maskable-192.png',
  './icons/Icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/logo-carga.png',
  './canvaskit/canvaskit.js',
  './canvaskit/canvaskit.wasm',
  './assets/AssetManifest.bin',
  './assets/AssetManifest.bin.json',
  './assets/FontManifest.json',
  './assets/fonts/MaterialIcons-Regular.otf',
  './assets/assets/content/hymns.json',
  './assets/assets/content/audio_catalog.json',
  './assets/assets/content/letra_tiempos.json',
  './assets/assets/content/tonos_himnario_verde.csv',
  './assets/assets/config/himnos_ocultos.txt',
];

// El navegador y Cloudflare guardan el programa hasta 4 horas. Se pide con el
// número de esta copia para que nunca se guarde uno de la versión anterior.
async function traer(cache, archivo) {
  const respuesta = await fetch(`${archivo}?copia=${CACHE}`, { cache: 'reload' });
  if (!respuesta.ok) {
    throw new Error(`${archivo}: ${respuesta.status}`);
  }
  // Cloudflare manda index.html a «/»; se guarda como una respuesta directa.
  await cache.put(
    archivo,
    respuesta.redirected
      ? new Response(await respuesta.blob(), { headers: respuesta.headers })
      : respuesta,
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(PRECACHE.map((archivo) => traer(cache, archivo))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }
  // Solo guarda los archivos de la app. Firebase (cuentas y datos) y el
  // panel de administración (admin/) van siempre por internet.
  const url = new URL(request.url);
  const base = new URL('./', self.location.href);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
    return;
  }
  // La página de compra (comprar/) y sus pedidos (api/) van siempre por internet.
  if (['admin/', 'comprar/', 'api/'].some((p) => url.pathname.startsWith(base.pathname + p))) {
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // La página con un himno (?himno=12) es la misma página de siempre.
      const cached = await cache.match(request, {
        ignoreSearch: request.mode === 'navigate',
      });
      if (cached) {
        return cached;
      }
      const response = await fetch(request);
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    }),
  );
});
