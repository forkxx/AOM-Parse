/// <reference lib="webworker" />
/** Web Worker que lê os replays fora da linha de execução da página (a tela não trava durante a leitura). */
import { readLiteInline } from './replayLite'

export type WorkerRequest = { id: number; bytes: ArrayBuffer; report: boolean }
export type WorkerResponse = { id: number; lite?: Awaited<ReturnType<typeof readLiteInline>>; error?: string }

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const { id, bytes, report } = e.data
  try {
    const lite = await readLiteInline(new Uint8Array(bytes), report)
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, lite } satisfies WorkerResponse)
  } catch (err) {
    ;(self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse)
  }
}
