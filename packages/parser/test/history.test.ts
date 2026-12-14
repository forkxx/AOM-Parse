import { describe, expect, it } from 'vitest'
import { accountSignals, comparePairHistory, type HistoryMatch } from '../src/index.js'

const m = (matchId: number, start: number, duration: number | null, win: boolean | null, players: number[]): HistoryMatch => ({
  matchId,
  start,
  duration,
  win,
  players,
})

describe('histórico de partidas', () => {
  it('acha partidas simultâneas e partidas jogadas juntas', () => {
    const a = [m(1, 1000, 600, true, [10, 99]), m(2, 5000, 600, false, [10, 20]), m(3, 9000, 300, false, [10, 98])]
    const b = [m(4, 1300, 600, true, [20, 97]), m(2, 5000, 600, true, [10, 20]), m(5, 20000, 600, true, [20, 96])]
    const r = comparePairHistory(
      { profileId: 10, matches: a, signals: accountSignals(a, () => 0) },
      { profileId: 20, matches: b, signals: accountSignals(b, () => 0) },
    )
    expect(r.overlapping.map(([x, y]) => [x.matchId, y.matchId])).toEqual([[1, 4]])
    expect(r.together.map((x) => x.matchId)).toEqual([2])
    expect(r.hourSimilarity).toBeNull()
  })

  it('conta derrotas curtas', () => {
    const s = accountSignals([m(1, 0, 200, false, []), m(2, 0, 900, true, []), m(3, 0, 1200, true, []), m(4, 0, 100, true, [])], () => 3)
    expect(s.shortLossFrac).toBeCloseTo(0.25)
    expect(s.longWinRate).toBe(1)
    expect(s.hours[3]).toBe(4)
  })
})

describe('conexão e configuração', () => {
  it('lê a região do servidor e as configurações de cada jogador', async () => {
    const { readFileSync } = await import('node:fs')
    const { readReplay, fingerprintReplay, groupByProfile, compareSetup } = await import('../src/index.js')
    const load = (n: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${n}`, import.meta.url)))
    const fps = []
    const servers: string[] = []
    for (const f of ['oasis-odi-vs-fux.mythrec', 'tundra-fux-vs-tsu.mythrec', 'alfheim-fux-vs-set.mythrec']) {
      const list = fingerprintReplay(await readReplay(load(f)))
      servers.push(list[0]!.setup!.server!)
      fps.push(...list)
    }
    expect(servers).toEqual(['southcentralus', 'brazilsouth', 'northcentralus'])
    const nexus = fps.filter((f) => f.name === 'Nexus')
    expect(nexus.every((f) => f.setup?.assetPack === true && f.setup.gamepad === false)).toBe(true)
    const thunder = fps.find((f) => f.name === 'thunder_aom')!
    expect(thunder.setup?.autoTrain).toBe(true)

    const profiles = groupByProfile(fps)
    const rows = compareSetup(profiles.find((p) => p.name === 'Nexus')!, profiles.find((p) => p.name === 'thunder_aom')!)
    // thunder_aom tem 1 partida só: o servidor não é comparado.
    expect(rows.find((r) => r.label === 'Servidores das partidas')!.match).toBeNull()
    expect(rows.find((r) => r.label === 'Treino militar automático')!.match).toBe(false)
  })
})
