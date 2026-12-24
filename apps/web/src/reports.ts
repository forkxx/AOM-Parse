/**
 * Relatórios salvos: cada análise (replay ou Smurf Detector) é gravada já calculada no banco D1, atrás do proxy, e
 * ganha um link permanente `#/relatorio/<id>`. O id vem do conteúdo, então salvar o mesmo relatório de novo devolve o
 * mesmo link. Para abrir ou listar é preciso a senha, conferida no servidor. Os ids salvos neste aparelho ficam também no localStorage, para a lista "Salvos neste aparelho".
 */
import { useEffect, useState } from 'react'
import { AOMSTATS, BASE } from './api'
import { gzipText } from './gzip'

export type ReportKind = 'replay' | 'smurf'

export interface ReportMeta {
  id: string
  kind: ReportKind
  title: string
  created_at: number
  size?: number
}

export interface SavedReport<T = unknown> extends ReportMeta {
  data: T
}

export type SaveState =
  | { status: 'idle' }
  /** Pronto para salvar: só grava no servidor quando a pessoa pede o link. */
  | { status: 'ready'; save: () => void }
  | { status: 'saving' } | { status: 'saved'; id: string } | { status: 'error'; message: string }

const LOCAL_KEY = 'aom-parse:relatorios'
/** Limites do Worker: o relatório aberto, e o que é guardado (o D1 aceita até 2 MB por linha; o gzip vai em base64). */
export const MAX_REPORT_TEXT = 6_000_000
export const MAX_REPORT_BYTES = 1_800_000
const MAX_REPORT_GZ = Math.floor((MAX_REPORT_BYTES * 3) / 4)

/** Página própria dos relatórios (vite.config.ts): a mesma do site, sem o nome dele no título e na prévia do link. */
export const reportUrl = (id: string) => `${location.origin}${import.meta.env.BASE_URL}relatorio.html#/relatorio/${id}`

const ACCESS_KEY = 'aom-parse:chave-relatorios'
/** Na memória também, para o modo privado (sem localStorage). */
let accessKey: string | null = null

/** A chave (não a senha) guardada neste aparelho, ou null. */
export function reportKey(): string | null {
  try {
    return accessKey ?? localStorage.getItem(ACCESS_KEY)
  } catch {
    return accessKey
  }
}

function setReportKey(key: string | null) {
  accessKey = key
  try {
    if (key) localStorage.setItem(ACCESS_KEY, key)
    else localStorage.removeItem(ACCESS_KEY)
  } catch {
    // Sem localStorage: vale até fechar a aba.
  }
}

export const lockReports = () => setReportKey(null)

/** O servidor recusou a chave: falta a senha, ou ela mudou. */
export class ReportsLocked extends Error {}

async function getReports(path: string, key = reportKey()): Promise<Response> {
  const res = await fetch(`${BASE}/reports${path}`, key ? { headers: { Authorization: `Bearer ${key}` } } : undefined)
  if (res.status === 401) throw new ReportsLocked('Senha incorreta.')
  if (res.status === 429) throw new Error('Muitas tentativas. Espere um minuto e tente de novo.')
  return res
}

/** Confere a senha no servidor e guarda a chave neste aparelho. */
export async function unlockReports(password: string): Promise<void> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`relatorios:${password.trim()}`))
  const key = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
  const res = await getReports('/check', key)
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`)
  setReportKey(key)
}

export function localReports(): ReportMeta[] {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '[]') as ReportMeta[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function remember(meta: ReportMeta) {
  try {
    const list = [meta, ...localReports().filter((r) => r.id !== meta.id)].slice(0, 200)
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list))
  } catch {
    // Sem localStorage (modo privado): o link continua valendo.
  }
}

const inFlight = new Map<string, Promise<string>>()

export async function saveReport(kind: ReportKind, title: string, data: unknown): Promise<string> {
  if (BASE === AOMSTATS) throw new Error('o site está sem o servidor de relatórios')
  const body = JSON.stringify(data)
  if (body.length > MAX_REPORT_TEXT) throw new Error('relatório grande demais para salvar')
  const key = `${kind}|${body}`
  let p = inFlight.get(key)
  if (!p) {
    p = (async () => {
      // Comprimido (gz=1): ~6x menor no envio e no banco. text/plain evita a consulta prévia de CORS.
      const gz = await gzipText(body)
      if (gz ? gz.size > MAX_REPORT_GZ : body.length > MAX_REPORT_BYTES) throw new Error('relatório grande demais para salvar')
      const params = new URLSearchParams({ kind, title: title.slice(0, 200), ...(gz ? { gz: '1' } : {}) })
      const res = await fetch(`${BASE}/reports?${params}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: gz ?? body,
      })
      const out = (await res.json().catch(() => null)) as { id?: string; error?: string } | null
      if (!res.ok || !out?.id) throw new Error(out?.error ?? `o servidor respondeu ${res.status}`)
      remember({ id: out.id, kind, title, created_at: Math.floor(Date.now() / 1000) })
      return out.id
    })()
    inFlight.set(key, p)
    p.catch(() => inFlight.delete(key))
  }
  return p
}

export async function loadReport<T = unknown>(id: string): Promise<SavedReport<T>> {
  const res = await getReports(`/${encodeURIComponent(id)}`)
  if (res.status === 404) throw new Error('Relatório não encontrado.')
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`)
  return (await res.json()) as SavedReport<T>
}

export async function listReports(before?: number): Promise<ReportMeta[]> {
  const q = before ? `?before=${before}` : ''
  const res = await getReports(q)
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`)
  return ((await res.json()) as { reports: ReportMeta[] }).reports
}

/**
 * Relatório pronto para ganhar um link permanente. Só grava no servidor quando a pessoa clica em "Criar link" (antes,
 * cada análise gravava uma linha no banco, mesmo sem ninguém compartilhar). null = nada a salvar.
 */
export function useSaveReport<T extends { kind: ReportKind }>(data: T | null, title: (d: T) => string): SaveState {
  const [state, setState] = useState<SaveState>({ status: 'idle' })
  useEffect(() => {
    if (!data) {
      setState({ status: 'idle' })
      return
    }
    let alive = true
    const save = () => {
      setState({ status: 'saving' })
      saveReport(data.kind, title(data), data).then(
        (id) => alive && setState({ status: 'saved', id }),
        (err: unknown) => alive && setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }),
      )
    }
    setState({ status: 'ready', save })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])
  return state
}
