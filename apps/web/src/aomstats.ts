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

import { KNOWN_CIVS, decodeBehaviorIndex } from '@aom-parse/parser'
import { gzipText } from './gzip'
import { cached } from './localCache'
import { DB_FULL_EVENT } from './events'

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
  /** 'worldsedge' nas linhas que vieram da World's Edge (a lista do aom.gg); ausente nas do aomstats. */
  source?: 'worldsedge'
  /** Id do deus, nas linhas da World's Edge (o aomstats manda o nome em `god`). */
  civ_id?: number
  [key: string]: unknown
}

export interface MatchPlayer {
  profileId: number
  name: string
  god: string
  team: number | null
  win: boolean | null
  /** Veio do aomstats (false: da World's Edge). */
  fromAomstats?: boolean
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
  /** O aomstats conhece a partida (false: só a World's Edge, a lista do aom.gg). */
  aomstats: boolean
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

/** "rm_oasis" de "rm_oasis", "rm_oasis.xs" ou "maps/rm_oasis" (a World's Edge às vezes manda caminho e extensão). */
export function mapName(raw: string): string {
  return raw.split(/[\\/]/).pop()!.replace(/\.\w+$/, '')
}

/**
 * Todas as partidas da conta no aomstats: pagina cada ranking para trás até acabar (no máximo `maxPages` páginas por
 * ranking). `onPage` recebe o total de partidas encontradas até agora; `cancelled` interrompe entre páginas.
 */
export async function fetchAllMatchRows(
  profileId: number,
  opts: { maxPages?: number; onPage?: (matches: number) => void; cancelled?: () => boolean } = {},
): Promise<MatchRow[]> {
  const all: MatchRow[] = []
  const ids = new Set<number>()
  await Promise.all(
    LEADERBOARDS.map(async (lb) => {
      let before: number | undefined
      for (let page = 0; page < (opts.maxPages ?? 40); page++) {
        if (opts.cancelled?.()) return
        const rows = await fetchLeaderboardRows(profileId, lb.id, before)
        all.push(...rows)
        rows.forEach((r) => ids.add(r.match_id))
        opts.onPage?.(ids.size)
        const starts = rows.map((r) => r.startgametime).filter((t) => t > 0)
        if (!starts.length) return
        const next = Math.min(...starts) - 1
        // Página que não anda para trás (ou vazia): acabou.
        if (before !== undefined && next >= before) return
        before = next
      }
    }),
  )
  return all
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
        map: mapName(row.mapname ?? ''),
        duration: typeof row.duration === 'number' ? row.duration : null,
        description: row.description ?? '',
        leaderboard: typeof row.leaderboard_id === 'number' ? row.leaderboard_id : null,
        players: [],
        replays: [],
        aomstats: false,
      }
      byId.set(row.match_id, m)
    }
    if (row.source !== 'worldsedge' && !m.aomstats) {
      // O aomstats tem os dados mais completos (modo, nome do deus): eles valem mais que os da World's Edge.
      m.aomstats = true
      if (row.mapname) m.map = row.mapname
      if (typeof row.duration === 'number') m.duration = row.duration
      if (typeof row.leaderboard_id === 'number') m.leaderboard = row.leaderboard_id
      if (row.description) m.description = row.description
      m.players = m.players.filter((p) => p.fromAomstats)
    }
    const fromAomstats = row.source !== 'worldsedge'
    const known = m.players.findIndex((p) => p.profileId === row.profile_id)
    // Jogador que veio só da World's Edge dá lugar à linha do aomstats.
    if (known >= 0 && fromAomstats && !m.players[known]!.fromAomstats) m.players.splice(known, 1)
    if (!m.players.some((p) => p.profileId === row.profile_id)) {
      m.players.push({
        profileId: row.profile_id,
        name: playerName(row),
        god: row.god != null ? String(row.god) : row.civ_id != null ? (KNOWN_CIVS[row.civ_id] ?? '') : '',
        team: typeof row.team === 'number' ? row.team : null,
        win: row.win == null ? null : Boolean(row.win),
        fromAomstats,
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

/**
 * Partidas recentes da conta na World's Edge (API oficial do jogo; é a lista que o aom.gg mostra), pelo nosso servidor,
 * no formato das linhas do aomstats. Pega também partidas que o aomstats não registrou.
 */
export async function fetchWorldsEdgeRows(profileId: number): Promise<MatchRow[]> {
  if (BASE === AOMSTATS) return []
  let res: Response
  try {
    res = await fetch(`${BASE}/history/we/matches/${profileId}`)
  } catch (err) {
    throw new BlockedError(err instanceof Error ? err.message : String(err))
  }
  if (!res.ok) {
    const detail = await res.json().then((b: { error?: string }) => b.error, () => null)
    throw new Error(`a World's Edge não listou as partidas (${detail ?? res.status})`)
  }
  const { rows } = (await res.json()) as { rows: MatchRow[] }
  return Array.isArray(rows) ? rows.map((r) => ({ ...r, source: 'worldsedge' as const })) : []
}

/** Quais destas partidas têm replay na World's Edge (API oficial do jogo, a mesma do aom.gg), pelo nosso servidor. */
export async function worldsEdgeAvailable(ids: number[], onSkip?: (skipped: number) => void): Promise<Set<number>> {
  const out = new Set<number>()
  if (BASE === AOMSTATS) return out
  let skipped = 0
  let lastError = ''
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10)
    let res = await fetch(`${BASE}/history/we/replays?ids=${chunk.join(',')}`).catch(() => null)
    // A World's Edge às vezes recusa pedidos em sequência (429/5xx): espera um pouco e tenta de novo.
    for (let attempt = 1; (!res || res.status === 429 || res.status >= 500) && attempt <= 3; attempt++) {
      await new Promise((r) => setTimeout(r, 1500 * attempt))
      res = await fetch(`${BASE}/history/we/replays?ids=${chunk.join(',')}`).catch(() => null)
    }
    if (!res || !res.ok) {
      // Um lote que falhou não derruba a busca toda: segue com os outros e avisa quantas partidas ficaram de fora.
      lastError = res ? `o servidor respondeu ${res.status}` : 'sem conexão com o servidor'
      skipped += chunk.length
      continue
    }
    const { available } = (await res.json()) as { available: Record<string, number> }
    for (const id of Object.keys(available)) out.add(Number(id))
  }
  if (skipped && skipped === ids.length) throw new Error(`${lastError} ao procurar na World's Edge`)
  if (skipped) onSkip?.(skipped)
  return out
}

/** Baixa o replay de uma partida da World's Edge, pelo nosso servidor (o arquivo dela não tem CORS). */
export async function downloadWorldsEdgeReplay(matchId: number): Promise<Uint8Array> {
  const url = `${BASE}/history/we/replay/${matchId}`
  let lastNetworkError: unknown = null
  // A conexão às vezes cai no meio do download ("NetworkError" / "Failed to fetch"), e a API falha em pedidos em
  // sequência (5xx): até 3 tentativas, esperando um pouco mais a cada vez.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt))
    let res: Response
    try {
      res = await fetch(url)
    } catch (err) {
      lastNetworkError = err
      continue
    }
    if (res.status >= 500 && attempt < 2) continue
    if (!res.ok) {
      const detail = await res.json().then((b: { error?: string }) => b.error, () => null)
      throw new Error(`a World's Edge não entregou o replay (${detail ?? res.status})`)
    }
    try {
      return new Uint8Array(await res.arrayBuffer())
    } catch (err) {
      // O corpo parou no meio: tenta de novo.
      lastNetworkError = err
    }
  }
  throw new ReplayNetworkError(lastNetworkError)
}

/** A conexão caiu nas 3 tentativas de baixar o replay (falha de rede passageira, não do arquivo). */
export class ReplayNetworkError extends Error {
  constructor(cause: unknown) {
    super(`a conexão caiu ao baixar o replay, mesmo tentando 3 vezes (${cause instanceof Error ? cause.message : String(cause)})`)
    this.name = 'ReplayNetworkError'
  }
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
  matches: { match_id: number; start: number; map: string; duration: number | null; leaderboard: number | null; players: MatchPlayer[]; real_id?: number | null }[]
  fingerprints: StoredFingerprint[]
}

/**
 * Partidas enviadas pelo site ficam no banco com um id próprio (negativo); quando o site informou o id da partida no
 * jogo (real_id), troca pelo id real, para a análise reconhecer a partida e não baixar o replay de novo.
 */
export function withRealIds(h: StoredHistory): StoredHistory {
  const have = new Set(h.matches.map((m) => m.match_id))
  const map = new Map<number, number>()
  for (const m of h.matches) if (m.match_id < 0 && m.real_id && !have.has(m.real_id)) map.set(m.match_id, m.real_id)
  if (!map.size) return h
  const fix = (id: number) => map.get(id) ?? id
  const seen = new Set<number>()
  return {
    ...h,
    matches: h.matches
      .map((m) => ({ ...m, match_id: fix(m.match_id) }))
      .filter((m) => (seen.has(m.match_id) ? false : (seen.add(m.match_id), true))),
    fingerprints: h.fingerprints.map((f) => ({ ...f, match_id: fix(f.match_id) })),
  }
}

/** Partidas guardadas da conta, com a impressão digital de todos os jogadores. null se o histórico não estiver no ar. */
export async function fetchStoredHistory(profileId: number, limit: number): Promise<StoredHistory | null> {
  if (BASE === AOMSTATS) return null
  try {
    const res = await fetch(`${BASE}/history/profile/${profileId}?limit=${limit}`)
    if (!res.ok) return null
    return withRealIds((await res.json()) as StoredHistory)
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
    country?: string | null
  }[]
}

async function historyGet<T>(path: string): Promise<T> {
  if (BASE === AOMSTATS) throw new Error('o site está sem o servidor do histórico')
  const res = await fetch(BASE + path)
  if (!res.ok) {
    // O Worker explica o erro no corpo (ex.: cota diária do banco estourada); o código vai junto para o site reconhecer.
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null
    throw new Error(`o servidor respondeu ${res.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}`)
  }
  return (await res.json()) as T
}

export const searchDb = (q: string) =>
  historyGet<{ results: DbAccount[]; computedAt: number | null }>(`/history/search?q=${encodeURIComponent(q)}`)

export const similarInDb = (profileId: number) => historyGet<DbSimilar>(`/history/similar/${profileId}`)

/** Os índices do banco são recalculados uma vez por dia: no aparelho, valem por 6 horas. */
const INDEX_MAX_AGE = 6 * 3600
/** Índice vazio (o cálculo diário está sendo refeito) não fica guardado no aparelho nem na memória da visita. */
const hasAccounts = (i: { accounts: unknown[] }) => i.accounts.length > 0
/**
 * Endereço dos índices. O `v` muda quando uma resposta errada pode ter ficado presa em cache (navegador ou borda da
 * Cloudflare): v=2 pula as listas vazias guardadas em 17/12/2026, quando o cálculo diário perdeu as tabelas.
 */
const INDEX_PATH = (name: 'behavior' | 'hotkeys') => `/history/${name}?v=2`

/** Conta do banco com o padrão de hotkeys: [profile_id, nome, replays, campos de grupos de controle]. */
export type HotkeyAccount = [number, string, number, import('@aom-parse/parser').HotkeyFeatures]
let hotkeyIndex: Promise<{ accounts: HotkeyAccount[]; computedAt: number | null }> | null = null
/** Padrão de hotkeys das contas do banco (baixado uma vez por visita). */
export function fetchHotkeyIndex() {
  hotkeyIndex ??= cached('hotkeys', INDEX_MAX_AGE, () =>
    historyGet<{ accounts: HotkeyAccount[]; computedAt: number | null }>(INDEX_PATH('hotkeys')),
    hasAccounts,
  ).then(
    (i) => {
      if (!hasAccounts(i)) hotkeyIndex = null
      return i
    },
    (err: unknown) => {
      hotkeyIndex = null
      throw err
    },
  )
  return hotkeyIndex
}

/** Conta do banco com a impressão digital completa de comportamento: [profile_id, nome, replays, Features]. */
/** [id, nome, replays, impressão digital, país do perfil (código de duas letras) ou null]. */
export type BehaviorAccount = [number, string, number, import('@aom-parse/parser').Features, (string | null)?]
let behaviorIndex: Promise<{ accounts: BehaviorAccount[]; computedAt: number | null }> | null = null
/** Impressão digital completa das contas do banco (baixada uma vez por visita; calculada uma vez por dia). */
export function fetchBehaviorIndex() {
  behaviorIndex ??= cached('behavior', INDEX_MAX_AGE, () =>
    behaviorFromBinary().catch(() => historyGet<{ accounts: BehaviorAccount[]; computedAt: number | null }>(INDEX_PATH('behavior'))),
    hasAccounts,
  ).then(
    (i) => {
      if (!hasAccounts(i)) behaviorIndex = null
      return i
    },
    (err: unknown) => {
      behaviorIndex = null
      throw err
    },
  )
  return behaviorIndex
}

/**
 * O índice de comportamento em binário (packages/parser/src/behaviorIndex.ts), gerado pelo cálculo diário: ~4x menor que
 * o JSON antes do gzip, sem JSON.parse de vários MB e sem o Worker ler milhares de linhas do banco a cada pedido. Se
 * ainda não existir (ou o navegador não tiver DecompressionStream), cai no JSON.
 */
async function behaviorFromBinary(): Promise<{ accounts: BehaviorAccount[]; computedAt: number | null }> {
  if (BASE === AOMSTATS || typeof DecompressionStream === 'undefined') throw new Error('sem índice binário')
  const res = await fetch(`${BASE}/history/behavior.bin`)
  if (!res.ok || !res.body) throw new Error(`o servidor respondeu ${res.status}`)
  const raw = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  const { entries, computedAt } = decodeBehaviorIndex(raw)
  return { accounts: entries.map((e) => [e.profileId, e.name, e.replays, e.features, e.country]), computedAt }
}

let dbFull = false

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
  /** Início da partida (segundos), quando o site sabe. */
  start?: number
  /** Id da partida no jogo, quando o site sabe: a próxima análise acha a partida no banco sem baixar o replay. */
  matchId?: number
  fingerprints: { slot: number; data: import('@aom-parse/parser').ReplayFingerprint }[]
}): Promise<'saved' | 'replaced' | 'exists' | null> {
  if (BASE === AOMSTATS || dbFull) return null
  try {
    const text = JSON.stringify(payload)
    const gz = await gzipText(text)
    const res = await fetch(`${BASE}/history/upload${gz ? '?gz=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: gz ?? text })
    if (res.status === 503 && ((await res.json().catch(() => ({}))) as { full?: boolean }).full) {
      // Cota de gravação do dia acabou: não tenta de novo nesta visita e avisa a tela uma vez.
      dbFull = true
      window.dispatchEvent(new Event(DB_FULL_EVENT))
      return null
    }
    if (!res.ok) return null
    return ((await res.json()) as { status: 'saved' | 'replaced' | 'exists' }).status
  } catch {
    return null
  }
}

/**
 * Baixa o replay de uma partida: do aomstats quando ele tem o arquivo (e da World's Edge se o aomstats já apagou), ou
 * direto da World's Edge. `file` escolhe um dos arquivos do aomstats; sem ele, o primeiro.
 */
export async function downloadMatchReplay(match: Pick<Match, 'id' | 'replays'>, file = match.replays[0]): Promise<{ bytes: Uint8Array; from: 'aomstats' | 'worldsedge' }> {
  if (!file) return { bytes: await downloadWorldsEdgeReplay(match.id), from: 'worldsedge' }
  try {
    return { bytes: await downloadReplay(file), from: 'aomstats' }
  } catch (err) {
    if (err instanceof BlockedError) throw err
    return { bytes: await downloadWorldsEdgeReplay(match.id), from: 'worldsedge' }
  }
}
