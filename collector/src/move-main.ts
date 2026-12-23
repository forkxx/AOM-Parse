/** Entrada do workflow "Mudar impressões digitais de banco" (move-prints.ts). FINISH=1 confere tudo e esvazia a tabela antiga. */
import { d1, d1Size, d1Usage, D1_FREE, findD1, spentLine } from './db.js'
import { finishMove, movePrints } from './move-prints.js'
import { openPrints } from './prints.js'

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, process.env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const db = d1(token, account, databaseId)
const shards = await openPrints(token, account, db, { rotate: true, log: console.log })
const size = async () => `${((await d1Size(token, account, databaseId))! / 1e6).toFixed(1)} MB`
const usage = await d1Usage(token, account)
console.log(`Banco principal antes: ${await size()}. Escritas de hoje: ${usage?.rowsWritten ?? '?'}`)
if (process.env.FINISH === '1') {
  const { checked, kept } = await finishMove(db, shards)
  console.log(`Conferidas ${checked} partidas no banco novo; tabela antiga esvaziada${kept ? `, menos ${kept} partidas sem registro em matches` : ''}.`)
} else {
  // Deixa 10% da cota de escrita do dia para o site e a coleta.
  const room = usage ? Math.max(0, Math.floor(D1_FREE.rowsWritten * 0.9 - usage.rowsWritten)) : 20_000
  const max = Math.min(room, Number(process.env.MAX_WRITES) || Infinity)
  const r = await movePrints(db, shards[shards.length - 1]!, max, { deadline: Date.now() + 50 * 60_000, log: console.log })
  console.log(`Movidas ${r.matches} partidas (${r.prints} impressões digitais). ${r.done ? 'Tudo movido.' : 'Ainda falta: rode de novo.'}`)
  if (r.orphans.length) console.log(`Sem registro em matches, deixadas na tabela antiga: ${r.orphans.join(', ')}`)
}
console.log(`Banco principal depois: ${await size()}. Custo: ${spentLine(db)}`)
