import { useMemo, useState, type ComponentType, type CSSProperties } from 'react'
import type { HotkeyFeatures, MatchSummary, ReplayPlayer } from '@aom-parse/parser'
import { HotkeyMatches } from './HotkeyMatches'
import { duration } from './pages/Analyze'
import type { EventKind, PlayerStats, TimelineEvent } from './replayStats'
import { ERA_COLORS, KeyHeat, LineChart, type EraRow } from './ui/charts'
import { IconBuilding, IconPower, IconTech, IconUnit } from './ui/icons'

/**
 * Gráficos da análise de replay: curva de eAPM com as eras (sugestão 12), mapa de calor das teclas de grupo
 * (sugestão 13) e linha do tempo da build order (sugestão 16).
 */
export function ReplayCharts({
  players,
  stats,
  summary,
  colors,
  hotkeys,
}: {
  players: ReplayPlayer[]
  stats: PlayerStats[]
  summary: MatchSummary
  colors: string[]
  /** Padrão de hotkeys de cada jogador (por id), para a busca no banco. Sem ele, usa só as teclas desta partida. */
  hotkeys?: Record<number, HotkeyFeatures>
}) {
  const name = (id: number) => players.find((p) => p.id === id)?.name ?? `Jogador ${id}`
  const color = (k: number) => colors[k % colors.length]!
  const totalMin = summary.durationSecs / 60

  const eras: EraRow[] = summary.players.map((s, k) => {
    const marks = [{ name: 'Arcaica', at: 0 }, ...s.ageUps.map((a) => ({ name: a.age as string, at: a.secs / 60 }))]
    return {
      label: name(s.player),
      color: color(k),
      segments: marks.map((m, i) => ({ name: m.name, from: m.at, to: marks[i + 1]?.at ?? totalMin })),
    }
  })

  return (
    <div className="charts">
      <section className="chart-card">
        <h3>eAPM minuto a minuto, com as eras</h3>
        <p>As faixas no topo mostram quando cada jogador clicou para avançar de era.</p>
        <LineChart
          unit="eAPM"
          eras={eras}
          series={summary.players.map((s, k) => ({ label: name(s.player), color: color(k), values: s.eapmByMinute }))}
        />
        <div className="viz-legend">
          {summary.players.map((s, k) => (
            <span key={s.player}>
              <i style={{ background: color(k) }} />
              {name(s.player)}
            </span>
          ))}
          {Object.entries(ERA_COLORS).map(([era, c]) => (
            <span key={era}>
              <i style={{ background: c, height: 10 }} />
              {era}
            </span>
          ))}
        </div>
      </section>

      <GroupKeys
        stats={stats}
        name={name}
        profileId={(id) => players.find((p) => p.id === id)?.profileId ?? null}
        hotkeys={(s) => hotkeys?.[s.id] ?? keysOnly(s, summary.durationSecs)}
      />
      <BuildOrder stats={stats} eras={eras} name={name} totalMin={totalMin} color={color} />
    </div>
  )
}

/** Padrão de hotkeys só com o que um relatório salvo tem: as teclas do Ctrl+N desta partida e a frequência. */
function keysOnly(s: PlayerStats, durationSecs: number): HotkeyFeatures | null {
  const total = s.groupKeys.reduce((a, b) => a + b, 0)
  if (!total) return null
  return { cgAssignKeys: s.groupKeys.map((v) => v / total), cgAssignPerMin: durationSecs > 0 ? total / (durationSecs / 60) : undefined }
}

function GroupKeys({
  stats,
  name,
  profileId,
  hotkeys,
}: {
  stats: PlayerStats[]
  name: (id: number) => string
  profileId: (id: number) => number | null
  hotkeys: (s: PlayerStats) => HotkeyFeatures | null
}) {
  const max = Math.max(1, ...stats.flatMap((s) => s.groupKeys))
  const any = stats.some((s) => s.groupKeys.some((v) => v > 0))
  return (
    <section className="chart-card">
      <h3>Teclas de grupo de controle</h3>
      <p>Quantas vezes cada jogador criou ou alterou um grupo com Ctrl + a tecla. Medida direta do replay.</p>
      {!any ? (
        <p className="muted">Ninguém usou grupos de controle nesta partida.</p>
      ) : (
        <>
          <div className="keyboards">
            {stats.map((s) => (
              <div key={s.id} className="keyboard">
                <h4>{name(s.id)}</h4>
                <KeyHeat values={s.groupKeys} max={max} format={(v) => String(v)} />
                <HotkeyMatches query={hotkeys(s)} profileId={profileId(s.id)} name={name(s.id)} />
              </div>
            ))}
          </div>
          <div className="heat-scale">
            Pouco uso
            <i />
            Muito uso
          </div>
        </>
      )}
    </section>
  )
}

const LANES: { kind: EventKind; label: string; color: string; Icon: ComponentType }[] = [
  { kind: 'train', label: 'Treino', color: '#e0b04a', Icon: IconUnit },
  { kind: 'build', label: 'Construção', color: '#6fd0d9', Icon: IconBuilding },
  { kind: 'research', label: 'Pesquisa', color: '#a371f7', Icon: IconTech },
  { kind: 'power', label: 'Poder divino', color: '#ff7b72', Icon: IconPower },
]
/** Pixels por minuto: a linha do tempo rola de lado em partidas longas. */
const PX_PER_MIN = 84

function BuildOrder({
  stats,
  eras,
  name,
  totalMin,
  color,
}: {
  stats: PlayerStats[]
  eras: EraRow[]
  name: (id: number) => string
  totalMin: number
  color: (k: number) => string
}) {
  const [sel, setSel] = useState(0)
  const s = stats[sel]
  const row = eras[sel]
  if (!s) return null
  const minutes = Math.max(1, Math.ceil(totalMin))
  const pos = (min: number) => `${(Math.min(min, minutes) / minutes) * 100}%`
  const ticks = Array.from({ length: Math.floor(minutes / 2) + 1 }, (_, i) => i * 2)

  return (
    <section className="chart-card">
      <h3>Linha do tempo da build order</h3>
      <p>Ordens de treino, construção, pesquisa e poder divino. Ordens do mesmo tipo em 30 segundos viram um ícone só, com o total. Passe o mouse num ícone para ver os nomes.</p>
      {stats.length > 1 && (
        <div className="chart-tabs">
          {stats.map((p, k) => (
            <button key={p.id} type="button" aria-pressed={k === sel} onClick={() => setSel(k)}>
              <i className="team-dot" style={{ background: color(k), margin: 0 }} />
              {name(p.id)}
            </button>
          ))}
        </div>
      )}
      <div className="timeline-scroll">
        <div className="timeline" style={{ width: `calc(84px + ${minutes * PX_PER_MIN}px)` }}>
          {row && (
            <div className="era-strip">
              {row.segments.map((seg) => (
                <span
                  key={seg.name}
                  style={{ left: pos(seg.from), width: `calc(${pos(seg.to - seg.from)} - 2px)`, background: ERA_COLORS[seg.name] } as CSSProperties}
                >
                  {seg.name}
                </span>
              ))}
            </div>
          )}
          {LANES.map((lane) => (
            <Lane key={lane.kind} lane={lane} events={s.events.filter((e) => e.kind === lane.kind)} pos={pos} />
          ))}
          <div className="ticks">
            {ticks.map((m) => (
              <span key={m} style={{ left: pos(m) }}>
                {m} min
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function Lane({ lane, events, pos }: { lane: (typeof LANES)[number]; events: TimelineEvent[]; pos: (m: number) => string }) {
  // Ícones muito perto um do outro alternam entre duas alturas para não se cobrirem.
  let lastSec = -Infinity
  let up = false
  return (
    <div className="lane">
      <b>{lane.label}</b>
      {events.map((e, i) => {
        if (e.sec - lastSec < 40) up = !up
        else up = false
        lastSec = e.sec
        return (
          <div
            key={i}
            className="event"
            style={{ left: pos(e.sec / 60), top: up ? 30 : 3, '--c': lane.color } as CSSProperties}
            title={`${duration(e.sec)} · ${e.items.map((x) => (x.count > 1 ? `${x.name} ×${x.count}` : x.name)).join(', ')}`}
          >
            <span className="ev-icon">
              <lane.Icon />
              {e.count > 1 && <em>{e.count}</em>}
            </span>
            {!up && <small>{duration(e.sec)}</small>}
          </div>
        )
      })}
    </div>
  )
}
