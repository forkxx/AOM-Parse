/**
 * Entrada do cálculo diário (workflow "Calcular semelhanças"). Lê todas as impressões digitais da versão atual pela
 * API do D1, compara todas as contas e regrava as tabelas `profiles` e `similar`.
 */
import { writeFileSync } from 'node:fs'
import { FINGERPRINT_VERSION, type ReplayFingerprint } from '@aom-parse/parser'
import { d1, findD1 } from './db.js'
import { computeSimilarity, similaritySql, type StoredRow } from './similarity.js'

const env = process.env
const token = env.CLOUDFLARE_API_TOKEN
const account = env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const db = d1(token, account, databaseId)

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

const t = Date.now()
const result = computeSimilarity(rows)
const compareSecs = Math.round((Date.now() - t) / 1000)
const statements = similaritySql(result, Math.floor(Date.now() / 1000))
for (const sql of statements) await db.query(sql)
const lines = [
  `Impressões digitais lidas: ${rows.length}`,
  `Contas: ${result.profiles.length} (${result.compared} com partidas suficientes para comparar)`,
  `Pares guardados: ${result.similar.length}`,
  `Tempo da comparação: ${compareSecs}s; ${statements.length} comandos gravados`,
]
console.log(lines.join('\n'))
if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, `### Semelhanças\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`, { flag: 'a' })
