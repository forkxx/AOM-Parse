import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { aggregateFingerprints, compareProfiles, fingerprintReplay, readReplay, scoreProfiles, weightProfile, type ProfileFingerprint } from '@aom-parse/parser'
import { loadConstancyModel } from '../src/constancyModel'
import { rankAccounts, scoreRange } from '../src/compareJobs'

const load = async (f: string) => fingerprintReplay(await readReplay(new Uint8Array(readFileSync(new URL(`../../../packages/parser/fixtures/${f}`, import.meta.url)))))

describe('contas em segundo plano', async () => {
  await loadConstancyModel()
  const prints = [...(await load('blue-lagoon-2v2-zapata-br.mythrec')), ...(await load('alfheim-2v2-gdm-zapata.mythrec'))]
  const profiles = prints.map((p, i) => aggregateFingerprints(String(i + 1), [p, { ...prints[(i + 1) % prints.length]!, minutes: 12 }, p]))
  const [a, b] = profiles as [ProfileFingerprint, ProfileFingerprint]

  it('a nota rápida é a mesma da comparação completa, em todo perfil de pesos', () => {
    for (const id of [undefined, 'teclado', 'maos', 'combinado']) {
      const opts = { profile: id ? weightProfile(id) : undefined }
      for (const p of profiles.slice(1)) expect(scoreProfiles(a, p, opts)).toBeCloseTo(compareProfiles(a, p, undefined, opts).score, 10)
    }
  })

  it('faixa provável contém a nota e tira uma partida por vez', () => {
    const score = scoreProfiles(a, b)
    const r = scoreRange(a, b, {}, score)!
    expect(r.runs).toBe(6)
    expect(r.lo).toBeLessThanOrEqual(score)
    expect(r.hi).toBeGreaterThanOrEqual(score)
    const one = aggregateFingerprints('x', [prints[0]!])
    expect(scoreRange(one, one, {}, 1)).toBeNull()
  })

  it('lista do banco: ordem, filtros de país e de replays', async () => {
    const accounts = profiles.map((p, i) => ({ profileId: i + 1, name: `c${i}`, replays: i % 2 ? 9 : 2, country: i % 3 ? 'br' : 'us', features: p.features }))
    const all = (await rankAccounts({ profileId: 1, limit: 50, enough: 5, why: true }, accounts, 7))!
    expect(all.total).toBe(profiles.length)
    expect(all.own).toBe('US')
    expect(all.computedAt).toBe(7)
    expect(all.list.map((x) => x.id).sort()).toEqual(accounts.slice(1).map((x) => x.profileId).sort())
    expect([...all.list].sort((x, y) => y.score - x.score)).toEqual(all.list)
    // Limite 1: a melhor de cada filtro continua na lista.
    const few = (await rankAccounts({ profileId: 1, limit: 1, enough: 5 }, accounts, 7))!
    const best = (test: (x: (typeof all.list)[number]) => boolean) => all.list.find(test)?.id
    const ids = few.list.map((x) => x.id)
    for (const id of [best(() => true), best((x) => x.country === 'US'), best((x) => x.country === 'BR'), best((x) => x.replays >= 5), best((x) => x.country === 'BR' && x.replays >= 5)]) if (id) expect(ids).toContain(id)
  })

  it('conta fora do banco: erro; cancelada: null', async () => {
    await expect(rankAccounts({ profileId: 99, limit: 5, enough: 0 }, [], null)).rejects.toThrow('ainda não está')
    const accounts = [{ profileId: 1, name: 'a', replays: 1, features: a.features }]
    expect(await rankAccounts({ profileId: 1, limit: 5, enough: 0 }, accounts, null, () => true)).toBeNull()
  })
})
