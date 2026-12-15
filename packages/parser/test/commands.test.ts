import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  aggregateFingerprints,
  compareProfiles,
  distSimilarity,
  fingerprintPlayer,
  fingerprintReplay,
  groupByProfile,
  rankAgainst,
  readReplay,
  type ReplayFingerprint,
} from '../src/index.js'

const files = ['oasis-odi-vs-fux.mythrec', 'tundra-fux-vs-tsu.mythrec', 'alfheim-fux-vs-set.mythrec']
const load = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))

describe('log de comandos', () => {
  it.each(files)('decodifica todos os lotes de %s', async (file) => {
    const r = await readReplay(load(file))
    expect(r.commands.error).toBeNull()
    expect(r.commands.batches).toHaveLength(r.envelope.ticks)
    expect(r.commands.batches.at(-1)?.tick).toBe(r.envelope.ticks)
    const players = new Set(r.commands.commands.map((c) => c.player))
    expect([...players].sort()).toEqual([1, 2])
    // O perdedor desiste no fim.
    expect(r.commands.commands.filter((c) => c.name === 'resign')).toHaveLength(1)
  })

  it('conta os comandos de um replay conhecido', async () => {
    const r = await readReplay(load('tundra-fux-vs-tsu.mythrec'))
    const count = (player: number, name: string) => r.commands.commands.filter((c) => c.player === player && c.name === name).length
    expect(count(1, 'task')).toBe(710)
    expect(count(2, 'changeControlGroup')).toBe(152)
    expect(count(1, 'train')).toBe(28)
  })
})

describe('impressão digital e similaridade', () => {
  it('distSimilarity: 1 para iguais, 0 para disjuntas', () => {
    expect(distSimilarity([0.5, 0.5], [0.5, 0.5])).toBeCloseTo(1)
    expect(distSimilarity([1, 0], [0, 1])).toBeCloseTo(0)
  })

  it('o mesmo jogador (Nexus) se parece mais consigo mesmo do que com os adversários', async () => {
    const all: ReplayFingerprint[] = []
    for (const f of files) all.push(...fingerprintReplay(await readReplay(load(f))))
    expect(all).toHaveLength(6)

    const nexus = all.filter((f) => f.name === 'Nexus')
    const others = all.filter((f) => f.name !== 'Nexus')
    expect(nexus).toHaveLength(3)

    const single = (f: ReplayFingerprint, i: number) => aggregateFingerprints(`${f.name}#${i}`, [f])
    const selfScores: number[] = []
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) selfScores.push(compareProfiles(single(nexus[i]!, i), single(nexus[j]!, j)).score)
    const crossScores = nexus.flatMap((n, i) => others.map((o, j) => compareProfiles(single(n, i), single(o, 10 + j)).score))
    expect(Math.min(...selfScores)).toBeGreaterThan(Math.max(...crossScores))

    const profiles = groupByProfile(all)
    const nexusProfile = profiles.find((p) => p.name === 'Nexus')!
    const ranking = rankAgainst(nexusProfile, profiles)
    expect(ranking.selfScore).not.toBeNull()
    expect(ranking.selfScore!).toBeGreaterThan(ranking.ranked[0]!.score)
  })

  it('perfil com duas partidas reconhece a terceira (deixa-um-fora)', async () => {
    const all: ReplayFingerprint[] = []
    for (const f of files) all.push(...fingerprintReplay(await readReplay(load(f))))
    const nexus = all.filter((f) => f.name === 'Nexus')
    const others = all.filter((f) => f.name !== 'Nexus').map((f, i) => aggregateFingerprints(`o${i}`, [f]))
    for (let i = 0; i < nexus.length; i++) {
      const profile = aggregateFingerprints('nexus', nexus.filter((_, j) => j !== i))
      const same = compareProfiles(profile, aggregateFingerprints('held', [nexus[i]!])).score
      const best = Math.max(...others.map((o) => compareProfiles(profile, o).score))
      expect(same).toBeGreaterThan(0.65)
      expect(best).toBeLessThan(0.56)
      // Só comportamento (sem os deuses): a partida separada continua sendo reconhecida.
      const opts = { behaviorOnly: true }
      const c = compareProfiles(profile, aggregateFingerprints('held', [nexus[i]!]), undefined, opts)
      expect(c.groups.some((g) => g.id === 'deuses')).toBe(false)
      expect(c.score).toBeGreaterThan(Math.max(...others.map((o) => compareProfiles(profile, o, undefined, opts).score)))
    }
  })

  it('só os 6 primeiros minutos já separam o mesmo jogador dos outros', async () => {
    const all: ReplayFingerprint[] = []
    for (const f of files) {
      const r = await readReplay(load(f))
      for (const p of r.players) all.push(fingerprintPlayer(r, r.commands, p.id, { from: 0, to: 6 * 60 * 20 })!)
    }
    const single = all.map((f, i) => aggregateFingerprints(`${f.name}#${i}`, [f]))
    const same: number[] = []
    const diff: number[] = []
    for (let i = 0; i < single.length; i++)
      for (let j = i + 1; j < single.length; j++)
        (all[i]!.name === all[j]!.name ? same : diff).push(compareProfiles(single[i]!, single[j]!).score)
    expect(Math.min(...same)).toBeGreaterThan(Math.max(...diff))
  })

  it('lê a tecla de cada Ctrl+N', async () => {
    const [p1] = fingerprintReplay(await readReplay(load('alfheim-fux-vs-set.mythrec')))
    const keys = p1!.features.cgAssignKeys!
    // Saturatedopfat usa principalmente o grupo 1.
    expect(keys.indexOf(Math.max(...keys))).toBe(0)
  })
})
