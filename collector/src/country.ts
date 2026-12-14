/**
 * Jogadores de um país (padrão: Brasil) a partir do dump semanal do ranking do aomstats
 * (https://aomstats.io/api/db_dumps, gerado todo domingo às 04:00 UTC). O dump tem uma linha por jogador por ranking,
 * com `country` (código de duas letras) e `lastmatchdate` (unix).
 *
 * Regra do aomstats: não baixar o mesmo arquivo de novo se o checksum não mudou. Guardamos o checksum lido no banco.
 */
import { gunzipSync } from 'fflate'
import { AOMSTATS } from './aomstats.js'
import type { Db } from './db.js'
import { track } from './collect.js'

const USER_AGENT = 'aom-parse-collector (+https://github.com/forkxx/aom-parse)'

interface DumpIndex {
  leaderboard?: { checksum: string; url: string; num_entries?: number }
}

/** Parser de CSV (RFC 4180: aspas, aspas dobradas e quebras de linha dentro de campos). */
export function* parseCsv(text: string): Generator<string[]> {
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      yield row
      row = []
      field = ''
    } else field += c
  }
  if (field !== '' || row.length) {
    row.push(field)
    yield row
  }
}

export interface CountryPlayer {
  profileId: number
  alias: string
  lastMatch: number
}

/** Jogadores do país que jogaram desde `since` (unix), um por perfil, com a partida mais recente entre os rankings. */
export function playersFromDump(csv: string, country: string, since: number): CountryPlayer[] {
  const rows = parseCsv(csv)
  const header = rows.next().value as string[] | undefined
  if (!header) return []
  const col = (name: string) => {
    const i = header.indexOf(name)
    if (i < 0) throw new Error(`Dump do ranking sem a coluna ${name}`)
    return i
  }
  const [cCountry, cId, cAlias, cLast] = [col('country'), col('profile_id'), col('alias'), col('lastmatchdate')]
  const byId = new Map<number, CountryPlayer>()
  for (const r of rows) {
    if ((r[cCountry] ?? '').toLowerCase() !== country) continue
    const last = Number(r[cLast])
    const id = Number(r[cId])
    if (!Number.isSafeInteger(id) || !(last >= since)) continue
    const old = byId.get(id)
    if (!old || old.lastMatch < last) byId.set(id, { profileId: id, alias: r[cAlias] ?? '', lastMatch: last })
  }
  return [...byId.values()]
}

/**
 * Lê o dump do ranking (se mudou desde a última vez) e passa a acompanhar os jogadores do país ativos nos últimos
 * `activeDays` dias. Devolve quantos entraram ou foram atualizados, ou null se o dump não mudou.
 */
export async function syncCountry(db: Db, opts: { country?: string; activeDays?: number; now: number; log?: (s: string) => void }): Promise<number | null> {
  const country = (opts.country ?? 'br').toLowerCase()
  const index = (await (await fetch(`${AOMSTATS}/api/db_dumps`, { headers: { 'User-Agent': USER_AGENT } })).json()) as DumpIndex
  const lb = index.leaderboard
  if (!lb?.url || !lb.checksum) throw new Error('Índice de dumps do aomstats sem o dump do ranking')
  const key = `leaderboard_dump:${country}`
  const [prev] = await db.query('SELECT value FROM meta WHERE key = ?', [key])
  if (prev?.value === lb.checksum) return null

  const res = await fetch(new URL(lb.url, AOMSTATS), { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`Dump do ranking: aomstats respondeu ${res.status}`)
  const csv = new TextDecoder().decode(gunzipSync(new Uint8Array(await res.arrayBuffer())))
  const players = playersFromDump(csv, country, opts.now - (opts.activeDays ?? 30) * 86400)
  await track(
    db,
    players.map((p) => p.profileId),
    'country',
    opts.now,
    new Map(players.map((p) => [p.profileId, p.lastMatch])),
  )
  await db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [key, lb.checksum])
  opts.log?.(`Dump do ranking (${lb.checksum}): ${players.length} jogadores de ${country.toUpperCase()} ativos acompanhados.`)
  return players.length
}

/** País de todo jogador do dump do ranking (profile_id → código de duas letras, minúsculo). */
export function countryMap(csv: string): Map<number, string> {
  const rows = parseCsv(csv)
  const header = rows.next().value as string[] | undefined
  const out = new Map<number, string>()
  if (!header) return out
  const cId = header.indexOf('profile_id')
  const cCountry = header.indexOf('country')
  if (cId < 0 || cCountry < 0) throw new Error('Dump do ranking sem profile_id ou country')
  for (const r of rows) {
    const id = Number(r[cId])
    const cc = (r[cCountry] ?? '').trim().toLowerCase()
    if (Number.isSafeInteger(id) && /^[a-z]{2}$/.test(cc)) out.set(id, cc)
  }
  return out
}
