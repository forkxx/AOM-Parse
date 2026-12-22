import { gzipSync, deflateRawSync } from 'node:zlib'
import { d1, findD1 } from './db.js'
const T = process.env.CLOUDFLARE_API_TOKEN!, A = process.env.CLOUDFLARE_ACCOUNT_ID!
const db = d1(T, A, (await findD1(T, A, 'aom-parse-history'))!)
const tryq = async (s: string) => { try { console.log(s, JSON.stringify(await db.query(s)).slice(0, 600)) } catch (e) { console.log(s, String(e).slice(0, 200)) } }
await tryq('SELECT sqlite_version() AS v')
await tryq("SELECT hex(unhex('00ff')) AS h, typeof(unhex('00ff')) AS t, unhex('00ff') AS b")
await tryq('SELECT version, COUNT(*) AS n, SUM(LENGTH(data)) AS b FROM fingerprints GROUP BY version')
await tryq('PRAGMA page_count'); await tryq('PRAGMA freelist_count')
await tryq("SELECT date(collected_at,'unixepoch') AS d, COUNT(*) AS n FROM matches WHERE status='parsed' GROUP BY 1 ORDER BY 1")
await tryq("SELECT kind, COUNT(*) AS n, SUM(size) AS b FROM reports GROUP BY kind")
const dbs = await (await fetch(`https://api.cloudflare.com/client/v4/accounts/${A}/d1/database`, { headers: { Authorization: `Bearer ${T}` } })).json() as any
console.log('bancos', JSON.stringify(dbs.result?.map((d: any) => [d.name, d.file_size, d.created_at])))
const fps = (await db.query('SELECT data FROM fingerprints WHERE rowid % 40 = 7 LIMIT 1500')).map((r) => String(r.data))
const sums = (await db.query('SELECT summary FROM matches WHERE match_id % 30 = 7 AND summary IS NOT NULL LIMIT 800')).map((r) => String(r.summary))
for (const [n, xs] of [['fp', fps], ['summary', sums]] as const) {
  const raw = xs.join('').length
  const dict = Buffer.from(xs.slice(0, 12).join('').slice(0, 32768))
  const rest = xs.slice(12)
  const avg = (f: (s: string) => number) => Math.round(rest.reduce((a, s) => a + f(s), 0) / rest.length)
  console.log(n, xs.length, 'raw', Math.round(raw / xs.length), 'gzip', avg((s) => gzipSync(s, { level: 9 }).length), 'dict', avg((s) => deflateRawSync(s, { level: 9, dictionary: dict }).length))
}
