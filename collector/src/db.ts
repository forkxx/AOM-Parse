/**
 * Acesso ao banco. Em produção é o Cloudflare D1 pela API REST (o coletor roda no GitHub Actions); nos testes é um
 * SQLite em memória com a mesma interface.
 */

export type Param = string | number | null
export type Row = Record<string, unknown>

export interface Db {
  /** Roda um comando SQL com parâmetros `?` e devolve as linhas. */
  query(sql: string, params?: Param[]): Promise<Row[]>
  /** Linhas lidas e escritas por esta conexão até agora (o D1 informa em cada resposta), quando se sabe. */
  spent?(): { rowsRead: number; rowsWritten: number }
}

/** O D1 aceita no máximo 100 parâmetros por comando. */
export const MAX_PARAMS = 100

const API = 'https://api.cloudflare.com/client/v4'

interface CfResponse<T> {
  success: boolean
  errors?: { code: number; message: string }[]
  result: T
}

async function cf<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers },
  })
  const body = (await res.json().catch(() => null)) as CfResponse<T> | null
  if (!res.ok || !body?.success) {
    const msg = body?.errors?.map((e) => `${e.code} ${e.message}`).join('; ') || `HTTP ${res.status}`
    throw new Error(`Cloudflare ${path}: ${msg}`)
  }
  return body.result
}

/** Acha o banco D1 pelo nome. */
export async function findD1(token: string, accountId: string, name: string): Promise<string | null> {
  const list = await cf<{ uuid: string; name: string }[]>(token, `/accounts/${accountId}/d1/database?name=${encodeURIComponent(name)}`)
  return list.find((d) => d.name === name)?.uuid ?? null
}

/** Tamanho do banco em bytes (API da Cloudflare), ou null. */
export async function d1Size(token: string, accountId: string, databaseId: string): Promise<number | null> {
  try {
    const info = await cf<{ file_size?: number }>(token, `/accounts/${accountId}/d1/database/${databaseId}`)
    return typeof info.file_size === 'number' ? info.file_size : null
  } catch {
    return null
  }
}

/** Erro 7429 (banco sobrecarregado por alguns segundos): o comando não rodou, então espera e tenta de novo. */
async function retryOverload<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (err) {
      if (attempt >= 4 || !/\b7429\b/.test(String(err))) throw err
      await new Promise((r) => setTimeout(r, 10_000 * attempt))
    }
  }
}

export function d1(token: string, accountId: string, databaseId: string): Db {
  const spent = { rowsRead: 0, rowsWritten: 0 }
  return {
    async query(sql, params = []) {
      const result = await retryOverload(() => cf<{ results: Row[]; meta?: { rows_read?: number; rows_written?: number } }[]>(
        token,
        `/accounts/${accountId}/d1/database/${databaseId}/query`,
        { method: 'POST', body: JSON.stringify({ sql, params }) },
      ))
      // Cada resposta diz quantas linhas o comando leu e escreveu: a soma mostra o custo da execução no log.
      for (const r of result) {
        spent.rowsRead += r.meta?.rows_read ?? 0
        spent.rowsWritten += r.meta?.rows_written ?? 0
      }
      return result[0]?.results ?? []
    },
    spent: () => ({ ...spent }),
  }
}

/** "12.345 lidas e 678 escritas" (para o log). */
export function spentLine(db: Db): string | null {
  const s = db.spent?.()
  return s ? `${s.rowsRead.toLocaleString('pt-BR')} linhas lidas e ${s.rowsWritten.toLocaleString('pt-BR')} escritas` : null
}

/**
 * Teto de linhas que uma execução pode ler e escrever: o que falta para o freio do dia (80% da leitura, que o resto é do
 * site, e 95% da escrita). O freio no começo da execução não basta: uma coleta que começa logo abaixo dele ainda gravava
 * milhares de linhas. Sem a medição do dia, não há teto.
 */
export function runBudget(usage: D1Usage | null): { rowsRead: number; rowsWritten: number } {
  if (!usage) return { rowsRead: Infinity, rowsWritten: Infinity }
  return {
    rowsRead: Math.max(0, D1_FREE.rowsRead * READ_RESERVE - usage.rowsRead),
    rowsWritten: Math.max(0, D1_FREE.rowsWritten * 0.95 - usage.rowsWritten),
  }
}

/**
 * INSERT de várias linhas, em lotes que respeitam o limite de parâmetros do D1.
 * `head` é o começo do comando até VALUES, ex.: "INSERT OR REPLACE INTO t (a, b) VALUES"; `tail`, o que vem depois das
 * linhas (ex.: ON CONFLICT ... DO UPDATE); `tuple`, os parâmetros de uma linha (padrão: um ? por coluna).
 */
export async function insertMany(db: Db, head: string, rows: Param[][], tail = '', tuple?: string): Promise<void> {
  if (!rows.length) return
  const width = rows[0]!.length
  const per = Math.max(1, Math.floor(MAX_PARAMS / width))
  const one = tuple ?? `(${new Array(width).fill('?').join(', ')})`
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per)
    await db.query(`${head} ${chunk.map(() => one).join(', ')}${tail ? ` ${tail}` : ''}`, chunk.flat())
  }
}

/** Tamanho máximo de um banco no plano grátis (acima disso: 7500 Exceeded maximum DB size). */
export const D1_MAX_BYTES = 500_000_000
/** A coleta para aqui: o que sobra fica para o cálculo diário, os relatórios e os envios do site. */
export const DB_FULL_BYTES = 480_000_000

/** Limites diários do plano grátis do D1 (somados entre todos os bancos da conta). */
export const D1_FREE = { rowsWritten: 100_000, rowsRead: 5_000_000 }
/** Parte da cota diária de leitura que os workflows podem usar; o resto fica para o site. */
export const READ_RESERVE = 0.8

export interface D1Usage {
  rowsWritten: number
  rowsRead: number
  /** Quando foi medido (unix). */
  at: number
}

/**
 * Linhas lidas e escritas hoje (UTC) em todos os bancos D1 da conta, pela API GraphQL de analytics da Cloudflare.
 * null se o token não tiver a permissão Account Analytics: Read (o coletor segue sem o freio).
 */
export async function d1Usage(token: string, accountId: string, now = new Date()): Promise<D1Usage | null> {
  const date = now.toISOString().slice(0, 10)
  const query = `query ($account: String!, $date: Date!) { viewer { accounts(filter: { accountTag: $account }) {
    d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date: $date }) { sum { rowsRead rowsWritten } } } } }`
  try {
    const res = await fetch(`${API}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { account: accountId, date } }),
    })
    const body = (await res.json()) as {
      data?: { viewer?: { accounts?: { d1AnalyticsAdaptiveGroups?: { sum?: { rowsRead?: number; rowsWritten?: number } }[] }[] } }
      errors?: unknown[] | null
    }
    const groups = body.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups
    if (!res.ok || body.errors?.length || !groups) return null
    let rowsRead = 0
    let rowsWritten = 0
    for (const g of groups) {
      rowsRead += g.sum?.rowsRead ?? 0
      rowsWritten += g.sum?.rowsWritten ?? 0
    }
    return { rowsRead, rowsWritten, at: Math.floor(now.getTime() / 1000) }
  } catch {
    return null
  }
}

export interface D1TopQuery {
  query: string
  rowsRead: number
  rowsWritten: number
  count: number
}

/**
 * As consultas que mais leram linhas hoje (UTC) na conta, pelo dataset d1QueriesAdaptiveGroups da Cloudflare. Serve para
 * achar quem gastou a cota de leitura (o site pelo Worker ou o próprio coletor). null sem a permissão Account Analytics.
 */
export async function d1TopQueries(token: string, accountId: string, limit = 10, now = new Date()): Promise<D1TopQuery[] | null> {
  const start = `${now.toISOString().slice(0, 10)}T00:00:00Z`
  const query = `query ($account: String!, $start: Time!, $end: Time!, $limit: uint64!) { viewer { accounts(filter: { accountTag: $account }) {
    d1QueriesAdaptiveGroups(limit: $limit, filter: { datetime_geq: $start, datetime_leq: $end }, orderBy: [sum_rowsRead_DESC]) {
      dimensions { query } sum { rowsRead rowsWritten } count } } } }`
  try {
    const res = await fetch(`${API}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: { account: accountId, start, end: now.toISOString(), limit } }),
    })
    const body = (await res.json()) as {
      data?: { viewer?: { accounts?: { d1QueriesAdaptiveGroups?: { dimensions?: { query?: string }; sum?: { rowsRead?: number; rowsWritten?: number }; count?: number }[] }[] } }
      errors?: { message?: string }[] | null
    }
    const groups = body.data?.viewer?.accounts?.[0]?.d1QueriesAdaptiveGroups
    if (!res.ok || body.errors?.length || !groups) {
      console.log(`Consultas do D1: indisponível (${body.errors?.map((e) => e.message).join('; ') || res.status})`)
      return null
    }
    return groups.map((g) => ({
      query: (g.dimensions?.query ?? '').replace(/\s+/g, ' ').trim(),
      rowsRead: g.sum?.rowsRead ?? 0,
      rowsWritten: g.sum?.rowsWritten ?? 0,
      count: g.count ?? 0,
    }))
  } catch {
    return null
  }
}

/** Linhas de log com as consultas que mais leram hoje. */
export function topQueriesLog(top: D1TopQuery[]): string[] {
  return top.map(
    (q, i) => `${i + 1}. ${q.rowsRead.toLocaleString('pt-BR')} lidas em ${q.count} chamadas (${Math.round(q.rowsRead / Math.max(1, q.count)).toLocaleString('pt-BR')} por chamada): ${q.query.slice(0, 220)}`,
  )
}

/** Erro 7500 da Cloudflare: o limite diário de escrita do plano grátis acabou (volta à meia-noite UTC). */
export function isWriteLimitError(err: unknown): boolean {
  return /\b7500\b|row write limit/i.test(err instanceof Error ? err.message : String(err))
}

/**
 * Quantos replays baixar nesta execução, conforme o que sobrou da cota de escrita do dia: tudo abaixo de 80%, nada acima
 * de 95%, e proporcional entre os dois. Cada replay grava ~10 linhas contando os índices.
 */
export function replayBudget(maxReplays: number, usage: D1Usage | null): number {
  if (!usage) return maxReplays
  // Leituras: o site também lê do banco (listas de parecidos, perfis). Acima de READ_RESERVE da cota, a coleta para e
  // deixa o resto do dia para o site; se a cota de leitura acaba, o site inteiro fica sem o banco até a meia-noite UTC.
  if (usage.rowsRead >= D1_FREE.rowsRead * READ_RESERVE) return 0
  const share = usage.rowsWritten / D1_FREE.rowsWritten
  if (share >= 0.95) return 0
  if (share < 0.8) return maxReplays
  return Math.max(10, Math.round((maxReplays * (0.95 - share)) / 0.15))
}
