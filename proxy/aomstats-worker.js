// Proxy do aomstats.io (Cloudflare Worker): o aomstats não libera CORS, então o site busca por aqui.
// Publicado pelo workflow "Deploy proxy"; o site usa a URL dele via VITE_AOMSTATS_PROXY.
// Só leitura (GET) da API pública do aomstats e dos arquivos de replay.
//
// Também serve o histórico guardado pelo coletor (banco D1 "aom-parse-history", ligado como env.DB; veja
// docs/historico.md):
//   GET  /history/profile/{id}?limit=N  últimas N partidas guardadas da conta (até 1000), com a impressão digital de todos
//                                       os jogadores das 50 mais recentes e só a da conta nas outras (para comparar mesmo
//                                       depois que o aomstats apagar o replay). Partidas enviadas pelo site trazem real_id,
//                                       o id da partida no jogo, quando o site informou.
//        com &after=<unix>, só as partidas depois dessa data, mais `ids` (todas as partidas guardadas), para o site
//        completar a cópia que tem no aparelho.
//   GET  /history/stats                 tamanho do banco
//   GET  /history/collector             situação das coletas (aba "Coletas" do site)
//   GET  /history/search?q=             contas do banco por nome ou id
// Replays da World's Edge, a API oficial do jogo (a mesma do botão de download do aom.gg). O navegador não fala com ela
// direto: os arquivos ficam num Azure Blob sem CORS.
//   GET  /history/we/replays?ids=1,2,3          quais dessas partidas (até 10) têm replay lá: { available: { "<id>": bytes } }
//        com &profile={id}, até 60 ids: as que não têm ficam lembradas para a conta (tabela we_absent), e voltam em
//        `absent` no /history/profile, para a próxima análise não perguntar de novo. `failed` = ids sem resposta.
//   GET  /history/we/replay/{matchId}           o arquivo do replay (o maior enviado pelos jogadores)
//   GET  /history/we/matches/{profileId}        partidas recentes da conta (getRecentMatchHistory, a lista do aom.gg),
//                                               uma linha por jogador no formato das linhas do aomstats
//   GET  /history/hotkeys               padrão de hotkeys de cada conta comparável (calculado uma vez por dia)
//   GET  /history/behavior              impressão digital completa de comportamento de cada conta comparável (idem)
//   GET  /history/behavior.bin?v=       o mesmo índice em binário (gzip), gerado pelo cálculo diário (tabela blobs)
//   GET  /history/similar/{id}          as contas mais parecidas (calculadas uma vez por dia; docs/analise-pelo-banco.md)
//   GET  /history/suspicious            os 50 pares de nota mais alta do banco inteiro (cálculo diário)
//   POST /history/upload                impressões digitais de um replay enviado no site (o arquivo não vem)
//   POST /history/track/{id}            pede ao coletor para acompanhar a conta (o Smurf Detector chama ao analisar)
//
// E os relatórios salvos pelo site (link permanente #/relatorio/<id>):
//   POST /reports?kind=replay|smurf&title=...   corpo = o relatório já calculado (JSON); devolve { id }
//   GET  /reports/{id}                          o relatório
//   GET  /reports?before=<unix>                 os 50 mais recentes (sem o conteúdo)
//   GET  /reports/check                         { ok: true } se a chave estiver certa
// Ler relatórios exige a senha (Authorization: Bearer <chave>; veja reportsAllowed). Salvar não exige.
import { packPlayers, unpackPlayers, unpackText } from './pack.js'

const ALLOWED = [/^\/api\/[\w\-/]+$/, /^\/static\/replays\/[^/]+$/]
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  // O site lê X-Last-Good para avisar que está vendo a última cópia boa (banco fora do ar ou sem cota).
  'Access-Control-Expose-Headers': 'X-Last-Good',
}
/** O D1 aceita até 2 MB por linha: vale para o que é guardado (o gzip em base64, ou o texto dos relatórios sem gzip). */
const MAX_REPORT_BYTES = 1_800_000
/** Tamanho máximo do relatório aberto. */
const MAX_REPORT_TEXT = 6_000_000
/** Limite total de relatórios, para ninguém encher o banco grátis (500 MB). */
const MAX_REPORTS = 20000
const B32 = 'abcdefghijkmnpqrstuvwxyz23456789'
/** Limite de partidas enviadas pelo site, e tamanho máximo de um envio. */
const MAX_UPLOADS = 20000
const MAX_UPLOAD_BYTES = 200_000
/** Limite de contas pedidas pelo site, para ninguém encher o banco. */
const MAX_SITE_TRACKED = 3000
/** Partidas da conta em /history/profile: até 1000, com todos os jogadores só nas 50 mais recentes. */
const MAX_PROFILE_MATCHES = 1000
const FULL_PROFILE_MATCHES = 50

/** Web Vitals aceitos: [nome, passo do histograma em ms (CLS em milésimos), teto]. */
const VITALS = [
  ['lcp', 100, 20000],
  ['inp', 25, 5000],
  ['fcp', 100, 20000],
  ['cls', 10, 1000],
  // Tempo com a tela travada na visita inteira (soma do que passa de 50 ms em cada tarefa longa).
  ['blocked', 100, 60000],
]

const WE_API = 'https://athens-live-api.worldsedgelink.com/community/leaderboard'
const WE_BATCH = 10
/** Com a conta informada, até 6 lotes num pedido só, ao mesmo tempo. */
const WE_PROFILE_BATCH = 60
/** Linhas de we_absent por conta (60 partidas cada). */
const WE_ABSENT_ROWS = 100
/** Só partidas com mais de 7 dias são lembradas como "sem replay": o envio do jogo pode atrasar. */
const WE_ABSENT_AGE = 7 * 86400
/** Abaixo disso o arquivo é um envio do jogo que falhou (24 bytes com o gzip de 4 bytes vazios), não um replay. */
const WE_MIN_REPLAY = 1024
const WE_BLOB = /^https:\/\/[a-z0-9]+\.blob\.core\.windows\.net\//

/** Para cada partida com replay na World's Edge, o maior arquivo enviado: Map<matchId, { url, size }>. */
async function weReplayFiles(ids) {
  const data = await weFetch(`getReplayFiles?title=athens&matchIDs=${encodeURIComponent(`[${ids.join(',')}]`)}`)
  const out = new Map()
  for (const f of data.replayFiles || []) {
    if (typeof f.matchhistory_id !== 'number' || typeof f.url !== 'string' || !WE_BLOB.test(f.url) || !(f.size >= WE_MIN_REPLAY)) continue
    const cur = out.get(f.matchhistory_id)
    if (!cur || f.size > cur.size) out.set(f.matchhistory_id, { url: f.url, size: f.size })
  }
  return out
}

/** Tempo máximo de uma chamada à World's Edge, com as novas tentativas (o site desiste em 30 s). */
const WE_MAX_MS = 20_000

/** Chamada à World's Edge com nova tentativa em 429/5xx (a API às vezes recusa pedidos em sequência). */
async function weFetch(path) {
  const giveUp = Date.now() + WE_MAX_MS
  let res
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${WE_API}/${path}`, {
      headers: { 'User-Agent': 'aom-parse-proxy (+https://github.com/forkxx/aom-parse)' },
      signal: AbortSignal.timeout(Math.max(giveUp - Date.now(), 1000)),
    }).catch((err) => {
      if (err.name === 'TimeoutError') throw new Error("World's Edge não respondeu a tempo")
      throw err
    })
    const wait = 1000 * (attempt + 1)
    if (res.ok || attempt >= 3 || (res.status !== 429 && res.status < 500) || Date.now() + wait > giveUp) break
    await new Promise((r) => setTimeout(r, wait))
  }
  if (!res.ok) throw new Error(`World's Edge respondeu ${res.status}`)
  return res.json()
}

/**
 * Partidas recentes da conta na World's Edge (as mesmas que o aom.gg lista), uma linha por jogador com os campos das
 * linhas do aomstats (match_id, profile_id, startgametime, mapname, duration, team, win, name) mais civ_id e
 * source = 'worldsedge'. O site junta com as do aomstats e mostra as que o aomstats não tem.
 */
async function weMatchRows(profileId) {
  const data = await weFetch(`getRecentMatchHistory?title=athens&profile_ids=${encodeURIComponent(`[${profileId}]`)}`)
  // code 0 = ok; outros (ex.: conta desconhecida) = nenhuma partida.
  if (data.result && data.result.code) return []
  const people = new Map()
  for (const p of data.profiles || []) if (typeof p.profile_id === 'number') people.set(p.profile_id, p)
  const rows = []
  for (const m of data.matchHistoryStats || []) {
    if (typeof m.id !== 'number') continue
    const start = Number(m.startgametime) || 0
    const end = Number(m.completiontime) || 0
    for (const r of m.matchhistoryreportresults || []) {
      if (typeof r.profile_id !== 'number') continue
      const p = people.get(r.profile_id)
      rows.push({
        match_id: m.id,
        profile_id: r.profile_id,
        startgametime: start,
        mapname: typeof m.mapname === 'string' ? m.mapname : '',
        duration: end > start ? end - start : undefined,
        description: typeof m.description === 'string' ? m.description : '',
        team: typeof r.teamid === 'number' ? r.teamid : undefined,
        civ_id: typeof r.civilization_id === 'number' ? r.civilization_id : typeof r.race_id === 'number' ? r.race_id : undefined,
        win: r.resulttype === 1 ? true : r.resulttype === 0 ? false : undefined,
        name: p && typeof p.alias === 'string' && p.alias ? p.alias : String(r.profile_id),
        country: p && typeof p.country === 'string' ? p.country : undefined,
        matchtype_id: typeof m.matchtype_id === 'number' ? m.matchtype_id : undefined,
        source: 'worldsedge',
      })
    }
  }
  return rows
}

/** JSON guardado em meta, ou null. */
const parseMeta = (value) => {
  try {
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

/*
 * Formato compacto das impressões digitais (cópia de packages/parser/src/storage.ts): números com até 4 casas e listas
 * longas quase vazias guardadas esparsas, {"$s": tamanho, "i": [...], "v": [...]}. O formato antigo é lido igual.
 */
const round4 = (x) => (Number.isInteger(x) || !Number.isFinite(x) ? x : Math.round(x * 1e4) / 1e4)
const encodeFingerprint = (fp) =>
  JSON.stringify(fp, (_k, v) => {
    if (typeof v === 'number') return round4(v)
    if (Array.isArray(v) && v.length >= 20 && v.every((x) => typeof x === 'number')) {
      const i = []
      const vals = []
      v.forEach((x, k) => {
        const r = round4(x)
        if (r !== 0) (i.push(k), vals.push(r))
      })
      if (i.length * 2 < v.length) return { $s: v.length, i, v: vals }
    }
    return v
  })
const decodeFingerprint = (text) =>
  JSON.parse(text, (_k, v) => {
    // As gravadas antes do formato compacto têm até 17 dígitos por número: 45% da resposta do histórico era isso.
    if (typeof v === 'number') return round4(v)
    if (v && typeof v === 'object' && !Array.isArray(v) && '$s' in v) {
      const out = new Array(v.$s).fill(0)
      v.i.forEach((k, j) => (out[k] = v.v[j]))
      return out
    }
    return v
  })

const json = (body, status = 200, cache = 0) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': cache ? `public, max-age=${cache}` : 'no-store' },
  })

/** Região estimada pelo servidor (tabela regions, calculada uma vez por dia), ou null. */
async function regionOf(env, id) {
  const r = await env.DB.prepare(
    'SELECT country, flag_zone, zone, confidence, usable, informative, votes, consistent FROM regions WHERE profile_id = ?',
  )
    .bind(id)
    .first()
  return r ? { ...r, votes: r.votes ? JSON.parse(r.votes) : {}, consistent: r.consistent === null ? null : Boolean(r.consistent) } : null
}

/**
 * Corpo do POST como texto. Com ?gz=1 o site manda gzip (CompressionStream): descompacta aqui, com o descompressor
 * nativo. Devolve também os bytes comprimidos, para guardar assim. `max` limita o texto descompactado.
 */
async function readBody(request, url, max, maxGz = max) {
  if (url.searchParams.get('gz') !== '1') {
    const text = await request.text()
    return { text: text.length > max ? null : text, gz: null }
  }
  const gz = new Uint8Array(await request.arrayBuffer())
  if (gz.length > maxGz) return { text: null, gz: null }
  const reader = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const parts = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    // Bomba de descompressão: para no limite.
    if (size > max) {
      await reader.cancel()
      return { text: null, gz: null }
    }
    parts.push(value)
  }
  const all = new Uint8Array(size)
  let o = 0
  for (const p of parts) (all.set(p, o), (o += p.length))
  return { text: new TextDecoder().decode(all), gz }
}

const toBase64 = (bytes) => {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/**
 * Corpo da resposta de um relatório: o cabeçalho e o conteúdo, guardado comprimido ('gz:' + base64 do gzip) ou em texto
 * (relatórios antigos). O comprimido é aberto enquanto é enviado, sem montar o texto inteiro na memória.
 */
function reportBody(head, data) {
  const open = `${head.slice(0, -1)},"data":`
  if (!data.startsWith('gz:')) return `${open}${data}}`
  const bytes = Uint8Array.from(atob(data.slice(3)), (c) => c.charCodeAt(0))
  const text = new TextEncoder()
  return new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(
      new TransformStream({
        start: (c) => c.enqueue(text.encode(open)),
        flush: (c) => c.enqueue(text.encode('}')),
      }),
    )
}

/** Totais da aba Coletas guardados pelo coletor (meta 'collector_totals'), ou null em bancos antigos. */
async function savedTotals(env) {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'collector_totals'").first()
  if (!row) return null
  try {
    return JSON.parse(row.value)
  } catch {
    return null
  }
}

/** Erro 7500 do D1: acabou a cota grátis do dia, de escrita ou de leitura (volta à meia-noite UTC). */
const isWriteLimit = (err) => /\b7500\b|row (write|read) limit/i.test(String(err && err.message ? err.message : err))
const writeLimitResponse = (err) =>
  /read limit/i.test(String(err && err.message ? err.message : err))
    ? json({ error: 'o banco atingiu o limite de leituras de hoje; volta às 21h (Brasília)', full: true, limit: 'read' }, 503)
    : json({ error: 'o banco atingiu o limite de gravações de hoje; volta às 21h (Brasília)', full: true, limit: 'write' }, 503)

/*
 * Impressões digitais: ficam em bancos separados (P1 a P8; collector/schema-prints.sql), porque o plano grátis dá 500 MB
 * por banco. Só os ativos são lidos (meta 'prints_shards'), e o último recebe as novas. O que ainda não foi movido fica na
 * tabela fingerprints do banco principal, com match_id maior que o cursor.
 */
let shardCount = { env: null, n: 1, at: 0 }
async function printDbs(env) {
  const all = [env.P1, env.P2, env.P3, env.P4, env.P5, env.P6, env.P7, env.P8].filter(Boolean)
  if (!all.length) return [env.DB]
  if (shardCount.env !== env || Date.now() - shardCount.at > 300_000) {
    const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'prints_shards'").first()
    shardCount = { env, n: Math.max(1, Number(row?.value) || 1), at: Date.now() }
  }
  return all.slice(0, shardCount.n)
}
const NOT_MOVED = "> COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'prints_cursor'), -9007199254740991)"

/** Partidas guardadas por conta: Map id → quantidade. */
async function storedCounts(env, ids) {
  const counts = new Map()
  const list = JSON.stringify(ids)
  const sql = (table, extra) => `SELECT profile_id, COUNT(*) AS n FROM ${table} WHERE profile_id IN (SELECT value FROM json_each(?)) ${extra} GROUP BY profile_id`
  const all = await Promise.all([
    env.DB.prepare(sql('fingerprints', `AND match_id ${NOT_MOVED}`)).bind(list).all(),
    ...(await printDbs(env)).map((db) => db.prepare(sql('players', '')).bind(list).all()),
  ])
  for (const { results } of all) for (const c of results) counts.set(c.profile_id, (counts.get(c.profile_id) ?? 0) + c.n)
  return counts
}

/** Totais das impressões digitais, só para um banco que o coletor ainda não contou (depois vale a meta 'collector_totals'). */
async function countPrints(env) {
  const profiles = new Set()
  let fingerprints = 0
  for (const db of await printDbs(env)) {
    const { results } = await db.prepare('SELECT profile_id, COUNT(*) AS n FROM players GROUP BY profile_id').all()
    for (const p of results) {
      profiles.add(p.profile_id)
      fingerprints += p.n
    }
  }
  return { fingerprints, players: profiles.size, ids: JSON.stringify([...profiles]) }
}

/** As `limit` partidas mais recentes da conta: [{ id, db }], com o banco onde está a impressão digital (null = principal). */
async function recentPrints(env, id, limit) {
  const dbs = await printDbs(env)
  const [old, ...found] = await Promise.all([
    env.DB.prepare(
      `SELECT f.match_id, m.start FROM fingerprints f JOIN matches m ON m.match_id = f.match_id
       WHERE f.profile_id = ? AND f.match_id ${NOT_MOVED} ORDER BY m.start DESC LIMIT ?`,
    )
      .bind(id, limit)
      .all(),
    ...dbs.map((db) => db.prepare('SELECT match_id, start FROM players WHERE profile_id = ? ORDER BY start DESC LIMIT ?').bind(id, limit).all()),
  ])
  const where = new Map(old.results.map((m) => [m.match_id, { id: m.match_id, start: m.start, db: null }]))
  found.forEach(({ results }, i) => results.forEach((m) => where.set(m.match_id, { id: m.match_id, start: m.start, db: dbs[i] })))
  return [...where.values()].sort((a, b) => b.start - a.start).slice(0, limit)
}

/** Impressões digitais das partidas de `list`; `only` escolhe os jogadores (pela conta e partida) que são abertos. */
async function readPrints(env, list, only) {
  const byDb = new Map()
  for (const m of list) byDb.set(m.db, [...(byDb.get(m.db) ?? []), m.id])
  const pages = await Promise.all(
    [...byDb].map(async ([db, ids]) => {
      const inList = 'match_id IN (SELECT value FROM json_each(?))'
      const row = (match_id, slot, god, version, text) => {
        const data = decodeFingerprint(text)
        return { match_id, slot, profile_id: data.profileId, name: data.name, civ_id: data.civId, god, version, data }
      }
      if (!db) {
        const { results } = await env.DB.prepare(`SELECT match_id, slot, profile_id, god, version, data FROM fingerprints WHERE ${inList}`).bind(JSON.stringify(ids)).all()
        return results.filter((f) => only(f.profile_id, f.match_id)).map((f) => row(f.match_id, f.slot, f.god, f.version, unpackText(f.data)))
      }
      // hex(): o D1 entrega BLOB como lista de números, bem mais pesada de ler.
      const { results } = await db.prepare(`SELECT match_id, version, hex(data) AS data FROM prints WHERE ${inList}`).bind(JSON.stringify(ids)).all()
      return results.flatMap((m) => unpackPlayers(m.data, (pid) => only(pid, m.match_id)).map((p) => row(m.match_id, p.slot, p.god, m.version, p.text)))
    }),
  )
  return pages.flat()
}

/** Nome de uma conta que o cálculo diário ainda não viu: da lista de acompanhadas ou da última partida guardada. */
async function storedName(env, id) {
  const tracked = await env.DB.prepare('SELECT name FROM tracked WHERE profile_id = ?').bind(id).first()
  if (tracked?.name) return tracked.name
  const [print] = await readPrints(env, await recentPrints(env, id, 1), (pid) => pid === id)
  return print?.name ?? null
}

/** Apaga as impressões digitais de uma partida em todos os bancos. */
async function removePrints(env, matchId) {
  for (const db of await printDbs(env)) {
    const row = await db.prepare('SELECT start, hex(data) AS data FROM prints WHERE match_id = ?').bind(matchId).first()
    if (!row) continue
    const ids = unpackPlayers(row.data).map((p) => p.profileId).filter((pid) => pid !== null)
    await db.batch([
      db.prepare('DELETE FROM players WHERE profile_id IN (SELECT value FROM json_each(?)) AND start = ? AND match_id = ?').bind(JSON.stringify(ids), row.start, matchId),
      db.prepare('DELETE FROM prints WHERE match_id = ?').bind(matchId),
    ])
  }
  await env.DB.prepare('DELETE FROM fingerprints WHERE match_id = ?').bind(matchId).run()
}

/** Partidas da conta que a World's Edge já respondeu que não têm replay. Sem a tabela (deploy no meio), nenhuma. */
async function absentOf(env, profileId) {
  try {
    const { results } = await env.DB.prepare('SELECT ids FROM we_absent WHERE profile_id = ?').bind(profileId).all()
    return results.flatMap((r) => JSON.parse(r.ids))
  } catch {
    return []
  }
}

/**
 * Até 60 partidas de uma conta procuradas na World's Edge, 6 lotes ao mesmo tempo. As antigas sem replay ficam lembradas,
 * numa linha só por pedido. Quem decide o que é lembrado é a resposta da World's Edge, não o site.
 */
async function weProfileReplays(env, profileId, ids) {
  const batches = []
  for (let i = 0; i < ids.length; i += WE_BATCH) batches.push(ids.slice(i, i + WE_BATCH))
  const available = {}
  const failed = []
  let error = ''
  await Promise.all(
    batches.map(async (batch) => {
      try {
        for (const [id, f] of await weReplayFiles(batch)) available[id] = f.size
      } catch (err) {
        error = err instanceof Error ? err.message : String(err)
        failed.push(...batch)
      }
    }),
  )
  if (failed.length === ids.length) return json({ error }, 502)
  try {
    await rememberAbsent(env, profileId, ids.filter((id) => !(id in available) && !failed.includes(id)))
  } catch {
    // Cota de gravação do dia ou tabela ainda não criada: só não lembra.
  }
  return json({ available, failed }, 200, failed.length ? 0 : 300)
}

async function rememberAbsent(env, profileId, ids) {
  if (!ids.length) return
  // Os ids das partidas crescem com o tempo: a mais nova com mais de 7 dias dá o corte, sem confiar na data do site.
  const [old, tracked, rows] = await Promise.all([
    env.DB.prepare("SELECT match_id AS id FROM matches WHERE start < ? AND match_id > 0 ORDER BY start DESC LIMIT 1").bind(Math.floor(Date.now() / 1000) - WE_ABSENT_AGE).first(),
    env.DB.prepare('SELECT 1 AS ok FROM tracked WHERE profile_id = ?').bind(profileId).first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM we_absent WHERE profile_id = ?').bind(profileId).first(),
  ])
  if (!old || !tracked || rows.n >= WE_ABSENT_ROWS) return
  const keep = ids.filter((id) => id <= old.id)
  if (!keep.length) return
  await env.DB.prepare('INSERT OR REPLACE INTO we_absent (profile_id, first_id, ids) VALUES (?, ?, ?)').bind(profileId, keep[0], JSON.stringify(keep)).run()
}

async function history(request, url, env) {
  if (!env.DB) return json({ error: 'banco de histórico não configurado' }, 503)
  const profile = url.pathname.match(/^\/history\/profile\/(\d{1,12})$/)
  if (profile && request.method === 'GET') {
    const id = Number(profile[1])
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 20, 1), MAX_PROFILE_MATCHES)
    const after = Number(url.searchParams.get('after')) || 0
    // A situação e a região da conta vão junto com a primeira consulta (antes eram duas idas a mais ao banco, em fila).
    const [all, tracked, region, absent] = await Promise.all([
      recentPrints(env, id, limit),
      env.DB.prepare('SELECT source, last_checked FROM tracked WHERE profile_id = ?').bind(id).first(),
      regionOf(env, id),
      limit > FULL_PROFILE_MATCHES ? absentOf(env, id) : undefined,
    ])
    const recent = after ? all.filter((m) => m.start > after) : all
    const ids = recent.map((m) => m.id)
    // Todos os jogadores das 50 mais recentes; nas mais antigas, só a conta pedida (para a resposta não pesar).
    const full = new Set(ids.slice(0, FULL_PROFILE_MATCHES))
    const [{ results: matches }, fingerprints] = await Promise.all([
      env.DB.prepare(
        `SELECT m.match_id, m.start, m.map, m.duration, m.leaderboard, m.players, m.build, u.real_id
         FROM json_each(?) j JOIN matches m ON m.match_id = j.value LEFT JOIN upload_matches u ON u.match_id = m.match_id ORDER BY m.start DESC`,
      )
        .bind(JSON.stringify(ids))
        .all(),
      ids.length ? readPrints(env, recent, (pid, matchId) => pid === id || full.has(matchId)) : [],
    ])
    return json(
      {
        profileId: id,
        tracked,
        region,
        matches: matches.map((m) => ({ ...m, players: JSON.parse(m.players) })),
        fingerprints,
        ...(absent ? { absent } : {}),
        ...(after ? { ids: all.map((m) => m.id) } : {}),
      },
      200,
      300,
    )
  }
  // Todos os nomes que a conta usou nas partidas guardadas: o replay traz o nome do dia da partida.
  const names = url.pathname.match(/^\/history\/names\/(\d{1,12})$/)
  if (names && request.method === 'GET') {
    const id = Number(names[1])
    const [list, tracked] = await Promise.all([
      recentPrints(env, id, MAX_PROFILE_MATCHES),
      env.DB.prepare('SELECT name FROM tracked WHERE profile_id = ?').bind(id).first(),
    ])
    const starts = new Map(list.map((m) => [m.id, m.start]))
    const found = new Map()
    for (const { match_id, name } of list.length ? await readPrints(env, list, (pid) => pid === id) : []) {
      if (!name) continue
      const start = starts.get(match_id) || null
      const n = found.get(name) ?? { name, matches: 0, first: start, last: start }
      n.matches++
      if (start) {
        n.first = Math.min(n.first ?? start, start)
        n.last = Math.max(n.last ?? start, start)
      }
      found.set(name, n)
    }
    return json(
      { profileId: id, current: tracked?.name ?? null, names: [...found.values()].sort((a, b) => (b.last ?? 0) - (a.last ?? 0)) },
      200,
      found.size ? 3600 : 300,
    )
  }
  if (url.pathname === '/history/stats' && request.method === 'GET') {
    // Totais guardados pelo coletor no fim de cada execução (sem varrer as tabelas a cada visita).
    const saved = await savedTotals(env)
    if (saved) {
      const t = saved.totals
      return json({ replays: t.replays, fingerprints: t.fingerprints, players: t.players, tracked: t.tracked, last_collected: t.last_collected }, 200, 300)
    }
    const row = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
              (SELECT COUNT(*) FROM tracked) AS tracked,
              (SELECT MAX(collected_at) FROM matches) AS last_collected`,
    ).first()
    const { fingerprints, players } = await countPrints(env)
    return json({ ...row, fingerprints, players }, 200, 300)
  }
  if (url.pathname === '/history/collector' && request.method === 'GET') {
    const saved = await savedTotals(env)
    if (saved) {
      const [runs, errors, builds] = await env.DB.batch([
        env.DB.prepare(
          `SELECT id, started_at, finished_at, status, profiles, parsed, fingerprints, no_replay, errors, opponents_added,
                  pending, country, db_bytes, run_url, error_log
           FROM runs ORDER BY id DESC LIMIT 15`,
        ),
        env.DB.prepare(`SELECT match_id, start, map, error, collected_at FROM matches WHERE status = 'error' ORDER BY collected_at DESC LIMIT 10`),
        env.DB.prepare("SELECT value FROM meta WHERE key = 'builds_health'"),
      ])
      return json(
        {
          totals: saved.totals,
          sources: saved.sources,
          runs: runs.results,
          errors: errors.results,
          usage: saved.usage ?? null,
          // Leitura dos replays por versão do jogo (alarme de patch novo), do cálculo diário.
          builds: parseMeta(builds.results[0]?.value),
          totalsAt: saved.at,
          now: Math.floor(Date.now() / 1000),
        },
        200,
        60,
      )
    }
    const { fingerprints, players, ids } = await countPrints(env)
    const [totals, sources, runs, errors] = await env.DB.batch([
      env.DB.prepare(
        `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
                (SELECT COUNT(*) FROM matches WHERE status = 'no_replay') AS no_replay,
                (SELECT COUNT(*) FROM matches WHERE status = 'error') AS errors,
                (SELECT COUNT(*) FROM reports) AS reports,
                (SELECT MIN(start) FROM matches WHERE status = 'parsed') AS oldest_match,
                (SELECT MAX(start) FROM matches WHERE status = 'parsed') AS newest_match`,
      ),
      env.DB.prepare(
        `SELECT source, COUNT(*) AS accounts, SUM(last_checked IS NOT NULL) AS checked,
                SUM(profile_id IN (SELECT value FROM json_each(?))) AS with_data
         FROM tracked GROUP BY source`,
      ).bind(ids),
      env.DB.prepare(
        `SELECT id, started_at, finished_at, status, profiles, parsed, fingerprints, no_replay, errors, opponents_added,
                pending, country, db_bytes, run_url, error_log
         FROM runs ORDER BY id DESC LIMIT 15`,
      ),
      env.DB.prepare(`SELECT match_id, start, map, error, collected_at FROM matches WHERE status = 'error' ORDER BY collected_at DESC LIMIT 10`),
    ])
    return json(
      { totals: { ...totals.results[0], fingerprints, players }, sources: sources.results, runs: runs.results, errors: errors.results, now: Math.floor(Date.now() / 1000) },
      200,
      60,
    )
  }
  if (url.pathname === '/history/search' && request.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 60)
    if (!q) return json({ results: [] })
    const computed = await env.DB.prepare("SELECT value FROM meta WHERE key = 'similarity_computed_at'").first()
    let results
    if (/^\d{1,12}$/.test(q)) {
      results = (await env.DB.prepare('SELECT profile_id, name, replays, uploads, last_match FROM profiles WHERE profile_id = ?').bind(Number(q)).all()).results
    } else {
      const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`
      results = (
        await env.DB.prepare(
          "SELECT profile_id, name, replays, uploads, last_match FROM profiles WHERE name LIKE ? ESCAPE '\\' ORDER BY replays DESC LIMIT 20",
        )
          .bind(like)
          .all()
      ).results
    }
    // Contas que entraram depois do último cálculo. Por id: direto nas impressões digitais (pelo índice). Por nome: na
    // tabela tracked (uma linha por conta), em vez de varrer as impressões digitais, a maior tabela do banco.
    if (!results.length) {
      if (/^\d{1,12}$/.test(q)) {
        const id = Number(q)
        const replays = (await storedCounts(env, [id])).get(id)
        results = replays ? [{ profile_id: id, name: await storedName(env, id), replays, uploads: 0, last_match: null }] : []
      } else {
        const found = (
          await env.DB.prepare("SELECT profile_id, name FROM tracked WHERE name LIKE ? ESCAPE '\\' LIMIT 20")
            .bind(`%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`)
            .all()
        ).results
        if (found.length) {
          const n = await storedCounts(env, found.map((f) => f.profile_id))
          results = found
            .filter((f) => n.get(f.profile_id))
            .map((f) => ({ profile_id: f.profile_id, name: f.name, replays: n.get(f.profile_id), uploads: 0, last_match: null }))
            .sort((a, b) => b.replays - a.replays)
        }
        // Último recurso (conta que só aparece em replays enviados pelo site): só os envios têm nome em players (índice
        // parcial), e os ainda não movidos têm id negativo (chave primária). Nada varre a tabela inteira.
        if (!results.length) {
          const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`
          const pages = await Promise.all([
            env.DB.prepare(
              `SELECT profile_id, name, COUNT(*) AS replays FROM fingerprints
               WHERE match_id < 0 AND match_id ${NOT_MOVED} AND name LIKE ? ESCAPE '\\' AND +profile_id IS NOT NULL GROUP BY +profile_id LIMIT 20`,
            )
              .bind(like)
              .all(),
            ...(await printDbs(env)).map((db) =>
              db
                .prepare("SELECT profile_id, name, COUNT(*) AS replays FROM players WHERE name IS NOT NULL AND name LIKE ? ESCAPE '\\' GROUP BY profile_id LIMIT 20")
                .bind(like)
                .all(),
            ),
          ])
          const by = new Map()
          for (const r of pages.flatMap((x) => x.results)) by.set(r.profile_id, { ...r, uploads: 0, last_match: null, replays: r.replays + (by.get(r.profile_id)?.replays ?? 0) })
          results = [...by.values()].sort((a, b) => b.replays - a.replays).slice(0, 20)
        }
      }
    }
    return json({ results, computedAt: computed ? Number(computed.value) : null }, 200, 60)
  }
  if (url.pathname === '/history/we/replays' && request.method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').map(Number).filter((n) => Number.isSafeInteger(n) && n > 0)
    const profile = Number(url.searchParams.get('profile')) || 0
    const max = profile ? WE_PROFILE_BATCH : WE_BATCH
    if (!ids.length || ids.length > max) return json({ error: `de 1 a ${max} ids` }, 400)
    if (profile) return weProfileReplays(env, profile, ids)
    let files
    try {
      files = await weReplayFiles(ids)
    } catch (err) {
      // Falha da World's Edge (429/5xx depois das novas tentativas): 502 com o motivo, não um 500 nosso.
      return json({ error: err instanceof Error ? err.message : String(err) }, 502)
    }
    const available = {}
    for (const [id, f] of files) available[id] = f.size
    return json({ available }, 200, 300)
  }
  const weMatches = url.pathname.match(/^\/history\/we\/matches\/(\d{1,12})$/)
  if (weMatches && request.method === 'GET') {
    try {
      return json({ rows: await weMatchRows(Number(weMatches[1])) }, 200, 120)
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 502)
    }
  }
  const weReplay = url.pathname.match(/^\/history\/we\/replay\/(\d{1,12})$/)
  if (weReplay && request.method === 'GET') {
    const id = Number(weReplay[1])
    let f
    try {
      f = (await weReplayFiles([id])).get(id)
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 502)
    }
    if (!f) return json({ error: 'sem replay na World\'s Edge' }, 404)
    let blob = await fetch(f.url)
    if (!blob.ok && blob.status >= 500) blob = await fetch(f.url)
    if (!blob.ok) return json({ error: `World's Edge respondeu ${blob.status}` }, 502)
    return new Response(blob.body, {
      headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' },
    })
  }
  if (url.pathname === '/history/hotkeys' && request.method === 'GET') {
    // Padrão de hotkeys de todas as contas comparáveis (o site calcula as mais parecidas com um jogador).
    const [{ results }, computed] = await Promise.all([
      env.DB.prepare('SELECT profile_id, name, replays, data FROM hotkeys').all(),
      env.DB.prepare("SELECT value FROM meta WHERE key = 'similarity_computed_at'").first(),
    ])
    const accounts = results.map((r) => [r.profile_id, r.name, r.replays, JSON.parse(r.data)])
    // Lista vazia (tabela sendo recalculada) não fica em cache: assim que o cálculo voltar, o site já vê.
    return json({ accounts, computedAt: computed ? Number(computed.value) : null }, 200, accounts.length ? 600 : 0)
  }
  if (url.pathname === '/history/behavior' && request.method === 'GET') {
    // Impressão digital completa de comportamento de cada conta comparável (o Smurf Detector com uma conta só compara a
    // análise ao vivo com todas). A lista é montada como texto, sem JSON.parse de cada linha, para poupar CPU.
    const [{ results }, computed] = await Promise.all([
      env.DB.prepare('SELECT b.profile_id, b.name, b.replays, b.data, r.country FROM behavior b LEFT JOIN regions r ON r.profile_id = b.profile_id').all(),
      env.DB.prepare("SELECT value FROM meta WHERE key = 'similarity_computed_at'").first(),
    ])
    // [id, nome, replays, impressão digital, país do perfil ou null] (o país filtra a lista de parecidos no site).
    const accounts = results
      .map((r) => `[${r.profile_id},${JSON.stringify(r.name)},${r.replays},${r.data},${JSON.stringify(r.country ?? null)}]`)
      .join(',')
    return new Response(`{"accounts":[${accounts}],"computedAt":${computed ? Number(computed.value) : null}}`, {
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': results.length ? 'public, max-age=3600' : 'no-store' },
    })
  }
  if (url.pathname === '/history/behavior.bin' && request.method === 'GET') {
    // Índice de comportamento em binário (packages/parser/src/behaviorIndex.ts), em pedaços base64 na tabela blobs. Com
    // ?v=<data do cálculo> a resposta não muda nunca: fica em cache por um ano no navegador e na borda.
    const [{ results }, at] = await env.DB.batch([
      env.DB.prepare("SELECT data FROM blobs WHERE name = 'behavior' ORDER BY part"),
      env.DB.prepare("SELECT value FROM meta WHERE key = 'behavior_blob_at'"),
    ])
    if (!results.length) return json({ error: 'índice binário ainda não calculado' }, 404)
    const bin = atob(results.map((r) => r.data).join(''))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const version = at.results[0]?.value ?? null
    const immutable = version !== null && url.searchParams.get('v') === version
    return new Response(bytes, {
      headers: {
        ...CORS,
        'Content-Type': 'application/gzip',
        'X-Behavior-Version': String(version ?? ''),
        'Access-Control-Expose-Headers': 'X-Last-Good, X-Behavior-Version',
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=600',
      },
    })
  }
  if (url.pathname === '/history/suspicious' && request.method === 'GET') {
    const row = await env.DB.prepare("SELECT key, value FROM meta WHERE key IN ('suspicious_pairs', 'behavior_blob_at')").all()
    const byKey = Object.fromEntries(row.results.map((r) => [r.key, r.value]))
    return json({ ...(parseMeta(byKey.suspicious_pairs) ?? { computedAt: null, pairs: [] }), behaviorVersion: byKey.behavior_blob_at ?? null }, 200, 600)
  }
  const similar = url.pathname.match(/^\/history\/similar\/(\d{1,12})$/)
  if (similar && request.method === 'GET') {
    const id = Number(similar[1])
    const [[profile, rows, computed], counts] = await Promise.all([env.DB.batch([
      env.DB.prepare('SELECT profile_id, name, replays, uploads, last_match, civs, self_score FROM profiles WHERE profile_id = ?').bind(id),
      // Lista em uma linha por conta (similar_lists), da mais parecida para a menos.
      env.DB.prepare(
        `SELECT j.key AS rank, json_extract(j.value, '$[0]') AS other_id, json_extract(j.value, '$[1]') AS score,
                json_extract(j.value, '$[2]') AS together, p.name, p.replays, p.uploads, p.last_match, p.self_score, r.country
         FROM similar_lists s, json_each(s.data) j LEFT JOIN profiles p ON p.profile_id = json_extract(j.value, '$[0]')
         LEFT JOIN regions r ON r.profile_id = json_extract(j.value, '$[0]')
         WHERE s.profile_id = ? ORDER BY j.key LIMIT 20`,
      ).bind(id),
      env.DB.prepare("SELECT key, value FROM meta WHERE key IN ('similarity_computed_at', 'similarity_compared')"),
    ]), storedCounts(env, [id])])
    const meta = Object.fromEntries(computed.results.map((r) => [r.key, Number(r.value)]))
    const p = profile.results[0] ?? null
    const list = rows.results
    return json(
      {
        profileId: id,
        profile: p ? { ...p, civs: p.civs ? JSON.parse(p.civs) : {} } : null,
        storedReplays: counts.get(id) ?? 0,
        name: p?.name ?? (counts.get(id) ? await storedName(env, id) : null),
        computedAt: meta.similarity_computed_at ?? null,
        compared: meta.similarity_compared ?? null,
        similar: list,
        region: await regionOf(env, id),
      },
      200,
      list.length ? 300 : 60,
    )
  }
  if (url.pathname === '/history/upload' && request.method === 'POST') {
    const { text } = await readBody(request, url, MAX_UPLOAD_BYTES)
    if (text === null) return json({ error: 'envio grande demais' }, 413)
    let body
    try {
      body = JSON.parse(text)
    } catch {
      return json({ error: 'JSON inválido' }, 400)
    }
    const guid = typeof body.guid === 'string' && /^[\w{}-]{8,80}$/.test(body.guid) ? body.guid : null
    const prints = Array.isArray(body.fingerprints) ? body.fingerprints : []
    const okPrint = (f) =>
      f && Number.isInteger(f.slot) && f.slot >= 1 && f.slot <= 12 && f.data && typeof f.data === 'object' && f.data.features &&
      Array.isArray(f.data.features.mix) && (f.data.profileId === null || Number.isSafeInteger(f.data.profileId))
    if (!guid || !prints.length || prints.length > 12 || !prints.every(okPrint) || !Number.isInteger(body.version))
      return json({ error: 'envio inválido' }, 400)
    // Versão do parser do site que leu o replay (sites antigos não mandam: versão 1).
    const parser = Number.isInteger(body.parser) && body.parser >= 1 && body.parser < 1000 ? body.parser : 1
    const known = await env.DB.prepare(
      'SELECT g.match_id, COALESCE(p.version, 1) AS parser FROM match_guids g LEFT JOIN match_parser p ON p.match_id = g.match_id WHERE g.guid = ?',
    )
      .bind(guid)
      .first()
    // Já no banco. Só um envio anterior pelo site, lido por um parser mais velho, é substituído (o coletor reprocessa
    // as partidas dele sozinho).
    const replace = known && known.match_id < 0 && known.parser < parser
    // Id da partida no jogo, quando o site sabe (análise ao vivo): liga o envio à partida, para a próxima análise da
    // conta achar a impressão digital no banco em vez de baixar o replay de novo.
    const realId = Number.isSafeInteger(body.matchId) && body.matchId > 0 ? body.matchId : null
    const linkReal = (mid) =>
      env.DB.prepare('INSERT OR REPLACE INTO upload_matches (match_id, real_id) VALUES (?, ?)').bind(mid, realId)
    if (known && !replace) {
      if (realId && known.match_id < 0) await linkReal(known.match_id).run()
      return json({ status: 'exists', matchId: known.match_id })
    }
    if (!replace) {
      // Envios do site têm id negativo: a contagem pela chave primária lê só os envios. A versão antiga (replay_file =
      // 'upload') varria a tabela de partidas inteira a cada envio e gastou 8 dos 10 milhões de linhas lidas em 20/12.
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM matches WHERE match_id < 0').first()
      if (count.n >= MAX_UPLOADS) return json({ error: 'limite de envios atingido' }, 507)
    }
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(guid)))
    let matchId = 0
    for (let i = 0; i < 6; i++) matchId = matchId * 256 + hash[i]
    matchId = replace ? known.match_id : -(matchId || 1)
    const now = Math.floor(Date.now() / 1000)
    const players = prints.map((f) => ({ profileId: f.data.profileId, name: String(f.data.name ?? '').slice(0, 80), god: '', team: null, win: null }))
    const start = Number.isInteger(body.start) && body.start > 1.6e9 && body.start <= now ? body.start : now
    // As impressões digitais primeiro (outro banco): se a segunda gravação falhar, o próximo envio do mesmo replay repete.
    if (replace) await removePrints(env, matchId)
    const shard = (await printDbs(env)).at(-1)
    const packed = packPlayers(prints.map((f) => ({ slot: f.slot, profileId: f.data.profileId, god: null, text: encodeFingerprint(f.data) })))
    await shard.batch([
      shard
        .prepare('INSERT OR REPLACE INTO prints (match_id, start, upload, version, saved_at, data) VALUES (?, ?, 1, ?, ?, ?)')
        .bind(matchId, start, body.version, now, packed),
      ...prints
        .filter((f) => f.data.profileId !== null)
        .map((f) =>
          shard
            .prepare('INSERT OR REPLACE INTO players (profile_id, start, match_id, name) VALUES (?, ?, ?, ?)')
            .bind(f.data.profileId, start, matchId, String(f.data.name ?? '').slice(0, 80)),
        ),
    ])
    const stmts = [
      env.DB.prepare('INSERT OR REPLACE INTO match_guids (guid, match_id) VALUES (?, ?)').bind(guid, matchId),
      env.DB.prepare('INSERT OR REPLACE INTO match_parser (match_id, version, checked_at) VALUES (?, ?, ?)').bind(matchId, parser, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, build, collected_at)
         VALUES (?, ?, ?, ?, NULL, ?, 'upload', 'parsed', ?, ?)`,
      ).bind(
        matchId,
        start,
        String(body.map ?? '').slice(0, 80),
        Number.isFinite(body.durationSecs) ? Math.round(body.durationSecs) : null,
        JSON.stringify(players),
        Number.isInteger(body.build) ? body.build : null,
        now,
      ),
      ...(realId ? [linkReal(matchId)] : []),
    ]
    await env.DB.batch(stmts)
    return json({ status: replace ? 'replaced' : 'saved', matchId })
  }
  if (url.pathname === '/history/vitals' && request.method === 'POST') {
    // Web Vitals e erros mandados pelo site (erros: até 3 por visita).
    const text = await request.text()
    if (text.length > 2000) return json({ error: 'grande demais' }, 413)
    let b
    try {
      b = JSON.parse(text)
    } catch {
      return json({ error: 'JSON inválido' }, 400)
    }
    const day = new Date().toISOString().slice(0, 10)
    const device = b.device === 'mobile' ? 'mobile' : 'desktop'
    const stmts = []
    for (const [metric, step, max] of VITALS) {
      const v = Number(b[metric])
      if (!Number.isFinite(v) || v < 0) continue
      const bucket = Math.min(max, Math.round(v / step) * step)
      stmts.push(
        env.DB.prepare('INSERT INTO vitals (day, metric, bucket, n) VALUES (?, ?, ?, 1) ON CONFLICT (day, metric, bucket) DO UPDATE SET n = n + 1').bind(
          day,
          `${metric}:${device}`,
          bucket,
        ),
      )
    }
    if (typeof b.error === 'string' && b.error.trim())
      stmts.push(
        env.DB.prepare('INSERT INTO site_errors (day, message, n) VALUES (?, ?, 1) ON CONFLICT (day, message) DO UPDATE SET n = n + 1').bind(
          day,
          b.error.trim().slice(0, 160),
        ),
      )
    if (stmts.length) await env.DB.batch(stmts)
    return json({ ok: true })
  }
  if (url.pathname === '/history/health' && request.method === 'GET') {
    const since = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)
    const [vitals, errors, runs, meta] = await env.DB.batch([
      env.DB.prepare('SELECT metric, bucket, SUM(n) AS n FROM vitals WHERE day >= ? GROUP BY metric, bucket ORDER BY metric, bucket').bind(since),
      env.DB.prepare('SELECT message, SUM(n) AS n FROM site_errors WHERE day >= ? GROUP BY message ORDER BY n DESC LIMIT 8').bind(since),
      env.DB.prepare('SELECT status, started_at, error_log FROM runs ORDER BY id DESC LIMIT 10'),
      env.DB.prepare("SELECT key, value FROM meta WHERE key IN ('similarity_computed_at', 'collector_totals')"),
    ])
    // p75 de cada métrica, a partir do histograma.
    const p75 = {}
    const samples = {}
    const by = new Map()
    for (const r of vitals.results) by.set(r.metric, [...(by.get(r.metric) ?? []), r])
    for (const [metric, rows] of by) {
      const total = rows.reduce((a, r) => a + r.n, 0)
      let acc = 0
      for (const r of rows) {
        acc += r.n
        if (acc >= total * 0.75) {
          p75[metric] = r.bucket
          break
        }
      }
      samples[metric] = total
    }
    let failing = 0
    for (const r of runs.results) {
      if (r.status !== 'error') break
      failing++
    }
    const m = Object.fromEntries(meta.results.map((r) => [r.key, r.value]))
    let usage = null
    try {
      usage = m.collector_totals ? JSON.parse(m.collector_totals).usage ?? null : null
    } catch {}
    return json(
      {
        p75,
        samples,
        errors: errors.results,
        collector: { failing, last: runs.results[0] ?? null },
        similarityAt: m.similarity_computed_at ? Number(m.similarity_computed_at) : null,
        usage,
        now: Math.floor(Date.now() / 1000),
      },
      200,
      300,
    )
  }
  const track = url.pathname.match(/^\/history\/track\/(\d{1,12})$/)
  if (track && request.method === 'POST') {
    const id = Number(track[1])
    // Conta já acompanhada como semente ou do site (o caso comum: a mesma conta analisada de novo): nada a fazer, sem
    // contar as contas do site (até 3 mil linhas lidas por chamada).
    const cur = await env.DB.prepare('SELECT source FROM tracked WHERE profile_id = ?').bind(id).first()
    if (cur && (cur.source === 'seed' || cur.source === 'site')) return json({ ok: true })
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

const sha256Hex = async (text) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * Senha dos relatórios. O site manda a chave SHA-256("relatorios:" + senha), e aqui só fica o SHA-256 dessa chave. A senha
 * inicial foi sorteada com 80 bits, então não dá para descobri-la pelo hash. Para trocar: secret REPORTS_PASSWORD do
 * repositório (docs/historico.md).
 */
const REPORTS_KEY_HASH = '603e3dd85ea53502f9feb8afd02fbb38226542bf21520a5a3a4ec5d0b00a40cf'

/** null se a chave confere; senão, a resposta de erro. */
async function reportsDenied(request, env) {
  const key = request.headers.get('Authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
  if (!key) return json({ error: 'relatório protegido por senha' }, 401)
  // Antes de conferir a chave, para o limite valer também contra quem tenta adivinhar a senha.
  if (env.REPORTS_LIMIT) {
    const { success } = await env.REPORTS_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'sem-ip' })
    if (!success) return json({ error: 'muitas tentativas; espere um minuto' }, 429)
  }
  const expected = env.REPORTS_PASSWORD ? await sha256Hex(await sha256Hex(`relatorios:${env.REPORTS_PASSWORD.trim()}`)) : REPORTS_KEY_HASH
  return (await sha256Hex(key)) === expected ? null : json({ error: 'senha incorreta' }, 401)
}

async function reports(request, url, env) {
  if (request.method === 'GET') {
    const denied = await reportsDenied(request, env)
    if (denied) return denied
    if (url.pathname === '/reports/check') return json({ ok: true })
  }
  if (!env.DB) return json({ error: 'banco de relatórios não configurado' }, 503)
  const one = url.pathname.match(/^\/reports\/([a-z0-9]{12})$/)
  if (one && request.method === 'GET') {
    const r = await env.DB.prepare('SELECT id, kind, title, created_at, data FROM reports WHERE id = ?').bind(one[1]).first()
    if (!r) return json({ error: 'relatório não encontrado' }, 404)
    // O conteúdo já é JSON: monta a resposta sem fazer parse (economiza CPU do plano grátis). Os novos ficam em gzip.
    const head = JSON.stringify({ id: r.id, kind: r.kind, title: r.title, created_at: r.created_at })
    return new Response(reportBody(head, r.data), {
      headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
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
    return json({ reports: results })
  }
  if (request.method === 'POST') {
    const kind = url.searchParams.get('kind')
    if (kind !== 'replay' && kind !== 'smurf') return json({ error: 'tipo de relatório inválido' }, 400)
    const title = (url.searchParams.get('title') || '').slice(0, 200) || 'Relatório'
    const { text, gz } = await readBody(
      request,
      url,
      url.searchParams.get('gz') === '1' ? MAX_REPORT_TEXT : MAX_REPORT_BYTES,
      // Em base64 o gzip cresce 4/3.
      Math.floor((MAX_REPORT_BYTES * 3) / 4),
    )
    if (text === null) return json({ error: 'relatório grande demais' }, 413)
    if (!/^\{[\s\S]*\}$/.test(text.trim())) return json({ error: 'o relatório deve ser um objeto JSON' }, 400)
    const id = await reportId(kind, text)
    // Guardado comprimido quando o site mandou gzip (~6x menor no banco).
    const stored = gz ? `gz:${toBase64(gz)}` : text
    const res = await env.DB.prepare(
      `INSERT INTO reports (id, kind, title, created_at, size, data)
       SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM reports) < ?
       ON CONFLICT (id) DO NOTHING`,
    )
      .bind(id, kind, title, Math.floor(Date.now() / 1000), text.length, stored, MAX_REPORTS)
      .run()
    if (!res.meta?.changes) {
      const exists = await env.DB.prepare('SELECT 1 AS ok FROM reports WHERE id = ?').bind(id).first()
      if (!exists) return json({ error: 'limite de relatórios salvos atingido' }, 507)
    }
    return json({ id })
  }
  return json({ error: 'not found' }, 404)
}

/**
 * Cron Trigger (wrangler.toml, de hora em hora): dispara o workflow "Coletar histórico" no GitHub. Substitui o passo
 * que deixava a máquina do GitHub parada em sleep até a próxima hora. Só age com o secret GITHUB_DISPATCH_TOKEN (token
 * fine-grained do repositório com Actions: Read and write); sem ele, a corrente antiga do workflow continua valendo.
 */
async function dispatchCollector(env) {
  if (!env.GITHUB_DISPATCH_TOKEN) return 'sem GITHUB_DISPATCH_TOKEN'
  const repo = env.GITHUB_REPO || 'forkxx/AOM-Parse'
  const gh = (path, init = {}) =>
    fetch(`https://api.github.com/repos/${repo}/actions/workflows/collector.yml${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'aom-parse-proxy',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    })
  // Já tem coleta rodando ou na fila? Então não empilha outra.
  for (const status of ['in_progress', 'queued']) {
    const res = await gh(`/runs?status=${status}&per_page=1`)
    if (res.ok && (await res.json()).total_count > 0) return `coleta ${status}`
  }
  const res = await gh('/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) })
  return res.ok ? 'disparada' : `GitHub respondeu ${res.status}`
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(dispatchCollector(env).then((r) => console.log(`Coleta: ${r}`)))
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS })
    }
    // Cache na borda da Cloudflare (Cache API): o Cache-Control sozinho não guarda resposta de Worker. As listas do
    // banco (behavior, hotkeys, similar...) só mudam uma vez por dia, e os replays da World's Edge nunca mudam.
    const edge = request.method === 'GET' && typeof caches !== 'undefined' && EDGE_CACHED.some((re) => re.test(url.pathname))
    if (edge) {
      const hit = await caches.default.match(request)
      if (hit) return hit
    }
    let res = await route(request, url, env)
    if (edge && LAST_GOOD.test(url.pathname)) res = await lastGood(url, res, ctx)
    if (edge && res.status === 200 && /public, max-age=\d+/.test(res.headers.get('Cache-Control') || '')) {
      const put = caches.default.put(request, res.clone())
      if (ctx && ctx.waitUntil) ctx.waitUntil(put)
      else await put
    }
    return res
  },
}

/**
 * Listas do banco que nunca devem sumir do site: a última resposta boa (lista cheia) fica guardada na borda por 30 dias,
 * à parte do cache normal. Se o D1 falhar (cota de leitura do dia estourada, erro 5xx) ou devolver a lista vazia
 * (cálculo diário no meio), o Worker serve essa cópia, marcada com X-Last-Good (a data em que foi guardada).
 */
const LAST_GOOD = /^\/history\/(behavior|hotkeys|collector|similar\/\d+)$/
const LAST_GOOD_SECS = 30 * 86400
/** Uma resposta é "boa" quando é 200 e o Worker a deixou em cache por 5 minutos ou mais (as vazias ficam menos). */
const isGood = (res, url) =>
  res.status === 200 && (url.pathname === '/history/collector' || Number((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] ?? 0) >= 300)

async function lastGood(url, res, ctx) {
  // A chave ignora o ?v= do site: qualquer versão do endereço usa a mesma cópia.
  const key = new Request(`${url.origin}/__last-good${url.pathname}`)
  if (isGood(res, url)) {
    const headers = new Headers(res.headers)
    headers.set('Cache-Control', `public, max-age=${LAST_GOOD_SECS}`)
    headers.set('X-Last-Good', String(Math.floor(Date.now() / 1000)))
    const put = res
      .clone()
      .text()
      .then((body) => caches.default.put(key, new Response(body, { status: 200, headers })))
      .catch(() => {})
    if (ctx && ctx.waitUntil) ctx.waitUntil(put)
    else await put
    return res
  }
  const saved = await caches.default.match(key).catch(() => null)
  if (!saved) return res
  const headers = new Headers(saved.headers)
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
  // Na borda por 5 minutos: durante a falha, o D1 não é consultado a cada visita.
  headers.set('Cache-Control', 'public, max-age=300')
  return new Response(saved.body, { status: 200, headers })
}

/** Caminhos guardados na borda, pelo tempo do Cache-Control de cada um. Relatórios nunca: a borda não confere a senha. */
const EDGE_CACHED = [
  /^\/history\/(behavior|hotkeys|stats|collector|search|health)$/,
  /^\/history\/(similar|profile|names)\/\d+$/,
  /^\/history\/we\/(replays|replay\/\d+|matches\/\d+)$/,
]

async function route(request, url, env) {
  {
    if (url.pathname.startsWith('/history/') || url.pathname === '/reports' || url.pathname.startsWith('/reports/')) {
      try {
        return await (url.pathname.startsWith('/history/') ? history : reports)(request, url, env)
      } catch (err) {
        if (isWriteLimit(err)) return writeLimitResponse(err)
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
  }
}
