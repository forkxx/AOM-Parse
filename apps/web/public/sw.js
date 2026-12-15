// Service worker do AOM Parse: permite instalar o site como app e abrir sem internet.
// Estratégia "rede primeiro": sempre tenta a versão mais nova e usa o cache só como reserva.
const CACHE = 'aom-parse-v2'

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return

  // A página (index.html) é revalidada no servidor: o GitHub Pages manda cache de 10 min, e o navegador abria a
  // versão anterior do site por até 10 min depois de uma publicação. Os outros arquivos têm hash no nome.
  const network = request.mode === 'navigate' ? fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(request)
  event.respondWith(
    network
      .then((response) => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })
      .catch(async () => {
        const cached = await caches.match(request)
        if (cached) return cached
        if (request.mode === 'navigate') {
          const shell = await caches.match(self.registration.scope)
          if (shell) return shell
        }
        return Response.error()
      }),
  )
})
