import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  aggregateFingerprints,
  compareProfiles,
  constancyEvidence,
  constancyProfile,
  decodeBehaviorIndex,
  encodeBehaviorIndex,
  fingerprintReplay,
  readReplay,
  samePersonChance,
  scoreProfiles,
  weightProfile,
  withConstancy,
} from '../src/index.js'

const load = async (f: string) => fingerprintReplay(await readReplay(new Uint8Array(readFileSync(new URL(`../fixtures/${f}`, import.meta.url)))))

describe('constância', async () => {
  const all = [...(await load('blue-lagoon-2v2-zapata-br.mythrec')), ...(await load('alfheim-2v2-gdm-zapata.mythrec'))]
  const br = all.find((f) => f.name === 'Zapata_BR')!
  const gdm = all.find((f) => f.name === 'GDM_Zapata')!
  const pBr = aggregateFingerprints('br', [br])
  const pGdm = aggregateFingerprints('gdm', [gdm])

  it('perfil: partidas usadas e a média delas; partida com ritmo impossível fica fora', () => {
    const one = constancyProfile([br])!
    expect(one[0]).toBe(1)
    expect(one.every(Number.isFinite)).toBe(true)
    const macro = { ...br, features: { ...br.features, eapm: 900 } }
    expect(constancyProfile([br, macro])).toEqual(one)
    expect(constancyProfile([macro])).toBeNull()
    const two = constancyProfile([br, gdm])!
    expect(two[0]).toBe(2)
    expect(two[1]).toBeCloseTo((one[1]! + constancyProfile([gdm])![1]!) / 2, 1)
  })

  it('evidência: simétrica, a favor das duas contas da mesma pessoa e contra as outras', () => {
    const a = pBr.features.constancy!
    const b = pGdm.features.constancy!
    expect(constancyEvidence(a, b)).toBeCloseTo(constancyEvidence(b, a), 8)
    expect(constancyEvidence(a, b)).toBeGreaterThan(5)
    for (const f of all) if (f !== br && f !== gdm) expect(constancyEvidence(a, constancyProfile([f])!)).toBeLessThan(constancyEvidence(a, b))
  })

  it('nota e chance crescem com a evidência e ficam na escala', () => {
    let last = -1
    for (let e = -500; e <= 500; e += 5) {
      const s = withConstancy(0.5, e)
      expect(s).toBeGreaterThanOrEqual(last)
      expect(s).toBeLessThanOrEqual(1)
      last = s
    }
    expect(samePersonChance(0.6)).toBeLessThan(0.01)
    expect(samePersonChance(0.7)).toBeCloseTo(0.475, 3)
    expect(samePersonChance(0.8)).toBeGreaterThan(0.9)
    expect(samePersonChance(1)).toBeLessThanOrEqual(0.95)
  })

  it('só o Padrão usa a constância, e sem ela a nota é a soma dos hábitos, sem chance', () => {
    const c = compareProfiles(pBr, pGdm)
    expect(c.score).toBe(withConstancy(c.baseScore, c.constancy!))
    expect(c.chance).toBe(samePersonChance(c.score))
    for (const id of ['teclado', 'combinado']) {
      const o = compareProfiles(pBr, pGdm, undefined, { profile: weightProfile(id) })
      expect([o.constancy, o.chance]).toEqual([null, null])
      expect(o.score).toBe(o.baseScore)
    }
    // Índice gravado antes da constância.
    const old = { ...pGdm, features: { ...pGdm.features, constancy: undefined } }
    const c2 = compareProfiles(pBr, old)
    expect([c2.score, c2.chance]).toEqual([c2.baseScore, null])
    expect(scoreProfiles(pBr, old)).toBeCloseTo(c2.score, 10)
  })

  it('passa pelo índice de comportamento sem mudar a nota', () => {
    const entries = [pBr, pGdm].map((p, i) => ({ profileId: i, name: p.name, replays: 1, country: null, features: p.features }))
    const back = decodeBehaviorIndex(encodeBehaviorIndex(entries, 1)).entries
    expect(back[1]!.features.constancy![0]).toBeCloseTo(1, 2)
    expect(scoreProfiles(pBr, { ...pGdm, features: back[1]!.features })).toBeCloseTo(scoreProfiles(pBr, pGdm), 2)
  })
})
