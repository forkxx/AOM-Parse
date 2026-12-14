// Proxy do aomstats.io (Cloudflare Worker): o aomstats não libera CORS, então o site busca por aqui.
// Publicado pelo workflow "Deploy proxy"; o site usa a URL dele via VITE_AOMSTATS_PROXY.
// Só leitura (GET) da API pública do aomstats e dos arquivos de replay.
//
// Também serve o histórico guardado pelo coletor (banco D1 "aom-parse-history", ligado como env.DB; veja
// docs/historico.md):
//   GET  /history/profile/{id}?limit=N  últimas N partidas guardadas da conta, com a impressão digital de todos os
//                                       jogadores de cada uma (para comparar mesmo depois que o aomstats apagar o replay)
//   GET  /history/stats                 tamanho do banco
//   POST /history/track/{id}            pede ao coletor para acompanhar a conta (o Smurf Detector chama ao analisar)
const ALLOWED = [/^\/api\/[\w\-/]+$/, /^\/static\/replays\/[^/]+$/]
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST' }
/** Limite de contas pedidas pelo site, para ninguém encher o banco. */
const MAX_SITE_TRACKED = 3000

const json = (body, status = 200, cache = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': cache ? `public, max-age=${cache}` : 'no-store' },
  })

async function history(request, url, env) {
  if (!env.DB) return json({ error: 'banco de histórico não configurado' }, 503)
  const profile = url.pathname.match(/^\/history\/profile\/(\d{1,12})$/)
  if (profile && request.method === 'GET') {
    const id = Number(profile[1])
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 20, 1), 50)
    const { results: matches } = await env.DB.prepare(
      `SELECT m.match_id, m.start, m.map, m.duration, m.leaderboard, m.players, m.build
       FROM fingerprints f JOIN matches m ON m.match_id = f.match_id
       WHERE f.profile_id = ? ORDER BY m.start DESC LIMIT ?`,
    )
      .bind(id, limit)
      .all()
    let fingerprints = []
    if (matches.length) {
      const ids = matches.map((m) => m.match_id)
      const res = await env.DB.prepare(
        `SELECT match_id, slot, profile_id, name, civ_id, god, version, data FROM fingerprints
         WHERE match_id IN (${ids.map(() => '?').join(',')})`,
      )
        .bind(...ids)
        .all()
      fingerprints = res.results.map((f) => ({ ...f, data: JSON.parse(f.data) }))
    }
    const tracked = await env.DB.prepare('SELECT source, last_checked FROM tracked WHERE profile_id = ?').bind(id).first()
    return json({ profileId: id, tracked, matches: matches.map((m) => ({ ...m, players: JSON.parse(m.players) })), fingerprints }, 200, 300)
  }
  if (url.pathname === '/history/stats' && request.method === 'GET') {
    const row = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
              (SELECT COUNT(*) FROM fingerprints) AS fingerprints,
              (SELECT COUNT(DISTINCT profile_id) FROM fingerprints) AS players,
              (SELECT COUNT(*) FROM tracked) AS tracked,
              (SELECT MAX(collected_at) FROM matches) AS last_collected`,
    ).first()
    return json(row, 200, 300)
  }
  const track = url.pathname.match(/^\/history\/track\/(\d{1,12})$/)
  if (track && request.method === 'POST') {
    const id = Number(track[1])
    await env.DB.prepare(
      `INSERT INTO tracked (profile_id, source, added_at)
       SELECT ?, 'site', ? WHERE (SELECT COUNT(*) FROM tracked WHERE source = 'site') < ?
       ON CONFLICT (profile_id) DO UPDATE SET source = 'site' WHERE tracked.source = 'opponent'`,
    )
      .bind(id, Math.floor(Date.now() / 1000), MAX_SITE_TRACKED)
      .run()
    return json({ ok: true })
  }
  return json({ error: 'not found' }, 404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS })
    }
    if (url.pathname.startsWith('/history/')) {
      try {
        return await history(request, url, env)
      } catch (err) {
        return json({ error: String(err && err.message ? err.message : err) }, 500)
      }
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
