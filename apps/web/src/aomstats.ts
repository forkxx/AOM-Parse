/**
 * Cliente do aomstats.io: lista as partidas de um perfil e baixa os replays que o site guarda.
 *
 * Endpoints (não documentados oficialmente; vistos em código público que consome o aomstats):
 * - `GET /api/profile/{profile_id}/matches?leaderboard=0&before={unix}`: uma linha por jogador por
 *   partida, mais recentes primeiro. `before` pagina para trás no tempo.
 * - `GET /static/replays/{replay_file}`: o replay, normalmente `.mythrec.gz`.
 *
 * O aomstats.io não libera CORS, então as chamadas passam pelo proxy em `proxy/aomstats-worker.js`
 * (Cloudflare Worker). `VITE_AOMSTATS_PROXY` no build troca a URL; vazio cai no aomstats direto.
 */

export const AOMSTATS = 'https://aomstats.io'
/** URL do Worker publicado pelo workflow "Deploy proxy". */
const DEFAULT_PROXY = 'https://aom-parse-proxy.smurfdoforkao.workers.dev'
const BASE: string =
  ((import.meta.env.VITE_AOMSTATS_PROXY as string | undefined) || DEFAULT_PROXY).replace(/\/$/, '') || AOMSTATS

/** Linha da API. Só tipamos os campos que usamos; o resto fica disponível como `unknown`. */
export interface MatchRow {
  match_id: number
  profile_id: number
  startgametime: number
  mapname?: string
  duration?: number
  description?: string
  resulttype?: number
  team?: number
  god?: string | number
  win?: boolean | number
  replay_file?: string | null
  name?: string
  alias?: string
  [key: string]: unknown
}

export interface MatchPlayer {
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
  description: string
  players: MatchPlayer[]
  /** Um arquivo por jogador que enviou o replay (o "2" ao lado do botão de download no aomstats). */
  replays: string[]
}

/** Erro de rede ou CORS: o navegador não deixa ver qual dos dois, então tratamos juntos. */
export class BlockedError extends Error {}

async function get(path: string): Promise<Response> {
  let res: Response
  try {
    res = await fetch(BASE + path)
  } catch (err) {
    throw new BlockedError(err instanceof Error ? err.message : String(err))
  }
  if (!res.ok) throw new Error(`aomstats.io respondeu ${res.status} para ${path}`)
  return res
}

export async function fetchMatchRows(profileId: number, before?: number): Promise<MatchRow[]> {
  const params = new URLSearchParams({ leaderboard: '0' })
  if (before) params.set('before', String(before))
  const res = await get(`/api/profile/${profileId}/matches?${params}`)
  const data: unknown = await res.json()
  if (!Array.isArray(data)) throw new Error('Resposta inesperada do aomstats.io (não é uma lista)')
  return data as MatchRow[]
}

function playerName(row: MatchRow): string {
  for (const key of ['name', 'alias', 'player_name', 'profile_name']) {
    const v = row[key]
    if (typeof v === 'string' && v) return v
  }
  return String(row.profile_id)
}

/** Agrupa as linhas (uma por jogador) em partidas, mais recentes primeiro. */
export function groupMatches(rows: MatchRow[]): Match[] {
  const byId = new Map<number, Match>()
  for (const row of rows) {
    let m = byId.get(row.match_id)
    if (!m) {
      m = {
        id: row.match_id,
        start: row.startgametime,
        map: row.mapname ?? '',
        duration: typeof row.duration === 'number' ? row.duration : null,
        description: row.description ?? '',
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

/** Link direto no aomstats.io (sempre o original, para o usuário baixar pelo navegador). */
export function replayLink(file: string): string {
  return `${AOMSTATS}/static/replays/${encodeURIComponent(file)}`
}

export async function downloadReplay(file: string): Promise<Uint8Array> {
  const res = await get(`/static/replays/${encodeURIComponent(file)}`)
  return new Uint8Array(await res.arrayBuffer())
}
