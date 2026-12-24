// Service worker do AOM Parse: permite instalar o site como app e abrir sem internet.
// A página (index.html) vai à rede primeiro, para abrir sempre a versão mais nova. Os arquivos com hash no nome (/assets)
// e as imagens do jogo (/game) nunca mudam: saem do cache direto, sem esperar a rede (revisita quase instantânea).
const CACHE = 'aom-parse-v3'
const IMMUTABLE = /\/(assets|game|fonts)\//

/** Arquivos de versões antigas do site se acumulam: guarda no máximo 200, apagando os mais antigos. */
async function trim(cache) {
  const keys = await cache.keys()
  for (const key of keys.slice(0, Math.max(0, keys.length - 200))) await cache.delete(key)
}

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

  if (IMMUTABLE.test(new URL(request.url).pathname)) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone()
              caches.open(CACHE).then((cache) => cache.put(request, copy).then(() => trim(cache)))
            }
            return response
          }),
      ),
    )
    return
  }

  // A página (index.html) é revalidada no servidor: o GitHub Pages manda cache de 10 min, e o navegador abria a
  // versão anterior do site por até 10 min depois de uma publicação. Os outros arquivos têm hash no nome.
  const network = request.mode === 'navigate' ? fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(request)
  const answer = network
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
    })
  if (request.mode !== 'navigate') return event.respondWith(answer)
  // Sinal ruim: depois de 2,5 s sem resposta, abre a última versão guardada; a nova fica para a próxima visita.
  const patience = new Promise((ok) => setTimeout(ok, 2500)).then(() => savedPage(request))
  event.respondWith(Promise.race([answer, patience.then((hit) => hit ?? answer)]))
  event.waitUntil(answer)
})

/** A página guardada, se os arquivos que ela carrega também estão guardados (senão abriria em branco). */
async function savedPage(request) {
  const hit = await caches.match(request)
  if (!hit) return null
  const files = [...(await hit.clone().text()).matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])
  const saved = await Promise.all(files.map((f) => caches.match(new URL(f, request.url).href)))
  return saved.every(Boolean) ? hit : null
}
