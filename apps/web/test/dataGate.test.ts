import { describe, expect, it } from 'vitest'
import { DataGate, freeDownloads } from '../src/dataGate'

describe('aviso de consumo de dados', () => {
  it('só pergunta em celular fora do Wi-Fi ou com economia de dados', () => {
    expect(freeDownloads(undefined, false)).toBe(Number.POSITIVE_INFINITY)
    expect(freeDownloads({ type: 'wifi' }, true)).toBe(Number.POSITIVE_INFINITY)
    expect(freeDownloads({ type: 'cellular' }, true)).toBe(4)
    expect(freeDownloads({ type: 'wifi', saveData: true }, true)).toBe(4)
    expect(freeDownloads(undefined, true)).toBe(9)
  })

  it('soma as contas, pergunta uma vez e vale para as próximas', async () => {
    const shown: (number | null)[] = []
    const g = new DataGate(4, (n) => shown.push(n))
    expect(await g.need(3)).toBe(true)
    expect(shown).toEqual([])
    const a = g.need(5)
    const b = g.need(2)
    expect(shown).toEqual([8, 10])
    g.reply(false)
    expect([await a, await b, await g.need(1)]).toEqual([false, false, false])
    expect(shown).toEqual([8, 10, null])
  })

  it('sem downloads não pergunta', async () => {
    const g = new DataGate(0, () => expect.unreachable())
    expect(await g.need(0)).toBe(true)
  })
})
