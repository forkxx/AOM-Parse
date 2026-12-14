/**
 * Entrada do coletor, rodado pelo workflow "Coletar histórico" (.github/workflows/collector.yml).
 *
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run collect -w @aom-parse/collector
 *
 * Variáveis opcionais: D1_DATABASE (nome do banco, padrão aom-parse-history), MAX_PROFILES, MAX_REPLAYS,
 * MAX_MINUTES (tempo máximo da execução), EXTRA_PROFILES (ids separados por vírgula, só nesta execução).
 */
import { readFileSync } from 'node:fs'
import { aomstatsClient } from './aomstats.js'
import { collect, DEFAULTS } from './collect.js'
import { d1, findD1 } from './db.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')

const name = env.D1_DATABASE || 'aom-parse-history'
const databaseId = await findD1(token, account, name)
if (!databaseId) throw new Error(`Banco D1 "${name}" não encontrado. Rode o workflow "Deploy proxy", que cria o banco.`)

const tracked = JSON.parse(readFileSync(new URL('../tracked.json', import.meta.url), 'utf8')) as { contas: ({ id: number } | number)[] }
const extra = (env.EXTRA_PROFILES ?? '').split(/[\s,;]+/).filter(Boolean).map(Number)
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d)

const started = Date.now()
const report = await collect(d1(token, account, databaseId), aomstatsClient(), {
  ...DEFAULTS,
  seeds: [...tracked.contas.map((c) => (typeof c === 'number' ? c : c.id)), ...extra],
  maxProfiles: num(env.MAX_PROFILES, DEFAULTS.maxProfiles),
  maxReplays: num(env.MAX_REPLAYS, DEFAULTS.maxReplays),
  deadline: started + num(env.MAX_MINUTES, 40) * 60_000,
  log: (line) => console.log(line),
})

const lines = [
  `Contas verificadas: ${report.profiles}`,
  `Replays guardados: ${report.parsed} (${report.fingerprints} impressões digitais)`,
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
