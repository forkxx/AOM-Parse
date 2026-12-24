import { readFileSync, readdirSync } from 'node:fs'
import { fingerprintReplay, groupByProfile, rankAgainst, readReplay, scoreProfiles, type ProfileFingerprint, type ReplayFingerprint } from '@aom-parse/parser'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadConstancyModel } from '../src/constancyModel'
import { SELF_PAIRS, cleanEntries } from '../src/smurfInsights'

/**
 * Trava de velocidade do Smurf Detector: uma conta com centenas de partidas ("Todos") já travou a página por minutos.
 * Os limites em ms têm folga de mais de 10x, para o CI lento não falhar à toa; a relação entre os dois tempos não depende
 * da máquina e pega o que volta a crescer com o quadrado das partidas.
 */
const MATCHES = 300
type Entry = ReplayFingerprint & { source: string }
let base: ReplayFingerprint[] = []

beforeAll(async () => {
  await loadConstancyModel()
  const dir = new URL('../../../packages/parser/fixtures/', import.meta.url)
  for (const f of readdirSync(dir).filter((x) => /1v1|-vs-/.test(x) && x.endsWith('.mythrec')))
    base.push(...fingerprintReplay(await readReplay(new Uint8Array(readFileSync(new URL(f, dir))))))
}, 60_000)

/** `n` partidas de uma conta, cada uma com um adversário diferente. */
function history(n: number): Entry[] {
  return Array.from({ length: n }, (_, i) => {
    const pick = (k: number, profileId: number): Entry => {
      const f = base[k % base.length]!
      return { ...f, profileId, name: `p${profileId}`, source: `match:${i}`, features: { ...f.features, eapm: f.features.eapm * (1 + (i % 13) / 40) } }
    }
    return [pick(i, 1), pick(i + 1, 1000 + i)]
  }).flat()
}

/** Tempo da melhor de 3 vezes, em ms. */
function best(run: () => void): number {
  let ms = Number.POSITIVE_INFINITY
  for (let i = 0; i < 3; i++) {
    const t = performance.now()
    run()
    ms = Math.min(ms, performance.now() - t)
  }
  return ms
}

/** O que a tela refaz cada vez que entram partidas. */
const rebuild = (entries: Entry[]) => {
  const profiles = groupByProfile(cleanEntries(entries).used)
  const me = profiles.find((p) => p.profileId === 1)!
  return rankAgainst(me, profiles, undefined, { selfPairs: SELF_PAIRS })
}

describe('velocidade do Smurf Detector', () => {
  it(`refaz o relatório de uma conta com ${MATCHES} partidas sem crescer com o quadrado delas`, () => {
    const entries = history(MATCHES)
    expect(rebuild(entries).ranked.length).toBe(MATCHES)
    const profiles = groupByProfile(entries)
    const me = profiles.find((p) => p.profileId === 1)!
    const others: ProfileFingerprint[] = profiles.filter((p) => p !== me)
    // A régua: comparar a conta com 5.000 do banco (o que a lista de parecidos faz).
    const index = best(() => {
      for (let i = 0; i < 5000; i++) scoreProfiles(me, others[i % others.length]!, { behaviorOnly: true })
    })
    const report = best(() => rebuild(entries))
    expect(index).toBeLessThan(1500)
    expect(report).toBeLessThan(2000)
    // Hoje são ~2x a régua; com a constância medida em todos os pares de partidas, ~10x.
    expect(report / index).toBeLessThan(5)
  }, 60_000)
})
