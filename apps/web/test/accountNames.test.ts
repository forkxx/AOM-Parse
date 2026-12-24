import { describe, expect, it } from 'vitest'
import { mergeNames, nameUse, shownName } from '../src/accountNames'

const stored = {
  current: 'Balerion',
  names: [
    { name: 'CwB_Nagini', matches: 58, first: 1_762_197_955, last: 1_766_259_160 },
    { name: 'Persian', matches: 1, first: 1_728_518_457, last: 1_728_518_457 },
  ],
}

describe('nomes da conta', () => {
  it('junta banco, partidas lidas agora e nome atual sem contar a mesma partida duas vezes', () => {
    const { names } = mergeNames(stored, [
      { name: 'CwB_Nagini', start: 1_766_300_000 },
      { name: 'Novo', start: 1_767_000_000 },
      { name: '', start: 1 },
    ])
    expect(names.map((n) => [n.name, n.matches])).toEqual([['Balerion', 0], ['Novo', 1], ['CwB_Nagini', 58], ['Persian', 1]])
    expect(names[2]!.last).toBe(1_766_300_000)
  })

  it('funciona sem a lista do banco', () => {
    expect(mergeNames(null, [{ name: 'A', start: null }, { name: 'A', start: 5 }])).toEqual({ current: null, names: [{ name: 'A', matches: 2, first: 5, last: 5 }] })
  })

  it('mostra o escolhido, senão o atual, senão o mais recente', () => {
    expect(shownName(stored, 'Persian')).toBe('Persian')
    expect(shownName(stored)).toBe('Balerion')
    expect(shownName({ ...stored, current: null })).toBe('CwB_Nagini')
    expect(shownName(undefined)).toBeUndefined()
  })

  it('descreve o uso de cada nome', () => {
    expect(nameUse(stored.names[0]!)).toBe('58 partidas, nov/2025 a dez/2025')
    expect(nameUse(stored.names[1]!)).toBe('1 partida, out/2024')
    expect(nameUse({ name: 'x', matches: 0, first: null, last: null })).toBe('sem partida lida')
  })
})
