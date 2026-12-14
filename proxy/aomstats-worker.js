// Proxy do aomstats.io (Cloudflare Worker): o aomstats não libera CORS, então o site busca por aqui.
// Publicado pelo workflow "Deploy proxy"; o site usa a URL dele via VITE_AOMSTATS_PROXY.
// Só leitura (GET) da API pública do aomstats e dos arquivos de replay.
//
// Também serve o histórico guardado pelo coletor (banco D1 "aom-parse-history", ligado como env.DB; veja
// docs/historico.md):
//   GET  /history/profile/{id}?limit=N  últimas N partidas guardadas da conta, com a impressão digital de todos os
//                                       jogadores de cada uma (para comparar mesmo depois que o aomstats apagar o replay)
//   GET  /history/stats                 tamanho do banco
//   GET  /history/collector             situação das coletas (aba "Coletas" do site)
//   POST /history/track/{id}            pede ao coletor para acompanhar a conta (o Smurf Detector chama ao analisar)
//
// E os relatórios salvos pelo site (link permanente #/relatorio/<id>):
//   POST /reports?kind=replay|smurf&title=...   corpo = o relatório já calculado (JSON); devolve { id }
//   GET  /reports/{id}                          o relatório
//   GET  /reports?before=<unix>                 os 50 mais recentes (sem o conteúdo)
const ALLOWED = [/^\/api\/[\w\-/]+$/, /^\/static\/replays\/[^/]+$/]
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST',
  'Access-Control-Allow-Headers': 'Content-Type',
}
/** O D1 aceita até 2 MB por linha. */
const MAX_REPORT_BYTES = 1_800_000
/** Limite total de relatórios, para ninguém encher o banco grátis (~5 GB). */
const MAX_REPORTS = 20000
const B32 = 'abcdefghijkmnpqrstuvwxyz23456789'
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
  if (url.pathname === '/history/collector' && request.method === 'GET') {
    const [totals, sources, runs, errors] = await env.DB.batch([
      env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
                (SELECT COUNT(*) FROM matches WHERE status = 'no_replay') AS no_replay,
                (SELECT COUNT(*) FROM matches WHERE status = 'error') AS errors,
                (SELECT COUNT(*) FROM fingerprints) AS fingerprints,
                (SELECT COUNT(DISTINCT profile_id) FROM fingerprints) AS players,
                (SELECT COUNT(*) FROM reports) AS reports,
                (SELECT MIN(start) FROM matches WHERE status = 'parsed') AS oldest_match,
                (SELECT MAX(start) FROM matches WHERE status = 'parsed') AS newest_match`,
      ),
      env.DB.prepare(
        `SELECT source, COUNT(*) AS accounts, SUM(last_checked IS NOT NULL) AS checked,
                SUM(EXISTS (SELECT 1 FROM fingerprints f WHERE f.profile_id = t.profile_id)) AS with_data
         FROM tracked t GROUP BY source`,
      ),
      env.DB.prepare(
        `SELECT id, started_at, finished_at, status, profiles, parsed, fingerprints, no_replay, errors, opponents_added,
                pending, country, db_bytes, run_url, error_log
         FROM runs ORDER BY id DESC LIMIT 15`,
      ),
      env.DB.prepare(`SELECT match_id, start, map, error, collected_at FROM matches WHERE status = 'error' ORDER BY collected_at DESC LIMIT 10`),
    ])
    return json(
      { totals: totals.results[0], sources: sources.results, runs: runs.results, errors: errors.results, now: Math.floor(Date.now() / 1000) },
      200,
      60,
    )
  }
  const track = url.pathname.match(/^\/history\/track\/(\d{1,12})$/)
  if (track && request.method === 'POST') {
    const id = Number(track[1])
    await env.DB.prepare(
      `INSERT INTO tracked (profile_id, source, added_at)
       SELECT ?, 'site', ? WHERE (SELECT COUNT(*) FROM tracked WHERE source = 'site') < ?
       ON CONFLICT (profile_id) DO UPDATE SET source = 'site' WHERE tracked.source IN ('opponent', 'country')`,
    )
      .bind(id, Math.floor(Date.now() / 1000), MAX_SITE_TRACKED)
      .run()
    return json({ ok: true })
  }
  return json({ error: 'not found' }, 404)
}

async function reportId(kind, text) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${kind}\n${text}`)))
  let id = ''
  for (let i = 0; i < 12; i++) id += B32[hash[i] & 31]
  return id
}

async function reports(request, url, env) {
  if (!env.DB) return json({ error: 'banco de relatórios não configurado' }, 503)
  const one = url.pathname.match(/^\/reports\/([a-z0-9]{12})$/)
  if (one && request.method === 'GET') {
    const r = await env.DB.prepare('SELECT id, kind, title, created_at, data FROM reports WHERE id = ?').bind(one[1]).first()
    if (!r) return json({ error: 'relatório não encontrado' }, 404)
    // O conteúdo já é JSON: monta a resposta sem decodificar (economiza CPU do plano grátis).
    const head = JSON.stringify({ id: r.id, kind: r.kind, title: r.title, created_at: r.created_at })
    return new Response(`${head.slice(0, -1)},"data":${r.data}}`, {
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400, immutable' },
    })
  }
  if (url.pathname !== '/reports') return json({ error: 'not found' }, 404)
  if (request.method === 'GET') {
    const before = Number(url.searchParams.get('before')) || 2 ** 40
    const { results } = await env.DB.prepare(
      'SELECT id, kind, title, created_at, size FROM reports WHERE created_at < ? ORDER BY created_at DESC LIMIT 50',
    )
      .bind(before)
      .all()
    return json({ reports: results }, 200, 30)
  }
  if (request.method === 'POST') {
    const kind = url.searchParams.get('kind')
    if (kind !== 'replay' && kind !== 'smurf') return json({ error: 'tipo de relatório inválido' }, 400)
    const title = (url.searchParams.get('title') || '').slice(0, 200) || 'Relatório'
    const text = await request.text()
    if (text.length > MAX_REPORT_BYTES) return json({ error: 'relatório grande demais' }, 413)
    if (!/^\{[\s\S]*\}$/.test(text.trim())) return json({ error: 'o relatório deve ser um objeto JSON' }, 400)
    const id = await reportId(kind, text)
    const res = await env.DB.prepare(
      `INSERT INTO reports (id, kind, title, created_at, size, data)
       SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM reports) < ?
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, kind, title, Math.floor(Date.now() / 1000), text.length, text, MAX_REPORTS)
      .run()
    if (!res.meta?.changes) {
      const exists = await env.DB.prepare('SELECT 1 AS ok FROM reports WHERE id = ?').bind(id).first()
      if (!exists) return json({ error: 'limite de relatórios salvos atingido' }, 507)
    }
    return json({ id })
  }
  return json({ error: 'not found' }, 404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS })
    }
    if (url.pathname.startsWith('/history/') || url.pathname === '/reports' || url.pathname.startsWith('/reports/')) {
      try {
        return await (url.pathname.startsWith('/history/') ? history : reports)(request, url, env)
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
