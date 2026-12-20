import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  aggregateFingerprints,
  compareProfiles,
  DEFAULT_WEIGHT_PROFILE_ID,
  fingerprintReplay,
  GROUP_IDS,
  GROUP_SPECS,
  readReplay,
  scoreProfiles,
  WEIGHT_PROFILES,
  weightProfile,
  type ProfileFingerprint,
} from '../src/index.js'

const load = async (name: string) => fingerprintReplay(await readReplay(new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)))))

async function zapata(): Promise<[ProfileFingerprint, ProfileFingerprint, ProfileFingerprint]> {
  const all = [...(await load('blue-lagoon-2v2-zapata-br.mythrec')), ...(await load('alfheim-2v2-gdm-zapata.mythrec'))]
  const br = aggregateFingerprints('br', [all.find((f) => f.name === 'Zapata_BR')!])
  const gdm = aggregateFingerprints('gdm', [all.find((f) => f.name === 'GDM_Zapata')!])
  const other = aggregateFingerprints('x', [all.find((f) => f.name !== 'Zapata_BR' && f.name !== 'GDM_Zapata')!])
  return [br, gdm, other]
}

describe('perfis de pesos da %', () => {
  it('são 6 (5 e o Combinado), com ids únicos, e o Padrão é o primeiro', () => {
    expect(WEIGHT_PROFILES).toHaveLength(6)
    expect(new Set(WEIGHT_PROFILES.map((p) => p.id)).size).toBe(6)
    expect(WEIGHT_PROFILES[0]!.id).toBe(DEFAULT_WEIGHT_PROFILE_ID)
    expect(weightProfile('não existe').id).toBe(DEFAULT_WEIGHT_PROFILE_ID)
  })

  it('só usam grupos e medidas que existem', () => {
    const specs = new Set(GROUP_SPECS.flatMap((g) => g.specs.map((s) => `${g.id}/${s.label}`)))
    for (const p of WEIGHT_PROFILES) {
      for (const id of Object.keys(p.groupWeights ?? {})) expect(GROUP_IDS).toContain(id)
      for (const k of Object.keys(p.specWeights ?? {})) expect(specs.has(k), k).toBe(true)
    }
  })

  it('o Padrão dá a mesma nota de sempre', async () => {
    const [br, gdm] = await zapata()
    const pad = weightProfile(DEFAULT_WEIGHT_PROFILE_ID)
    expect(scoreProfiles(br, gdm, { profile: pad })).toBe(scoreProfiles(br, gdm))
    expect(compareProfiles(br, gdm, undefined, { profile: pad }).score).toBe(compareProfiles(br, gdm).score)
  })

  it('cada perfil dá a mesma nota no cálculo rápido e no relatório, entre 0 e 1', async () => {
    const [br, gdm, other] = await zapata()
    for (const profile of WEIGHT_PROFILES)
      for (const [a, b] of [
        [br, gdm],
        [br, other],
      ] as const) {
        const s = scoreProfiles(a, b, { profile })
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(1)
        expect(compareProfiles(a, b, undefined, { profile }).score).toBeCloseTo(s, 10)
        expect(scoreProfiles(a, b, { profile, behaviorOnly: true })).toBeCloseTo(compareProfiles(a, b, undefined, { profile, behaviorOnly: true }).score, 10)
      }
  })

  it('os pesos do perfil aparecem nos grupos do relatório e o trecho inicial usa a parte do perfil', async () => {
    const [br, gdm] = await zapata()
    const profile = weightProfile('conta-nova')
    const c = compareProfiles(br, gdm, undefined, { profile })
    expect(c.groups.find((g) => g.id === 'deuses')!.weight).toBe(0)
    expect(c.groups.find((g) => g.id === 'abertura')!.weight).toBe(0)
    expect(c.earlyScore).not.toBeNull()
    expect(c.score).toBeCloseTo(0.3 * c.fullScore + 0.7 * c.earlyScore!, 10)
  })

  it('no perfil Conta nova os deuses não mudam a nota', async () => {
    const [br, gdm] = await zapata()
    const profile = weightProfile('conta-nova')
    const otherGods = { ...gdm, civs: new Map([[999, 1]]) }
    expect(scoreProfiles(br, otherGods, { profile })).toBeCloseTo(scoreProfiles(br, gdm, { profile }), 10)
    expect(scoreProfiles(br, otherGods)).not.toBeCloseTo(scoreProfiles(br, gdm), 4)
  })
  it('o Combinado é a média dos outros 5, no cálculo rápido e no relatório', async () => {
    const [br, gdm] = await zapata()
    const comb = weightProfile('combinado')
    const parts = WEIGHT_PROFILES.filter((p) => !p.combine)
    expect(comb.combine).toEqual(parts.map((p) => p.id))
    const mean = parts.reduce((s, p) => s + scoreProfiles(br, gdm, { profile: p }), 0) / parts.length
    expect(scoreProfiles(br, gdm, { profile: comb })).toBeCloseTo(mean, 10)
    const c = compareProfiles(br, gdm, undefined, { profile: comb })
    expect(c.score).toBeCloseTo(mean, 10)
    expect(c.parts?.map((x) => x.id)).toEqual(parts.map((p) => p.id))
  })
})
