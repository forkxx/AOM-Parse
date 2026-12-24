import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { aggregateFingerprints, fingerprintReplay, readReplay, selfSimilarity } from '../src/index.js'

describe('constância com sorteio de pares', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('../fixtures/blue-lagoon-2v2-zapata-br.mythrec', import.meta.url)))
  const base = await fingerprintReplay(await readReplay(bytes))
  // 60 partidas diferentes entre si: 1.770 pares.
  const many = Array.from({ length: 60 }, (_, i) => {
    const f = base[i % base.length]!
    return { ...f, features: { ...f.features, eapm: f.features.eapm * (1 + (i % 7) / 20) } }
  })
  const a = aggregateFingerprints('a', many)
  const self = (selfPairs?: number) => selfSimilarity(a, undefined, selfPairs == null ? {} : { selfPairs })

  it('fica perto da conta com todos os pares e não muda entre execuções', () => {
    const exact = self()!
    const drawn = self(600)!
    expect(Math.abs(drawn - exact)).toBeLessThan(0.02)
    expect(self(600)).toBe(drawn)
  })

  it('com poucos pares usa todos', () => {
    expect(self(5000)).toBe(self())
  })
})
