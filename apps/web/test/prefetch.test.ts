import { describe, expect, it } from 'vitest'
import { prefetchInOrder } from '../src/prefetch'

describe('prefetchInOrder', () => {
  it('entrega em ordem, com no máximo `ahead` buscas adiantadas', async () => {
    let running = 0
    let peak = 0
    const fetchOne = async (n: number) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 5 * (5 - n)))
      running--
      if (n === 2) throw new Error('falhou')
      return n * 10
    }
    const out: (number | string)[] = []
    for await (const x of prefetchInOrder([0, 1, 2, 3, 4], fetchOne, { ahead: 2 })) out.push(x.error ? 'erro' : x.result!)
    expect(out).toEqual([0, 10, 'erro', 30, 40])
    expect(peak).toBeLessThanOrEqual(3)
    expect(peak).toBeGreaterThan(1)
  })

  it('para de buscar quando stop() fica verdadeiro', async () => {
    const fetched: number[] = []
    let stop = false
    for await (const x of prefetchInOrder([1, 2, 3, 4, 5, 6], async (n) => (fetched.push(n), n), { ahead: 1, stop: () => stop })) {
      if (x.item === 2) stop = true
    }
    expect(fetched.length).toBeLessThan(6)
  })
})
