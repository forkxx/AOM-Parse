import { useState, type CSSProperties } from 'react'
import { aggregateFingerprints, type Features, type ProfileFingerprint } from '@aom-parse/parser'
import { Gauge, KeyHeat, Radar } from './ui/charts'
import { prettyMap } from './share/replayReport'

/**
 * Peças visuais do Smurf Detector: medidor de semelhança (sugestão 14), radar das impressões digitais
 * (sugestão 15) e teclas de grupo lado a lado (sugestão 13). Só exibem números que o algoritmo já calculou.
 */

const pct = (x: number) => `${Math.round(x * 100)}%`

export function PairGauge({ score, title, cls, moderate, strong }: { score: number; title: string; cls: string; moderate: number; strong: number }) {
  const c = cls === 'strong' ? '#ff8a80' : cls === 'moderate' ? '#e3b341' : undefined
  return (
    <div className="pair-top">
      <Gauge value={score} moderate={moderate} strong={strong} />
      <div>
        <p className={`verdict-title ${cls}`} style={c ? { color: c } : undefined}>
          {title}
        </p>
        <div className="bands">
          <span style={{ '--c': '#8b949e' } as CSSProperties}>abaixo de {pct(moderate)}: diferentes</span>
          <span style={{ '--c': '#e3b341' } as CSSProperties}>
            {pct(moderate)} a {pct(strong)}: parecidos em parte
          </span>
          <span style={{ '--c': '#ff7b72' } as CSSProperties}>{pct(strong)} ou mais: muito parecidos</span>
        </div>
      </div>
    </div>
  )
}

const AXES: { label: string; get: (f: Features) => number | null }[] = [
  { label: 'Ordens com Shift', get: (f) => f.shiftTask },
  { label: 'Ordens via grupo', get: (f) => f.cgCommandFrac },
  { label: 'Clique no chão', get: (f) => f.groundFrac },
  { label: 'Ordem a 1 unidade', get: (f) => f.singleUnitFrac },
  { label: 'Cliques repetidos', get: (f) => f.repeatFrac },
  { label: 'Treino em rajada', get: (f) => f.trainBurst },
  { label: 'eAPM', get: (f) => f.eapm },
]

/** Valores do radar (0 a 1 por eixo) e os eixos mais parecidos e mais diferentes. Também usado nas imagens. */
export function radarData(a: ProfileFingerprint, b: ProfileFingerprint, profiles: ProfileFingerprint[]) {
  // Cada eixo vai de 0 ao maior valor entre todos os jogadores carregados, para a forma não depender da escala.
  const scale = AXES.map((ax) => Math.max(1e-9, ...[...profiles, a, b].map((p) => ax.get(p.features) ?? 0)))
  const values = (p: ProfileFingerprint) => AXES.map((ax, i) => (ax.get(p.features) ?? 0) / scale[i]!)
  const va = values(a)
  const vb = values(b)
  const diffs = AXES.map((ax, i) => ({ label: ax.label, d: Math.abs(va[i]! - vb[i]!) })).sort((x, y) => x.d - y.d)
  return {
    axes: AXES.map((x) => x.label),
    va,
    vb,
    similar: diffs.slice(0, 3).map((x) => x.label),
    different: diffs.slice(-2).reverse().map((x) => x.label),
  }
}

/** Só os replays da conta jogados com os deuses escolhidos (pelo nome), ou null se não sobrar nenhum. */
function onlyGods(p: ProfileFingerprint, gods: Set<string>, civName: (id: number) => string): ProfileFingerprint | null {
  const replays = p.replays.filter((r) => gods.has(civName(r.civId)))
  if (!replays.length) return null
  return { ...aggregateFingerprints(p.key, replays), name: p.name, profileId: p.profileId }
}

/** Poucos replays no filtro: o radar fica instável. */
const FEW_REPLAYS = 3

export function PairRadar({
  a,
  b,
  profiles,
  civName,
}: {
  a: ProfileFingerprint
  b: ProfileFingerprint
  profiles: ProfileFingerprint[]
  civName?: (id: number) => string
}) {
  const [gods, setGods] = useState<Set<string>>(new Set())
  const options = civName ? godEapmData(a, b, civName) : []
  const filtered = civName && gods.size > 0
  const fa = filtered ? onlyGods(a, gods, civName) : a
  const fb = filtered ? onlyGods(b, gods, civName) : b
  const toggle = (god: string) =>
    setGods((cur) => {
      const next = new Set(cur)
      if (next.has(god)) next.delete(god)
      else next.add(god)
      return next
    })
  const few = [fa, fb].filter((p): p is ProfileFingerprint => !!p && p.replays.length < FEW_REPLAYS)
  return (
    <div className="pair-viz">
      <h3>Impressão digital lado a lado</h3>
      <p className="muted">
        Cada eixo vai de zero ao maior valor entre todos os jogadores carregados.
        {options.length > 1 && ' Escolha deuses para comparar só os replays jogados com eles.'}
      </p>
      {options.length > 1 && (
        <div className="radar-gods">
          <button type="button" className={`god-filter${gods.size === 0 ? ' on' : ''}`} onClick={() => setGods(new Set())}>
            Todos
          </button>
          {options.map((o) => (
            <button
              key={o.god}
              type="button"
              className={`god-filter${gods.has(o.god) ? ' on' : ''}${o.both ? ' both' : ''}`}
              onClick={() => toggle(o.god)}
              title={`${a.name}: ${o.na} replay${o.na === 1 ? '' : 's'} · ${b.name}: ${o.nb} replay${o.nb === 1 ? '' : 's'}${o.both ? ' · os dois jogaram' : ''}`}
            >
              {o.god} <span className="muted">({o.na}+{o.nb})</span>
            </button>
          ))}
        </div>
      )}
      {filtered && (!fa || !fb) && (
        <p className="error">
          {[!fa && a.name, !fb && b.name].filter(Boolean).join(' e ')} não jogou com {gods.size === 1 ? 'esse deus' : 'esses deuses'}: o radar mostra
          só {fa || fb ? 'a outra conta' : 'nada'}.
        </p>
      )}
      {filtered && few.length > 0 && (
        <p className="radar-few">
          Poucos replays no filtro ({few.map((p) => `${p.name}: ${p.replays.length}`).join(', ')}): a forma pode mudar bastante com mais partidas.
        </p>
      )}
      <RadarBody
        series={[
          ...(fa ? [{ p: fa, color: '#e0b04a' }] : []),
          ...(fb ? [{ p: fb, color: '#2a9aa5' }] : []),
        ]}
        profiles={profiles}
      />
    </div>
  )
}

/** Radar de uma ou duas contas (com o filtro de deuses, pode sobrar só uma), cada uma com a sua cor. */
function RadarBody({ series, profiles }: { series: { p: ProfileFingerprint; color: string }[]; profiles: ProfileFingerprint[] }) {
  if (!series.length) return null
  const [x, y] = [series[0]!, series[1] ?? series[0]!]
  const { va, vb, similar, different } = radarData(x.p, y.p, profiles)
  return (
    <div className="radar-wrap">
      <Radar
        axes={AXES.map((ax) => ax.label)}
        series={series.length === 2 ? [{ label: x.p.name, color: x.color, values: va }, { label: y.p.name, color: y.color, values: vb }] : [{ label: x.p.name, color: x.color, values: va }]}
      />
      <div className="radar-legend">
        {series.map((s) => (
          <p key={s.color}>
            <i className="team-dot" style={{ background: s.color }} />
            <strong>{s.p.name}</strong> <span className="muted">({s.p.replays.length} replay{s.p.replays.length === 1 ? '' : 's'})</span>
          </p>
        ))}
        {series.length === 2 && (
          <>
            <p className="muted" style={{ marginTop: '0.9rem' }}>
              Mais parecidos em
            </p>
            <p>{similar.join(', ')}</p>
            <p className="muted" style={{ marginTop: '0.6rem' }}>
              Mais diferentes em
            </p>
            <p className="error">{different.join(', ')}</p>
          </>
        )}
      </div>
    </div>
  )
}

export function PairKeys({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  return <KeysCard profiles={[a, b]} />
}

/**
 * Teclas de grupo de controle de uma ou mais contas: a soma dos replays de cada uma, ou cada replay (mesma escala de
 * cor para todas). Usado no par do Smurf Detector e no perfil do jogador.
 */
export function KeysCard({ profiles, replayLabel }: { profiles: ProfileFingerprint[]; replayLabel?: (r: ProfileFingerprint['replays'][number], i: number) => string }) {
  const [perReplay, setPerReplay] = useState(false)
  if (!profiles.some((p) => p.features.cgAssignKeys)) return null
  const one = profiles.length === 1
  const max = Math.max(0.01, ...profiles.flatMap((p) => p.features.cgAssignKeys ?? []))
  const replayMax = Math.max(0.01, ...profiles.flatMap((p) => p.replays.flatMap((r) => r.features.cgAssignKeys ?? [])))
  const label = replayLabel ?? ((r, i) => `${i + 1}. ${prettyMap(r.map)} · ${Math.round(r.minutes)} min`)
  return (
    <div className="pair-viz">
      <h3>Teclas de grupo de controle</h3>
      <p className="muted">
        {perReplay
          ? `Parte dos Ctrl+N feita em cada tecla, em cada replay analisado${one ? '' : ' de cada conta'}.`
          : `Parte dos Ctrl+N feita em cada tecla, somando os replays${one ? ` analisados (${profiles[0]!.replays.length})` : ' de cada conta'}.`}{' '}
        <button className="linklike" onClick={() => setPerReplay((v) => !v)}>
          {perReplay ? 'Ver a soma' : `Ver em cada replay (${profiles.map((p) => p.replays.length).join(' + ')})`}
        </button>
      </p>
      <div className={one ? 'keyboards one' : 'keyboards'}>
        {profiles.map((p) => (
          <div key={p.key} className="keyboard">
            {!one && <h4>{p.name}</h4>}
            {!perReplay ? (
              p.features.cgAssignKeys ? (
                <KeyHeat values={p.features.cgAssignKeys} max={max} format={pct} />
              ) : (
                <p className="muted">Não usou grupos de controle.</p>
              )
            ) : (
              <ol className="replay-keys">
                {p.replays.map((r, i) => (
                  <li key={i}>
                    <span className="muted small">{label(r, i)}</span>
                    {r.features.cgAssignKeys ? (
                      <KeyHeat values={r.features.cgAssignKeys} max={replayMax} format={pct} />
                    ) : (
                      <p className="muted small">Sem Ctrl+N neste replay.</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}
      </div>
      <div className="heat-scale">
        Pouco uso
        <i />
        Muito uso
      </div>
    </div>
  )
}

export interface GodEapmRow {
  civId: number
  god: string
  /** eAPM médio da conta com este deus (ações somadas ÷ minutos somados), ou null se não jogou. */
  a: number | null
  b: number | null
  na: number
  nb: number
  both: boolean
}

/** eAPM médio de cada conta por deus maior: primeiro os deuses que as duas jogaram, depois os mais jogados. */
export function godEapmData(a: ProfileFingerprint, b: ProfileFingerprint, civName: (id: number) => string): GodEapmRow[] {
  // Agrupa pelo nome do deus (dois ids podem ter o mesmo nome conhecido).
  const sums = (p: ProfileFingerprint) => {
    const m = new Map<string, { civId: number; actions: number; minutes: number; n: number }>()
    for (const r of p.replays) {
      const god = civName(r.civId)
      const s = m.get(god) ?? { civId: r.civId, actions: 0, minutes: 0, n: 0 }
      s.actions += r.features.eapm * r.minutes
      s.minutes += r.minutes
      s.n++
      m.set(god, s)
    }
    return m
  }
  const sa = sums(a)
  const sb = sums(b)
  const gods = new Set([...sa.keys(), ...sb.keys()])
  const avg = (s?: { actions: number; minutes: number }) => (s && s.minutes > 0 ? s.actions / s.minutes : null)
  return [...gods]
    .map((god) => {
      const x = sa.get(god)
      const y = sb.get(god)
      return { civId: (x ?? y)!.civId, god, a: avg(x), b: avg(y), na: x?.n ?? 0, nb: y?.n ?? 0, both: !!x && !!y }
    })
    .sort((p, q) => Number(q.both) - Number(p.both) || q.na + q.nb - (p.na + p.nb) || p.god.localeCompare(q.god))
}

const GOD_EAPM_MAX = 10

/** Barras agrupadas por deus: eAPM médio de cada conta, com o nº de replays; destaque para os deuses em comum. */
export function GodEapmChart({ a, b, civName }: { a: ProfileFingerprint; b: ProfileFingerprint; civName: (id: number) => string }) {
  const [all, setAll] = useState(false)
  const rows = godEapmData(a, b, civName)
  if (!rows.length) return null
  const shown = all ? rows : rows.slice(0, GOD_EAPM_MAX)
  const max = Math.max(1, ...rows.flatMap((r) => [r.a ?? 0, r.b ?? 0]))
  const common = rows.filter((r) => r.both).length
  const series = [
    { key: 'a' as const, n: 'na' as const, name: a.name, color: '#e0b04a' },
    { key: 'b' as const, n: 'nb' as const, name: b.name, color: '#2a9aa5' },
  ]
  return (
    <div className="pair-viz">
      <h3>eAPM por deus</h3>
      <p className="muted">
        Ações efetivas por minuto, na média dos replays com cada deus (entre parênteses, quantos replays).{' '}
        {common ? `${common} deus${common === 1 ? '' : 'es'} em comum, marcado${common === 1 ? '' : 's'} e no topo.` : 'Nenhum deus em comum.'}
      </p>
      <div className="god-eapm-legend">
        {series.map((s) => (
          <span key={s.key}>
            <i className="team-dot" style={{ background: s.color }} />
            {s.name}
          </span>
        ))}
      </div>
      <div className="god-eapm">
        {shown.map((r) => (
          <div key={r.civId} className={`god-eapm-row${r.both ? ' both' : ''}`}>
            <span className="god-eapm-name">
              {r.god}
              {r.both && <span className="badge">os dois</span>}
            </span>
            <span className="god-eapm-bars">
              {series.map((s) => {
                const v = r[s.key]
                return (
                  <span key={s.key} className="god-eapm-line" title={`${s.name} com ${r.god}: ${v == null ? 'não jogou' : `${Math.round(v)} eAPM em ${r[s.n]} replay${r[s.n] === 1 ? '' : 's'}`}`}>
                    <span className="bar">
                      {v != null && <span className="fill" style={{ width: `${(v / max) * 100}%`, '--c': s.color } as CSSProperties} />}
                    </span>
                    <span className="bar-value">{v == null ? '—' : `${Math.round(v)} (${r[s.n]})`}</span>
                  </span>
                )
              })}
            </span>
          </div>
        ))}
      </div>
      {rows.length > GOD_EAPM_MAX && (
        <button type="button" className="linklike" onClick={() => setAll((v) => !v)}>
          {all ? `Mostrar só os ${GOD_EAPM_MAX} primeiros` : `Mostrar todos (${rows.length})`}
        </button>
      )}
    </div>
  )
}
