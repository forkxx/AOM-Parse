/**
 * Cliente mínimo do aomstats.io para o coletor (Node). Mesmos endpoints do site (veja docs/fontes-de-dados.md), mas
 * direto, sem o proxy: o GitHub Actions não tem a restrição de CORS do navegador.
 */

export const AOMSTATS = 'https://aomstats.io'
const USER_AGENT = 'aom-parse-collector (+https://github.com/forkxx/aom-parse)'

/** 0 = não ranqueada/personalizada, 1 = 1v1 ranqueada, 2 = equipes ranqueada. */
export const LEADERBOARDS = [1, 2, 0] as const

export interface MatchRow {
  match_id: number
  profile_id: number
  startgametime: number
  mapname?: string
  duration?: number
  team?: number
  god?: string | number
  win?: boolean | number
  replay_file?: string | null
  name?: string
  alias?: string
  [key: string]: unknown
}

export interface StoredPlayer {
  profileId: number
  name: string
  god: string
  team: number | null
  win: boolean | null
}

export interface Match {
  id: number
  start: number
  map: string
  duration: number | null
  leaderboard: number
  players: StoredPlayer[]
  replays: string[]
}

export interface AomstatsClient {
  matches(profileId: number): Promise<Match[]>
  replay(file: string): Promise<Uint8Array>
}

function playerName(row: MatchRow): string {
  for (const key of ['name', 'alias', 'player_name', 'profile_name']) {
    const v = row[key]
    if (typeof v === 'string' && v) return v
  }
  return String(row.profile_id)
}

/** Agrupa as linhas da API (uma por jogador) em partidas, mais recentes primeiro. */
export function groupMatches(rows: (MatchRow & { leaderboard_id: number })[]): Match[] {
  const byId = new Map<number, Match>()
  for (const row of rows) {
    let m = byId.get(row.match_id)
    if (!m) {
      m = {
        id: row.match_id,
        start: row.startgametime,
        map: row.mapname ?? '',
        duration: typeof row.duration === 'number' ? row.duration : null,
        leaderboard: row.leaderboard_id,
        players: [],
        replays: [],
      }
      byId.set(row.match_id, m)
    }
    if (!m.players.some((p) => p.profileId === row.profile_id)) {
      m.players.push({
        profileId: row.profile_id,
        name: playerName(row),
        god: row.god == null ? '' : String(row.god),
        team: typeof row.team === 'number' ? row.team : null,
        win: row.win == null ? null : Boolean(row.win),
      })
    }
    if (row.replay_file && !m.replays.includes(row.replay_file)) m.replays.push(row.replay_file)
  }
  return [...byId.values()].sort((a, b) => b.start - a.start)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Cliente real. `delayMs` é a pausa antes de cada requisição, para ser gentil com o aomstats (o coletor roda em série,
 * uma requisição por vez).
 */
export function aomstatsClient(delayMs = 1500): AomstatsClient {
  async function get(path: string): Promise<Response> {
    await sleep(delayMs)
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(AOMSTATS + path, { headers: { 'User-Agent': USER_AGENT } })
      if (res.ok) return res
      // 429/5xx: espera e tenta de novo, no máximo 2 vezes.
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(delayMs * 10 * (attempt + 1))
        continue
      }
      throw new Error(`aomstats.io respondeu ${res.status} para ${path}`)
    }
  }
  return {
    async matches(profileId) {
      const rows: (MatchRow & { leaderboard_id: number })[] = []
      for (const lb of LEADERBOARDS) {
        const data: unknown = await (await get(`/api/profile/${profileId}/matches?leaderboard=${lb}`)).json()
        if (!Array.isArray(data)) throw new Error('Resposta inesperada do aomstats.io (não é uma lista)')
        rows.push(...(data as MatchRow[]).map((r) => ({ ...r, leaderboard_id: lb })))
      }
      return groupMatches(rows)
    },
    async replay(file) {
      const res = await get(`/static/replays/${encodeURIComponent(file)}`)
      return new Uint8Array(await res.arrayBuffer())
    },
  }
}
