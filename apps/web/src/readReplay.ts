/**
 * Lê replays em Web Workers (até 4 ao mesmo tempo, conforme o aparelho; veja poolSize) e devolve o ReplayLite. Sem suporte a Worker, lê na própria página.
 * Os bytes são transferidos para o Worker: depois da chamada, o Uint8Array de entrada fica vazio.
 */
import type { ReplayLite } from './replayLite'
import type { WorkerRequest, WorkerResponse } from './replayWorker'

interface Slot {
  worker: Worker
  busy: boolean
}

const pending = new Map<number, { resolve: (l: ReplayLite) => void; reject: (e: Error) => void; slot: Slot }>()
const queue: { req: WorkerRequest; resolve: (l: ReplayLite) => void; reject: (e: Error) => void }[] = []
let slots: Slot[] | null = null
let nextId = 1
let broken = false
/** O Worker já leu um replay com sucesso (não precisa mais guardar cópia para ler na página). */
let provenWorker = false

function pool(): Slot[] | null {
  if (broken || typeof Worker === 'undefined') return null
  if (slots) return slots
  try {
    const size = poolSize(navigator.hardwareConcurrency, (navigator as Navigator & { deviceMemory?: number }).deviceMemory, navigator.maxTouchPoints > 1)
    slots = Array.from({ length: size }, () => {
      const slot: Slot = { worker: new Worker(new URL('./replayWorker.ts', import.meta.url), { type: 'module' }), busy: false }
      slot.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const job = pending.get(e.data.id)
        if (!job) return
        pending.delete(e.data.id)
        slot.busy = false
        if (e.data.lite) job.resolve(e.data.lite)
        else job.reject(new Error(e.data.error ?? 'erro ao ler o replay'))
        pump()
      }
      slot.worker.onerror = (e) => {
        // O Worker não carregou (navegador antigo, CSP): tudo volta a ser lido na página.
        e.preventDefault()
        broken = true
        for (const [id, job] of pending) if (job.slot === slot) (pending.delete(id), job.reject(new WorkerFailed()))
      }
      return slot
    })
    return slots
  } catch {
    broken = true
    return null
  }
}

class WorkerFailed extends Error {}
/** Leitura na própria página (sem Worker): o parser só é baixado neste caso. */
const readLiteInline = (bytes: Uint8Array, report: boolean) => import('./replayLite').then((m) => m.readLiteInline(bytes, report))

/**
 * Quantos leitores em paralelo: núcleos menos 1, até 4 (cada leitura usa ~32 MB no pico e 120 a 290 ms de CPU). Com
 * 4 GB de memória ou menos (navigator.deviceMemory, só no Chrome), no máximo 2; com 2 GB ou menos, 1.
 */
export function poolSize(cores: number | undefined, memoryGb: number | undefined, touch = false): number {
  let n = Math.max(1, Math.min(4, (cores || 2) - 1))
  if (memoryGb !== undefined && memoryGb <= 4) n = Math.min(n, 2)
  if (memoryGb !== undefined && memoryGb <= 2) n = 1
  // iPhone e iPad não informam a memória: com 4 leitores a aba passa de 900 MB e o Safari a recarrega.
  if (memoryGb === undefined && touch) n = Math.min(n, 2)
  return n
}

/** Leitores parados há 10 s são desligados: cada um segura dezenas de MB depois de ler um replay. Voltam no próximo uso. */
let idle: ReturnType<typeof setTimeout> | undefined
function releaseWhenIdle() {
  clearTimeout(idle)
  if (!slots || slots.some((s) => s.busy) || queue.length) return
  idle = setTimeout(() => {
    slots?.forEach((s) => s.worker.terminate())
    slots = null
  }, 10_000)
}

function pump() {
  clearTimeout(idle)
  const list = pool()
  if (!list) return
  for (const slot of list) {
    if (slot.busy || !queue.length) continue
    const job = queue.shift()!
    slot.busy = true
    pending.set(job.req.id, { resolve: job.resolve, reject: job.reject, slot })
    slot.worker.postMessage(job.req, [job.req.bytes])
  }
  releaseWhenIdle()
}

export async function readReplayLite(bytes: Uint8Array, opts: { report?: boolean } = {}): Promise<ReplayLite> {
  const report = opts.report ?? false
  if (!pool()) return readLiteInline(bytes, report)
  // Cópia só se o Uint8Array for um pedaço de um buffer maior (a transferência leva o buffer inteiro).
  const buffer = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : bytes.slice().buffer
  // O Worker devolve o buffer? Não: ele é transferido. Para poder ler na página se o Worker falhar ao carregar, guarda
  // uma cópia só enquanto o Worker não provou que funciona.
  const fallback = provenWorker ? null : buffer.slice(0)
  try {
    return await new Promise<ReplayLite>((resolve, reject) => {
      queue.push({ req: { id: nextId++, bytes: buffer, report }, resolve: (l) => ((provenWorker = true), resolve(l)), reject })
      pump()
    })
  } catch (err) {
    if (err instanceof WorkerFailed && fallback) return readLiteInline(new Uint8Array(fallback), report)
    throw err
  }
}

/** Quantos replays a página lê ao mesmo tempo neste aparelho (para baixar e ler os próximos adiantado). */
export function readerCount(): number {
  if (typeof navigator === 'undefined') return 1
  return poolSize(navigator.hardwareConcurrency, (navigator as Navigator & { deviceMemory?: number }).deviceMemory, navigator.maxTouchPoints > 1)
}

/**
 * Começa a ler já (no Worker livre) e devolve a promessa. Com prefetchInOrder, os próximos replays são baixados e lidos
 * em paralelo enquanto o atual é usado; o erro de leitura aparece só quando a promessa é aguardada.
 */
export function startReading(bytes: Uint8Array): Promise<ReplayLite> {
  const p = readReplayLite(bytes)
  p.catch(() => {})
  return p
}
