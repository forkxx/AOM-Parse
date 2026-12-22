/**
 * Compactação das linhas antigas do banco: troca o texto de matches.summary e fingerprints.data pelo BLOB comprimido
 * (proxy/pack.js). Não apaga nada: cada valor é descomprimido e conferido antes de gravar, e uma linha que mudou entre a
 * leitura e a gravação fica como está. Pode parar e recomeçar: só mexe no que ainda está em texto.
 */
import type { Db } from './db.js'
import { FINGERPRINT, packHex, SUMMARY, unpackText } from './pack.js'

const TARGETS = [
  { table: 'matches', column: 'summary', dict: SUMMARY },
  { table: 'fingerprints', column: 'data', dict: FINGERPRINT },
] as const

export interface CompactResult {
  /** Linhas compactadas por tabela. */
  rows: Record<string, number>
  before: number
  after: number
  /** Não sobrou nada em texto. */
  done: boolean
}

/** Compacta até `maxRows` linhas (cada uma é 1 linha escrita na cota do D1). */
export async function compact(db: Db, maxRows: number, opts: { batch?: number; deadline?: number; log?: (line: string) => void } = {}): Promise<CompactResult> {
  const batch = opts.batch ?? 200
  const result: CompactResult = { rows: {}, before: 0, after: 0, done: true }
  let left = maxRows
  for (const { table, column, dict } of TARGETS) {
    result.rows[table] = 0
    let last = -Number.MAX_SAFE_INTEGER
    for (;;) {
      if (left <= 0 || Date.now() > (opts.deadline ?? Infinity)) return { ...result, done: false }
      const page = await db.query(
        `SELECT rowid AS rid, ${column} AS v FROM ${table} WHERE rowid > ? AND typeof(${column}) = 'text' ORDER BY rowid LIMIT ?`,
        [last, Math.min(batch, left)],
      )
      if (!page.length) break
      const rows = page.map((r) => {
        const text = String(r.v)
        const hex = packHex(text, dict)
        if (unpackText(Buffer.from(hex, 'hex')) !== text) throw new Error(`${table} ${r.rid}: a compressão não devolveu o mesmo texto`)
        result.before += Buffer.byteLength(text)
        result.after += hex.length / 2
        return [Number(r.rid), hex, Buffer.byteLength(text)]
      })
      await db.query(
        `UPDATE ${table} SET ${column} = unhex(json_extract(j.value, '$[1]')) FROM json_each(?) AS j
         WHERE ${table}.rowid = json_extract(j.value, '$[0]') AND typeof(${table}.${column}) = 'text'
           AND length(CAST(${table}.${column} AS BLOB)) = json_extract(j.value, '$[2]')`,
        [JSON.stringify(rows)],
      )
      result.rows[table] += rows.length
      left -= rows.length
      last = rows[rows.length - 1]![0] as number
      if (result.rows[table]! % (batch * 20) === 0) opts.log?.(`${table}: ${result.rows[table]} linhas compactadas`)
    }
  }
  return result
}
