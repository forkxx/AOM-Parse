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
import { collect, DEFAULTS, LATE_INDEXES } from './collect.js'
import { syncCountry } from './country.js'
import { d1, d1Size, d1TopQueries, d1Usage, D1_FREE, D1_MAX_BYTES, DB_FULL_BYTES, findD1, isWriteLimitError, replayBudget, runBudget, spentLine, topQueriesLog } from './db.js'
import { openPrints } from './prints.js'
import { saveTotals } from './totals.js'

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

// Freio de escrita: o D1 grátis aceita 100 mil linhas escritas por dia na conta toda. Perto do limite, baixa menos
// replays; acima de 95%, nem começa (a gravação falharia com o erro 7500 até a meia-noite UTC).
const usage = await d1Usage(token, account)
const usageLine = usage
  ? `Uso do D1 hoje: ${usage.rowsWritten} de ${D1_FREE.rowsWritten} linhas escritas, ${usage.rowsRead} lidas`
  : 'Uso do D1 hoje: indisponível (o token precisa de Account Analytics: Read para o freio de escrita)'
console.log(usageLine)
// Leitura passando da metade da cota: mostra quem está lendo, para achar a consulta cara antes que o site fique sem banco.
if (usage && usage.rowsRead >= D1_FREE.rowsRead / 2) {
  const top = await d1TopQueries(token, account, 5)
  if (top) for (const line of ['Consultas que mais leram hoje:', ...topQueriesLog(top)]) console.log(line)
}
const wantReplays = num(env.MAX_REPLAYS, DEFAULTS.maxReplays)
const budget = replayBudget(wantReplays, usage)
if (budget === 0) {
  console.log(
    `::warning::Coleta pulada: o banco já usou ${usage!.rowsWritten} das ${D1_FREE.rowsWritten} linhas escritas e ${usage!.rowsRead} das ${D1_FREE.rowsRead} lidas de hoje (o resto da leitura fica para o site). Volta depois da meia-noite UTC (21h em Brasília).`,
  )
  process.exit(0)
}
if (budget < wantReplays) console.log(`::notice::Freio de escrita: ${budget} replays nesta execução (em vez de ${wantReplays}).`)

// Banco quase cheio: para antes do limite, com aviso claro (duas falhas seguidas abrem uma issue), em vez de encher até
// o cálculo diário e o site pararem de gravar também (aconteceu em 22/12/2026).
const size = await d1Size(token, account, databaseId)
if (size != null && size >= DB_FULL_BYTES) {
  console.log(
    `::error::Coleta parada: o banco está com ${Math.round(size / 1e6)} MB dos ${D1_MAX_BYTES / 1e6} MB do plano grátis. Rode o workflow "Uso do D1" para ver o que ocupa espaço (docs/historico.md).`,
  )
  process.exit(1)
}

// Bancos das impressões digitais: as partidas novas vão para o último, e o próximo é ativado quando ele enche.
const prints = await openPrints(token, account, db, { rotate: true, log: console.log })

for (const sql of LATE_INDEXES) {
  await db.query(sql).catch((err) => console.log(`Índice: ${err instanceof Error ? err.message : err}`))
}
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
    maxReplays: budget,
    deadline: started + num(env.MAX_MINUTES, 50) * 60_000,
    worldsEdge: worldsEdgeClient(1000),
    ioBudget: runBudget(usage),
    prints,
    log: (line) => console.log(line),
  })
} catch (err) {
  if (isWriteLimitError(err)) {
    // Nem dá para gravar o erro no banco: avisa no log do GitHub, com a explicação.
    console.log("::error::O banco D1 atingiu o limite grátis de 100 mil linhas escritas por dia (erro 7500). As coletas voltam depois da meia-noite UTC (21h em Brasília).")
    throw err
  }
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

try {
  const kind = await saveTotals(db, prints, Math.floor(Date.now() / 1000), usage, report)
  console.log(`Totais da aba Coletas: ${kind === 'full' ? 'recontados (uma vez por dia)' : 'somados com esta execução'}`)
} catch (err) {
  console.log(`Totais da aba Coletas: erro (${err instanceof Error ? err.message : err})`)
}

const lines = [
  usageLine,
  countryLine,
  `Contas verificadas: ${report.profiles}${report.quiet ? ` (${report.quiet} sem partida nova, pela World's Edge)` : ''}`,
  `Replays guardados: ${report.parsed} (${report.fingerprints} impressões digitais)`,
  `Replays da World's Edge (fora do aomstats): ${report.worldsEdge}`,
  `Reprocessadas por correção do parser: ${report.reparsed}`,
  `Partidas sem replay: ${report.noReplay}`,
  `Adversários novos acompanhados: ${report.opponentsAdded}`,
  `Replays para a próxima execução: ${report.pending}`,
  `Erros: ${report.errors}`,
  `Tempo: ${Math.round((Date.now() - started) / 1000)}s`,
  `Custo no D1 desta execução: ${spentLine(db) ?? 'indisponível'}${report.overBudget ? ' (parou no teto do dia)' : ''}`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(env.GITHUB_STEP_SUMMARY, `### Coleta do histórico\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`)
}
