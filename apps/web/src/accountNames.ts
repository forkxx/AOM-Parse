/**
 * Todos os nomes que uma conta já usou. O replay guarda o nome do jogador no dia da partida, então a lista sai das
 * partidas do nosso banco (GET /history/names/<id>) mais as lidas na análise, e do nome atual no aomstats.
 */
import { useEffect, useRef, useState } from 'react'
import { AOMSTATS, BASE } from './api'
import { fetchFor } from './aomstats'

export interface AccountName {
  name: string
  /** Partidas lidas com esse nome (0: nome atual que ainda não apareceu em nenhuma). */
  matches: number
  /** Primeira e última partida com o nome (unix), quando se sabe. */
  first: number | null
  last: number | null
}

export interface AccountNames {
  names: AccountName[]
  /** Nome atual da conta no aomstats, quando se sabe. */
  current: string | null
}

export async function fetchAccountNames(profileId: number): Promise<AccountNames | null> {
  if (BASE === AOMSTATS) return null
  try {
    const res = await fetchFor(30, `${BASE}/history/names/${profileId}`)
    if (!res.ok) return null
    const { names, current } = (await res.json()) as AccountNames
    return Array.isArray(names) ? { names, current: current ?? null } : null
  } catch {
    return null
  }
}

const least = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b))
const most = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b))

/**
 * Junta a lista do banco com os nomes das partidas lidas agora, do usado mais recentemente para o mais antigo. Quase
 * todas as partidas lidas também estão no banco, então a contagem é a maior das duas, não a soma.
 */
export function mergeNames(stored: AccountNames | null | undefined, seen: { name: string; start: number | null }[]): AccountNames {
  const read = new Map<string, AccountName>()
  for (const { name, start } of seen) {
    if (!name) continue
    const n = read.get(name) ?? { name, matches: 0, first: null, last: null }
    read.set(name, { name, matches: n.matches + 1, first: least(n.first, start), last: most(n.last, start) })
  }
  const all = new Map((stored?.names ?? []).filter((n) => n.name).map((n) => [n.name, n]))
  for (const n of read.values()) {
    const old = all.get(n.name)
    all.set(n.name, old ? { name: n.name, matches: Math.max(old.matches, n.matches), first: least(old.first, n.first), last: most(old.last, n.last) } : n)
  }
  const current = stored?.current ?? null
  if (current && !all.has(current)) all.set(current, { name: current, matches: 0, first: null, last: null })
  const names = [...all.values()].sort(
    (a, b) => Number(b.name === current) - Number(a.name === current) || (b.last ?? 0) - (a.last ?? 0) || b.matches - a.matches,
  )
  return { names, current }
}

/** Nome que identifica a conta: o escolhido, senão o atual, senão o da partida mais recente. */
export const shownName = (names: AccountNames | null | undefined, chosen?: string): string | undefined =>
  chosen ?? names?.current ?? names?.names[0]?.name

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const month = (unix: number) => {
  const d = new Date(unix * 1000)
  return `${MONTHS[d.getMonth()]}/${d.getFullYear()}`
}

/** "159 partidas, fev/2026 a dez/2026". */
export function nameUse(n: AccountName): string {
  if (!n.matches) return 'sem partida lida'
  const count = `${n.matches} partida${n.matches === 1 ? '' : 's'}`
  if (n.first === null || n.last === null) return count
  const [from, to] = [month(n.first), month(n.last)]
  return `${count}, ${from === to ? from : `${from} a ${to}`}`
}

/** Busca a lista do banco de cada conta, uma vez por conta. `initial`: listas que já vieram num relatório salvo. */
export function useAccountNames(profileIds: number[], initial: Record<string, AccountNames> = {}) {
  const [names, setNames] = useState(initial)
  const asked = useRef(new Set(Object.keys(initial).filter((k) => initial[k]!.names.length)))
  useEffect(() => {
    for (const id of profileIds) {
      const key = String(id)
      if (asked.current.has(key)) continue
      asked.current.add(key)
      void fetchAccountNames(id).then((found) => {
        // Sem resposta: tenta de novo na próxima vez que a conta aparecer.
        if (!found) asked.current.delete(key)
        else setNames((all) => ({ ...all, [key]: { names: found.names, current: all[key]?.current ?? found.current } }))
      })
    }
  }, [profileIds.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Nome atual que a análise ao vivo leu no aomstats (mais novo que o do banco). */
  const setCurrent = (id: number, current: string) =>
    setNames((all) => (all[id]?.current === current ? all : { ...all, [id]: { names: all[id]?.names ?? [], current } }))
  return { names, setCurrent }
}
