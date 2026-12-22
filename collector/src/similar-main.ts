/**
 * Entrada do cálculo diário (workflow "Calcular semelhanças"). Lê as impressões digitais da versão atual (as novas pela
 * API do D1, as antigas do cache do workflow), compara todas as contas em paralelo e grava só o que mudou.
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { countryMap } from './country.js'
import { encodeBehaviorIndex } from '@aom-parse/parser'
import { d1, d1Usage, D1_FREE, findD1, READ_RESERVE, spentLine, type Db } from './db.js'
import { loadRows, saveCache } from './load-rows.js'
import { openPrints } from './prints.js'
import { computeSimilarityParallel } from './similarity-parallel.js'
import { buildHealth, suspiciousPairs } from './daily-extras.js'
import { computeRegions, diffSql, regionTable, similarityTables, type TableRows } from './similarity.js'
import { cachedState, readTablesCache, saveTablesCache, stateOf, TABLES_STATE_KEY } from './tables-cache.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const db = d1(token, account, databaseId)

// Freio de leitura: se a cota de leitura do dia já está no fim, o cálculo espera o dia seguinte, em vez de estourar a
// cota e deixar o site sem o banco (listas de parecidos, perfis) até a meia-noite UTC.
const before = await d1Usage(token, account)
if (before && before.rowsRead >= D1_FREE.rowsRead * READ_RESERVE) {
  console.log(
    `::warning::Cálculo adiado: o banco já leu ${before.rowsRead} das ${D1_FREE.rowsRead} linhas de hoje. As listas de ontem continuam no site.`,
  )
  process.exit(0)
}

const tRead = Date.now()
const loaded = await loadRows(db, await openPrints(token, account, db), env.FINGERPRINT_CACHE, undefined, env.FULL_READ === '1')
const rows = loaded.rows
const readSecs = Math.round((Date.now() - tRead) / 1000)

/** Estado atual de uma tabela calculada. */
async function readAll(t: TableRows): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  // Paginação pela chave (não por OFFSET): no D1, cada linha pulada pelo OFFSET conta como lida.
  const pk = t.cols.slice(0, t.pk)
  const order = pk.join(', ')
  let last: unknown[] | null = null
  for (;;) {
    const where = last ? `WHERE (${order}) > (${pk.map(() => '?').join(', ')})` : ''
    const page = await db.query(`SELECT ${t.cols.join(', ')} FROM ${t.table} ${where} ORDER BY ${order} LIMIT 2000`, (last ?? []) as Parameters<Db['query']>[1])
    out.push(...page)
    if (page.length < 2000) return out
    const end = page[page.length - 1]!
    last = pk.map((c) => end[c])
  }
}

/** Ordem de gravação quando a cota não dá para tudo: o site baixa behavior e hotkeys inteiros; as outras aceitam gravação parcial. */
const PRIORITY = ['behavior', 'hotkeys', 'similar_lists', 'profiles', 'regions']
/** Tabelas que podem ser gravadas em parte (conta a conta): o que não couber hoje entra amanhã. */
const PARTIAL = new Set(['similar_lists', 'profiles', 'regions'])
/** Escritas por linha, medidas no D1: 1, mais 1 por índice secundário (profiles tem o do nome). */
const PER_ROW: Record<string, number> = { profiles: 2 }
const perRow = (table: string) => PER_ROW[table] ?? 1

const t = Date.now()
const result = await computeSimilarityParallel(rows)
const compareSecs = Math.round((Date.now() - t) / 1000)
const now = Math.floor(Date.now() / 1000)
// Grava o cache logo depois do cálculo: mesmo se a gravação no banco falhar, a próxima execução não relê tudo.
saveCache(env.FINGERPRINT_CACHE, loaded.cache)
const tables: TableRows[] = similarityTables(result, now)

// Região pelo servidor: precisa do país de todo jogador, do dump semanal do ranking (baixado pelo workflow, em cache).
const dump = env.LEADERBOARD_DUMP
let regionLine = 'Regiões: sem o dump do ranking (LEADERBOARD_DUMP)'
let countries = new Map<number, string>()
if (dump && existsSync(dump)) {
  countries = countryMap(gunzipSync(readFileSync(dump)).toString('utf8'))
  const regions = computeRegions(rows, countries)
  tables.push(regionTable(regions))
  const withEstimate = regions.filter((r) => r.zone).length
  const mismatch = regions.filter((r) => r.consistent === false && r.confidence !== 'baixa').length
  regionLine = `Regiões: ${regions.length} contas, ${withEstimate} com estimativa, ${mismatch} com confiança média/alta que não batem com a bandeira (${countries.size} países no dump)`
}

const usage = await d1Usage(token, account)
/** Escritas guardadas para o índice em binário e as linhas de meta: uma tabela gravada em parte usava tudo o que
 * sobrava da cota e o índice nunca era gravado (o site baixava o JSON de 7 MB em vez de ~1 MB). */
const BLOB_RESERVE = 200
let room = usage ? D1_FREE.rowsWritten * 0.97 - usage.rowsWritten - BLOB_RESERVE : Infinity
const diffs: { table: string; sql: string[]; written: number; deleted: number; rows: number; partial: boolean }[] = []
const chosen: typeof diffs = []
const skipped: string[] = []
const states = new Map<string, Record<string, unknown>[]>()
// Estado atual das tabelas: do cache do workflow quando a marca do banco confere; senão, lido do banco.
const tablesCache = readTablesCache(env.TABLES_CACHE)
const [mark] = await db.query('SELECT value FROM meta WHERE key = ?', [TABLES_STATE_KEY])
let stateReads = 0
const fromCache: string[] = []
for (const tb of tables) {
  const hit = cachedState(tablesCache, mark?.value, tb.table)
  if (hit) {
    states.set(tb.table, hit)
    fromCache.push(tb.table)
  } else {
    const rows = await readAll(tb)
    stateReads += rows.length
    states.set(tb.table, rows)
  }
}
for (const name of PRIORITY) {
  const tb = tables.find((x) => x.table === name)
  if (!tb) continue
  const full = diffSql(tb, states.get(name)!)
  const cost = (full.written + full.deleted) * perRow(name)
  if (cost <= room) {
    diffs.push({ table: name, rows: tb.rows.length, ...full })
    chosen.push(diffs[diffs.length - 1]!)
    room -= cost
  } else if (PARTIAL.has(name) && room > 0) {
    const part = diffSql(tb, states.get(name)!, { maxCost: room, perRow: perRow(name) })
    diffs.push({ table: name, rows: tb.rows.length, ...part })
    chosen.push(diffs[diffs.length - 1]!)
    room -= (part.written + part.deleted) * perRow(name)
  } else {
    diffs.push({ table: name, rows: tb.rows.length, ...full })
    if (cost > 0) skipped.push(name)
  }
}
if (skipped.length) console.log(`::warning::Cota do D1 apertada (já usadas ${usage?.rowsWritten} de ${D1_FREE.rowsWritten}). Ficaram para amanhã: ${skipped.join(', ')}.`)

room += BLOB_RESERVE

const statements = chosen.flatMap((d) => d.sql)

// Índice de comportamento em binário (o site baixa em /history/behavior.bin): ~25 pedaços de texto, poucas escritas.
const behaviorEntries = result.behavior.map((b) => ({ profileId: b.profileId, name: b.name, replays: b.replays, country: countries.get(b.profileId) ?? null, features: b.data }))
const blob = gzipSync(encodeBehaviorIndex(behaviorEntries, now)).toString('base64')
const PART = 45_000
const parts = Math.ceil(blob.length / PART)
const behaviorJsonBytes = Buffer.byteLength(JSON.stringify(result.behavior.map((b) => [b.profileId, b.name, b.replays, b.data, null])))
if (chosen.some((d) => d.table === 'behavior') && parts * 2 <= room) {
  for (let i = 0; i < parts; i++)
    statements.push(`INSERT OR REPLACE INTO blobs (name, part, data) VALUES ('behavior', ${i}, '${blob.slice(i * PART, (i + 1) * PART)}');`)
  statements.push(`DELETE FROM blobs WHERE name = 'behavior' AND part >= ${parts};`)
  statements.push(`INSERT OR REPLACE INTO meta (key, value) VALUES ('behavior_blob_at', '${now}');`)
  room -= parts * 2 + 2
}

// Pares mais suspeitos da base e leitura por versão do jogo (alarme de patch novo): uma linha de meta cada.
const pairs = suspiciousPairs(result, 50)
const health = await buildHealth(db, now)
const meta = (key: string, value: string) => `INSERT OR REPLACE INTO meta (key, value) VALUES ('${key}', '${value.replace(/'/g, "''")}');`
statements.push(meta('suspicious_pairs', JSON.stringify({ computedAt: now, pairs })))
statements.push(meta('builds_health', JSON.stringify(health)))

// A data do cálculo só muda quando as listas que o site baixa foram gravadas.
if (chosen.some((d) => d.table === 'behavior')) statements.push(meta('similarity_computed_at', String(now)), meta('similarity_compared', String(result.compared)))
// Marca do estado gravado: antes de tudo uma marca provisória (uma gravação que falhe no meio não pode bater com nenhum
// cache) e a definitiva por último, que só fica no banco se todos os comandos deram certo.
const stateAt = `${now}-${process.env.GITHUB_RUN_ID ?? 'local'}`
statements.unshift(meta(TABLES_STATE_KEY, `gravando-${stateAt}`))
statements.push(meta(TABLES_STATE_KEY, stateAt))
for (const sql of statements) await db.query(sql)
// Estado de cada tabela depois da gravação. Uma tabela gravada só em parte fica fora (é relida no próximo cálculo).
const nextStates: Record<string, Record<string, unknown>[]> = {}
for (const d of diffs) {
  const tb = tables.find((x) => x.table === d.table)!
  if (!chosen.includes(d)) nextStates[d.table] = states.get(d.table)!
  else if (!d.partial) nextStates[d.table] = stateOf(tb)
}
saveTablesCache(env.TABLES_CACHE, stateAt, nextStates)

const diffLines = diffs.map(
  (d) => `${d.table}: ${chosen.includes(d) ? `${d.written} gravadas, ${d.deleted} apagadas${d.partial ? ' (parcial: o resto amanhã)' : ''}` : 'adiada'} (de ${d.rows})`,
)
const lines = [
  `Impressões digitais: ${rows.length} (${loaded.fetched} lidas do banco${loaded.full ? ', leitura completa' : ', o resto do cache'}; ${readSecs}s)`,
  `Contas: ${result.profiles.length} (${result.compared} com partidas suficientes para comparar)`,
  `Pares guardados: ${result.similar.length}`,
  regionLine,
  `Estado das tabelas: ${fromCache.length ? `do cache (${fromCache.join(', ')})` : 'sem cache'}${stateReads ? `; ${stateReads} linhas lidas do banco` : ''}`,
  `Linhas alteradas: ${diffLines.join('; ')}`,
  `Índice de comportamento: ${(behaviorJsonBytes / 1e6).toFixed(2)} MB em JSON → ${((blob.length * 3) / 4 / 1e6).toFixed(2)} MB em binário (gzip), ${parts} pedaços`,
  `Pares suspeitos: ${pairs.length}; builds com alarme: ${health.alarms.map((a) => a.build).join(', ') || 'nenhum'}`,
  `Tempo da comparação: ${compareSecs}s em ${result.threads} threads; ${statements.length} comandos gravados`,
  `Custo no D1 deste cálculo: ${spentLine(db) ?? 'indisponível'}`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `### Semelhanças\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`, { flag: 'a' })
// Alarme de patch novo: o workflow abre uma issue com estes dados.
if (env.GITHUB_OUTPUT && health.alarms.length) {
  const text = health.alarms
    .map((a) => `- Build ${a.build}: ${a.errors} de ${a.total} replays com erro nos últimos 7 dias. Primeiro erro: ${a.firstError ?? '?'}. Partidas: ${a.examples.join(', ')}`)
    .join('\n')
  appendFileSync(env.GITHUB_OUTPUT, `patch_alarm<<EOF\n${text}\nEOF\n`)
}
