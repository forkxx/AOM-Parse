// Proxy do aomstats.io (Cloudflare Worker): o aomstats não libera CORS, então o site busca por aqui.
// Publicado pelo workflow "Deploy proxy"; o site usa a URL dele via VITE_AOMSTATS_PROXY.
// Só leitura (GET) da API pública do aomstats e dos arquivos de replay.
const ALLOWED = [/^\/api\/[\w\-/]+$/, /^\/static\/replays\/[^/]+$/]

export default {
  async fetch(request) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET' } })
    }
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
