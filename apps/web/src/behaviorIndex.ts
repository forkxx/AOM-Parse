import { decodeBehaviorIndex, type Features } from '@aom-parse/parser'
import { AOMSTATS, BASE } from './api'
import { cached, forget } from './localCache'

/**
 * Impressão digital completa de comportamento de todas as contas do banco (calculada uma vez por dia no servidor). É lida
 * dentro do Worker de contas (compareWorker.ts), então os dados descompactados nunca ocupam a memória da página.
 */
export interface BehaviorAccount {
  profileId: number
  name: string
  replays: number
  /** País do perfil (código de duas letras). */
  country?: string | null
  features: Features
}
export interface BehaviorIndex {
  accounts: BehaviorAccount[]
  computedAt: number | null
}

/** Recalculado uma vez por dia: no aparelho, vale por 6 horas. */
const MAX_AGE = 6 * 3600

type JsonRow = [number, string, number, Features, (string | null)?]
/** O que fica no aparelho: o arquivo compacto (~1 MB), como veio do servidor, ou o JSON onde ele não existe. */
type Stored = { accounts: number; gz?: ArrayBuffer; json?: { accounts: JsonRow[]; computedAt: number | null } }

async function unpack(gz: ArrayBuffer): Promise<BehaviorIndex> {
  const raw = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const { entries, computedAt } = decodeBehaviorIndex(new Uint8Array(raw))
  return { accounts: entries, computedAt }
}

const fromJson = (json: NonNullable<Stored['json']>): BehaviorIndex => ({
  accounts: json.accounts.map(([profileId, name, replays, features, country]) => ({ profileId, name, replays, features, country })),
  computedAt: json.computedAt,
})

async function download(): Promise<{ stored: Stored; index: BehaviorIndex }> {
  try {
    if (typeof DecompressionStream === 'undefined') throw new Error('sem DecompressionStream')
    const res = await fetch(`${BASE}/history/behavior.bin`)
    if (!res.ok) throw new Error(`o servidor respondeu ${res.status}`)
    const gz = await res.arrayBuffer()
    const index = await unpack(gz)
    return { stored: { accounts: index.accounts.length, gz }, index }
  } catch {
    const res = await fetch(`${BASE}/history/behavior?v=2`)
    if (!res.ok) throw new Error(`o servidor respondeu ${res.status}`)
    const json = (await res.json()) as NonNullable<Stored['json']>
    return { stored: { accounts: json.accounts.length, json }, index: fromJson(json) }
  }
}

let current: Promise<BehaviorIndex> | null = null

export function loadBehaviorIndex(): Promise<BehaviorIndex> {
  if (BASE === AOMSTATS) return Promise.reject(new Error('o site está sem o servidor do histórico'))
  const load = async () => {
    // A versão antiga guardava as contas já descompactadas (dezenas de MB no aparelho).
    void forget('behavior')
    let fresh: BehaviorIndex | null = null
    const stored = await cached<Stored>(
      'behavior-compact',
      MAX_AGE,
      async () => {
        const d = await download()
        fresh = d.index
        return d.stored
      },
      // Índice vazio (o cálculo diário está sendo refeito) não fica guardado.
      (s) => s.accounts > 0,
    )
    if (fresh) return fresh
    try {
      return stored.gz ? await unpack(stored.gz) : fromJson(stored.json!)
    } catch {
      // A cópia do aparelho está estragada: baixa de novo.
      void forget('behavior-compact')
      return (await download()).index
    }
  }
  current ??= load().then(
    (i) => {
      if (!i.accounts.length) current = null
      return i
    },
    (err: unknown) => {
      current = null
      throw err
    },
  )
  return current
}
