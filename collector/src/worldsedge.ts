/**
 * Replays direto da World's Edge, a API oficial do jogo (a mesma que o aom.gg usa no botão "Download replay"). Ela
 * guarda os replays por meses (testado: uma partida de julho de 2026 ainda baixava em dezembro), inclusive partidas
 * personalizadas (Custom) e replays acima de 10 MB, que o aomstats não guarda ou apaga em poucos dias.
 *
 * `getReplayFiles` aceita vários ids de partida de uma vez e devolve, para cada jogador que enviou o replay, um link
 * assinado e temporário para o arquivo (Azure Blob). `size` -1 quer dizer que aquele jogador não enviou.
 */

export const WORLDS_EDGE = 'https://athens-live-api.worldsedgelink.com/community/leaderboard'
const USER_AGENT = 'aom-parse-collector (+https://github.com/forkxx/aom-parse)'
/** Ids por consulta; a API aceita uma lista, mas sem exagero. */
export const WE_BATCH = 10

export interface WeReplay {
  url: string
  size: number
}

export interface WorldsEdgeClient {
  /** Para cada partida com replay disponível, o maior arquivo enviado. Partidas sem replay ficam de fora. */
  replayFiles(matchIds: number[]): Promise<Map<number, WeReplay>>
  download(url: string): Promise<Uint8Array>
  /**
   * Início da partida mais recente de cada conta (getRecentMatchHistory aceita vários profile_ids por pedido). Contas sem
   * partida recente ficam de fora. Opcional: sem ele, o coletor lista todas as contas no aomstats.
   */
  recentStarts?(profileIds: number[]): Promise<Map<number, number>>
}

interface RecentHistoryResponse {
  result?: { code?: number; message?: string }
  matchHistoryStats?: { startgametime?: number; matchhistoryreportresults?: { profile_id?: number }[] }[]
}

/** Para cada conta pedida, o maior startgametime em que ela aparece. */
export function latestStarts(data: RecentHistoryResponse, ids: number[]): Map<number, number> {
  const want = new Set(ids)
  const out = new Map<number, number>()
  for (const m of data.matchHistoryStats ?? []) {
    const start = Number(m.startgametime) || 0
    for (const r of m.matchhistoryreportresults ?? []) {
      if (typeof r.profile_id !== 'number' || !want.has(r.profile_id)) continue
      if (start > (out.get(r.profile_id) ?? 0)) out.set(r.profile_id, start)
    }
  }
  return out
}

interface ReplayFilesResponse {
  result?: { code?: number; message?: string }
  replayFiles?: { matchhistory_id?: number; url?: string; size?: number }[]
}

/** Escolhe um arquivo por partida (o maior; os jogadores enviam o mesmo replay, às vezes um corta antes). */
export function pickReplays(data: ReplayFilesResponse): Map<number, WeReplay> {
  const out = new Map<number, WeReplay>()
  for (const f of data.replayFiles ?? []) {
    if (typeof f.matchhistory_id !== 'number' || typeof f.url !== 'string' || !f.url) continue
    if (typeof f.size !== 'number' || f.size <= 0) continue
    const cur = out.get(f.matchhistory_id)
    if (!cur || f.size > cur.size) out.set(f.matchhistory_id, { url: f.url, size: f.size })
  }
  return out
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function worldsEdgeClient(delayMs = 1000): WorldsEdgeClient {
  async function get(url: string): Promise<Response> {
    await sleep(delayMs)
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
      if (res.ok) return res
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(delayMs * 10 * (attempt + 1))
        continue
      }
      throw new Error(`World's Edge respondeu ${res.status}`)
    }
  }
  return {
    async replayFiles(matchIds) {
      if (!matchIds.length) return new Map()
      const ids = encodeURIComponent(`[${matchIds.join(',')}]`)
      const data = (await (await get(`${WORLDS_EDGE}/getReplayFiles?title=athens&matchIDs=${ids}`)).json()) as ReplayFilesResponse
      // code 0 = ok; 2 = nenhuma das partidas foi encontrada (antiga demais).
      if (data.result?.code && data.result.code !== 2) throw new Error(`World's Edge: ${data.result.message ?? data.result.code}`)
      return pickReplays(data)
    },
    async download(url) {
      return new Uint8Array(await (await get(url)).arrayBuffer())
    },
    async recentStarts(profileIds) {
      if (!profileIds.length) return new Map()
      const ids = encodeURIComponent(`[${profileIds.join(',')}]`)
      const data = (await (await get(`${WORLDS_EDGE}/getRecentMatchHistory?title=athens&profile_ids=${ids}`)).json()) as RecentHistoryResponse
      if (data.result?.code) throw new Error(`World's Edge: ${data.result.message ?? data.result.code}`)
      return latestStarts(data, profileIds)
    },
  }
}
