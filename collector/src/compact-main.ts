/** Entrada do workflow "Compactar banco" (collector/src/compact.ts). MAX_ROWS limita as linhas desta execução. */
import { compact } from './compact.js'
import { d1, d1Size, d1Usage, D1_FREE, findD1, spentLine } from './db.js'

const token = process.env.CLOUDFLARE_API_TOKEN
const account = process.env.CLOUDFLARE_ACCOUNT_ID
if (!token || !account) throw new Error('Faltam CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID')
const databaseId = await findD1(token, account, process.env.D1_DATABASE || 'aom-parse-history')
if (!databaseId) throw new Error('Banco D1 não encontrado')
const db = d1(token, account, databaseId)

const size = async () => `${((await d1Size(token, account, databaseId))! / 1e6).toFixed(1)} MB`
const usage = await d1Usage(token, account)
// Deixa 10% da cota de escrita do dia para o site e a coleta.
const room = usage ? Math.max(0, Math.floor(D1_FREE.rowsWritten * 0.9 - usage.rowsWritten)) : 20_000
const max = Math.min(room, Number(process.env.MAX_ROWS) || Infinity)
console.log(`Banco antes: ${await size()}. Escritas de hoje: ${usage?.rowsWritten ?? '?'}; compacta até ${max} linhas.`)
const r = await compact(db, max, { deadline: Date.now() + 50 * 60_000, log: console.log })
console.log(`Compactadas: ${Object.entries(r.rows).map(([t, n]) => `${t} ${n}`).join(', ')}. ${(r.before / 1e6).toFixed(1)} MB → ${(r.after / 1e6).toFixed(1)} MB.`)
console.log(r.done ? 'Tudo compactado.' : '::notice::Ainda há linhas em texto: rode de novo quando a cota de escrita do dia permitir.')
console.log(`Banco depois: ${await size()}. Custo: ${spentLine(db)}`)
