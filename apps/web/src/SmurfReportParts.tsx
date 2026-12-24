/**
 * Peças do relatório de smurfs (comparação de duas contas): veredito em frase, confiança, a favor e contra, de onde
 * veio a nota, hábitos lado a lado, ações por minuto em cada partida, partidas usadas, índice de seções e o rodapé
 * de método. Só mostram o que o algoritmo já calculou (veja smurfInsights.ts).
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { EARLY_MINUTES, EARLY_SHARE, type GroupResult, type ProfileFingerprint, type ReplayFingerprint } from '@aom-parse/parser'
import {
  GOOD_REPLAYS,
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
import { prettyMap } from './share/names'
import { useToast } from './ui/Toast'
import { settle, unsettled } from './deferred'
import { BlockTitle, Fold, HabitTipBody, Painted, Tip, Who } from './SmurfPairStats'
import './smurf.css'

export const COLOR_A = '#e0b04a'
export const COLOR_B = '#2a9aa5'

/**
 * Imprime (ou salva em PDF) com todas as seções abertas e devolve cada uma ao estado de antes.
 * Com `scope` (um seletor), o PDF sai só com aquele bloco: o par aberto (#par) ou a conta analisada sozinha.
 * `title` vira o nome sugerido do arquivo.
 */
export async function printReport(scope?: string, title?: string) {
  if (unsettled()) await settle()
  const root = document.documentElement
  const target = scope ? document.querySelector<HTMLElement>(scope) : null
  const closed = [...(target ?? document.querySelector('main') ?? document).querySelectorAll('details:not([open])')]
  closed.forEach((d) => d.setAttribute('open', ''))
  const path: Element[] = []
  if (target) {
    root.classList.add('print-scoped')
    target.classList.add('print-target')
    for (let el = target.parentElement; el && el !== root; el = el.parentElement) {
      el.classList.add('print-path')
      path.push(el)
    }
  }
  const oldTitle = document.title
  if (title) document.title = title
  const restore = () => {
    closed.forEach((d) => d.removeAttribute('open'))
    root.classList.remove('print-scoped')
    target?.classList.remove('print-target')
    path.forEach((el) => el.classList.remove('print-path'))
    document.title = oldTitle
    window.removeEventListener('afterprint', restore)
  }
  window.addEventListener('afterprint', restore)
  window.print()
}

/** Capa do PDF: só aparece na impressão, com a marca do site, o título do relatório e de onde ele veio. */
export function PrintHeader({ kind, title, lines, link }: { kind: string; title: ReactNode; lines: (string | null | undefined | false)[]; link?: string | null }) {
  const base = import.meta.env.BASE_URL
  return (
    <header className="print-header" aria-hidden="true">
      <div className="ph-brand">
        <img src={`${base}logo.svg`} alt="" width="34" height="34" />
        <span className="ph-name">AOM Parse</span>
        <span className="ph-kind">{kind}</span>
      </div>
      <h1 className="ph-title">{title}</h1>
      <p className="ph-meta">{lines.filter(Boolean).join(' · ')}</p>
      <p className="ph-link">{link ?? `${location.origin}${location.pathname}#/smurf-detector`}</p>
      <p className="ph-caveat">
        <strong>Uma semelhança é um indício, não uma prova.</strong> Use o resultado para investigar, nunca para acusar sozinho.
      </p>
    </header>
  )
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

/** Veredito em frase direta, com o anel da nota e a régua com as faixas, as referências e a faixa provável. */
export function PairVerdict({
  score,
  verdict,
  selfRef,
  compact = false,
  range = null,
  chance = null,
  unrelated = UNRELATED_MEAN,
}: {
  score: number
  verdict: Verdict
  selfRef: number | null
  compact?: boolean
  /** Faixa provável da nota (tirando uma partida de cada vez). */
  range?: { lo: number; hi: number } | null
  /** Chance de ser a mesma pessoa (Comparison.chance); null no que não tem a nota de constância. */
  chance?: number | null
  /** Média da nota entre pessoas diferentes no perfil em uso. */
  unrelated?: number
}) {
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
        <p className="verdict-title">{verdict.title}</p>
        {verdict.reason && <p className="verdict-reason">{verdict.reason}</p>}
        {chance !== null && (
          <p className="muted small pair-chance" title="Estimativa de 22/12/2026: todas as contas do banco comparadas entre si, conferidas pelo país de cada conta, que não entra na nota">
            {chance < 0.01 ? 'Menos de 1%' : `Cerca de ${pct(chance)}`} dos pares do banco com esta nota são da mesma pessoa (estimativa). Se você já tinha
            outro motivo para desconfiar deste par, a chance é maior.
          </p>
        )}
      </div>
      {!compact && (
        <div className="score-ruler" aria-hidden="true">
          <div className="ruler-track">
            <span className="seg weak" style={{ width: `${INCONCLUSIVE * 100}%` }} />
            <span className="seg inconclusive" style={{ width: `${(MODERATE - INCONCLUSIVE) * 100}%` }} />
            <span className="seg moderate" style={{ width: `${(STRONG - MODERATE) * 100}%` }} />
            <span className="seg strong" style={{ width: `${(1 - STRONG) * 100}%` }} />
            {range && range.hi - range.lo >= 0.005 && <i className="range-band" style={{ left: `${range.lo * 100}%`, width: `${(range.hi - range.lo) * 100}%` }} />}
            <i className="mark score" style={{ left: `${v * 100}%` }} />
            <i className="mark ref" style={{ left: `${unrelated * 100}%` }} />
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
            {range && (
              <span>
                <i className="mark-dot band" /> faixa provável: {pct(range.lo)} a {pct(range.hi)}
              </span>
            )}
            <span>
              <i className="mark-dot ref" /> pessoas diferentes, em média: {pct(unrelated)}
            </span>
            {selfRef !== null && (
              <span>
                <i className="mark-dot self" /> a própria conta consigo: {pct(selfRef)}
              </span>
            )}
          </div>
        </div>
      )}
      <p className="muted small verdict-caveat">
        É um indício, não uma prova.
        {range ? ` Tirando uma partida de cada vez, a nota fica entre ${pct(range.lo)} e ${pct(range.hi)}${range.hi - range.lo > 0.1 ? ': faixa larga, mais replays deixam a nota mais firme' : ''}.` : ''} Veja abaixo o que apontou
        para isso e o que não bateu.
      </p>
    </div>
  )
}

const CONF_CLASS = { baixa: 'low', média: 'mid', alta: 'high' } as const

export function ConfidencePill({ level }: { level: Confidence['level'] }) {
  return <span className={`conf-pill ${CONF_CLASS[level]}`}>Confiança {level}</span>
}

/** Dados para desenhar a confiança em barras (cada item cheio quando chega ao ideal). */
export interface ConfidenceBars {
  a: { name: string; replays: number }
  b: { name: string; replays: number }
  commonGods: number
  base: number | null
  selection: boolean
}

function SegBar({ n, of, cls }: { n: number; of: number; cls: string }) {
  return (
    <span className="seg-bar" aria-hidden="true">
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < n ? cls : undefined} />
      ))}
    </span>
  )
}

/** Quanto dá para confiar na nota: o que ajudou, o que faltou e como melhorar. */
export function ConfidenceCard({ confidence, bars }: { confidence: Confidence; bars?: ConfidenceBars }) {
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
      {bars ? (
        <div className="conf-bars">
          {[
            { p: bars.a, cls: 'a' },
            { p: bars.b, cls: 'b' },
          ].map(({ p, cls }) => (
            <div key={cls} className="conf-bar" title={confidence.checks.find((c) => c.text.startsWith(p.name))?.detail}>
              <span className={`who-${cls}`}>{p.name}</span>
              <SegBar n={Math.min(p.replays, GOOD_REPLAYS)} of={GOOD_REPLAYS} cls={cls} />
              <span className={p.replays >= GOOD_REPLAYS ? 'ok-text' : p.replays < 3 ? 'error' : 'warn-text'}>
                {p.replays >= GOOD_REPLAYS ? `${p.replays} ✓` : `${p.replays} de ${GOOD_REPLAYS}`}
              </span>
            </div>
          ))}
          <div className="conf-bar">
            <span>Deuses em comum</span>
            <SegBar n={Math.min(bars.commonGods, 3)} of={3} cls="g" />
            <span className={bars.commonGods ? 'ok-text' : 'error'}>{bars.commonGods ? `${bars.commonGods} ✓` : 'nenhum'}</span>
          </div>
          {bars.base != null && (
            <div className="conf-bar">
              <span>Base de comparação</span>
              <SegBar n={Math.min(bars.base, 6)} of={6} cls="g" />
              <span className={bars.base >= 6 ? 'ok-text' : 'warn-text'}>{bars.base >= 6 ? `${bars.base} ✓` : `${bars.base} de 6`}</span>
            </div>
          )}
          <div className="conf-bar">
            <span>Seleção comparada</span>
            <SegBar n={bars.selection ? 1 : 0} of={1} cls="g" />
            <span className={bars.selection ? 'ok-text' : 'muted'}>{bars.selection ? 'sim ✓' : 'não (só quem gravou)'}</span>
          </div>
        </div>
      ) : (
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
      )}
      {confidence.tip && (
        <p className="conf-tip">
          <strong>Para subir a confiança:</strong> <span>{confidence.tip}</span>
        </p>
      )}
    </div>
  )
}

/** O que pesa a favor, contra e o que não deu para medir. */
export function EvidenceColumns({ evidence, nameA = '', nameB = '' }: { evidence: Evidence; nameA?: string; nameB?: string }) {
  const paint = (x: string) => <Painted text={x} a={nameA} b={nameB} />
  const con = [...evidence.conStrong, ...evidence.con]
  return (
    <div className="evidence" id="a-favor-e-contra">
      <div className="ev-col pro">
        <h4>A favor (mesma pessoa)</h4>
        {evidence.pro.length ? (
          <ul>
            {evidence.pro.map((x) => (
              <li key={x}>{paint(x)}</li>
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
                {paint(x)}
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
              <li key={x}>{paint(x)}</li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Tudo foi comparado.</p>
        )}
      </div>
    </div>
  )
}

const dots = (w: number) => (w <= 0 ? '—' : '●'.repeat(Math.max(1, Math.round(w))))
const num1 = (x: number) => x.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** De onde veio a nota: barra empilhada com a contribuição de cada hábito e a tabela peso × semelhança. */
export function ContributionChart({
  rows,
  groups,
  score,
  nameA,
  nameB,
  emptyNote,
  split,
  profileLabel,
  parts,
  base,
}: {
  rows: Contribution[]
  groups: GroupResult[]
  score: number
  /** Nota da partida inteira e dos primeiros minutos, quando as duas entram (a final é a mistura). */
  split?: { full: number; early: number | null; share?: number }
  /** Perfil de pesos em uso, quando não é o Padrão (o nome aparece na explicação). */
  profileLabel?: string
  /** Soma dos hábitos antes da constância, quando ela entrou na nota (perfil Padrão). */
  base?: number
  /** Perfil Combinado: a nota de cada perfil que entrou na média. */
  parts?: { id: string; label: string; score: number }[]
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
      {base !== undefined && (
        <p className="muted">
          A soma dos hábitos deu {pct(base)}. A <strong>constância</strong> levou a nota para {pct(score)}: ela vê quais hábitos cada conta repete em todas as
          partidas e dá mais valor aos que mudam muito de uma pessoa para outra. Com poucas partidas há menos prova disso, e a nota fica mais baixa.
        </p>
      )}
      {split && split.early !== null && (
        <p className="muted">
          {base !== undefined ? 'A soma dos hábitos' : 'A nota'} junta a partida inteira ({pct(split.full)}, {Math.round((1 - (split.share ?? EARLY_SHARE)) * 100)}%) com os primeiros {EARLY_MINUTES} minutos ({pct(split.early)},{' '}
          {Math.round((split.share ?? EARLY_SHARE) * 100)}%), a parte mais pessoal da partida. Os blocos abaixo são da partida inteira.
        </p>
      )}
      <p className="muted">Cada bloco é quanto o hábito somou: semelhança × peso. Um hábito de peso 3 conta três vezes mais que um de peso 1. Toque numa linha para ver as métricas.</p>
      {parts && parts.length > 0 && (
        <>
          <p className="muted">
            No perfil <strong>Combinado</strong> a nota é a média dos {parts.length} perfis
            {' '}({parts.filter((x) => x.score >= MODERATE).length} de {parts.length} dão 60% ou mais). Os blocos abaixo são os do Padrão.
          </p>
          <ul className="chips combined-parts">
            {parts.map((x) => (
              <li key={x.id}>
                {x.label} <b>{pct(x.score)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      {profileLabel && !parts && (
        <p className="muted">
          Pesos do perfil <strong>{profileLabel}</strong>. Só o Padrão usa a constância, que separa melhor: a mesma % aqui é um indício mais fraco do
          que no Padrão.
        </p>
      )}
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
          <span>{base === undefined ? 'Total' : 'Soma dos hábitos'}</span>
          <span />
          <span />
          <span className="pts">{Math.round((base ?? score) * 100)}</span>
        </div>
        {base !== undefined && (
          <div className="contrib-total">
            <span>Nota com a constância</span>
            <span />
            <span />
            <span className="pts">{Math.round(score * 100)}</span>
          </div>
        )}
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
        {rows.length ? (
          <BlockTitle
            ok={rows.filter((r) => r.far).length <= 1}
            title={
              rows.filter((r) => r.far).length === 0
                ? `Os ${rows.length} hábitos lado a lado ficam perto`
                : `${plural(rows.filter((r) => r.far).length, 'hábito bem diferente', 'hábitos bem diferentes')}: ${rows
                    .filter((r) => r.far)
                    .map((r) => r.label.toLowerCase())
                    .join(', ')}`
            }
            sub="Hábitos lado a lado"
          />
        ) : (
          <h3>Hábitos lado a lado</h3>
        )}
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
          <div className={`dumbbells${view === 'radar' ? ' values-only' : ''}`}>
            {rows.map((r) => {
              const xa = r.a == null ? null : (r.a / r.max) * 100
              const xb = r.b == null ? null : (r.b / r.max) * 100
              const lo = xa != null && xb != null ? Math.min(xa, xb) : null
              const xm = r.median == null ? null : (r.median / r.max) * 100
              const d = r.a != null && r.b != null ? Math.abs(r.a - r.b) : null
              const tip = (
                <HabitTipBody
                  label={r.label}
                  help={r.help}
                  a={{ name: a.name, value: fmtHabit(r.a, r.unit), replays: fa!.replays.length }}
                  b={{ name: b.name, value: fmtHabit(r.b, r.unit), replays: fb!.replays.length }}
                  median={r.median == null ? null : fmtHabit(r.median, r.unit)}
                  rankA={r.rankA}
                  rankB={r.rankB}
                  base={r.base}
                />
              )
              return (
                <div key={r.label} className={`dumbbell${r.far ? ' far' : ''}`}>
                  <span className="db-label">
                    <Tip label={`Detalhe de ${r.label}`} content={tip}>
                      <span className="term">
                        {r.label}
                        <span className="term-q" aria-hidden="true">
                          ?
                        </span>
                      </span>
                    </Tip>
                  </span>
                  {view === 'pontos' && (
                    <Tip label={`Valores de ${r.label}`} content={tip}>
                      <span className="db-track">
                        {xm != null && <i className="db-median" style={{ left: `${xm}%` }} />}
                        {lo != null && <i className="db-gap" style={{ left: `${lo}%`, width: `${Math.abs(xa! - xb!)}%` }} />}
                        {xa != null && <i className="db-dot a" style={{ left: `${xa}%` }} />}
                        {xb != null && <i className="db-dot b" style={{ left: `${xb}%` }} />}
                      </span>
                    </Tip>
                  )}
                  <span className="db-values">
                    <b className="vchip a">{fmtHabit(r.a, r.unit)}</b>
                    <b className="vchip b">{fmtHabit(r.b, r.unit)}</b>
                    <span className={`vdelta${r.far ? ' far' : ''}`}>{d == null ? '' : `Δ ${r.unit === '%' ? `${d.toLocaleString('pt-BR', { maximumFractionDigits: d < 10 ? 1 : 0 })} pp` : Math.round(d)}`}</span>
                  </span>
                </div>
              )
            })}
          </div>
          {view === 'pontos' && <p className="muted small db-note">Traço cinza: o jogador mediano entre os carregados. Toque num hábito para ver os detalhes.</p>}
          <HabitPercentiles rows={rows} a={a} b={b} />
        </>
      )}
    </div>
  )
}

/** Onde cada conta fica entre os jogadores carregados, hábito a hábito (percentil). */
function HabitPercentiles({ rows, a, b }: { rows: HabitRow[]; a: ProfileFingerprint; b: ProfileFingerprint }) {
  const shown = rows.filter((r) => r.rankA != null && r.rankB != null)
  if (shown.length < 3 || (shown[0]?.base ?? 0) < 5) return null
  const sameEnd = shown.filter((r) => (r.rankA! >= 75 && r.rankB! >= 75) || (r.rankA! <= 25 && r.rankB! <= 25))
  return (
    <div className="habit-pct">
      <h4>
        Comparado com a base{' '}
        <span className="muted small">
          · percentil entre {shown[0]!.base} jogadores
          {sameEnd.length ? ` · na mesma ponta em ${plural(sameEnd.length, 'hábito', 'hábitos')}: ${sameEnd.map((r) => r.label.toLowerCase()).join(', ')}` : ''}
        </span>
      </h4>
      <div className="pct-rows">
        {shown.map((r) => (
          <div key={r.label} className="pct-row">
            <span>{r.label}</span>
            <span className="pct-track">
              <u style={{ left: '50%' }} />
              <i style={{ left: `${r.rankA}%`, background: COLOR_A }} title={`${a.name}: percentil ${r.rankA}`} />
              <i style={{ left: `${r.rankB}%`, background: COLOR_B }} title={`${b.name}: percentil ${r.rankB}`} />
            </span>
            <span className="num small">
              <Who side={0}>{r.rankA}</Who> · <Who side={1}>{r.rankB}</Who>
            </span>
          </div>
        ))}
      </div>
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
      {(() => {
        const ea = Math.round(a.features.eapm)
        const eb = Math.round(b.features.eapm)
        const ok = Math.abs(ea - eb) / Math.max(1, ea, eb) <= 0.12
        return (
          <BlockTitle
            ok={ok}
            title={
              <>
                {ok ? 'Ritmo parecido' : 'Ritmo diferente'}: <Who side={0}>{ea}</Who> × <Who side={1}>{eb}</Who> ações por minuto
              </>
            }
            sub="Ações por minuto em cada partida · um ponto por replay; o traço branco é a média"
          />
        )
      })()}
      <div className="strip">
        {lanes.map((l) => (
          <div key={l.p.key} className="strip-lane">
            <span className="strip-name" style={{ color: l.color }}>{l.p.name}</span>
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
                <tr key={i} className={`${reason ? 'ignored ' : ''}side-${side === 0 ? 'a' : 'b'}`}>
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

/** Resumo do veredito que aparece no índice quando o anel da nota sai da tela. */
export interface StickyVerdict {
  score: number
  cls: string
  short: string
  confidence: Confidence['level']
  nameA: string
  nameB: string
  replays: [number, number]
}

/**
 * Índice das seções do par, fixo no topo ao rolar: destaca a seção visível, mostra quanto do relatório já foi lido e,
 * depois que o veredito sai da tela, uma faixa com nota, veredito, confiança e o botão de compartilhar.
 */
export function SectionNav({ sections, verdict, rootId = 'par' }: { sections: { id: string; label: string }[]; verdict?: StickyVerdict; rootId?: string }) {
  const [active, setActive] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [pastVerdict, setPastVerdict] = useState(false)
  const ids = sections.map((s) => s.id).join()
  useEffect(() => {
    let raf = 0
    const update = () => {
      raf = 0
      const top = 140
      let current: string | null = null
      for (const s of sections) {
        const el = document.getElementById(s.id)
        if (el && el.getBoundingClientRect().top <= top) current = s.id
      }
      setActive(current ?? sections[0]?.id ?? null)
      const root = document.getElementById(rootId)
      if (root) {
        const r = root.getBoundingClientRect()
        const total = r.height - window.innerHeight * 0.6
        setProgress(Math.max(0, Math.min(1, total > 0 ? -r.top / total : 0)))
      }
      const v = document.getElementById('veredito')
      setPastVerdict(!!v && v.getBoundingClientRect().bottom < 90)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [ids, rootId]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (id: string) => {
    const el = document.getElementById(id)
    // Seção recolhida (como "Partidas usadas"): abre antes de rolar até ela.
    if (el instanceof HTMLDetailsElement) el.open = true
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <nav className="section-nav" aria-label="Seções do relatório">
      {verdict && pastVerdict && (
        <div className="sticky-verdict">
          <strong className={`sv-score score-text ${verdict.cls}`}>{pct(verdict.score)}</strong>
          <span className="sv-names">
            <span>
              <Who side={0}>{verdict.nameA}</Who> × <Who side={1}>{verdict.nameB}</Who>
            </span>
            <small className={`score-text ${verdict.cls}`}>{verdict.short}</small>
          </span>
          <ConfidencePill level={verdict.confidence} />
          <small className="muted sv-n">
            {verdict.replays[0]} + {verdict.replays[1]} partidas
          </small>
          <button type="button" className="button small sv-share" onClick={() => go('compartilhar')}>
            Compartilhar
          </button>
        </div>
      )}
      <div className="sn-links">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className={active === s.id ? 'on' : undefined}
            aria-current={active === s.id ? 'location' : undefined}
            onClick={(e) => {
              // As rotas usam o hash: rola até a seção sem trocar de página.
              e.preventDefault()
              go(s.id)
            }}
          >
            {s.label}
          </a>
        ))}
      </div>
      <div className="sn-progress" aria-hidden="true">
        <i style={{ width: `${progress * 100}%` }} />
      </div>
    </nav>
  )
}

/** Rodapé com o método, a calibração e os dados usados, mais PDF e resumo em texto. */
export function MethodFooter({ replays, base, date, summary, pdfTitle }: { replays: [number, number]; base: number; date: string; summary: string; pdfTitle?: string }) {
  const toast = useToast()
  return (
    <>
    <Fold id="metodo" title="Como esta nota foi calculada" summary={`9 hábitos com pesos · calibração dez/2026 · ${plural(replays[0] + replays[1], 'partida válida', 'partidas válidas')}`}>
      <dl className="method-grid">
        <dt>Algoritmo</dt>
        <dd>impressão digital de hábitos, 9 grupos com pesos, e a constância: o que cada conta repete em todas as partidas</dd>
        <dt>Calibração</dt>
        <dd>2.043 contas do banco comparadas todas com todas e 6 pessoas com contas confirmadas (22/12/2026, perfil Padrão)</dd>
        <dt>Falso alarme</dt>
        <dd>de cada 10 pares do banco com 70% ou mais, cerca de 9 são da mesma pessoa; 95% dos pares ficam abaixo de 46%</dd>
        <dt>Smurfs confirmados</dt>
        <dd>70% a 92% entre contas confirmadas da mesma pessoa, com 5 ou mais partidas cada</dd>
        <dt>Dados desta análise</dt>
        <dd>
          {plural(replays[0] + replays[1], 'partida válida', 'partidas válidas')} ({replays[0]} + {replays[1]}), {plural(base, 'jogador')} na base
        </dd>
        <dt>Gerado em</dt>
        <dd>{date}</dd>
      </dl>
      <p className="muted small">
        Detalhes do método em <a href="https://github.com/forkxx/aom-parse/blob/main/docs/smurf-detector.md">docs/smurf-detector.md</a>.
      </p>
    </Fold>
    <div className="row method-actions">
        <button type="button" className="button" onClick={() => void printReport('#par', pdfTitle)}>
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
      <p className="muted small method-note">O PDF sai só com este par, com todas as seções abertas e o visual do site. O resumo em texto serve para colar numa denúncia ou no Discord.</p>
    </>
  )
}
