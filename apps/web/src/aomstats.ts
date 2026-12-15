/**
 * Cliente do aomstats.io: lista as partidas de um perfil e baixa os replays que o site guarda.
 *
 * Endpoints (não documentados oficialmente; vistos em código público que consome o aomstats):
 * - `GET /api/profile/{profile_id}/matches?leaderboard={id}&before={unix}`: uma linha por jogador por
 *   partida, mais recentes primeiro, de um ranking só (0 = não ranqueada/personalizada, 1 = 1v1
 *   ranqueada, 2 = equipes ranqueada). `before` pagina para trás no tempo.
 * - `GET /static/replays/{replay_file}`: o replay, normalmente `.mythrec.gz`.
 *
 * O aomstats.io não libera CORS, então as chamadas passam pelo proxy em `proxy/aomstats-worker.js`
 * (Cloudflare Worker). `VITE_AOMSTATS_PROXY` no build troca a URL; vazio cai no aomstats direto.
 */

export const AOMSTATS = 'https://aomstats.io'
/** URL do Worker publicado pelo workflow "Deploy proxy". */
const DEFAULT_PROXY = 'https://aom-parse-proxy.smurfdoforkao.workers.dev'
export const BASE: string =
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
  leaderboard_id?: number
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
  leaderboard: number | null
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

/** Rankings do aomstats. Cada um tem a sua lista de partidas. */
export const LEADERBOARDS = [
  { id: 1, label: '1v1 ranqueada' },
  { id: 2, label: 'Equipes ranqueada' },
  { id: 0, label: 'Não ranqueada' },
] as const

export async function fetchLeaderboardRows(profileId: number, leaderboard: number, before?: number): Promise<MatchRow[]> {
  const params = new URLSearchParams({ leaderboard: String(leaderboard) })
  if (before) params.set('before', String(before))
  const res = await get(`/api/profile/${profileId}/matches?${params}`)
  const data: unknown = await res.json()
  if (!Array.isArray(data)) throw new Error('Resposta inesperada do aomstats.io (não é uma lista)')
  return (data as MatchRow[]).map((row) => ({ ...row, leaderboard_id: row.leaderboard_id ?? leaderboard }))
}

/** Primeira página de todos os rankings juntos (partidas recentes de qualquer modo). */
export async function fetchMatchRows(profileId: number, before?: number): Promise<MatchRow[]> {
  const pages = await Promise.all(LEADERBOARDS.map((lb) => fetchLeaderboardRows(profileId, lb.id, before)))
  return pages.flat()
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
        leaderboard: typeof row.leaderboard_id === 'number' ? row.leaderboard_id : null,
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

/** Quais destas partidas têm replay na World's Edge (API oficial do jogo, a mesma do aom.gg), pelo nosso servidor. */
export async function worldsEdgeAvailable(ids: number[]): Promise<Set<number>> {
  const out = new Set<number>()
  if (BASE === AOMSTATS) return out
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10)
    const res = await fetch(`${BASE}/history/we/replays?ids=${chunk.join(',')}`)
    if (!res.ok) throw new Error(`o servidor respondeu ${res.status} ao procurar na World's Edge`)
    const { available } = (await res.json()) as { available: Record<string, number> }
    for (const id of Object.keys(available)) out.add(Number(id))
  }
  return out
}

/** Baixa o replay de uma partida da World's Edge, pelo nosso servidor (o arquivo dela não tem CORS). */
export async function downloadWorldsEdgeReplay(matchId: number): Promise<Uint8Array> {
  let res = await fetch(`${BASE}/history/we/replay/${matchId}`)
  for (let attempt = 1; res.status >= 500 && attempt <= 2; attempt++) {
    // Falha passageira da API (pedidos em sequência): espera um pouco e tenta de novo.
    await new Promise((r) => setTimeout(r, 2000 * attempt))
    res = await fetch(`${BASE}/history/we/replay/${matchId}`)
  }
  if (!res.ok) {
    const detail = await res.json().then((b: { error?: string }) => b.error, () => null)
    throw new Error(`a World's Edge não entregou o replay (${detail ?? res.status})`)
  }
  return new Uint8Array(await res.arrayBuffer())
}

// ---------------------------------------------------------------------------------------------------------------
// Histórico guardado pelo coletor (banco D1 atrás do proxy; veja docs/historico.md)
// ---------------------------------------------------------------------------------------------------------------

export interface StoredFingerprint {
  match_id: number
  slot: number
  profile_id: number | null
  name: string
  civ_id: number
  /** Nome do deus segundo o aomstats, quando havia. */
  god: string | null
  /** FINGERPRINT_VERSION com que foi gravada. */
  version: number
  data: import('@aom-parse/parser').ReplayFingerprint
}

/** Região estimada pelo servidor das partidas (tabela regions; docs/regiao-pelo-servidor.md). */
export interface RegionInfo {
  country: string | null
  flag_zone: import('@aom-parse/parser').Zone | null
  zone: import('@aom-parse/parser').Zone | null
  confidence: import('@aom-parse/parser').RegionConfidence
  usable: number
  informative: number
  votes: Partial<Record<import('@aom-parse/parser').Zone, number>>
  consistent: boolean | null
}

export interface StoredHistory {
  profileId: number
  region?: RegionInfo | null
  matches: { match_id: number; start: number; map: string; duration: number | null; leaderboard: number | null; players: MatchPlayer[] }[]
  fingerprints: StoredFingerprint[]
}

/** Partidas guardadas da conta, com a impressão digital de todos os jogadores. null se o histórico não estiver no ar. */
export async function fetchStoredHistory(profileId: number, limit: number): Promise<StoredHistory | null> {
  if (BASE === AOMSTATS) return null
  try {
    const res = await fetch(`${BASE}/history/profile/${profileId}?limit=${limit}`)
    if (!res.ok) return null
    return (await res.json()) as StoredHistory
  } catch {
    return null
  }
}

/** Pede ao coletor para acompanhar a conta daqui em diante. Falhas são ignoradas. */
export function trackProfile(profileId: number): void {
  if (BASE === AOMSTATS) return
  fetch(`${BASE}/history/track/${profileId}`, { method: 'POST' }).catch(() => {})
}

// ---------------------------------------------------------------------------------------------------------------
// Smurf Detector pelo banco (docs/analise-pelo-banco.md)
// ---------------------------------------------------------------------------------------------------------------

export interface DbAccount {
  profile_id: number
  name: string | null
  replays: number
  uploads: number
  last_match: number | null
}

export interface DbSimilar {
  profileId: number
  name: string | null
  /** Partidas guardadas agora (pode ser maior que no último cálculo). */
  storedReplays: number
  profile: (DbAccount & { civs: Record<string, number>; self_score: number | null }) | null
  computedAt: number | null
  compared: number | null
  region?: RegionInfo | null
  similar: {
    rank: number
    other_id: number
    score: number
    together: number
    name: string | null
    replays: number | null
    uploads: number | null
    last_match: number | null
    self_score: number | null
  }[]
}

async function historyGet<T>(path: string): Promise<T> {
  if (BASE === AOMSTATS) throw new Error('o site está sem o servidor do histórico')
  const res = await fetch(BASE + path)
  if (!res.ok) throw new Error(`o servidor respondeu ${res.status}`)
  return (await res.json()) as T
}

export const searchDb = (q: string) =>
  historyGet<{ results: DbAccount[]; computedAt: number | null }>(`/history/search?q=${encodeURIComponent(q)}`)

export const similarInDb = (profileId: number) => historyGet<DbSimilar>(`/history/similar/${profileId}`)

/** Conta do banco com o padrão de hotkeys: [profile_id, nome, replays, campos de grupos de controle]. */
export type HotkeyAccount = [number, string, number, import('@aom-parse/parser').HotkeyFeatures]
let hotkeyIndex: Promise<{ accounts: HotkeyAccount[]; computedAt: number | null }> | null = null
/** Padrão de hotkeys das contas do banco (baixado uma vez por visita). */
export function fetchHotkeyIndex() {
  hotkeyIndex ??= historyGet<{ accounts: HotkeyAccount[]; computedAt: number | null }>('/history/hotkeys').catch((err: unknown) => {
    hotkeyIndex = null
    throw err
  })
  return hotkeyIndex
}

/**
 * Envia ao banco as impressões digitais de um replay lido no navegador (o arquivo não sai do aparelho).
 * Devolve 'saved', 'exists' (a partida já estava no banco) ou null se não deu para enviar.
 */
export async function uploadFingerprints(payload: {
  guid: string
  version: number
  /** PARSER_VERSION do parser que leu o replay: um envio antigo, lido por um parser com erro, é substituído. */
  parser: number
  map: string
  durationSecs: number
  build: number | null
  fingerprints: { slot: number; data: import('@aom-parse/parser').ReplayFingerprint }[]
}): Promise<'saved' | 'replaced' | 'exists' | null> {
  if (BASE === AOMSTATS) return null
  try {
    const res = await fetch(`${BASE}/history/upload`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) })
    if (!res.ok) return null
    return ((await res.json()) as { status: 'saved' | 'replaced' | 'exists' }).status
  } catch {
    return null
  }
}
