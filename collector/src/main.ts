/**
 * Entrada do coletor, rodado pelo workflow "Coletar histórico" (.github/workflows/collector.yml).
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run collect -w @aom-parse/collector
 *
 * Variáveis opcionais: D1_DATABASE (nome do banco, padrão aom-parse-history), MAX_PROFILES, MAX_REPLAYS,
 * MAX_MINUTES (tempo máximo da execução), EXTRA_PROFILES (ids separados por vírgula, só nesta execução),
 * COUNTRY (país acompanhado pelo dump semanal do ranking, padrão br; "none" desliga), COUNTRY_ACTIVE_DAYS (padrão 30).
 */
import { readFileSync } from 'node:fs'
import { aomstatsClient } from './aomstats.js'
import { worldsEdgeClient } from './worldsedge.js'
import { collect, DEFAULTS } from './collect.js'
import { syncCountry } from './country.js'
import { d1, d1Size, findD1 } from './db.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')

const name = env.D1_DATABASE || 'aom-parse-history'
let databaseId: string | null = null
try {
  databaseId = await findD1(token, account, name)
} catch (err) {
  // Token sem a permissão D1: avisa sem falhar, para o agendamento não mandar e-mail de erro a cada execução.
  console.log(`::warning::Sem acesso ao D1 (${err instanceof Error ? err.message : err}). Adicione a permissão Account > D1 > Edit ao token (docs/historico.md).`)
  process.exit(0)
}
if (!databaseId) {
  console.log(`::warning::Banco D1 "${name}" não encontrado. Rode o workflow "Deploy proxy", que cria o banco.`)
  process.exit(0)
}
const db = d1(token, account, databaseId)

const tracked = JSON.parse(readFileSync(new URL('../tracked.json', import.meta.url), 'utf8')) as { contas: ({ id: number } | number)[] }
const extra = (env.EXTRA_PROFILES ?? '').split(/[\s,;]+/).filter(Boolean).map(Number)
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)

const started = Date.now()
const runUrl = env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null
await db.query('INSERT INTO runs (started_at, status, run_url) VALUES (?, ?, ?)', [Math.floor(started / 1000), 'running', runUrl])
const [{ id: runId } = { id: null }] = await db.query('SELECT MAX(id) AS id FROM runs')
// Execuções que morreram no meio (timeout do GitHub) ficam marcadas como erro.
await db.query("UPDATE runs SET status = 'error', error_log = COALESCE(error_log, 'execução interrompida') WHERE status = 'running' AND id != ?", [runId as number])
const country = (env.COUNTRY || 'br').toLowerCase()
let countryLine = 'Dump do ranking: desligado'
if (country !== 'none') {
  try {
    const n = await syncCountry(db, {
      country,
      activeDays: num(env.COUNTRY_ACTIVE_DAYS, 30),
      now: Math.floor(Date.now() / 1000),
      log: (l) => console.log(l),
    })
    countryLine = n === null ? 'Dump do ranking: sem mudança desde a última leitura' : `Dump do ranking: ${n} jogadores de ${country.toUpperCase()} ativos`
  } catch (err) {
    countryLine = `Dump do ranking: erro (${err instanceof Error ? err.message : err})`
    console.log(countryLine)
  }
}
let report: Awaited<ReturnType<typeof collect>>
try {
  report = await collect(db, aomstatsClient(1000), {
    ...DEFAULTS,
    seeds: [...tracked.contas.map((c) => (typeof c === 'number' ? c : c.id)), ...extra],
    maxProfiles: num(env.MAX_PROFILES, DEFAULTS.maxProfiles),
    maxReplays: num(env.MAX_REPLAYS, DEFAULTS.maxReplays),
    deadline: started + num(env.MAX_MINUTES, 50) * 60_000,
    worldsEdge: worldsEdgeClient(1000),
    log: (line) => console.log(line),
  })
} catch (err) {
  await db.query("UPDATE runs SET finished_at = ?, status = 'error', country = ?, error_log = ? WHERE id = ?", [
    Math.floor(Date.now() / 1000),
    countryLine,
    String(err instanceof Error ? err.stack ?? err.message : err).slice(0, 2000),
    runId as number,
  ])
  throw err
}
await db.query(
  `UPDATE runs SET finished_at = ?, status = 'ok', profiles = ?, parsed = ?, fingerprints = ?, no_replay = ?, errors = ?,
   opponents_added = ?, pending = ?, country = ?, db_bytes = ?, error_log = ? WHERE id = ?`,
  [
    Math.floor(Date.now() / 1000),
    report.profiles,
    report.parsed,
    report.fingerprints,
    report.noReplay,
    report.errors,
    report.opponentsAdded,
    report.pending,
    countryLine,
    await d1Size(token, account, databaseId),
    report.errorLines.length ? report.errorLines.join('\n') : null,
    runId as number,
  ],
)

const lines = [
  countryLine,
  `Contas verificadas: ${report.profiles}`,
  `Replays guardados: ${report.parsed} (${report.fingerprints} impressões digitais)`,
  `Replays da World's Edge (fora do aomstats): ${report.worldsEdge}`,
  `Reprocessadas por correção do parser: ${report.reparsed}`,
  `Partidas sem replay: ${report.noReplay}`,
  `Adversários novos acompanhados: ${report.opponentsAdded}`,
  `Replays para a próxima execução: ${report.pending}`,
  `Erros: ${report.errors}`,
  `Tempo: ${Math.round((Date.now() - started) / 1000)}s`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(env.GITHUB_STEP_SUMMARY, `### Coleta do histórico\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`)
}
