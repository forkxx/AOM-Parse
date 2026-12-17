/**
 * Entrada do cálculo diário (workflow "Calcular semelhanças"). Lê todas as impressões digitais da versão atual pela
 * API do D1, compara todas as contas e regrava as tabelas `profiles` e `similar`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'fflate'
import { countryMap } from './country.js'
import { FINGERPRINT_VERSION, type ReplayFingerprint } from '@aom-parse/parser'
import { d1, d1Usage, D1_FREE, findD1, READ_RESERVE } from './db.js'
import { computeRegions, computeSimilarity, diffSql, regionTable, similarityTables, type TableRows, type StoredRow } from './similarity.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const db = d1(token, account, databaseId)

// Freio de leitura: o cálculo lê todas as impressões digitais. Se a cota de leitura do dia já está no fim, ele espera o
// dia seguinte, em vez de estourar a cota e deixar o site sem o banco (listas de parecidos, perfis) até a meia-noite UTC.
const before = await d1Usage(token, account)
if (before && before.rowsRead >= D1_FREE.rowsRead * READ_RESERVE) {
  console.log(
    `::warning::Cálculo adiado: o banco já leu ${before.rowsRead} das ${D1_FREE.rowsRead} linhas de hoje. As listas de ontem continuam no site.`,
  )
  process.exit(0)
}

const rows: StoredRow[] = []
let after = 0
for (;;) {
  const page = await db.query(
    `SELECT f.rowid AS rid, f.match_id, f.profile_id, f.data, m.start, m.replay_file
     FROM fingerprints f JOIN matches m ON m.match_id = f.match_id
     WHERE f.rowid > ? AND f.version = ? AND f.profile_id IS NOT NULL
     ORDER BY f.rowid LIMIT 1000`,
    [after, FINGERPRINT_VERSION],
  )
  if (!page.length) break
  for (const r of page)
    rows.push({
      match_id: Number(r.match_id),
      profile_id: Number(r.profile_id),
      start: Number(r.start),
      upload: r.replay_file === 'upload',
      data: JSON.parse(String(r.data)) as ReplayFingerprint,
    })
  after = Number(page[page.length - 1]!.rid)
}

/** Estado atual de uma tabela calculada (leituras são baratas no D1: 5 milhões por dia). */
async function readAll(t: TableRows): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  // Paginação pela chave (não por OFFSET): no D1, cada linha pulada pelo OFFSET conta como lida.
  const pk = t.cols.slice(0, t.pk)
  const order = pk.join(', ')
  let last: unknown[] | null = null
  for (;;) {
    const where = last ? `WHERE (${order}) > (${pk.map(() => '?').join(', ')})` : ''
    const page = await db.query(`SELECT ${t.cols.join(', ')} FROM ${t.table} ${where} ORDER BY ${order} LIMIT 2000`, (last ?? []) as Parameters<typeof db.query>[1])
    out.push(...page)
    if (page.length < 2000) return out
    const end = page[page.length - 1]!
    last = pk.map((c) => end[c])
  }
}

/** Ordem de gravação quando a cota não dá para tudo: o site baixa behavior e hotkeys; similar é a maior e vem por último. */
const PRIORITY = ['behavior', 'hotkeys', 'profiles', 'regions', 'similar']

const t = Date.now()
const result = computeSimilarity(rows)
const compareSecs = Math.round((Date.now() - t) / 1000)
const now = Math.floor(Date.now() / 1000)
// Só as linhas que mudaram são gravadas (o D1 grátis aceita 100 mil linhas escritas por dia; regravar tudo gastava ~45 mil).
const tables: TableRows[] = similarityTables(result, now)

// Região pelo servidor: precisa do país de todo jogador, do dump semanal do ranking (baixado pelo workflow, em cache).
const dump = env.LEADERBOARD_DUMP
let regionLine = 'Regiões: sem o dump do ranking (LEADERBOARD_DUMP)'
if (dump && existsSync(dump)) {
  const countries = countryMap(new TextDecoder().decode(gunzipSync(new Uint8Array(readFileSync(dump)))))
  const regions = computeRegions(rows, countries)
  tables.push(regionTable(regions))
  const withEstimate = regions.filter((r) => r.zone).length
  const mismatch = regions.filter((r) => r.consistent === false && r.confidence !== 'baixa').length
  regionLine = `Regiões: ${regions.length} contas, ${withEstimate} com estimativa, ${mismatch} com confiança média/alta que não batem com a bandeira (${countries.size} países no dump)`
}
const diffs: { table: string; sql: string[]; written: number; deleted: number; rows: number }[] = []
for (const t of tables) diffs.push({ table: t.table, rows: t.rows.length, ...diffSql(t, await readAll(t)) })
// Cada linha gravada conta 2 ou 3 vezes com os índices.
const cost = (d: { written: number; deleted: number }) => d.written * 3 + d.deleted * 2
const usage = await d1Usage(token, account)
const room = usage ? D1_FREE.rowsWritten * 0.97 - usage.rowsWritten : Infinity
const total = diffs.reduce((n, d) => n + cost(d), 0)
let chosen = diffs
if (total > room) {
  // Não cabe tudo na cota de hoje. Em vez de não gravar nada (e o site ficar com tabelas vazias, se um cálculo
  // anterior parou no meio), grava primeiro o que o site usa para achar parecidos e deixa o resto para amanhã.
  chosen = []
  let left = room
  for (const name of PRIORITY) {
    const d = diffs.find((x) => x.table === name)
    if (d && cost(d) <= left) {
      chosen.push(d)
      left -= cost(d)
    }
  }
  const skipped = diffs.filter((d) => !chosen.includes(d) && cost(d) > 0).map((d) => d.table)
  console.log(
    `::warning::Cota do D1 apertada (já usadas ${usage?.rowsWritten} de ${D1_FREE.rowsWritten}; o cálculo precisa de ~${total}). ` +
      (skipped.length ? `Ficaram para amanhã: ${skipped.join(', ')}.` : ''),
  )
}
const statements = chosen.flatMap((d) => d.sql)
const diffLines = diffs.map((d) => `${d.table}: ${chosen.includes(d) ? `${d.written} gravadas, ${d.deleted} apagadas` : 'adiada'} (de ${d.rows})`)
// A data do cálculo só muda quando as listas que o site baixa foram gravadas.
if (chosen.some((d) => d.table === 'behavior')) {
  statements.push(
    `INSERT OR REPLACE INTO meta (key, value) VALUES ('similarity_computed_at', '${now}');`,
    `INSERT OR REPLACE INTO meta (key, value) VALUES ('similarity_compared', '${result.compared}');`,
  )
}
if (!statements.length) {
  console.log('::warning::Cálculo não gravado: nem a lista de comportamento cabe no que sobrou da cota de hoje.')
  process.exit(0)
}
for (const sql of statements) await db.query(sql)
const lines = [
  `Impressões digitais lidas: ${rows.length}`,
  `Contas: ${result.profiles.length} (${result.compared} com partidas suficientes para comparar)`,
  `Pares guardados: ${result.similar.length}`,
  regionLine,
  `Linhas alteradas: ${diffLines.join('; ')}`,
  `Tempo da comparação: ${compareSecs}s; ${statements.length} comandos gravados`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `### Semelhanças\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`, { flag: 'a' })
