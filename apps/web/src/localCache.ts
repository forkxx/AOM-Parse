/**
 * Cache no próprio aparelho (IndexedDB) para respostas grandes que mudam pouco: o índice de comportamento das contas
 * (~1,2 MB, recalculado uma vez por dia) e o de hotkeys. Numa revisita, a lista sai daqui sem baixar nada; depois de
 * `maxAgeSecs` é baixada de novo. Sem IndexedDB (modo privado em alguns navegadores), tudo segue pela rede.
 */
const DB_NAME = 'aom-parse'
const STORE = 'cache'

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

async function get<T>(key: string): Promise<{ at: number; value: T } | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(key)
      req.onsuccess = () => resolve((req.result as { at: number; value: T } | undefined) ?? null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function put(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put({ at: Date.now() / 1000, value }, key)
  } catch {
    // Cota do aparelho cheia: segue sem guardar.
  }
}

/**
 * Valor guardado há menos de `maxAgeSecs`; senão chama `load`, guarda e devolve. Com `keep`, só guarda (e só aceita do
 * cache) valores que passam no teste: uma lista vazia, por exemplo, não fica presa no aparelho por horas.
 */
export async function cached<T>(key: string, maxAgeSecs: number, load: () => Promise<T>, keep: (v: T) => boolean = () => true): Promise<T> {
  const hit = await get<T>(key)
  if (hit && Date.now() / 1000 - hit.at < maxAgeSecs && keep(hit.value)) return hit.value
  try {
    const value = await load()
    if (keep(value)) void put(key, value)
    return value
  } catch (err) {
    // Sem rede ou servidor fora: uma versão antiga ainda serve, se for das que valem guardar (uma lista vazia que ficou
    // guardada antes do `keep` existir não volta a aparecer quando o servidor falha).
    if (hit && keep(hit.value)) return hit.value
    throw err
  }
}

export async function forget(key: string): Promise<void> {
  const db = await openDb()
  try {
    db?.transaction(STORE, 'readwrite').objectStore(STORE).delete(key)
  } catch {
    // Sem acesso ao banco do aparelho: nada a apagar.
  }
}
