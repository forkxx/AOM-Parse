/**
 * Mostra o uso do D1 hoje e as consultas que mais leram (workflow "Uso do D1"). Para descobrir quem gastou a cota de
 * leitura quando o site começa a responder 503.
 */
import { d1TopQueries, d1Usage, D1_FREE, topQueriesLog } from './db.js'

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')

const usage = await d1Usage(token, account)
console.log(
  usage
    ? `Uso do D1 hoje: ${usage.rowsRead} de ${D1_FREE.rowsRead} linhas lidas, ${usage.rowsWritten} de ${D1_FREE.rowsWritten} escritas`
    : 'Uso do D1 hoje: indisponível',
)
const top = await d1TopQueries(token, account, 15)
if (top) {
  console.log('Consultas que mais leram hoje:')
  for (const line of topQueriesLog(top)) console.log(line)
}
