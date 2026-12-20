/**
 * Entrada da calibração semanal (workflow "Calibrar comparação"): lê as impressões digitais (cache do cálculo diário +
 * as novas do D1), calibra e regrava packages/parser/src/calibration.ts. O workflow faz o commit se o arquivo mudou.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { d1, findD1 } from './db.js'
import { loadRows } from './load-rows.js'
import { calibrate, calibrationSource } from './calibrate.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const { rows, fetched } = await loadRows(d1(token, account, databaseId), env.FINGERPRINT_CACHE)
const report = calibrate(rows)
const file = new URL('../../packages/parser/src/calibration.ts', import.meta.url)
writeFileSync(file, calibrationSource(readFileSync(file, 'utf8'), report.calibration))
const lines = [
  `Impressões digitais: ${rows.length} (${fetched} lidas do banco)`,
  `Pares da mesma pessoa (metades da conta): ${report.positives}; de pessoas diferentes (mesma partida): ${report.negatives}`,
  `AUC nos pares de teste: pesos fixos ${report.aucFixed.toFixed(3)}, aprendidos ${report.aucLearned.toFixed(3)} → ${report.accepted ? 'pesos novos gravados' : 'mantidos os fixos'}`,
  `Desconto por deus: desligado (auditoria de 20/12/2026)`,
  `Curva nota → chance: ${report.calibration.logistic ? `a=${report.calibration.logistic.a}, b=${report.calibration.logistic.b}` : 'sem pares suficientes'}`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `### Calibração\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`, { flag: 'a' })
