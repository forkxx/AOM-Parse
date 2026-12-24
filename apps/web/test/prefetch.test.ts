import { describe, expect, it } from 'vitest'
import { limiter, prefetchInOrder } from '../src/prefetch'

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

describe('limiter', () => {
  it('roda no máximo `max` tarefas ao mesmo tempo, em ordem, mesmo quando uma falha', async () => {
    const slot = limiter(2)
    let running = 0
    let peak = 0
    const order: number[] = []
    const out = await Promise.allSettled(
      [0, 1, 2, 3, 4, 5].map((n) =>
        slot(async () => {
          order.push(n)
          peak = Math.max(peak, ++running)
          await new Promise((r) => setTimeout(r, 2))
          running--
          if (n === 1) throw new Error('falhou')
          return n
        }),
      ),
    )
    expect(peak).toBe(2)
    expect(order).toEqual([0, 1, 2, 3, 4, 5])
    expect(out.map((o) => o.status === 'fulfilled')).toEqual([true, false, true, true, true, true])
  })
})
