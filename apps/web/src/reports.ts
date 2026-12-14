/**
 * Relatórios salvos: cada análise (replay ou Smurf Detector) é gravada já calculada no banco D1, atrás do proxy, e
 * ganha um link permanente `#/relatorio/<id>`. O id vem do conteúdo, então salvar o mesmo relatório de novo devolve o
 * mesmo link. Os ids salvos neste aparelho ficam também no localStorage, para a lista "Salvos neste aparelho".
 */
import { useEffect, useState } from 'react'
import { AOMSTATS, BASE } from './aomstats'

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

export type SaveState = { status: 'idle' } | { status: 'saving' } | { status: 'saved'; id: string } | { status: 'error'; message: string }

const LOCAL_KEY = 'aom-parse:relatorios'
/** Limite do Worker (o D1 aceita até 2 MB por linha). */
export const MAX_REPORT_BYTES = 1_800_000

export const reportUrl = (id: string) => `${location.origin}${location.pathname}#/relatorio/${id}`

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
  if (body.length > MAX_REPORT_BYTES) throw new Error('relatório grande demais para salvar')
  const key = `${kind}|${body}`
  let p = inFlight.get(key)
  if (!p) {
    p = (async () => {
      const res = await fetch(`${BASE}/reports?${new URLSearchParams({ kind, title: title.slice(0, 200) })}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body,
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
  const res = await fetch(`${BASE}/reports/${encodeURIComponent(id)}`)
  if (res.status === 404) throw new Error('Relatório não encontrado.')
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`)
  return (await res.json()) as SavedReport<T>
}

export async function listReports(before?: number): Promise<ReportMeta[]> {
  const q = before ? `?before=${before}` : ''
  const res = await fetch(`${BASE}/reports${q}`)
  if (!res.ok) throw new Error(`O servidor respondeu ${res.status}.`)
  return ((await res.json()) as { reports: ReportMeta[] }).reports
}

/** Salva o relatório assim que `data` existe (null = não salvar). */
export function useSaveReport<T extends { kind: ReportKind }>(data: T | null, title: (d: T) => string): SaveState {
  const [state, setState] = useState<SaveState>({ status: 'idle' })
  useEffect(() => {
    if (!data) return
    let alive = true
    setState({ status: 'saving' })
    saveReport(data.kind, title(data), data).then(
      (id) => alive && setState({ status: 'saved', id }),
      (err: unknown) => alive && setState({ status: 'error', message: err instanceof Error ? err.message : String(err) }),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])
  return state
}
