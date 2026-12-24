/// <reference lib="webworker" />
/** Web Worker das contas pesadas (faixa provável da nota e lista de contas parecidas do banco). */
import { CONSTANCY_MODEL } from './constancyModel'
import { rankInDb, scoreRange, type JobOptions, type RankRequest } from './compareJobs'
import { loadBehaviorIndex } from './behaviorIndex'
import type { ProfileFingerprint } from '@aom-parse/parser'

export type CompareRequest =
  | { kind: 'model'; model: typeof CONSTANCY_MODEL }
  | { kind: 'range'; id: number; a: ProfileFingerprint; b: ProfileFingerprint; options: JobOptions; score: number }
  | { kind: 'rank'; id: number; query: RankRequest }
  | { kind: 'warm' }
  | { kind: 'cancel'; id: number }
export type CompareResponse = { id: number; result?: unknown; error?: string; progress?: [number, number] }

const scope = self as unknown as DedicatedWorkerGlobalScope
const reply = (m: CompareResponse) => scope.postMessage(m)
const cancelled = new Set<number>()

scope.onmessage = async (e: MessageEvent<CompareRequest>) => {
  const m = e.data
  if (m.kind === 'model') return void Object.assign(CONSTANCY_MODEL, m.model)
  if (m.kind === 'cancel') return void cancelled.add(m.id)
  if (m.kind === 'warm') return void loadBehaviorIndex().catch(() => {})
  try {
    const result =
      m.kind === 'range'
        ? scoreRange(m.a, m.b, m.options, m.score)
        : await rankInDb(m.query, async (done, total) => {
            reply({ id: m.id, progress: [done, total] })
            // Devolve a vez para receber um cancelamento.
            await new Promise((r) => setTimeout(r, 0))
            return cancelled.delete(m.id)
          })
    reply({ id: m.id, result })
  } catch (err) {
    reply({ id: m.id, error: err instanceof Error ? err.message : String(err) })
  }
}
