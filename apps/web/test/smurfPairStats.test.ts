import { describe, expect, it } from 'vitest'
import type { ReplayFingerprint } from '@aom-parse/parser'
import { NO_FILTER, filterActive, filterTest, rankOf } from '../src/SmurfPairStats'

const replay = (civId: number, map: string) => ({ civId, map }) as unknown as ReplayFingerprint

describe('filtro do par', () => {
  const civName = (id: number) => (id === 1 ? 'Zeus' : 'Thor')
  it('sem filtro deixa tudo passar', () => {
    expect(filterActive(NO_FILTER)).toBe(false)
    expect(filterTest(NO_FILTER, civName)(replay(1, 'rm_oasis'))).toBe(true)
  })
  it('filtra por deus, mapa e modo', () => {
    const f = { ...NO_FILTER, gods: new Set(['Zeus']) }
    expect(filterActive(f)).toBe(true)
    expect(filterTest(f, civName)(replay(1, 'rm_oasis'))).toBe(true)
    expect(filterTest(f, civName)(replay(2, 'rm_oasis'))).toBe(false)
    const m = { ...NO_FILTER, mode: '1v1' as const }
    expect(filterTest(m, civName, undefined, () => 2)(replay(1, 'x'))).toBe(true)
    expect(filterTest(m, civName, undefined, () => 4)(replay(1, 'x'))).toBe(false)
    expect(filterTest(m, civName)(replay(1, 'x'))).toBe(false)
  })
})

describe('percentil', () => {
  it('conta quem fica abaixo', () => {
    expect(rankOf([1, 2, 3, 4, 5], 5)).toBe(100)
    expect(rankOf([1, 2, 3, 4, 5], 1)).toBe(0)
    expect(rankOf([1, 2, 3, 4, 5], 3)).toBe(50)
  })
})
