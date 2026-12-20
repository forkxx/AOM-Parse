/**
 * Cálculo de semelhanças em paralelo: as comparações entre todas as contas crescem com o quadrado do número de contas
 * (3.598 contas = 6,5 milhões de pares em 19/12/2026). Cada thread compara um pedaço das linhas e calcula a parecença
 * das suas contas com elas mesmas; a thread principal junta as listas.
 */
import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import { selfSimilarity } from '@aom-parse/parser'
import {
  compareBlock,
  finishSimilarity,
  mergeCandidates,
  prepareSimilarity,
  SIMILARITY_DEFAULTS,
  splitRows,
  type Aggregated,
  type Candidate,
  type SimilarityOptions,
  type StoredRow,
} from './similarity.js'

export interface WorkerInput {
  aggregated: Aggregated[]
  rows: number[]
  top: number
}
export interface WorkerOutput {
  best: Map<number, Candidate[]>
  self: [number, number | null][]
}

/** O trabalho de uma thread (também roda na principal, sem threads). */
export function runBlock(input: WorkerInput): WorkerOutput {
  const best = compareBlock(input.aggregated, input.rows, input.top)
  const self = input.rows.map((i): [number, number | null] => [input.aggregated[i]!.id, selfSimilarity(input.aggregated[i]!.fp)])
  return { best, self }
}

function inThread(input: WorkerInput): Promise<WorkerOutput> {
  return new Promise((resolve, reject) => {
    // process.execArgv leva o carregador do tsx para a thread, que assim lê o .ts direto.
    const worker = new Worker(new URL('./similarity-worker.ts', import.meta.url), { workerData: input, execArgv: process.execArgv })
    worker.once('message', (m: WorkerOutput) => {
      resolve(m)
      void worker.terminate()
    })
    worker.once('error', reject)
    worker.once('exit', (code) => code !== 0 && reject(new Error(`thread de comparação saiu com ${code}`)))
  })
}

export async function computeSimilarityParallel(
  rows: StoredRow[],
  opts: SimilarityOptions = SIMILARITY_DEFAULTS,
  threads = Math.max(1, availableParallelism()),
) {
  const prepared = prepareSimilarity(rows, opts)
  const parts = splitRows(prepared.aggregated.length, threads).filter((p) => p.length)
  let outputs: WorkerOutput[]
  if (parts.length <= 1) outputs = parts.map((p) => runBlock({ aggregated: prepared.aggregated, rows: p, top: opts.top }))
  else {
    try {
      outputs = await Promise.all(parts.map((p) => inThread({ aggregated: prepared.aggregated, rows: p, top: opts.top })))
    } catch (e) {
      console.log(`::warning::Threads indisponíveis (${(e as Error).message}); comparando numa thread só.`)
      outputs = parts.map((p) => runBlock({ aggregated: prepared.aggregated, rows: p, top: opts.top }))
    }
  }
  const best = mergeCandidates(
    outputs.map((o) => o.best),
    opts.top,
  )
  const selfScores = new Map(outputs.flatMap((o) => o.self))
  return { ...finishSimilarity(prepared, best, selfScores, opts), threads: parts.length }
}
