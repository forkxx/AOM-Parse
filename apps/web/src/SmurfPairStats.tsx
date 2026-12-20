/**
 * Estatísticas extras do par no Smurf Detector: medidas que o parser já calcula e que a tela não mostrava (curva de APM,
 * APM por fase, tempo entre ações, eras, abertura, sequências de comandos, hábitos raros e detalhes de micro), mais a
 * faixa provável da nota, os números-chave, o filtro do relatório e as peças de layout (bloco recolhível e título com a
 * conclusão). Nada aqui muda a nota: só mostra o que o algoritmo já mediu.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BIGRAM_LABELS,
  CONTROL_GROUP_KEYS,
  INTERVAL_BINS,
  aggregateFingerprints,
  compareProfiles,
  type CompareOptions,
  type Features,
  type ProfileFingerprint,
  type ReplayFingerprint,
} from '@aom-parse/parser'
import { LineChart } from './ui/charts'
import { prettyMap } from './share/names'
import { pct, plural } from './smurfInsights'

export const COLOR_A = '#e0b04a'
export const COLOR_B = '#2a9aa5'

const num = (x: number, d = 0) => x.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

// ---------------------------------------------------------------------------------------------------------------
// Peças de layout
// ---------------------------------------------------------------------------------------------------------------

/** Título que já diz a conclusão do bloco (ponto verde, vermelho ou neutro), com o nome técnico embaixo. */
export function BlockTitle({ ok, title, sub }: { ok?: boolean | null; title: ReactNode; sub?: string }) {
  return (
    <div className="block-title">
      <h3>
        {ok != null && <i className={`bt-dot ${ok ? 'ok' : 'no'}`} aria-label={ok ? 'parecido' : 'diferente'} />}
        <span>{title}</span>
      </h3>
      {sub && <p className="bt-sub">{sub}</p>}
    </div>
  )
}

/** Bloco de apoio que abre fechado e diz na própria linha o que tem dentro. O PDF abre todos. */
export function Fold({ id, title, summary, children, open }: { id?: string; title: string; summary?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details className="pair-viz fold-box" id={id} open={open}>
      <summary>
        <h3>{title}</h3>
        {summary && <span className="muted small">{summary}</span>}
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  )
}

/** Nome da conta na cor dela. */
export function Who({ side, children }: { side: 0 | 1; children: ReactNode }) {
  return <span className={side === 0 ? 'who-a' : 'who-b'}>{children}</span>
}

/** Pinta os nomes das duas contas num texto com a cor de cada uma. */
export function Painted({ text, a, b }: { text: string; a: string; b: string }) {
  const names = [a, b].filter((n) => n.length >= 2).sort((x, y) => y.length - x.length)
  if (!names.length) return <>{text}</>
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = text.split(new RegExp(`(${esc.join('|')})`, 'g'))
  return (
    <>
      {parts.map((p, i) =>
        p === a ? (
          <Who key={i} side={0}>
            {p}
          </Who>
        ) : p === b ? (
          <Who key={i} side={1}>
            {p}
          </Who>
        ) : (
          p
        ),
      )}
    </>
  )
}

/** Detalhe que abre ao passar o mouse, tocar ou focar (teclado). */
export function Tip({ children, content, label }: { children: ReactNode; content: ReactNode; label: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  return (
    <span
      ref={ref}
      className="tip-anchor"
      tabIndex={0}
      role="button"
      aria-label={label}
      aria-expanded={open}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={() => setOpen((v) => !v)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      {children}
      {open && (
        <span className="tip-box" role="tooltip">
          {content}
        </span>
      )}
    </span>
  )
}

/** Conteúdo do detalhe de um hábito: valor de cada conta, mediana da base e de quantas partidas veio. */
export function HabitTipBody({
  label,
  help,
  a,
  b,
  median,
  rankA,
  rankB,
  base,
}: {
  label: string
  help?: string
  a: { name: string; value: string; replays: number }
  b: { name: string; value: string; replays: number }
  median?: string | null
  rankA?: number | null
  rankB?: number | null
  base?: number
}) {
  return (
    <>
      <strong>{label}</strong>
      <span className="tip-row">
        <Who side={0}>{a.name}</Who>
        <b>
          {a.value}
          {rankA != null && <small> · percentil {rankA}</small>}
        </b>
      </span>
      <span className="tip-row">
        <Who side={1}>{b.name}</Who>
        <b>
          {b.value}
          {rankB != null && <small> · percentil {rankB}</small>}
        </b>
      </span>
      {median != null && (
        <span className="tip-row muted">
          <span>mediana da base{base ? ` (${base})` : ''}</span>
          <span>{median}</span>
        </span>
      )}
      {help && <span className="tip-help">{help}</span>}
      <span className="tip-help">
        De {a.replays} + {b.replays} partidas.
      </span>
    </>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Filtro do relatório inteiro
// ---------------------------------------------------------------------------------------------------------------

export interface PairFilter {
  gods: Set<string>
  maps: Set<string>
  /** Dias para trás (0 = tudo). */
  days: number
  mode: 'todos' | '1v1' | 'times'
}

export const NO_FILTER: PairFilter = { gods: new Set(), maps: new Set(), days: 0, mode: 'todos' }
export const filterActive = (f: PairFilter) => f.gods.size > 0 || f.maps.size > 0 || f.days > 0 || f.mode !== 'todos'

/** O filtro em uma linha, para o PDF (null sem filtro). */
export function filterText(f: PairFilter): string | null {
  if (!filterActive(f)) return null
  const parts = [
    f.gods.size ? `deus: ${[...f.gods].join(', ')}` : null,
    f.maps.size ? `mapa: ${[...f.maps].join(', ')}` : null,
    f.days ? `últimos ${f.days} dias` : null,
    f.mode !== 'todos' ? (f.mode === '1v1' ? 'só 1v1' : 'só times') : null,
  ]
  return `filtro: ${parts.filter(Boolean).join(', ')}`
}

/** A conta só com as partidas que passam no teste, ou null se não sobrar nenhuma. */
export function filterProfile(p: ProfileFingerprint, keep: (r: ReplayFingerprint) => boolean): ProfileFingerprint | null {
  const replays = p.replays.filter(keep)
  if (!replays.length) return null
  if (replays.length === p.replays.length) return p
  return { ...aggregateFingerprints(p.key, replays), name: p.name, profileId: p.profileId }
}

export function filterTest(
  f: PairFilter,
  civName: (id: number) => string,
  startOf?: (r: ReplayFingerprint) => number | null,
  playersOf?: (r: ReplayFingerprint) => number | null,
) {
  const now = Date.now() / 1000
  return (r: ReplayFingerprint) => {
    if (f.gods.size && !f.gods.has(civName(r.civId))) return false
    if (f.maps.size && !f.maps.has(prettyMap(r.map))) return false
    if (f.days) {
      const s = startOf?.(r) ?? null
      if (s == null || now - s > f.days * 86400) return false
    }
    if (f.mode !== 'todos') {
      const n = playersOf?.(r) ?? null
      if (n == null) return false
      if (f.mode === '1v1' ? n !== 2 : n <= 2) return false
    }
    return true
  }
}

/** Barra de filtros do par: deus, mapa, período e modo. Refaz a nota e todos os blocos só com as partidas escolhidas. */
export function PairFilters({
  a,
  b,
  filter,
  onChange,
  civName,
  hasDates,
  hasModes,
  shown,
  total,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  filter: PairFilter
  onChange: (f: PairFilter) => void
  civName: (id: number) => string
  hasDates: boolean
  hasModes: boolean
  shown: [number, number]
  total: [number, number]
}) {
  const all = [...a.replays, ...b.replays]
  const count = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((x, y) => y[1] - x[1])
  const gods = count(all.map((r) => civName(r.civId)))
  const maps = count(all.map((r) => prettyMap(r.map)))
  const toggle = (key: 'gods' | 'maps', v: string) => {
    const next = new Set(filter[key])
    if (next.has(v)) next.delete(v)
    else next.add(v)
    onChange({ ...filter, [key]: next })
  }
  const chip = (on: boolean, label: ReactNode, click: () => void, key: string) => (
    <button key={key} type="button" className={`god-filter${on ? ' on' : ''}`} aria-pressed={on} onClick={click}>
      {label}
    </button>
  )
  const active = filterActive(filter)
  if (all.length < 3) return null
  return (
    <details className="pair-filters" open={active || undefined}>
      <summary>
        <strong>Filtrar partidas</strong>
        <span className="muted small">
          {active
            ? `mostrando ${shown[0] + shown[1]} de ${total[0] + total[1]} partidas (${shown[0]} + ${shown[1]}); a nota foi refeita`
            : 'por deus, mapa, período ou modo: a nota e todos os blocos são refeitos'}
        </span>
      </summary>
      <div className="pf-row">
        <span className="pf-label">Deus</span>
        {chip(!filter.gods.size, 'Todos', () => onChange({ ...filter, gods: new Set() }), 'all')}
        {gods.map(([g, n]) => chip(filter.gods.has(g), <>{g} <span className="muted">({n})</span></>, () => toggle('gods', g), g))}
      </div>
      {maps.length > 1 && (
        <div className="pf-row">
          <span className="pf-label">Mapa</span>
          {chip(!filter.maps.size, 'Todos', () => onChange({ ...filter, maps: new Set() }), 'all')}
          {maps.slice(0, 12).map(([m, n]) => chip(filter.maps.has(m), <>{m} <span className="muted">({n})</span></>, () => toggle('maps', m), m))}
        </div>
      )}
      {hasDates && (
        <div className="pf-row">
          <span className="pf-label">Período</span>
          {[
            [0, 'Tudo'],
            [90, 'Últimos 90 dias'],
            [30, 'Últimos 30 dias'],
            [7, 'Últimos 7 dias'],
          ].map(([d, l]) => chip(filter.days === d, l, () => onChange({ ...filter, days: d as number }), String(d)))}
        </div>
      )}
      {hasModes && (
        <div className="pf-row">
          <span className="pf-label">Modo</span>
          {(
            [
              ['todos', 'Todos'],
              ['1v1', '1v1'],
              ['times', 'Times'],
            ] as const
          ).map(([m, l]) => chip(filter.mode === m, l, () => onChange({ ...filter, mode: m }), m))}
        </div>
      )}
      {active && (
        <button type="button" className="linklike" onClick={() => onChange(NO_FILTER)}>
          Limpar filtros
        </button>
      )}
    </details>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Faixa provável e números-chave
// ---------------------------------------------------------------------------------------------------------------

const without = (p: ProfileFingerprint, i: number): ProfileFingerprint => ({
  ...aggregateFingerprints(
    p.key,
    p.replays.filter((_, j) => j !== i),
  ),
  name: p.name,
  profileId: p.profileId,
})

/**
 * Faixa provável da nota: refaz a comparação tirando uma partida de cada vez (de cada conta com 2 ou mais). Faixa
 * estreita é nota firme; larga quer dizer que uma partida sozinha muda muito o resultado. Null sem partidas para tirar.
 */
export function scoreRange(a: ProfileFingerprint, b: ProfileFingerprint, civName: (id: number) => string, opts: CompareOptions, score: number) {
  const scores: number[] = []
  const MAX = 30
  for (const [p, other, first] of [
    [a, b, true],
    [b, a, false],
  ] as const) {
    if (p.replays.length < 2) continue
    for (let i = 0; i < Math.min(p.replays.length, MAX); i++) {
      const x = without(p, i)
      scores.push(compareProfiles(first ? x : other, first ? other : x, civName, opts).score)
    }
  }
  if (!scores.length) return null
  return { lo: Math.min(score, ...scores), hi: Math.max(score, ...scores), runs: scores.length }
}

/** Os números que mais pesam, em quadros: nota, referência da própria conta, posição e se é mútuo. */
export function PairKpis({
  score,
  cls,
  selfRef,
  rank,
  mutual,
  range,
  behaviorOnly,
}: {
  score: number
  cls: string
  selfRef: number | null
  rank: { index: number; total: number } | null
  mutual: boolean
  range: { lo: number; hi: number } | null
  behaviorOnly: boolean
}) {
  return (
    <div className="pair-kpis">
      <div>
        <b className={`score-text ${cls}`}>{pct(score)}</b>
        <small>semelhança</small>
      </div>
      <div>
        <b>{range ? `${pct(range.lo)}–${pct(range.hi)}` : '—'}</b>
        <small>{range ? 'faixa provável' : 'faixa: precisa de 2+ partidas'}</small>
      </div>
      <div>
        <b>{selfRef != null ? pct(selfRef) : '—'}</b>
        <small>a própria conta consigo</small>
      </div>
      {rank ? (
        <div>
          <b>{rank.index + 1}º</b>
          <small>de {plural(rank.total, 'par', 'pares')}</small>
        </div>
      ) : null}
      {!behaviorOnly && (
        <div>
          <b>{mutual ? '★ sim' : 'não'}</b>
          <small>um é o mais parecido do outro</small>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Ritmo
// ---------------------------------------------------------------------------------------------------------------

function correlation(x: number[], y: number[]): number | null {
  const n = Math.min(x.length, y.length)
  if (n < 4) return null
  const xs = x.slice(0, n)
  const ys = y.slice(0, n)
  const mx = xs.reduce((s, v) => s + v, 0) / n
  const my = ys.reduce((s, v) => s + v, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my)
    sxx += (xs[i]! - mx) ** 2
    syy += (ys[i]! - my) ** 2
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null
}

export function ApmCurve({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const ca = a.features.apmCurve
  const cb = b.features.apmCurve
  if (ca.length < 4 || cb.length < 4) return null
  const r = correlation(ca, cb)
  const ok = r == null ? null : r >= 0.5
  return (
    <div className="pair-viz" id="curva-apm">
      <BlockTitle
        ok={ok}
        title={r == null ? 'Curva de APM ao longo da partida' : ok ? 'APM sobe e desce nos mesmos momentos' : 'APM com formato diferente ao longo da partida'}
        sub={`Curva de APM minuto a minuto, média das partidas${r != null ? ` · correlação ${num(r, 2)}` : ''} · só informativo, não entra na nota`}
      />
      <LineChart
        series={[
          { label: a.name, color: COLOR_A, values: ca.map((v) => Math.round(v)) },
          { label: b.name, color: COLOR_B, values: cb.map((v) => Math.round(v)) },
        ]}
      />
    </div>
  )
}

export function ApmPhases({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const rows = [
    { label: 'Início (0 a 8 min)', a: a.features.eapmEarly, b: b.features.eapmEarly },
    { label: 'Meio (8 a 16 min)', a: a.features.eapmMid, b: b.features.eapmMid },
    { label: 'Fim (16 min ou mais)', a: a.features.eapmLate, b: b.features.eapmLate },
  ].filter((r) => r.a != null || r.b != null)
  if (!rows.length) return null
  const max = Math.max(1, ...rows.flatMap((r) => [r.a ?? 0, r.b ?? 0])) * 1.1
  const diffs = rows.filter((r) => r.a != null && r.b != null).map((r) => Math.abs(r.a! - r.b!) / Math.max(r.a!, r.b!))
  const ok = diffs.length ? Math.max(...diffs) <= 0.15 : null
  const worst = diffs.length ? Math.round(Math.max(...rows.filter((r) => r.a != null && r.b != null).map((r) => Math.abs(r.a! - r.b!)))) : 0
  return (
    <div className="pair-viz" id="fases">
      <BlockTitle
        ok={ok}
        title={ok == null ? 'APM em cada fase da partida' : ok ? `Mesmo ritmo em cada fase: até ${worst} ações por minuto de diferença` : `Ritmo muda em alguma fase: até ${worst} ações por minuto de diferença`}
        sub="Ações por minuto no início, no meio e no fim · entra na nota (Ritmo)"
      />
      <div className="phase-bars">
        {rows.map((r) => (
          <div key={r.label} className="phase-row">
            <span>{r.label}</span>
            <div>
              {[
                { v: r.a, c: COLOR_A, n: a.name },
                { v: r.b, c: COLOR_B, n: b.name },
              ].map((x) => (
                <i key={x.n} style={{ width: `${((x.v ?? 0) / max) * 100}%`, background: x.c }} title={`${x.n}: ${x.v == null ? 'sem dado' : Math.round(x.v)}`}>
                  <b>{x.v == null ? '—' : Math.round(x.v)}</b>
                </i>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

const overlap = (x: number[], y: number[]) => {
  const sx = x.reduce((s, v) => s + v, 0)
  const sy = y.reduce((s, v) => s + v, 0)
  if (!sx || !sy) return null
  return x.reduce((s, v, i) => s + Math.min(v / sx, (y[i] ?? 0) / sy), 0)
}

export function Intervals({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const ia = a.features.intervals
  const ib = b.features.intervals
  if (!ia?.length || !ib?.length) return null
  const max = Math.max(0.01, ...ia, ...ib)
  const o = overlap(ia, ib)
  const peak = (xs: number[]) => xs.indexOf(Math.max(...xs))
  const same = peak(ia) === peak(ib)
  const ok = o == null ? null : o >= 0.85
  return (
    <div className="pair-viz" id="intervalos">
      <BlockTitle
        ok={ok}
        title={
          same
            ? `Os dois clicam mais com intervalo de ${INTERVAL_BINS[peak(ia)]}${o != null ? ` (${pct(o)} da forma igual)` : ''}`
            : `Intervalo típico entre ações diferente: ${INTERVAL_BINS[peak(ia)]} × ${INTERVAL_BINS[peak(ib)]}`
        }
        sub="Tempo entre uma ação e outra · entra na nota (Ritmo, peso dobrado)"
      />
      <div className="mirror">
        <div className="mirror-head">
          <Who side={0}>{a.name}</Who>
          <span />
          <Who side={1}>{b.name}</Who>
        </div>
        {INTERVAL_BINS.map((label, i) => (
          <div key={label} className="mirror-row">
            <div className="m-left">
              <em>{pct(ia[i] ?? 0)}</em>
              <i style={{ width: `${((ia[i] ?? 0) / max) * 100}%`, background: COLOR_A }} />
            </div>
            <span>{label}</span>
            <div className="m-right">
              <i style={{ width: `${((ib[i] ?? 0) / max) * 100}%`, background: COLOR_B }} />
              <em>{pct(ib[i] ?? 0)}</em>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Abertura e eras
// ---------------------------------------------------------------------------------------------------------------

const ageIcon = (k: string) => `${import.meta.env.BASE_URL}game/ages/${k}.webp`
const AGES = [
  { key: 'classical', label: 'Clássica', get: (f: Features) => f.classicalSec ?? null },
  { key: 'heroic', label: 'Heroica', get: (f: Features) => f.heroicSec ?? null },
  { key: 'mythic', label: 'Mítica', get: (f: Features) => f.mythicSec ?? null },
] as const

const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((t, v) => t + v, 0) / xs.length : null)

/** Tempo médio de cada passagem de era (e da partida) num conjunto de partidas; conta só as partidas que chegaram lá. */
function eraAverages(replays: ReplayFingerprint[]) {
  return {
    n: replays.length,
    minutes: mean(replays.map((r) => r.minutes)) ?? 0,
    ages: AGES.map((g) => {
      const xs = replays.map((r) => g.get(r.features)).filter((x): x is number => x != null)
      return { ...g, sec: mean(xs), reached: xs.length }
    }),
  }
}

type EraAvg = ReturnType<typeof eraAverages>

function EraBar({ avg, side, name, maxSec }: { avg: EraAvg; side: 0 | 1; name: string; maxSec: number }) {
  return (
    <div className="era-row">
      <span className="era-who" title={`${name}: ${plural(avg.n, 'partida')}, ${Math.round(avg.minutes)} min em média`}>
        <Who side={side}>{name}</Who> <span className="muted">· {plural(avg.n, 'partida')}</span>
      </span>
      <span className="era-track">
        <img className="era-ico" src={ageIcon('archaic')} alt="Arcaica" style={{ left: '0%' }} />
        {avg.ages.map((g) =>
          g.sec == null ? null : (
            <img
              key={g.key}
              className="era-ico"
              src={ageIcon(g.key)}
              alt={g.label}
              title={`${g.label}: ${mmss(g.sec)} em média${g.reached < avg.n ? ` (chegou em ${g.reached} de ${avg.n} partidas)` : ''}`}
              style={{ left: `${(g.sec / maxSec) * 100}%` }}
            />
          ),
        )}
        <i className="era-line" style={{ width: `${(Math.min(avg.minutes * 60, maxSec) / maxSec) * 100}%`, background: side === 0 ? COLOR_A : COLOR_B }} />
      </span>
      <span className="era-times num">
        {avg.ages.map((g) => (
          <span key={g.key} title={g.label}>
            <img className="era-mini" src={ageIcon(g.key)} alt="" />
            {g.sec == null ? '—' : mmss(g.sec)}
          </span>
        ))}
      </span>
    </div>
  )
}

/**
 * Eras lado a lado: para cada deus que os dois jogaram, uma barra por conta com o tempo médio de cada passagem de era
 * nas partidas com aquele deus (a abertura muda muito de deus para deus). Sem deus em comum, compara a média de todas
 * as partidas. Cada partida, uma por linha, abre num botão.
 */
export function EraTimeline({ a, b, civName }: { a: ProfileFingerprint; b: ProfileFingerprint; civName: (id: number) => string }) {
  const [perMatch, setPerMatch] = useState(false)
  const [all, setAll] = useState(false)
  const rows = [a, b].flatMap((p, side) => p.replays.map((r) => ({ r, side: side as 0 | 1, name: p.name })))
  if (!rows.some((x) => AGES.some((g) => g.get(x.r.features) != null))) return null
  const godsOf = (p: ProfileFingerprint) => new Set(p.replays.map((r) => civName(r.civId)))
  const ga = godsOf(a)
  const common = [...godsOf(b)].filter((g) => ga.has(g))
  const byGod = (p: ProfileFingerprint, god: string) => p.replays.filter((r) => civName(r.civId) === god)
  const groups = (common.length ? common : [null])
    .map((god) => {
      const ra = god ? byGod(a, god) : a.replays
      const rb = god ? byGod(b, god) : b.replays
      return { god, a: eraAverages(ra), b: eraAverages(rb) }
    })
    .sort((x, y) => y.a.n + y.b.n - (x.a.n + x.b.n))
  const maxSec =
    Math.max(
      15 * 60,
      ...(perMatch
        ? rows.flatMap((x) => [x.r.minutes * 60, ...AGES.map((g) => g.get(x.r.features) ?? 0)])
        : groups.flatMap((g) => [g.a.minutes * 60, g.b.minutes * 60, ...g.a.ages.map((x) => x.sec ?? 0), ...g.b.ages.map((x) => x.sec ?? 0)])),
    ) * 1.04
  const ticks = Array.from({ length: Math.floor(maxSec / 300) + 1 }, (_, i) => i * 5)
  const first = groups[0]!
  const cl = [first.a.ages[0]!.sec, first.b.ages[0]!.sec]
  const close = cl[0] != null && cl[1] != null ? Math.abs(cl[0] - cl[1]) <= 25 : null
  const LIMIT = 6
  const shown = all ? rows : [...rows.filter((x) => x.side === 0).slice(0, LIMIT), ...rows.filter((x) => x.side === 1).slice(0, LIMIT)]
  const axis = (
    <div className="era-row era-axis-row" aria-hidden="true">
      <span />
      <span className="era-axis">
        {ticks.map((t, i) => (
          <span key={t} style={{ left: `${((t * 60) / maxSec) * 100}%` }}>
            {i === ticks.length - 1 ? `${t} min` : t}
          </span>
        ))}
      </span>
      <span />
    </div>
  )
  return (
    <div className="pair-viz" id="eras">
      <BlockTitle
        ok={close}
        title={
          cl[0] != null && cl[1] != null
            ? `Era Clássica em ${mmss(cl[0])} × ${mmss(cl[1])} em média${first.god ? ` com ${first.god}` : ', com deuses diferentes'}`
            : 'Passagens de era'
        }
        sub="Tempo médio de cada passagem de era · Clássica entra na nota, Heroica pela metade, Mítica só informa (Abertura)"
      />
      <div className="era-head">
        <div className="era-legend">
          {[{ key: 'archaic', label: 'Arcaica' }, ...AGES].map((g) => (
            <span key={g.key}>
              <img src={ageIcon(g.key)} alt="" width={18} height={18} /> {g.label}
            </span>
          ))}
        </div>
        <div className="view-toggle" role="group" aria-label="Como mostrar as eras">
          <button type="button" className={!perMatch ? 'on' : ''} aria-pressed={!perMatch} onClick={() => setPerMatch(false)}>
            Média por deus
          </button>
          <button type="button" className={perMatch ? 'on' : ''} aria-pressed={perMatch} onClick={() => setPerMatch(true)}>
            Cada partida
          </button>
        </div>
      </div>
      {!perMatch && (
        <>
          {!common.length && <p className="radar-few">Nenhum deus em comum: a comparação usa a média de todas as partidas, e a abertura muda bastante de deus para deus.</p>}
          <div className="era-groups">
            {groups.map((g) => (
              <div key={g.god ?? 'todos'} className="era-group">
                <div className="era-group-head">
                  <strong>{g.god ?? 'Todos os deuses'}</strong>
                  <span className="era-times num muted">
                    {AGES.map((x) => (
                      <span key={x.key}>{x.label}</span>
                    ))}
                  </span>
                </div>
                <div className="era-rows">
                  <EraBar avg={g.a} side={0} name={a.name} maxSec={maxSec} />
                  <EraBar avg={g.b} side={1} name={b.name} maxSec={maxSec} />
                </div>
              </div>
            ))}
            {axis}
          </div>
        </>
      )}
      {perMatch && (
        <>
          <div className="era-rows">
            {shown.map(({ r, side, name }, i) => (
              <div key={i} className="era-row">
                <span className="era-who" title={`${name} · ${prettyMap(r.map)} · ${Math.round(r.minutes)} min`}>
                  <Who side={side}>{name}</Who> <span className="muted">· {civName(r.civId)}</span>
                </span>
                <span className="era-track">
                  <img className="era-ico" src={ageIcon('archaic')} alt="Arcaica" style={{ left: '0%' }} />
                  {AGES.map((g) => {
                    const sec = g.get(r.features)
                    if (sec == null) return null
                    return <img key={g.key} className="era-ico" src={ageIcon(g.key)} alt={g.label} title={`${g.label} em ${mmss(sec)}`} style={{ left: `${(sec / maxSec) * 100}%` }} />
                  })}
                  <i className="era-line" style={{ width: `${(Math.min(r.minutes * 60, maxSec) / maxSec) * 100}%`, background: side === 0 ? COLOR_A : COLOR_B }} />
                </span>
                <span className="era-times num">
                  {AGES.map((g) => {
                    const sec = g.get(r.features)
                    return (
                      <span key={g.key} title={g.label}>
                        <img className="era-mini" src={ageIcon(g.key)} alt="" />
                        {sec == null ? '—' : mmss(sec)}
                      </span>
                    )
                  })}
                </span>
              </div>
            ))}
            {axis}
          </div>
          {rows.length > shown.length && (
            <button type="button" className="linklike" onClick={() => setAll(true)}>
              Ver as {rows.length} partidas
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function OpeningRoutine({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const fa = a.features
  const fb = b.features
  const rows: { label: string; a: number | null; b: number | null; fmt: (x: number) => string; scored: string }[] = [
    { label: 'Primeiro Ctrl+N', a: fa.cgFirstSec, b: fb.cgFirstSec, fmt: (x) => `${num(x, 1)} s`, scored: 'meio peso' },
    { label: 'Primeira construção', a: fa.firstBuildSec ?? null, b: fb.firstBuildSec ?? null, fmt: (x) => `${num(x, 1)} s`, scored: 'não' },
    { label: 'Ações no 1º minuto', a: fa.firstMinuteActions, b: fb.firstMinuteActions, fmt: (x) => num(x), scored: 'sim' },
    { label: 'Primeira pesquisa', a: fa.firstResearchSec, b: fb.firstResearchSec, fmt: mmss, scored: 'sim' },
  ]
  if (rows.every((r) => r.a == null && r.b == null)) return null
  const ka = fa.cgOpeningKeys
  const kb = fb.cgOpeningKeys
  const o = ka && kb ? overlap(ka, kb) : null
  const kmax = Math.max(0.01, ...(ka ?? []), ...(kb ?? []))
  return (
    <div className="pair-viz" id="abertura">
      <BlockTitle
        ok={o == null ? null : o >= 0.6}
        title={o == null ? 'Rotina dos primeiros minutos' : `Rotina de teclas nos 5 primeiros minutos: ${pct(o)} igual`}
        sub="Primeiros tempos e teclas de grupo no começo da partida"
      />
      <div className="table-scroll">
        <table className="players compact opening-table">
          <thead>
            <tr>
              <th />
              <th>
                <Who side={0}>{a.name}</Who>
              </th>
              <th>
                <Who side={1}>{b.name}</Who>
              </th>
              <th>Entra na nota</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                <td className="num">{r.a == null ? '—' : r.fmt(r.a)}</td>
                <td className="num">{r.b == null ? '—' : r.fmt(r.b)}</td>
                <td className="muted">{r.scored}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(ka || kb) && (
        <div className="opening-keys">
          {[
            { k: ka, c: COLOR_A, n: a.name, s: 0 as const },
            { k: kb, c: COLOR_B, n: b.name, s: 1 as const },
          ].map((x) => (
            <div key={x.n}>
              <div className="ok-bars" role="img" aria-label={`Teclas de ${x.n} nos 5 primeiros minutos`}>
                {CONTROL_GROUP_KEYS.map((key, i) => (
                  <span key={key} title={`Tecla ${key}: ${pct(x.k?.[i] ?? 0)}`}>
                    <i style={{ height: `${Math.max(3, ((x.k?.[i] ?? 0) / kmax) * 100)}%`, background: x.c }} />
                    <small>{key}</small>
                  </span>
                ))}
              </div>
              <p className="small">
                <Who side={x.s}>{x.n}</Who>
                {!x.k && <span className="muted"> · sem Ctrl+N no começo</span>}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Sequências, hábitos raros e micro
// ---------------------------------------------------------------------------------------------------------------

const shortCmd = (s: string) => s.replaceAll('mover/atacar/coletar', 'mover').replaceAll('pré-fila de tecnologia', 'pré-fila')

export function Bigrams({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const ba = a.features.bigrams
  const bb = b.features.bigrams
  if (!ba || !bb) return null
  const top = (xs: number[]) =>
    xs
      .map((v, i) => [i, v] as const)
      .sort((x, y) => y[1] - x[1])
      .slice(0, 5)
      .map(([i]) => i)
  const ta = top(ba)
  const tb = top(bb)
  const ids = [...new Set([...ta, ...tb])].sort((x, y) => (bb[y]! + ba[y]!) - (bb[x]! + ba[x]!)).slice(0, 7)
  const shared = ta.filter((i) => tb.includes(i)).length
  const max = Math.max(0.01, ...ids.flatMap((i) => [ba[i]!, bb[i]!]))
  return (
    <div className="pair-viz" id="sequencias">
      <BlockTitle
        ok={shared >= 4}
        title={`${shared} das 5 sequências de comandos mais comuns são as mesmas`}
        sub="Pares de comandos dados em seguida · entra na nota (Mix de comandos)"
      />
      <div className="bigram-rows">
        {ids.map((i) => (
          <div key={i} className="bigram-row">
            <span>{shortCmd(BIGRAM_LABELS[i]!)}</span>
            <div>
              <i style={{ width: `${(ba[i]! / max) * 100}%`, background: COLOR_A }} />
              <i style={{ width: `${(bb[i]! / max) * 100}%`, background: COLOR_B }} />
            </div>
            <span className="num">
              <Who side={0}>{pct(ba[i]!)}</Who> · <Who side={1}>{pct(bb[i]!)}</Who>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

interface RareSpec {
  label: string
  get: (f: Features) => number | null | undefined
  fmt: (x: number) => string
  scored: boolean
}

const perMin = (x: number) => `${num(x, 2)}/min`
const frac = (x: number) => pct(x)
const RARE: RareSpec[] = [
  { label: 'Ações por minuto', get: (f) => f.eapm, fmt: (x) => num(x), scored: true },
  { label: 'Ordens pelos grupos', get: (f) => f.cgCommandFrac, fmt: frac, scored: true },
  { label: 'Ctrl+N por minuto', get: (f) => f.cgAssignPerMin, fmt: perMin, scored: true },
  { label: 'Ordens com Shift', get: (f) => f.shiftTask, fmt: frac, scored: true },
  { label: 'Construções com Shift', get: (f) => f.shiftBuild, fmt: frac, scored: true },
  { label: 'Treina em rajada', get: (f) => f.trainBurst, fmt: frac, scored: true },
  { label: 'Cliques repetidos', get: (f) => f.repeatFrac, fmt: frac, scored: true },
  { label: 'Fila automática', get: (f) => f.autoqueuePerMin, fmt: perMin, scored: true },
  { label: 'Pré-fila de tecnologia', get: (f) => f.prequeuePerMin, fmt: perMin, scored: true },
  { label: 'Pontos de encontro por construção', get: (f) => f.rallyPerBuild, fmt: (x) => num(x, 1), scored: true },
  { label: 'Ações no 1º minuto', get: (f) => f.firstMinuteActions, fmt: (x) => num(x), scored: true },
  { label: 'Deleta unidades', get: (f) => f.deletePerMin, fmt: perMin, scored: false },
  { label: 'Tira itens da fila', get: (f) => f.cancelQueuePerMin, fmt: perMin, scored: false },
  { label: 'Troca de formação', get: (f) => f.formationPerMin, fmt: perMin, scored: false },
  { label: 'Troca de postura', get: (f) => f.stancePerMin, fmt: perMin, scored: false },
  { label: 'Clique no chão', get: (f) => f.groundFrac, fmt: frac, scored: false },
]

/** Percentil de v entre os valores (0 a 100): parte dos outros que fica abaixo. */
export function rankOf(values: number[], v: number) {
  return Math.round((100 * values.filter((x) => x < v).length) / Math.max(1, values.length - 1))
}

export function RareHabits({ a, b, profiles }: { a: ProfileFingerprint; b: ProfileFingerprint; profiles: ProfileFingerprint[] }) {
  const base = [...new Map([...profiles, a, b].map((p) => [p.key, p])).values()]
  if (base.length < 8) return null
  const rows = RARE.flatMap((s) => {
    const va = s.get(a.features)
    const vb = s.get(b.features)
    if (va == null || vb == null) return []
    const values = base.map((p) => s.get(p.features)).filter((x): x is number => x != null)
    if (values.length < 8) return []
    const med = median(values)!
    const ra = rankOf(values, va)
    const rb = rankOf(values, vb)
    if (ra < 85 || rb < 85 || va <= med || vb <= med) return []
    // Quantos jogadores da base fazem tanto quanto o menor dos dois.
    const asMuch = values.filter((x) => x >= Math.min(va, vb)).length
    return [{ ...s, va, vb, ra, rb, med, asMuch, n: values.length }]
  })
  return (
    <div className="pair-viz" id="raros">
      <BlockTitle
        ok={rows.length ? true : null}
        title={rows.length ? `${plural(rows.length, 'hábito raro', 'hábitos raros')} que os dois têm` : 'Nenhum hábito raro em comum'}
        sub={`Onde os dois ficam acima do percentil 85 entre ${base.length} jogadores carregados · dois jogadores incomuns do mesmo jeito dizem mais que dois jogadores médios`}
      />
      {rows.length > 0 && (
        <div className="pct-rows">
          {rows.map((r) => (
            <div key={r.label} className="pct-row">
              <span>
                {r.label}
                {!r.scored && <small className="muted"> · fora da nota</small>}
              </span>
              <span className="pct-track">
                <u style={{ left: '50%' }} />
                <i style={{ left: `${r.ra}%`, background: COLOR_A }} title={`${a.name}: percentil ${r.ra}`} />
                <i style={{ left: `${r.rb}%`, background: COLOR_B }} title={`${b.name}: percentil ${r.rb}`} />
              </span>
              <span className="num small">
                <Who side={0}>{r.fmt(r.va)}</Who> · <Who side={1}>{r.fmt(r.vb)}</Who>
                <br />
                <span className="muted">
                  {r.asMuch} de {r.n} fazem tanto · mediana {r.fmt(r.med)}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function MicroDetails({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const rows: { label: string; get: (f: Features) => number | null | undefined; fmt: (x: number) => string; scored: boolean }[] = [
    { label: 'Troca de formação', get: (f) => f.formationPerMin, fmt: perMin, scored: false },
    { label: 'Troca de postura', get: (f) => f.stancePerMin, fmt: perMin, scored: false },
    { label: 'Deleta unidades', get: (f) => f.deletePerMin, fmt: perMin, scored: false },
    { label: 'Ordem de parar', get: (f) => f.stopPerMin, fmt: perMin, scored: false },
    { label: 'Tira itens da fila', get: (f) => f.cancelQueuePerMin, fmt: perMin, scored: false },
    { label: 'Fila automática', get: (f) => f.autoqueuePerMin, fmt: perMin, scored: true },
    { label: 'Pré-fila de tecnologia', get: (f) => f.prequeuePerMin, fmt: perMin, scored: true },
    { label: 'Construções com Shift', get: (f) => f.shiftBuild, fmt: frac, scored: true },
    { label: 'Unidades por clique de fila', get: (f) => f.trainPerBatch, fmt: (x) => num(x, 2), scored: true },
    { label: 'Pontos de encontro por construção', get: (f) => f.rallyPerBuild, fmt: (x) => num(x, 2), scored: true },
    { label: 'Refaz o grupo na mesma tecla', get: (f) => f.cgRedoFrac, fmt: frac, scored: true },
  ]
  const shown = rows.filter((r) => r.get(a.features) != null || r.get(b.features) != null)
  if (!shown.length) return null
  return (
    <Fold id="micro" title="Detalhes de micro" summary={`${shown.length} medidas · ${shown.filter((r) => !r.scored).length} fora da nota, para investigar`}>
      <div className="table-scroll">
        <table className="players compact">
          <thead>
            <tr>
              <th>Hábito</th>
              <th>
                <Who side={0}>{a.name}</Who>
              </th>
              <th>
                <Who side={1}>{b.name}</Who>
              </th>
              <th>Entra na nota</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const va = r.get(a.features)
              const vb = r.get(b.features)
              return (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td className="num">{va == null ? '—' : r.fmt(va)}</td>
                  <td className="num">{vb == null ? '—' : r.fmt(vb)}</td>
                  <td className="muted">{r.scored ? 'sim' : 'não'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Fold>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Teclas por papel (exército × construção)
// ---------------------------------------------------------------------------------------------------------------

/** cgRoleKeys separado em grupos de várias unidades e de uma entidade só, como mapas de calor. */
export function roleSplit(f: Features) {
  const r = f.cgRoleKeys
  if (!r) return null
  return { army: r.slice(10, 20), single: r.slice(0, 10) }
}
