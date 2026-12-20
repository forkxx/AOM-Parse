/**
 * Contas vigiadas (sugestão 19 da auditoria de 20/12/2026): guardadas só no aparelho. Ao abrir o Smurf Detector, o site
 * busca a lista de parecidas do dia de cada uma e mostra as que entraram desde a última vez que a pessoa olhou.
 */
export interface Watched {
  id: number
  name: string
  /** Contas parecidas já vistas (ids). */
  seen: number[]
  addedAt: number
}

const KEY = 'aom-parse:vigiadas'
/** No máximo 10: cada uma é um pedido ao servidor por visita. */
export const MAX_WATCHED = 10

export function loadWatched(): Watched[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Watched[]
    return Array.isArray(list) ? list.filter((w) => Number.isSafeInteger(w.id)) : []
  } catch {
    return []
  }
}

function save(list: Watched[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // modo privado ou armazenamento cheio: a lista vale só nesta visita.
  }
  window.dispatchEvent(new Event(KEY))
}

export const WATCH_EVENT = KEY

export function isWatched(id: number): boolean {
  return loadWatched().some((w) => w.id === id)
}

/** Começa a vigiar: as parecidas de hoje contam como vistas (o aviso é só para as que entrarem depois). */
export function watch(id: number, name: string, currentSimilar: number[]): boolean {
  const list = loadWatched()
  if (list.some((w) => w.id === id)) return true
  if (list.length >= MAX_WATCHED) return false
  save([...list, { id, name, seen: currentSimilar, addedAt: Math.floor(Date.now() / 1000) }])
  return true
}

export function unwatch(id: number) {
  save(loadWatched().filter((w) => w.id !== id))
}

export function markSeen(id: number, similar: number[]) {
  save(loadWatched().map((w) => (w.id === id ? { ...w, seen: [...new Set([...w.seen, ...similar])] } : w)))
}

/** Parecidas que não estavam na lista vista. */
export const newSimilar = (w: Watched, similar: number[]) => similar.filter((id) => !w.seen.includes(id))
