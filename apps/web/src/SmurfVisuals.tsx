import { useState, type CSSProperties } from 'react'
import type { Features, ProfileFingerprint } from '@aom-parse/parser'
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
  const scale = AXES.map((ax) => Math.max(1e-9, ...profiles.map((p) => ax.get(p.features) ?? 0)))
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

export function PairRadar({ a, b, profiles }: { a: ProfileFingerprint; b: ProfileFingerprint; profiles: ProfileFingerprint[] }) {
  const { va, vb, similar, different } = radarData(a, b, profiles)
  return (
    <div className="pair-viz">
      <h3>Impressão digital lado a lado</h3>
      <p className="muted">Cada eixo vai de zero ao maior valor entre todos os jogadores carregados.</p>
      <div className="radar-wrap">
        <Radar
          axes={AXES.map((x) => x.label)}
          series={[
            { label: a.name, color: '#e0b04a', values: va },
            { label: b.name, color: '#2a9aa5', values: vb },
          ]}
        />
        <div className="radar-legend">
          <p>
            <i className="team-dot" style={{ background: '#e0b04a' }} />
            <strong>{a.name}</strong>
          </p>
          <p>
            <i className="team-dot" style={{ background: '#2a9aa5' }} />
            <strong>{b.name}</strong>
          </p>
          <p className="muted" style={{ marginTop: '0.9rem' }}>
            Mais parecidos em
          </p>
          <p>{similar.join(', ')}</p>
          <p className="muted" style={{ marginTop: '0.6rem' }}>
            Mais diferentes em
          </p>
          <p className="error">{different.join(', ')}</p>
        </div>
      </div>
    </div>
  )
}

export function PairKeys({ a, b }: { a: ProfileFingerprint; b: ProfileFingerprint }) {
  const [perReplay, setPerReplay] = useState(false)
  const ka = a.features.cgAssignKeys
  const kb = b.features.cgAssignKeys
  if (!ka && !kb) return null
  const max = Math.max(0.01, ...(ka ?? []), ...(kb ?? []))
  // Cor por replay na mesma escala para as duas contas.
  const replayMax = Math.max(0.01, ...[a, b].flatMap((p) => p.replays.flatMap((r) => r.features.cgAssignKeys ?? [])))
  return (
    <div className="pair-viz">
      <h3>Teclas de grupo de controle</h3>
      <p className="muted">
        {perReplay
          ? 'Parte dos Ctrl+N feita em cada tecla, em cada replay analisado de cada conta.'
          : 'Parte dos Ctrl+N feita em cada tecla, somando os replays de cada conta.'}{' '}
        <button className="linklike" onClick={() => setPerReplay((v) => !v)}>
          {perReplay ? 'Ver a soma' : `Ver em cada replay (${a.replays.length} + ${b.replays.length})`}
        </button>
      </p>
      <div className="keyboards">
        {[a, b].map((p) => (
          <div key={p.key} className="keyboard">
            <h4>{p.name}</h4>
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
                    <span className="muted small">
                      {i + 1}. {prettyMap(r.map)} · {Math.round(r.minutes)} min
                    </span>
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
