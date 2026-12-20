/**
 * Peças do relatório de smurfs (comparação de duas contas): veredito em frase, confiança, a favor e contra, de onde
 * veio a nota, hábitos lado a lado, ações por minuto em cada partida, partidas usadas, índice de seções e o rodapé
 * de método. Só mostram o que o algoritmo já calculou (veja smurfInsights.ts).
 */
import { useState, type CSSProperties, type ReactNode } from 'react'
import type { GroupResult, ProfileFingerprint, ReplayFingerprint } from '@aom-parse/parser'
import {
  INCONCLUSIVE,
  LEVEL_PLAIN,
  MODERATE,
  STRONG,
  UNRELATED_MEAN,
  fmtHabit,
  habitRows,
  type HabitRow,
  pct,
  plural,
  scoreClass,
  type Confidence,
  type Contribution,
  type Evidence,
  type IgnoreReason,
  type Verdict,
} from './smurfInsights'
import { onlyGods, godEapmData } from './SmurfVisuals'
import { Radar } from './ui/charts'
import { prettyMap } from './share/replayReport'
import { useToast } from './ui/Toast'

export const COLOR_A = '#e0b04a'
export const COLOR_B = '#2a9aa5'

/** Imprime (ou salva em PDF) com todas as seções abertas e devolve cada uma ao estado de antes. */
export function printReport() {
  const closed = [...document.querySelectorAll('main details:not([open])')]
  closed.forEach((d) => d.setAttribute('open', ''))
  const restore = () => {
    closed.forEach((d) => d.removeAttribute('open'))
    window.removeEventListener('afterprint', restore)
  }
  window.addEventListener('afterprint', restore)
  window.print()
}

/** Termo com explicação curta ao passar o mouse ou tocar. */
export function Term({ children, help }: { children: ReactNode; help: string }) {
  return (
    <span className="term" title={help} tabIndex={0} aria-label={`${typeof children === 'string' ? children : ''}: ${help}`}>
      {children}
      <span className="term-q" aria-hidden="true">
        ?
      </span>
    </span>
  )
}

/** Selo do nível de medida em linguagem comum. */
export function LevelTag({ level }: { level: keyof typeof LEVEL_PLAIN }) {
  const l = LEVEL_PLAIN[level]
  return (
    <span className={`level-tag level-${level}`} title={l.help}>
      {l.label}
    </span>
  )
}

// ---------------------------------------------------------------------------------------------------------------

/** Veredito em frase direta, com o anel da nota e a régua com as faixas e as referências. */
export function PairVerdict({ score, verdict, selfRef, compact = false }: { score: number; verdict: Verdict; selfRef: number | null; compact?: boolean }) {
  const v = Math.max(0, Math.min(1, score))
  return (
    <div className={`verdict-block ${verdict.cls}`} id="veredito">
      <div className="verdict-head">
        <div className="score-ring" style={{ '--p': `${v * 100}%` } as CSSProperties} role="img" aria-label={`Semelhança de ${pct(v)}`}>
          <div>
            <strong>{pct(v)}</strong>
            <span>semelhança</span>
          </div>
        </div>
        <div>
          <p className="verdict-title">{verdict.title}</p>
          {verdict.reason && <p className="verdict-reason">{verdict.reason}</p>}
        </div>
      </div>
      {!compact && (
        <div className="score-ruler" aria-hidden="true">
          <div className="ruler-track">
            <span className="seg weak" style={{ width: `${INCONCLUSIVE * 100}%` }} />
            <span className="seg inconclusive" style={{ width: `${(MODERATE - INCONCLUSIVE) * 100}%` }} />
            <span className="seg moderate" style={{ width: `${(STRONG - MODERATE) * 100}%` }} />
            <span className="seg strong" style={{ width: `${(1 - STRONG) * 100}%` }} />
            <i className="mark score" style={{ left: `${v * 100}%` }} />
            <i className="mark ref" style={{ left: `${UNRELATED_MEAN * 100}%` }} />
            {selfRef !== null && <i className="mark self" style={{ left: `${selfRef * 100}%` }} />}
          </div>
          <div className="ruler-labels">
            <span style={{ left: `${INCONCLUSIVE * 50}%` }}>Sem indícios</span>
            <span style={{ left: `${((INCONCLUSIVE + MODERATE) / 2) * 100}%` }}>Inconclusivo</span>
            <span style={{ left: `${((MODERATE + STRONG) / 2) * 100}%` }}>Moderados</span>
            <span style={{ left: `${((STRONG + 1) / 2) * 100}%` }}>Fortes</span>
          </div>
          <div className="ruler-legend">
            <span>
              <i className="mark-dot score" /> este par: {pct(v)}
            </span>
            <span>
              <i className="mark-dot ref" /> pessoas diferentes, em média: {pct(UNRELATED_MEAN)}
            </span>
            {selfRef !== null && (
              <span>
                <i className="mark-dot self" /> a própria conta consigo: {pct(selfRef)}
              </span>
            )}
          </div>
        </div>
      )}
      <p className="muted small verdict-caveat">É um indício, não uma prova. Veja abaixo o que apontou para isso e o que não bateu.</p>
    </div>
  )
}

const CONF_CLASS = { baixa: 'low', média: 'mid', alta: 'high' } as const

export function ConfidencePill({ level }: { level: Confidence['level'] }) {
  return <span className={`conf-pill ${CONF_CLASS[level]}`}>Confiança {level}</span>
}

/** Quanto dá para confiar na nota: o que ajudou, o que faltou e como melhorar. */
export function ConfidenceCard({ confidence }: { confidence: Confidence }) {
  const n = confidence.level === 'alta' ? 3 : confidence.level === 'média' ? 2 : 1
  return (
    <div className="pair-viz confidence" id="confianca">
      <div className="row-between">
        <h3>Quanto dá para confiar nesta nota</h3>
        <ConfidencePill level={confidence.level} />
      </div>
      <div className={`conf-meter ${CONF_CLASS[confidence.level]}`} aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <i key={i} className={i <= n ? 'on' : undefined} />
        ))}
      </div>
      <ul className="checks">
        {confidence.checks.map((c) => (
          <li key={c.text} className={c.ok ? 'ok' : 'no'}>
            <span className="check-mark" aria-label={c.ok ? 'ok' : 'falta'}>
              {c.ok ? '✓' : '✗'}
            </span>
            <span>
              <strong>{c.text}</strong>
              {c.detail && <span className="muted"> ({c.detail})</span>}
            </span>
          </li>
        ))}
      </ul>
      {confidence.tip && (
        <p className="conf-tip">
          <strong>Para subir a confiança:</strong> <span className="muted">{confidence.tip}</span>
        </p>
      )}
    </div>
  )
}

/** O que pesa a favor, contra e o que não deu para medir. */
export function EvidenceColumns({ evidence }: { evidence: Evidence }) {
  const con = [...evidence.conStrong, ...evidence.con]
  return (
    <div className="evidence" id="a-favor-e-contra">
      <div className="ev-col pro">
        <h4>A favor (mesma pessoa)</h4>
        {evidence.pro.length ? (
          <ul>
            {evidence.pro.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Nenhum hábito bateu de forma marcante.</p>
        )}
      </div>
      <div className="ev-col con">
        <h4>Contra</h4>
        {con.length ? (
          <ul>
            {con.map((x) => (
              <li key={x} className={evidence.conStrong.includes(x) ? 'error' : undefined}>
                {x}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Nenhum hábito ficou muito diferente.</p>
        )}
      </div>
      <div className="ev-col unknown">
        <h4>Não deu para medir</h4>
        {evidence.unknown.length ? (
          <ul>
            {evidence.unknown.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Tudo foi comparado.</p>
        )}
      </div>
    </div>
  )
}

const dots = (w: number) => '●'.repeat(Math.max(1, Math.round(w)))
const num1 = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** De onde veio a nota: barra empilhada com a contribuição de cada hábito e a tabela peso × semelhança. */
export function ContributionChart({
  rows,
  groups,
  score,
  nameA,
  nameB,
  emptyNote,
}: {
  rows: Contribution[]
  groups: GroupResult[]
  score: number
  nameA: string
  nameB: string
  /** Frase para grupos sem semelhança (ex.: deuses sem nada em comum). */
  emptyNote?: (id: string) => string | null
}) {
  const byId = new Map(groups.map((g) => [g.id, g]))
  const sorted = [...rows].sort((x, y) => y.points - x.points)
  const shades = ['#f0883e', '#f39a5a', '#f5ab74', '#f7bb8e', '#f9cba8', '#fbdbc2', '#fde6d6', '#fff0e6', '#fff6f0']
  return (
    <div className="pair-viz" id="nota">
      <h3>De onde veio a nota de {pct(score)}</h3>
      <p className="muted">Cada bloco é quanto o hábito somou: semelhança × peso. Um hábito de peso 3 conta três vezes mais que um de peso 1. Toque numa linha para ver as métricas.</p>
      <div className="contrib-bar" role="img" aria-label={sorted.map((r) => `${r.label}: ${num1(r.points)}`).join(', ')}>
        {sorted
          .filter((r) => r.points > 0)
          .map((r, i) => (
            <span key={r.id} style={{ width: `${r.points}%`, background: shades[i] ?? shades.at(-1) }} title={`${r.label}: +${num1(r.points)}`}>
              {r.points >= 9 ? r.label.split(' ')[0] : ''}
            </span>
          ))}
      </div>
      <div className="contrib-table">
        <div className="contrib-head">
          <span>Hábito</span>
          <span>Peso</span>
          <span>Bateu</span>
          <span>Somou</span>
        </div>
        {sorted.map((r) => {
          const g = byId.get(r.id)
          const note = r.similarity === null || r.similarity === 0 ? (emptyNote?.(r.id) ?? null) : null
          return (
            <details key={r.id} className={`contrib-row${r.mode !== 'medido' || note ? ' empty' : ''}`}>
              <summary>
                <span>
                  {r.label} {g && <LevelTag level={g.level} />}
                </span>
                <span className="weight" title={`peso ${r.weight}`}>
                  {dots(r.weight)}
                </span>
                <span>
                  {note ? (
                    <span className="nodata">{note}</span>
                  ) : r.mode === 'de fora' ? (
                    <span className="nodata">não comparado</span>
                  ) : r.mode === 'sem dado' ? (
                    <span className="nodata">sem dado (conta como {pct(0.43)})</span>
                  ) : (
                    <>
                      <span className="mini-bar">
                        <i className={scoreClass(r.similarity ?? 0)} style={{ width: pct(r.similarity) }} />
                      </span>
                      {pct(r.similarity)}
                    </>
                  )}
                </span>
                <span className="pts">{r.mode === 'de fora' ? '—' : `+${num1(r.points)}`}</span>
              </summary>
              {g && (
                <div className="contrib-detail">
                  <p className="muted small">
                    {g.description} Peso {g.weight}.
                  </p>
                  <table className="players compact">
                    <thead>
                      <tr>
                        <th>Métrica</th>
                        <th>{nameA}</th>
                        <th>{nameB}</th>
                        <th>Igual</th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.components.map((x) => (
                        <tr key={x.label} className={x.weight === 0 ? 'muted' : undefined}>
                          <td>
                            {x.label}
                            {x.weight === 0 && ' (só informativo, não entra na nota)'}
                          </td>
                          <td>{x.a}</td>
                          <td>{x.b}</td>
                          <td>{pct(x.similarity)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </details>
          )
        })}
        <div className="contrib-total">
          <span>Total</span>
          <span />
          <span />
          <span className="pts">{Math.round(score * 100)}</span>
        </div>
      </div>
    </div>
  )
}

/** Hábitos lado a lado com os valores reais (barras espelhadas), com filtro por deus. */
type HabitView = 'pontos' | 'radar'
// Chave nova (v2): o radar virou o padrão para todo mundo; depois disso a escolha de cada um é lembrada.
const HABIT_VIEW_KEY = 'smurf-habit-view-v2'
function readHabitView(): HabitView {
  try {
    return localStorage.getItem(HABIT_VIEW_KEY) === 'pontos' ? 'pontos' : 'radar'
  } catch {
    return 'radar'
  }
}

/** Os mesmos hábitos em radar: cada eixo de 0 ao maior valor entre os jogadores carregados. */
function HabitRadar({ rows }: { rows: HabitRow[] }) {
  const norm = (v: number | null, max: number) => (v == null ? 0 : Math.min(1, v / max))
  const va = rows.map((r) => norm(r.a, r.max))
  const vb = rows.map((r) => norm(r.b, r.max))
  const diffs = rows
    .map((r, i) => ({ label: r.label, d: r.a == null || r.b == null ? null : Math.abs(va[i]! - vb[i]!) }))
    .filter((x): x is { label: string; d: number } => x.d != null)
    .sort((x, y) => x.d - y.d)
  return (
    <div className="radar-wrap">
      <Radar
        axes={rows.map((r) => r.label)}
        series={[
          { label: 'a', color: COLOR_A, values: va },
          { label: 'b', color: COLOR_B, values: vb },
        ]}
      />
      {diffs.length >= 3 && (
        <div className="radar-legend">
          <p className="muted">Mais parecidos em</p>
          <p>{diffs.slice(0, 3).map((x) => x.label).join(', ')}</p>
          <p className="muted" style={{ marginTop: '0.6rem' }}>
            Mais diferentes em
          </p>
          <p className="error">{diffs.slice(-2).reverse().map((x) => x.label).join(', ')}</p>
        </div>
      )}
    </div>
  )
}

export function HabitCompare({ a, b, profiles, civName }: { a: ProfileFingerprint; b: ProfileFingerprint; profiles: ProfileFingerprint[]; civName?: (id: number) => string }) {
  const [gods, setGods] = useState<Set<string>>(new Set())
  const [view, setView] = useState<HabitView>(readHabitView)
  const changeView = (v: HabitView) => {
    setView(v)
    try {
      localStorage.setItem(HABIT_VIEW_KEY, v)
    } catch {
      /* sem localStorage: vale só nesta página */
    }
  }
  const options = civName ? godEapmData(a, b, civName) : []
  const filtered = !!civName && gods.size > 0
  const fa = filtered ? onlyGods(a, gods, civName) : a
  const fb = filtered ? onlyGods(b, gods, civName) : b
  const toggle = (god: string) =>
    setGods((cur) => {
      const next = new Set(cur)
      if (next.has(god)) next.delete(god)
      else next.add(god)
      return next
    })
  const few = [fa, fb].filter((p): p is ProfileFingerprint => !!p && p.replays.length < 3)
  const rows = fa && fb ? habitRows(fa, fb, profiles) : []
  return (
    <div className="pair-viz" id="habitos">
      <div className="habit-head">
        <h3>Hábitos lado a lado</h3>
        <div className="view-toggle" role="group" aria-label="Visual dos hábitos">
          <button type="button" className={view === 'pontos' ? 'on' : ''} aria-pressed={view === 'pontos'} onClick={() => changeView('pontos')}>
            Pontos
          </button>
          <button type="button" className={view === 'radar' ? 'on' : ''} aria-pressed={view === 'radar'} onClick={() => changeView('radar')}>
            Radar
          </button>
        </div>
      </div>
      <p className="muted">
        {view === 'pontos'
          ? 'Valor de cada conta, somando as partidas. O traço entre os pontos é a diferença; em vermelho, as diferenças grandes para o que varia entre os jogadores carregados.'
          : 'Valor de cada conta, somando as partidas. Cada eixo vai de zero ao maior valor entre os jogadores carregados; quanto mais as formas se sobrepõem, mais parecidos os hábitos.'}
      </p>
      {options.length > 1 && (
        <div className="radar-gods">
          <button type="button" className={`god-filter${gods.size === 0 ? ' on' : ''}`} onClick={() => setGods(new Set())}>
            Todos os deuses
          </button>
          {options.map((o) => (
            <button
              key={o.god}
              type="button"
              className={`god-filter${gods.has(o.god) ? ' on' : ''}${o.both ? ' both' : ''}`}
              onClick={() => toggle(o.god)}
              title={`${a.name}: ${plural(o.na, 'replay')} · ${b.name}: ${plural(o.nb, 'replay')}${o.both ? ' · os dois jogaram' : ''}`}
            >
              {o.god} <span className="muted">({o.na}+{o.nb})</span>
            </button>
          ))}
        </div>
      )}
      {filtered && (!fa || !fb) && (
        <p className="error">
          {[!fa && a.name, !fb && b.name].filter(Boolean).join(' e ')} não jogou com {gods.size === 1 ? 'esse deus' : 'esses deuses'}. Escolha um deus que os dois jogaram (com borda dourada) para comparar.
        </p>
      )}
      {filtered && few.length > 0 && fa && fb && (
        <p className="radar-few">Poucos replays no filtro ({few.map((p) => `${p.name}: ${p.replays.length}`).join(', ')}): os valores podem mudar bastante com mais partidas.</p>
      )}
      {rows.length > 0 && (
        <>
          <div className="legend-row">
            <span>
              <i className="team-dot" style={{ background: COLOR_A }} />
              {a.name} <span className="muted">({plural(fa!.replays.length, 'replay')})</span>
            </span>
            <span>
              <i className="team-dot" style={{ background: COLOR_B }} />
              {b.name} <span className="muted">({plural(fb!.replays.length, 'replay')})</span>
            </span>
          </div>
          {view === 'radar' && <HabitRadar rows={rows} />}
          {view === 'pontos' && (
          <div className="dumbbells">
            {rows.map((r) => {
              const xa = r.a == null ? null : (r.a / r.max) * 100
              const xb = r.b == null ? null : (r.b / r.max) * 100
              const lo = xa != null && xb != null ? Math.min(xa, xb) : null
              return (
                <div key={r.label} className={`dumbbell${r.far ? ' far' : ''}`}>
                  <span className="db-label">
                    <Term help={r.help}>{r.label}</Term>
                  </span>
                  <span className="db-track">
                    {lo != null && <i className="db-gap" style={{ left: `${lo}%`, width: `${Math.abs(xa! - xb!)}%` }} />}
                    {xa != null && <i className="db-dot a" style={{ left: `${xa}%` }} title={`${a.name}: ${fmtHabit(r.a, r.unit)}${r.rankA != null ? ` (mais que ${r.rankA}% dos jogadores carregados)` : ''}`} />}
                    {xb != null && <i className="db-dot b" style={{ left: `${xb}%` }} title={`${b.name}: ${fmtHabit(r.b, r.unit)}${r.rankB != null ? ` (mais que ${r.rankB}% dos jogadores carregados)` : ''}`} />}
                  </span>
                  <span className="db-values">
                    <span style={{ color: COLOR_A }}>{fmtHabit(r.a, r.unit)}</span> · <span style={{ color: COLOR_B }}>{fmtHabit(r.b, r.unit)}</span>
                  </span>
                </div>
              )
            })}
          </div>
          )}
        </>
      )}
    </div>
  )
}

/** Ações por minuto em cada partida: um ponto por replay, a média marcada e as partidas ignoradas tracejadas. */
export function EapmStrip({ a, b, ignored }: { a: ProfileFingerprint; b: ProfileFingerprint; ignored: { entry: ReplayFingerprint; reason: IgnoreReason }[] }) {
  const keyOf = (p: ProfileFingerprint) => p.key
  const entryKey = (e: ReplayFingerprint) => (e.profileId != null ? String(e.profileId) : `nome:${e.name}`)
  const short = (p: ProfileFingerprint) => ignored.filter((x) => x.reason === 'curta' && entryKey(x.entry) === keyOf(p)).map((x) => x.entry)
  const lanes = [
    { p: a, color: COLOR_A, out: short(a) },
    { p: b, color: COLOR_B, out: short(b) },
  ]
  const values = lanes.flatMap((l) => [...l.p.replays.map((r) => r.features.eapm), ...l.out.map((r) => r.features.eapm)])
  const max = Math.max(60, Math.ceil((Math.max(...values) * 1.1) / 20) * 20)
  const ticks = [0, max / 3, (2 * max) / 3, max].map((t) => Math.round(t))
  const outCount = lanes.reduce((s, l) => s + l.out.length, 0)
  return (
    <div className="pair-viz" id="ritmo">
      <h3>Ações por minuto em cada partida</h3>
      <p className="muted">Um ponto por replay; o traço branco é a média. Mostra se o ritmo de cada conta é constante e se alguma partida foge do padrão.</p>
      <div className="strip">
        {lanes.map((l) => (
          <div key={l.p.key} className="strip-lane">
            <span className="strip-name">{l.p.name}</span>
            <span className="strip-track">
              {l.p.replays.map((r, i) => (
                <i key={i} className="strip-dot" style={{ left: `${(r.features.eapm / max) * 100}%`, background: l.color }} title={`${prettyMap(r.map)} · ${Math.round(r.minutes)} min · ${Math.round(r.features.eapm)} ações/min`} />
              ))}
              {l.out.map((r, i) => (
                <i key={`o${i}`} className="strip-dot out" style={{ left: `${(r.features.eapm / max) * 100}%` }} title={`Ignorada: ${prettyMap(r.map)}, menos de 3 min (${Math.round(r.features.eapm)} ações/min)`} />
              ))}
              <i className="strip-mean" style={{ left: `${(l.p.features.eapm / max) * 100}%` }} />
            </span>
            <span className="strip-avg" style={{ color: l.color }}>
              {Math.round(l.p.features.eapm)}
            </span>
          </div>
        ))}
        <div className="strip-axis">
          {ticks.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      </div>
      {outCount > 0 && <p className="radar-few">⚠ {plural(outCount, 'partida curta demais ficou', 'partidas curtas demais ficaram')} de fora da nota (tracejada{outCount === 1 ? '' : 's'}).</p>}
    </div>
  )
}

const dayFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })
const minutes = (m: number) => (m < 1.5 ? `${Math.max(1, Math.round(m * 60))} s` : `${Math.round(m)} min`)

/** Partidas que entraram na comparação, com as repetidas e curtas marcadas como ignoradas. */
export function ReplaysUsed({
  a,
  b,
  ignored,
  civName,
  start,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  ignored: { entry: ReplayFingerprint & { source?: string }; reason: IgnoreReason }[]
  civName: (id: number) => string
  start?: (r: ReplayFingerprint & { source?: string }) => number | null
}) {
  const entryKey = (e: ReplayFingerprint) => (e.profileId != null ? String(e.profileId) : `nome:${e.name}`)
  const rows = [
    ...[a, b].flatMap((p, side) => p.replays.map((r) => ({ r: r as ReplayFingerprint & { source?: string }, side, reason: null as IgnoreReason | null }))),
    ...ignored
      .filter((x) => entryKey(x.entry) === a.key || entryKey(x.entry) === b.key)
      .map((x) => ({ r: x.entry, side: entryKey(x.entry) === a.key ? 0 : 1, reason: x.reason as IgnoreReason | null })),
  ]
  return (
    <details className="pair-viz replays-used-box" id="partidas">
      <summary>
        <h3>Partidas usadas nesta comparação</h3>
        <span className="muted small">
          {plural(a.replays.length, 'partida')} de {a.name} · {plural(b.replays.length, 'partida')} de {b.name}
          {rows.length > a.replays.length + b.replays.length ? ` · ${rows.length - a.replays.length - b.replays.length} ignorada(s)` : ''}
        </span>
      </summary>
      <div className="table-scroll">
        <table className="players compact replays-used">
          <thead>
            <tr>
              <th>Conta</th>
              <th>Data</th>
              <th>Mapa</th>
              <th>Deus</th>
              <th>Duração</th>
              <th>Ações/min</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ r, side, reason }, i) => {
              const s = start?.(r) ?? null
              return (
                <tr key={i} className={reason ? 'ignored' : undefined}>
                  <td style={{ color: side === 0 ? COLOR_A : COLOR_B }}>{side === 0 ? a.name : b.name}</td>
                  <td>{s ? dayFmt.format(new Date(s * 1000)) : '—'}</td>
                  <td>{prettyMap(r.map)}</td>
                  <td>{civName(r.civId)}</td>
                  <td>{minutes(r.minutes)}</td>
                  <td>{Math.round(r.features.eapm)}</td>
                  <td className={reason ? 'warn-text' : 'muted'}>{reason === 'repetida' ? 'repetida, ignorada' : reason === 'curta' ? 'curta demais, ignorada' : '✓'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/** Índice das seções do par, fixo no topo ao rolar. */
export function SectionNav({ sections }: { sections: { id: string; label: string }[] }) {
  return (
    <nav className="section-nav" aria-label="Seções do relatório">
      {sections.map((s) => (
        <a
          key={s.id}
          href={`#${s.id}`}
          onClick={(e) => {
            // As rotas usam o hash: rola até a seção sem trocar de página.
            e.preventDefault()
            const el = document.getElementById(s.id)
            // Seção recolhida (como "Partidas usadas"): abre antes de rolar até ela.
            if (el instanceof HTMLDetailsElement) el.open = true
            el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
        >
          {s.label}
        </a>
      ))}
    </nav>
  )
}

/** Rodapé com o método, a calibração e os dados usados, mais PDF e resumo em texto. */
export function MethodFooter({ replays, base, date, summary }: { replays: [number, number]; base: number; date: string; summary: string }) {
  const toast = useToast()
  return (
    <div className="pair-viz method" id="metodo">
      <h3>Como esta nota foi calculada</h3>
      <dl className="method-grid">
        <dt>Algoritmo</dt>
        <dd>impressão digital de hábitos, 9 grupos com pesos (média ponderada)</dd>
        <dt>Calibração</dt>
        <dd>40 replays reais, 65 contas, de 1v1 a 4v4 (dez/2026)</dd>
        <dt>Falso alarme</dt>
        <dd>1 em 2.077 pares de pessoas diferentes passou de 70%; 95% ficaram abaixo de 60%</dd>
        <dt>Smurfs confirmados</dt>
        <dd>3 pares: 84%, 75% e 68%</dd>
        <dt>Dados desta análise</dt>
        <dd>
          {plural(replays[0] + replays[1], 'partida válida', 'partidas válidas')} ({replays[0]} + {replays[1]}), {plural(base, 'jogador')} na base
        </dd>
        <dt>Gerado em</dt>
        <dd>{date}</dd>
      </dl>
      <div className="row method-actions">
        <button type="button" className="button" onClick={printReport}>
          Baixar PDF
        </button>
        <button
          type="button"
          className="button secondary"
          onClick={() =>
            void navigator.clipboard.writeText(summary).then(
              () => toast('success', 'Resumo copiado'),
              () => toast('error', 'Não deu para copiar'),
            )
          }
        >
          Copiar resumo em texto
        </button>
      </div>
      <p className="muted small">
        O PDF sai com fundo branco e todas as seções abertas. O resumo em texto serve para colar numa denúncia ou no Discord. Detalhes do método em{' '}
        <a href="https://github.com/forkxx/aom-parse/blob/main/docs/smurf-detector.md">docs/smurf-detector.md</a>.
      </p>
    </div>
  )
}
