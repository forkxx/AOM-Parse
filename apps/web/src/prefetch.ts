/**
 * Percorre `items` em ordem, mas já começa a buscar os próximos (`ahead` de cada vez) enquanto o atual é processado:
 * o download do replay seguinte acontece durante a leitura do atual (no Web Worker), e a espera da rede deixa de se
 * somar à leitura. `stop` interrompe novos downloads (botão Parar).
 */
export async function* prefetchInOrder<T, R>(
  items: T[],
  fetchOne: (item: T) => Promise<R>,
  opts: { ahead?: number; stop?: () => boolean } = {},
): AsyncGenerator<{ item: T; result?: R; error?: unknown }> {
  const ahead = Math.max(1, opts.ahead ?? 2)
  const started: Promise<{ result?: R; error?: unknown }>[] = []
  const start = (i: number) => {
    if (i < items.length && !started[i] && !opts.stop?.())
      started[i] = fetchOne(items[i]!).then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      )
  }
  for (let i = 0; i < items.length; i++) {
    for (let k = i; k <= i + ahead; k++) start(k)
    if (!started[i]) return
    const out = await started[i]!
    yield { item: items[i]!, ...out }
  }
}

/** No máximo `max` tarefas ao mesmo tempo; as outras esperam a vez na ordem em que chegaram. */
export function limiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  return async (task) => {
    if (running >= max) await new Promise<void>((next) => waiting.push(next))
    else running++
    try {
      return await task()
    } finally {
      // Quem espera fica com a vez de quem saiu.
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}
