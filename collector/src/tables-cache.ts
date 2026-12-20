/**
 * Estado das tabelas calculadas (profiles, similar_pairs, hotkeys, behavior, regions) guardado no cache do workflow
 * "Calcular semelhanças". Para gravar só o que mudou, o cálculo precisa do que já está no banco; antes ele relia as
 * tabelas inteiras todo dia (~95 mil linhas lidas em 19/12/2026). Agora o estado gravado fica no cache junto com a marca
 * meta 'tables_state_at', escrita como último comando da gravação: se a marca no banco bate com a do cache, o banco
 * está exatamente como o cache diz (só este cálculo escreve nessas tabelas) e nada é relido.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { TableRows } from './similarity.js'

export const TABLES_STATE_KEY = 'tables_state_at'

type State = Record<string, unknown>[]

interface TablesCacheFile {
  format: 1
  at: string
  tables: Record<string, State>
}

export function readTablesCache(path: string | undefined): TablesCacheFile | null {
  if (!path || !existsSync(path)) return null
  try {
    const c = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as TablesCacheFile
    return c.format === 1 && typeof c.at === 'string' && c.tables ? c : null
  } catch {
    return null
  }
}

/** Estado em cache de uma tabela, só se a marca do banco for a mesma do cache. */
export function cachedState(cache: TablesCacheFile | null, dbMark: unknown, table: string): State | null {
  if (!cache || dbMark == null || String(dbMark) !== cache.at) return null
  return cache.tables[table] ?? null
}

/** A tabela como fica no banco depois de gravar todas as linhas calculadas (gravação completa, não parcial). */
export function stateOf(t: TableRows): State {
  return t.rows.map((row) => Object.fromEntries(t.cols.map((c, i) => [c, row[i] ?? null])))
}

export function saveTablesCache(path: string | undefined, at: string, tables: Record<string, State>): void {
  if (!path) return
  const file: TablesCacheFile = { format: 1, at, tables }
  writeFileSync(path, gzipSync(JSON.stringify(file), { level: 6 }))
}
