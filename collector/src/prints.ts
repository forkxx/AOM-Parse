/**
 * Bancos das impressões digitais (schema-prints.sql). O último da lista recebe as partidas novas; todos são lidos.
 * As partidas ainda não movidas continuam na tabela fingerprints do banco principal, com match_id maior que o cursor
 * (meta 'prints_cursor', gravado por move-prints.ts).
 */
import { d1, d1Size, listD1, type Db, type Param } from './db.js'
import { packPlayers, unpackPlayers, type PackedPlayer } from '../../proxy/pack.js'

export const SHARDS_KEY = 'prints_shards'
export const CURSOR_KEY = 'prints_cursor'
export const SHARD_PREFIX = 'aom-parse-prints-'
/** Um banco de impressões digitais para de receber partidas novas aqui (o limite é 500 MB). */
export const SHARD_FULL_BYTES = 460_000_000

/** Partidas da tabela antiga (fingerprints) que ainda não foram movidas. */
export const NOT_MOVED = `> COALESCE((SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${CURSOR_KEY}'), -9007199254740991)`

export interface MatchPrints {
  matchId: number
  start: number
  upload: boolean
  version: number
  /** 0 = movida do banco principal: o cálculo diário já a tem no cache. */
  savedAt: number
  players: PackedPlayer[]
  /** Hexadecimal do resumo comprimido. */
  summaryHex?: string | null
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

/** Grava uma partida nova. Repetir a mesma gravação (coleta interrompida no meio) não duplica nada. */
export async function savePrints(shard: Db, m: MatchPrints): Promise<void> {
  await shard.query(
    `INSERT INTO prints (match_id, start, upload, version, saved_at, data, summary) VALUES (?, ?, ?, ?, ?, unhex(?), unhex(?))
     ON CONFLICT (match_id) DO UPDATE SET start = excluded.start, upload = excluded.upload, version = excluded.version,
       saved_at = excluded.saved_at, data = excluded.data, summary = excluded.summary`,
    [m.matchId, m.start, m.upload ? 1 : 0, m.version, m.savedAt, hex(packPlayers(m.players)), m.summaryHex ?? null],
  )
  const ids = [...new Set(m.players.flatMap((p) => (p.profileId == null ? [] : [p.profileId])))]
  if (!ids.length) return
  const params: Param[] = ids.flatMap((id) => [id, m.start, m.matchId])
  await shard.query(`INSERT INTO players (profile_id, start, match_id) VALUES ${ids.map(() => '(?, ?, ?)').join(', ')} ON CONFLICT DO NOTHING`, params)
}

/** Apaga uma partida de todos os bancos (reprocessamento, envio do site que o coletor também achou). */
export async function removePrints(db: Db, shards: Db[], matchId: number): Promise<void> {
  for (const shard of shards) {
    const [row] = await shard.query('SELECT start, hex(data) AS data FROM prints WHERE match_id = ?', [matchId])
    if (!row) continue
    const ids = unpackPlayers(String(row.data), () => true).flatMap((p) => (p.profileId == null ? [] : [p.profileId]))
    if (ids.length)
      await shard.query(`DELETE FROM players WHERE profile_id IN (${ids.map(() => '?').join(', ')}) AND start = ? AND match_id = ?`, [...ids, Number(row.start), matchId])
    await shard.query('DELETE FROM prints WHERE match_id = ?', [matchId])
  }
  await db.query('DELETE FROM fingerprints WHERE match_id = ?', [matchId])
}

/** Quantas impressões digitais e quais contas existem em todos os bancos. */
export async function countPrints(db: Db, shards: Db[]): Promise<{ fingerprints: number; profiles: Set<number> }> {
  const profiles = new Set<number>()
  let fingerprints = 0
  const add = (rows: Record<string, unknown>[]) => {
    for (const r of rows) {
      fingerprints += Number(r.n)
      if (r.profile_id != null) profiles.add(Number(r.profile_id))
    }
  }
  add(await db.query(`SELECT profile_id, COUNT(*) AS n FROM fingerprints WHERE +match_id ${NOT_MOVED} GROUP BY profile_id`))
  for (const shard of shards) add(await shard.query('SELECT profile_id, COUNT(*) AS n FROM players GROUP BY profile_id'))
  return { fingerprints, profiles }
}

/** Abre os bancos ativos. Com `rotate`, ativa o próximo quando o atual passa de SHARD_FULL_BYTES. */
export async function openPrints(token: string, accountId: string, db: Db, opts: { rotate?: boolean; log?: (l: string) => void } = {}): Promise<Db[]> {
  const all = (await listD1(token, accountId))
    .filter((d) => d.name.startsWith(SHARD_PREFIX))
    .sort((a, b) => Number(a.name.slice(SHARD_PREFIX.length)) - Number(b.name.slice(SHARD_PREFIX.length)))
  if (!all.length) throw new Error(`Bancos ${SHARD_PREFIX}N não encontrados. Rode o workflow "Deploy proxy", que cria os bancos.`)
  const [row] = await db.query('SELECT value FROM meta WHERE key = ?', [SHARDS_KEY])
  let active = Math.min(all.length, Math.max(1, Number(row?.value) || 1))
  if (opts.rotate) {
    const size = await d1Size(token, accountId, all[active - 1]!.uuid)
    opts.log?.(`Impressões digitais: banco ${active} de ${all.length}, com ${size == null ? '?' : Math.round(size / 1e6)} de 500 MB`)
    if (size != null && size >= SHARD_FULL_BYTES) {
      if (active === all.length) throw new Error('Todos os bancos de impressões digitais estão cheios (docs/historico.md)')
      active++
      await db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [SHARDS_KEY, String(active)])
      opts.log?.(`Banco de impressões digitais ${active} ativado.`)
    }
  }
  // O gasto de linhas é um só para todos os bancos: a cota do D1 é por conta.
  return all.slice(0, active).map((d) => d1(token, accountId, d.uuid, db))
}
