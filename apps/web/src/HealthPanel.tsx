import { useEffect, useState } from 'react'
import { AOMSTATS, BASE } from './api'

/** Resposta de GET /history/health (Worker). */
interface Health {
  p75: Record<string, number>
  samples: Record<string, number>
  errors: { message: string; n: number }[]
  collector: { failing: number; last: { status: string; started_at: number; error_log: string | null } | null }
  similarityAt: number | null
  usage: { rowsWritten: number; rowsRead: number; at: number } | null
  now: number
}

/** Limites "bons" para cada métrica (p75): os do Google; o tempo travado é um alvo nosso. */
const GOOD: Record<string, [number, number, string]> = { lcp: [2500, 4000, 's'], inp: [200, 500, 'ms'], cls: [100, 250, ''], blocked: [1000, 4000, 's'] }
const NAME: Record<string, string> = { blocked: 'Tela travada na visita,' }
const fmt = (metric: string, v: number) => (metric === 'lcp' || metric === 'blocked' ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s` : metric === 'cls' ? (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : `${v} ms`)

function Row({ label, state, text }: { label: string; state: 'ok' | 'warn' | 'bad' | 'muted'; text: string }) {
  const icon = state === 'ok' ? '✓' : state === 'warn' ? '⚠' : state === 'bad' ? '✗' : '·'
  return (
    <div className="health-row">
      <span>{label}</span>
      <span className={`health-${state}`}>
        {icon} {text}
      </span>
    </div>
  )
}

/** Painel "Saúde" da aba Coletas: coletas falhando, cálculo diário atrasado, Web Vitals dos visitantes e erros do site. */
export function HealthPanel() {
  const [h, setH] = useState<Health | null>(null)
  useEffect(() => {
    if (BASE === AOMSTATS) return
    let alive = true
    fetch(`${BASE}/history/health`)
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : null))
      .then((d) => alive && d && setH(d))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])
  if (!h) return null
  const simAge = h.similarityAt ? (h.now - h.similarityAt) / 3600 : null
  const full = h.usage && h.usage.rowsWritten >= 95_000
  return (
    <section className="health">
      <h2>Saúde do site · últimos 7 dias</h2>
      <Row
        label="Coletas"
        state={h.collector.failing >= 2 ? 'bad' : h.collector.failing === 1 ? 'warn' : 'ok'}
        text={
          h.collector.failing
            ? `${h.collector.failing} falha${h.collector.failing > 1 ? 's' : ''} seguida${h.collector.failing > 1 ? 's' : ''}${full ? ' · banco cheio por hoje' : ''}`
            : 'rodando normalmente'
        }
      />
      <Row
        label="Cálculo diário de semelhanças"
        state={simAge == null ? 'muted' : simAge > 30 ? 'bad' : 'ok'}
        text={simAge == null ? 'ainda não rodou' : simAge > 30 ? `atrasado (há ${Math.round(simAge)} h)` : `há ${Math.round(simAge)} h`}
      />
      {(['lcp', 'inp', 'cls', 'blocked'] as const).flatMap((metric) =>
        (['mobile', 'desktop'] as const).map((device) => {
          const v = h.p75[`${metric}:${device}`]
          const n = h.samples[`${metric}:${device}`] ?? 0
          const [good, poor] = GOOD[metric]!
          const label = `${NAME[metric] ?? metric.toUpperCase()} no ${device === 'mobile' ? 'celular' : 'computador'} (p75)`
          if (v == null) return <Row key={label} label={label} state="muted" text="sem amostras ainda" />
          return <Row key={label} label={label} state={v <= good ? 'ok' : v <= poor ? 'warn' : 'bad'} text={`${fmt(metric, v)} · ${n} visitas`} />
        }),
      )}
      <Row
        label="Erros no site"
        state={h.errors.length ? 'warn' : 'ok'}
        text={h.errors.length ? `${h.errors.reduce((a, e) => a + e.n, 0)} · mais comum: "${h.errors[0]!.message}"` : 'nenhum'}
      />
    </section>
  )
}
