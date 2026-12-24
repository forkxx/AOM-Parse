import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAllMatchRows, historyWindows, mergeHistory, worldsEdgeAvailable, type MatchRow, type StoredHistory } from '../src/aomstats'

/** aomstats de mentira: 10 partidas por página, da mais nova para a mais velha, com duas linhas (jogadores) por partida. */
function fakeAomstats(starts: number[]) {
  const sorted = [...starts].sort((a, b) => b - a)
  const stats = { calls: 0, running: 0, peak: 0 }
  const fetchPage = async (_id: number, leaderboard: number, before?: number): Promise<MatchRow[]> => {
    stats.calls++
    stats.peak = Math.max(stats.peak, ++stats.running)
    await new Promise((r) => setTimeout(r, 1))
    stats.running--
    if (leaderboard !== 1) return []
    const page = sorted.filter((s) => before === undefined || s <= before).slice(0, 10)
    return page.flatMap((s) => [1, 2].map((p) => ({ match_id: s, startgametime: s, profile_id: p }) as unknown as MatchRow))
  }
  return { fetchPage: fetchPage as never, stats }
}

describe('fetchAllMatchRows', () => {
  const now = Math.floor(Date.now() / 1000)
  const starts = Array.from({ length: 137 }, (_, i) => now - 3600 - i * 400_000)

  it('traz cada partida uma vez, com os dois jogadores, em pedidos paralelos', async () => {
    const { fetchPage, stats } = fakeAomstats(starts)
    const cut: number[] = []
    const rows = await fetchAllMatchRows(1, { fetchPage, onCut: (l) => cut.push(...l) })
    expect(rows.length).toBe(starts.length * 2)
    expect(new Set(rows.map((r) => r.match_id)).size).toBe(starts.length)
    expect(stats.peak).toBeGreaterThan(1)
    expect(stats.peak).toBeLessThanOrEqual(6)
    expect(cut).toEqual([])
  })

  it('avisa quando o limite de páginas deixou partidas de fora', async () => {
    const { fetchPage } = fakeAomstats(starts)
    const cut: number[] = []
    await fetchAllMatchRows(1, { fetchPage, maxPages: 7, onCut: (l) => cut.push(...l) })
    expect(cut).toEqual([1])
  })

  it('os períodos cobrem todo o histórico sem buraco nem sobra', () => {
    const w = historyWindows(now, 5)
    expect(w[0].to).toBeUndefined()
    expect(w[4].from).toBe(0)
    for (let i = 1; i < w.length; i++) expect(w[i].to).toBe(w[i - 1].from)
  })
})

describe('mergeHistory', () => {
  const m = (id: number) => ({ match_id: id, start: id }) as StoredHistory['matches'][number]
  const f = (id: number, name = 'a') => ({ match_id: id, name }) as unknown as StoredHistory['fingerprints'][number]
  const copy = { profileId: 1, matches: [m(1), m(2)], fingerprints: [f(1), f(2)] } as StoredHistory

  it('junta só as novas, troca as repetidas e tira as que saíram do banco', () => {
    const news = { profileId: 1, matches: [m(3), m(2)], fingerprints: [f(3), f(2, 'nova')], ids: [3, 2], absent: [9] } as StoredHistory & { ids: number[] }
    const out = mergeHistory(copy, news)!
    expect(out.matches.map((x) => x.match_id)).toEqual([3, 2])
    expect(out.fingerprints).toEqual([f(3), f(2, 'nova')])
    expect(out.absent).toEqual([9])
  })

  it('pede tudo de novo quando falta alguma partida ou o servidor não manda a lista', () => {
    const news = { profileId: 1, matches: [m(3)], fingerprints: [f(3)] } as StoredHistory
    expect(mergeHistory(copy, { ...news, ids: [3, 2, 1, 5] })).toBeNull()
    expect(mergeHistory(copy, news)).toBeNull()
  })
})

describe('worldsEdgeAvailable', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('desiste de um lote sem resposta e segue com o próximo, em vez de ficar parado', async () => {
    vi.useFakeTimers()
    let calls = 0
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) =>
      ++calls === 1
        ? new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason)))
        : Promise.resolve(new Response(JSON.stringify({ available: { 61: 5000 }, failed: [] }))),
    )
    const skipped: number[] = []
    const found = worldsEdgeAvailable(Array.from({ length: 61 }, (_, i) => i + 1), (n) => skipped.push(n), 1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect([...(await found)]).toEqual([61])
    expect(skipped).toEqual([60])
    expect(calls).toBe(2)
  })
})
