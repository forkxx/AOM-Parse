/**
 * Saúde do site medida nos aparelhos das pessoas: LCP, FCP, CLS, INP (aproximado pela interação mais lenta) e tempo com a
 * tela travada, em todas as visitas, e mensagens de erro de JavaScript (até 3 por visita). Vai para o Worker (/history/vitals) quando a
 * página fica oculta, com sendBeacon. Nenhum dado pessoal: só números, o tipo de aparelho e a mensagem do erro.
 */
const DEFAULT_PROXY = 'https://aom-parse-proxy.smurfdoforkao.workers.dev'
const BASE = ((import.meta.env.VITE_AOMSTATS_PROXY as string | undefined) || DEFAULT_PROXY).replace(/\/$/, '')
/** Parte das visitas medida. São ~10 gravações no banco por visita: com mais de ~1.000 visitas por dia, diminuir. */
const SAMPLE = 1

function send(body: Record<string, unknown>) {
  const data = JSON.stringify({ ...body, device: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop' })
  try {
    if (!navigator.sendBeacon?.(`${BASE}/history/vitals`, new Blob([data], { type: 'text/plain' })))
      void fetch(`${BASE}/history/vitals`, { method: 'POST', body: data, headers: { 'Content-Type': 'text/plain' }, keepalive: true }).catch(() => {})
  } catch {
    // Sem rede: tudo bem.
  }
}

export function startVitals() {
  if (!import.meta.env.PROD || typeof PerformanceObserver === 'undefined') return
  let errors = 0
  const seen = new Set<string>()
  const onError = (message: string) => {
    if (errors >= 3 || seen.has(message) || /ResizeObserver loop/.test(message)) return
    seen.add(message)
    errors++
    send({ error: message })
  }
  addEventListener('error', (e) => onError(String(e.message || e.error || 'erro')))
  addEventListener('unhandledrejection', (e) => onError(`Promise: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`))

  if (Math.random() >= SAMPLE) return
  const m: { lcp?: number; fcp?: number; cls: number; inp?: number; blocked?: number } = { cls: 0 }
  const observe = (type: string, fn: (e: PerformanceEntry) => void, extra: Record<string, unknown> = {}) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({ type, buffered: true, ...extra } as PerformanceObserverInit)
    } catch {
      // Tipo não suportado neste navegador.
    }
  }
  observe('largest-contentful-paint', (e) => (m.lcp = e.startTime))
  observe('paint', (e) => {
    if (e.name === 'first-contentful-paint') m.fcp = e.startTime
  })
  observe('layout-shift', (e) => {
    const shift = e as PerformanceEntry & { value: number; hadRecentInput: boolean }
    if (!shift.hadRecentInput) m.cls += shift.value
  })
  observe('event', (e) => (m.inp = Math.max(m.inp ?? 0, e.duration)), { durationThreshold: 40 })
  // Tempo travado: o que passa de 50 ms em cada tarefa longa, somado na visita. O Safari não mede (fica sem amostra).
  if (PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    m.blocked = 0
    observe('longtask', (e) => (m.blocked! += e.duration - 50))
  }
  let sent = false
  addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden' || sent) return
    sent = true
    send({ lcp: m.lcp, fcp: m.fcp, inp: m.inp, cls: Math.round(m.cls * 1000), blocked: m.blocked })
  })
}
