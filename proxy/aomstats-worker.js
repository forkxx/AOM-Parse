// Proxy opcional (Cloudflare Worker) para o caso de o aomstats.io não liberar CORS ao AOM Parse.
// Só repassa os dois caminhos que o site usa e adiciona o cabeçalho CORS.
// Para usar: publique este arquivo como Worker e faça o build do site com
// VITE_AOMSTATS_PROXY=https://<seu-worker>.workers.dev
const ALLOWED = [/^\/api\/profile\/\d+\/matches$/, /^\/static\/replays\/[^/]+$/]

export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (request.method !== 'GET' || !ALLOWED.some((re) => re.test(url.pathname))) {
      return new Response('not found', { status: 404 })
    }
    const upstream = await fetch(`https://aomstats.io${url.pathname}${url.search}`, {
      headers: { 'User-Agent': 'aom-parse-proxy (+https://github.com/forkxx/aom-parse)' },
      cf: { cacheTtl: url.pathname.startsWith('/static/') ? 86400 : 60 },
    })
    const headers = new Headers(upstream.headers)
    headers.set('Access-Control-Allow-Origin', '*')
    return new Response(upstream.body, { status: upstream.status, headers })
  },
}
