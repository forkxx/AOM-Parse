/**
 * Muda as impressões digitais antigas (tabela fingerprints do banco principal) para o banco novo (schema-prints.sql), já
 * comprimidas. Anda por match_id e guarda até onde foi (meta 'prints_cursor'): cada partida é lida do banco antigo até o
 * cursor passar dela, e do novo depois. Cada lote é relido e conferido antes de o cursor andar. Pode parar e recomeçar.
 */
import type { Db } from './db.js'
import { packPlayers, unpackText, type PackedPlayer } from '../../proxy/pack.js'
import { CURSOR_KEY } from './prints.js'

export interface MoveResult {
  matches: number
  prints: number
  /** Linhas escritas estimadas (1 por partida e 1 por jogador). */
  written: number
  done: boolean
  /** Partidas sem a linha em matches (coleta interrompida no meio): nada as lê, e continuam na tabela antiga. */
  orphans: number[]
}

export async function movePrints(db: Db, shard: Db, maxWrites: number, opts: { batch?: number; deadline?: number; log?: (l: string) => void } = {}): Promise<MoveResult> {
  const batch = opts.batch ?? 150
  const r: MoveResult = { matches: 0, prints: 0, written: 0, done: false, orphans: [] }
  const [saved] = await db.query('SELECT value FROM meta WHERE key = ?', [CURSOR_KEY])
  let cursor = saved ? Number(saved.value) : -Number.MAX_SAFE_INTEGER
  while (r.written < maxWrites && Date.now() < (opts.deadline ?? Infinity)) {
    const ids = (await db.query('SELECT DISTINCT match_id FROM fingerprints WHERE match_id > ? ORDER BY match_id LIMIT ?', [cursor, batch])).map((x) => Number(x.match_id))
    if (!ids.length) return { ...r, done: true }
    const end = ids[ids.length - 1]!
    const rows = await db.query(
      `SELECT f.match_id, f.slot, f.profile_id, f.god, f.name, f.version, f.data, m.start, m.replay_file
       FROM fingerprints f LEFT JOIN matches m ON m.match_id = f.match_id WHERE f.match_id > ? AND f.match_id <= ? ORDER BY f.match_id, f.slot`,
      [cursor, end],
    )
    const matches = new Map<number, { start: number; upload: number; version: number; players: PackedPlayer[] }>()
    const players: [number, number, number, string | null][] = []
    for (const x of rows) {
      const id = Number(x.match_id)
      if (x.start == null) {
        if (r.orphans[r.orphans.length - 1] !== id) r.orphans.push(id)
        continue
      }
      const upload = x.replay_file === 'upload' ? 1 : 0
      const m = matches.get(id) ?? { start: Number(x.start), upload, version: Number(x.version), players: [] }
      if (m.version !== Number(x.version)) throw new Error(`Partida ${id}: versões misturadas`)
      const profileId = x.profile_id == null ? null : Number(x.profile_id)
      m.players.push({ slot: Number(x.slot), profileId, god: x.god == null ? null : String(x.god), text: unpackText(x.data as string | number[]) })
      matches.set(id, m)
      if (profileId != null) players.push([profileId, m.start, id, upload ? String(x.name ?? '') : null])
    }
    const sent = [...matches].map(([id, m]) => [id, m.start, m.upload, m.version, Buffer.from(packPlayers(m.players)).toString('hex')] as const)
    // DO NOTHING: uma partida reprocessada pelo coletor já está no banco novo, com a leitura mais recente.
    await shard.query(
      `INSERT INTO prints (match_id, start, upload, version, saved_at, data)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), 0, unhex(json_extract(value, '$[4]'))
       FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
      [JSON.stringify(sent)],
    )
    await shard.query(
      `INSERT INTO players (profile_id, start, match_id, name)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]')
       FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`,
      [JSON.stringify(players)],
    )
    const back = await shard.query('SELECT match_id, saved_at, hex(data) AS data FROM prints WHERE match_id IN (SELECT value FROM json_each(?))', [JSON.stringify([...matches.keys()])])
    const stored = new Map(back.map((b) => [Number(b.match_id), b]))
    for (const [id, , , , hex] of sent) {
      const b = stored.get(id)
      if (!b || (Number(b.saved_at) === 0 && String(b.data).toLowerCase() !== hex)) throw new Error(`Partida ${id}: o banco novo não devolveu o que foi gravado`)
    }
    await db.query('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [CURSOR_KEY, String(end)])
    cursor = end
    r.matches += matches.size
    r.prints += rows.length
    r.written += matches.size + players.length + 1
    if (r.matches % (batch * 20) === 0) opts.log?.(`${r.matches} partidas movidas`)
  }
  return r
}

/**
 * Depois de mover tudo: confere que cada partida da tabela antiga existe num banco novo e troca a tabela por uma vazia, o
 * que libera o espaço do banco principal (apagar linha por linha gastaria 3 escritas cada). As partidas sem a linha em
 * matches não foram movidas e ficam na tabela.
 */
export async function finishMove(db: Db, shards: Db[]): Promise<{ checked: number; kept: number }> {
  const [saved] = await db.query('SELECT value FROM meta WHERE key = ?', [CURSOR_KEY])
  if (!saved) throw new Error('A mudança ainda não começou')
  const [left] = await db.query('SELECT COUNT(*) AS n FROM fingerprints WHERE match_id > ?', [Number(saved.value)])
  if (Number(left?.n)) throw new Error(`Ainda há ${left!.n} impressões digitais por mover`)
  const page = async (d: Db, table: string) => {
    const ids: number[] = []
    for (let last = -Number.MAX_SAFE_INTEGER; ; ) {
      const rows = await d.query(`SELECT DISTINCT match_id FROM ${table} WHERE match_id > ? ORDER BY match_id LIMIT 5000`, [last])
      for (const r of rows) ids.push(Number(r.match_id))
      if (rows.length < 5000) return ids
      last = ids[ids.length - 1]!
    }
  }
  const orphan = 'match_id NOT IN (SELECT match_id FROM matches)'
  const orphans = new Set((await db.query(`SELECT DISTINCT match_id FROM fingerprints WHERE ${orphan}`)).map((r) => Number(r.match_id)))
  const old = (await page(db, 'fingerprints')).filter((id) => !orphans.has(id))
  const moved = new Set((await Promise.all(shards.map((s) => page(s, 'prints')))).flat())
  const missing = old.filter((id) => !moved.has(id))
  if (missing.length) throw new Error(`${missing.length} partidas não estão no banco novo (ex.: ${missing.slice(0, 5).join(', ')}): nada foi apagado`)
  const [{ sql } = { sql: null }] = await db.query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'fingerprints'")
  // Vários comandos num pedido só: o D1 roda tudo numa transação.
  await db.query(
    `DROP TABLE IF EXISTS fingerprints_kept; CREATE TABLE fingerprints_kept AS SELECT * FROM fingerprints WHERE ${orphan};
     DROP TABLE fingerprints; ${String(sql)}; INSERT INTO fingerprints SELECT * FROM fingerprints_kept; DROP TABLE fingerprints_kept;`,
  )
  return { checked: old.length, kept: orphans.size }
}
