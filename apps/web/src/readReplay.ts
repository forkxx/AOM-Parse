/**
 * Lê replays num Web Worker (até 2 ao mesmo tempo) e devolve o ReplayLite. Sem suporte a Worker, lê na própria página.
 * Os bytes são transferidos para o Worker: depois da chamada, o Uint8Array de entrada fica vazio.
 */
import { readLiteInline, type ReplayLite } from './replayLite'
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
    const size = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1))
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

function pump() {
  const list = pool()
  if (!list) return
  for (const slot of list) {
    if (slot.busy || !queue.length) continue
    const job = queue.shift()!
    slot.busy = true
    pending.set(job.req.id, { resolve: job.resolve, reject: job.reject, slot })
    slot.worker.postMessage(job.req, [job.req.bytes])
  }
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
