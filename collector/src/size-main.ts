/**
 * Mostra o que ocupa o banco (workflow "Uso do D1"): bytes de texto por tabela e coluna. O plano grátis do D1 aceita
 * 500 MB por banco; passando disso, toda gravação que precise de espaço falha com "7500 Exceeded maximum DB size".
 */
import { d1, d1Size, listD1, spentLine } from './db.js'

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const mb = (bytes: unknown) => `${(Number(bytes ?? 0) / 1e6).toFixed(1)} MB`
for (const { uuid, name: dbName } of (await listD1(token, account)).sort((a, b) => a.name.localeCompare(b.name))) {
  const db = d1(token, account, uuid)
  console.log(`\n${dbName}: ${mb(await d1Size(token, account, uuid))} de 500 MB`)
  const tables = await db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name")
  for (const t of tables) {
    const name = String(t.name)
    const cols = (await db.query(`SELECT name FROM pragma_table_info('${name}')`)).map((c) => String(c.name))
    const [r] = await db.query(`SELECT COUNT(*) AS rows_total, ${cols.map((c) => `SUM(LENGTH(CAST("${c}" AS BLOB))) AS "${c}"`).join(', ')} FROM "${name}"`)
    if (!Number(r?.rows_total)) continue
    const big = cols.map((c) => [c, Number(r?.[c] ?? 0)] as const).sort((a, b) => b[1] - a[1])
    const total = big.reduce((a, [, b]) => a + b, 0)
    console.log(`  ${name}: ${r?.rows_total} linhas, ${mb(total)} (${big.slice(0, 4).map(([c, b]) => `${c} ${mb(b)}`).join(', ')})`)
  }
  console.log(`  Custo: ${spentLine(db)}`)
}
