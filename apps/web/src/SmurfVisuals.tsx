import { useState, type CSSProperties, type ReactNode } from 'react'
import { aggregateFingerprints, type ProfileFingerprint } from '@aom-parse/parser'
import { KeyHeat } from './ui/charts'
import { prettyMap } from './share/names'
import { plural } from './smurfInsights'
import './smurf.css'

/**
 * Peças visuais do Smurf Detector: teclas de grupo lado a lado, eAPM por deus e o filtro de replays por deus. O veredito
 * e os hábitos lado a lado ficam em SmurfReportParts.tsx. Só exibem números que o algoritmo já calculou.
 */

const pct = (x: number) => `${Math.round(x * 100)}%`

/** Só os replays da conta jogados com os deuses escolhidos (pelo nome), ou null se não sobrar nenhum. */
export function onlyGods(p: ProfileFingerprint, gods: Set<string>, civName: (id: number) => string): ProfileFingerprint | null {
  const replays = p.replays.filter((r) => gods.has(civName(r.civId)))
  if (!replays.length) return null
  return { ...aggregateFingerprints(p.key, replays), name: p.name, profileId: p.profileId }
}

/** Quanto duas distribuições de teclas se sobrepõem (0 a 1): soma do menor valor de cada tecla. */
export function keysOverlap(x?: number[] | null, y?: number[] | null): number | null {
  if (!x || !y) return null
  const sx = x.reduce((t, v) => t + v, 0)
  const sy = y.reduce((t, v) => t + v, 0)
  if (sx <= 0 || sy <= 0) return null
  return x.reduce((t, v, i) => t + Math.min(v / sx, (y[i] ?? 0) / sy), 0)
}

export function PairKeys({ a, b, civName }: { a: ProfileFingerprint; b: ProfileFingerprint; civName?: (id: number) => string }) {
  return (
    <KeysCard profiles={[a, b]}>
      {civName && <KeysByGod a={a} b={b} civName={civName} />}
    </KeysCard>
  )
}

/** As teclas das duas contas separadas por deus em comum: cada deus abre e fecha, com o quanto as teclas se sobrepõem. */
function KeysByGod({ a, b, civName }: { a: ProfileFingerprint; b: ProfileFingerprint; civName: (id: number) => string }) {
  const gods = godEapmData(a, b, civName)
    .filter((r) => r.both)
    .map((r) => {
      const only = new Set([r.god])
      const fa = onlyGods(a, only, civName)
      const fb = onlyGods(b, only, civName)
      return { ...r, fa, fb, overlap: keysOverlap(fa?.features.cgAssignKeys, fb?.features.cgAssignKeys) }
    })
  if (!gods.length)
    return <p className="muted small keys-by-god-empty">Nenhum deus em comum entre as duas contas para comparar as teclas por deus.</p>
  return (
    <div className="keys-by-god">
      <h4>Por deus que os dois jogaram</h4>
      {gods.map((g) => {
        const max = Math.max(0.01, ...(g.fa?.features.cgAssignKeys ?? []), ...(g.fb?.features.cgAssignKeys ?? []))
        return (
          <details key={g.god} className="god-keys">
            <summary>
              <strong>{g.god}</strong>
              <span className="muted small">
                {a.name}: {plural(g.na, 'replay')} · {b.name}: {plural(g.nb, 'replay')}
              </span>
              {g.overlap != null && (
                <span className={`overlap ${g.overlap >= 0.8 ? 'hi' : g.overlap >= 0.6 ? 'mid' : 'lo'}`} title="Quanto as teclas usadas se sobrepõem com este deus">
                  {pct(g.overlap)} iguais
                </span>
              )}
            </summary>
            <div className="keyboards">
              {[
                { p: a, f: g.fa },
                { p: b, f: g.fb },
              ].map(({ p, f }) => (
                <div key={p.key} className="keyboard">
                  <h4>{p.name}</h4>
                  {f?.features.cgAssignKeys ? (
                    <KeyHeat values={f.features.cgAssignKeys} max={max} format={pct} />
                  ) : (
                    <p className="muted small">Sem Ctrl+N com {g.god}.</p>
                  )}
                </div>
              ))}
            </div>
          </details>
        )
      })}
    </div>
  )
}

/**
 * Teclas de grupo de controle de uma ou mais contas: a soma dos replays de cada uma, ou cada replay (mesma escala de
 * cor para todas). Usado no par do Smurf Detector e no perfil do jogador.
 */
export function KeysCard({
  profiles,
  replayLabel,
  children,
}: {
  profiles: ProfileFingerprint[]
  replayLabel?: (r: ProfileFingerprint['replays'][number], i: number) => string
  children?: ReactNode
}) {
  const [perReplay, setPerReplay] = useState(false)
  const [byRole, setByRole] = useState(false)
  if (!profiles.some((p) => p.features.cgAssignKeys)) return null
  const hasRoles = profiles.some((p) => p.features.cgRoleKeys)
  const mainKey = (k: number[] | null) => (k ? (k.indexOf(Math.max(...k)) + 1) % 10 : null)
  const mains = profiles.map((p) => mainKey(p.features.cgAssignKeys))
  const roleMax = Math.max(0.01, ...profiles.flatMap((p) => p.features.cgRoleKeys ?? []))
  const one = profiles.length === 1
  const max = Math.max(0.01, ...profiles.flatMap((p) => p.features.cgAssignKeys ?? []))
  const replayMax = Math.max(0.01, ...profiles.flatMap((p) => p.replays.flatMap((r) => r.features.cgAssignKeys ?? [])))
  const label = replayLabel ?? ((r, i) => `${i + 1}. ${prettyMap(r.map)} · ${Math.round(r.minutes)} min`)
  return (
    <div className="pair-viz">
      {profiles.length === 2 && mains[0] != null && mains[1] != null ? (
        <div className="block-title">
          <h3>
            <i className={`bt-dot ${mains[0] === mains[1] ? 'ok' : 'no'}`} />
            {mains[0] === mains[1] ? `Os dois usam mais a tecla ${mains[0]}` : `Tecla principal diferente: ${mains[0]} × ${mains[1]}`}
          </h3>
          <p className="bt-sub">Teclas de grupo de controle · entra na nota (Grupos de controle, peso 3)</p>
        </div>
      ) : (
        <h3>Teclas de grupo de controle</h3>
      )}
      <p className="muted">
        {byRole
          ? 'Ctrl+N separado pelo que vai no grupo: várias unidades (exército, aldeões) ou uma entidade só (construção, herói).'
          : perReplay
          ? `Parte dos Ctrl+N feita em cada tecla, em cada replay analisado${one ? '' : ' de cada conta'}.`
          : `Parte dos Ctrl+N feita em cada tecla, somando os replays${one ? ` analisados (${profiles[0]!.replays.length})` : ' de cada conta'}.`}{' '}
        {!byRole && (
          <button className="linklike" onClick={() => setPerReplay((v) => !v)}>
            {perReplay ? 'Ver a soma' : `Ver em cada replay (${profiles.map((p) => p.replays.length).join(' + ')})`}
          </button>
        )}
      </p>
      {hasRoles && (
        <div className="view-toggle keys-toggle" role="group" aria-label="Como mostrar as teclas">
          <button type="button" className={!byRole ? 'on' : ''} aria-pressed={!byRole} onClick={() => setByRole(false)}>
            Todas as teclas
          </button>
          <button
            type="button"
            className={byRole ? 'on' : ''}
            aria-pressed={byRole}
            onClick={() => {
              setByRole(true)
              setPerReplay(false)
            }}
          >
            Separar exército e construção
          </button>
        </div>
      )}
      {byRole && (
        <div className={one ? 'keyboards one' : 'keyboards'}>
          {profiles.map((p) => {
            const r = p.features.cgRoleKeys
            return (
              <div key={p.key} className="keyboard">
                {!one && <h4>{p.name}</h4>}
                {r ? (
                  <>
                    <p className="muted small role-label">Exército e aldeões (várias unidades)</p>
                    <KeyHeat values={r.slice(10, 20)} max={roleMax} format={pct} />
                    <p className="muted small role-label">Construção ou herói (1 entidade)</p>
                    <KeyHeat values={r.slice(0, 10)} max={roleMax} format={pct} />
                  </>
                ) : (
                  <p className="muted">Sem Ctrl+N para separar.</p>
                )}
              </div>
            )
          })}
        </div>
      )}
      {!byRole && (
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
      )}
      <div className="heat-scale">
        Pouco uso
        <i />
        Muito uso
      </div>
      {children}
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
