import type { ProfileFingerprint } from '@aom-parse/parser'
import { CONSTANCY_MODEL, loadConstancyModel } from './constancyModel'
import type { JobOptions, RankRequest, RankResult, ScoreRange } from './compareJobs'
import type { CompareRequest, CompareResponse } from './compareWorker'

/** Pede as contas pesadas ao Worker. Sem suporte a Worker (ou se ele não carregar), faz a conta na própria página. */
interface Job {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  progress?: (done: number, total: number) => void
}
const jobs = new Map<number, Job>()
let worker: Worker | null = null
let broken = false
let nextId = 1
let idle: ReturnType<typeof setTimeout> | undefined

class WorkerFailed extends Error {}

/** Parado há 30 s, o Worker é desligado e devolve a memória do índice do banco. Volta no próximo uso. */
function stopWhenIdle() {
  clearTimeout(idle)
  if (jobs.size) return
  idle = setTimeout(() => {
    worker?.terminate()
    worker = null
  }, 30_000)
}

function start(): Worker | null {
  if (worker || broken) return worker
  if (typeof Worker === 'undefined') return null
  try {
    worker = new Worker(new URL('./compareWorker.ts', import.meta.url), { type: 'module' })
  } catch {
    broken = true
    return null
  }
  worker.onmessage = (e: MessageEvent<CompareResponse>) => {
    const { id, result, error, progress } = e.data
    const job = jobs.get(id)
    if (!job) return
    if (progress) return job.progress?.(...progress)
    jobs.delete(id)
    stopWhenIdle()
    if (error !== undefined) job.reject(new Error(error))
    else job.resolve(result)
  }
  worker.onerror = (e) => {
    e.preventDefault()
    broken = true
    worker?.terminate()
    worker = null
    for (const job of jobs.values()) job.reject(new WorkerFailed('o cálculo em segundo plano falhou'))
    jobs.clear()
  }
  // O modelo de constância vai da página para o Worker: não é baixado duas vezes.
  worker.postMessage({ kind: 'model', model: CONSTANCY_MODEL } satisfies CompareRequest)
  return worker
}

async function run<T>(request: (id: number) => CompareRequest, inline: () => Promise<T>, opts: { signal?: AbortSignal; progress?: Job['progress'] } = {}): Promise<T> {
  await loadConstancyModel()
  const w = start()
  if (!w) return inline()
  clearTimeout(idle)
  const id = nextId++
  const cancel = () => worker?.postMessage({ kind: 'cancel', id } satisfies CompareRequest)
  opts.signal?.addEventListener('abort', cancel, { once: true })
  try {
    return await new Promise<T>((resolve, reject) => {
      jobs.set(id, { resolve: resolve as Job['resolve'], reject, progress: opts.progress })
      w.postMessage(request(id))
      if (opts.signal?.aborted) cancel()
    })
  } catch (err) {
    if (err instanceof WorkerFailed) return inline()
    throw err
  } finally {
    opts.signal?.removeEventListener('abort', cancel)
  }
}

export const scoreRangeAsync = (a: ProfileFingerprint, b: ProfileFingerprint, options: JobOptions, score: number) =>
  run<ScoreRange>(
    (id) => ({ kind: 'range', id, a, b, options, score }),
    () => import('./compareJobs').then((j) => j.scoreRange(a, b, options, score)),
  )

/** Contas do banco mais parecidas. Devolve null se foi cancelada. */
export const rankInDbAsync = (query: RankRequest, opts: { signal: AbortSignal; progress?: (done: number, total: number) => void }) => {
  // As contas do banco não trazem as partidas: a nota usa só a soma, e os replays não precisam ir ao Worker.
  const q: RankRequest = query.profile ? { ...query, profile: { ...query.profile, replays: [], early: null } } : query
  return run<RankResult | null>(
    (id) => ({ kind: 'rank', id, query: q }),
    () =>
      import('./compareJobs').then((j) =>
        j.rankInDb(q, async (done, total) => {
          opts.progress?.(done, total)
          await new Promise((r) => setTimeout(r, 0))
          return opts.signal.aborted
        }),
      ),
    opts,
  )
}

/** Já baixa o índice do banco no Worker, para a lista de parecidos sair logo que o perfil estiver pronto. */
export function warmBehaviorIndex() {
  void loadConstancyModel().then(
    () => {
      start()?.postMessage({ kind: 'warm' } satisfies CompareRequest)
      stopWhenIdle()
    },
    () => {},
  )
}
