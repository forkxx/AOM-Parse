import { fingerprintReplay, hotkeyFeatures, prettyName, summarizeReplay, type HotkeyFeatures, type MatchSummary, type PlayerSummary, type Replay, type ReplayPlayer } from '@aom-parse/parser'
import { useCallback, useMemo } from 'react'
import { replayStats, type PlayerStats } from './replayStats'
import { useSaveReport } from './reports'
import { SavedReportLink } from './SavedReportLink'
import { duration, Overview } from './pages/Analyze'
import { ShareReport, type ReportDrawer } from './share/ShareReport'
import { drawReplayReport, prettyMap, type ReplayCardData } from './share/replayReport'
import { ReplayCharts } from './ReplayCharts'
import { GodPortrait, PantheonSeal } from './ui/gods'
import { MapThumb } from './ui/MapThumb'
import { godImage, mapImage } from './ui/gameArt'
import { HabitBars } from './Habits'
import { CompareWithAccount } from './CompareWithAccount'
import { HABITS } from './share/profileCard'

/** Cores dos jogadores na ordem do replay (as mesmas do gráfico). */
export const COLORS = ['#4c8dff', '#ff5a52', '#3fc98a', '#e0b04a', '#b07cff', '#ff8ad8', '#5fd3e6', '#c9c9c9']

const mmss = (secs: number) => duration(Math.max(0, secs))
const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR')

/**
 * Tudo o que o relatório da partida mostra, já calculado e sem o replay: é o que fica salvo no link permanente
 * (#/relatorio/<id>), que continua abrindo depois que o aomstats apagar o replay.
 */
export interface ReplayReportData {
  kind: 'replay'
  v: 1
  map: string
  durationSecs: number
  build: number | null
  commandsError: string | null
  players: ReplayPlayer[]
  summary: MatchSummary | null
  summaryError: string | null
  stats: PlayerStats[]
  /** Hábitos de comando de cada jogador (id do jogador → valores na ordem de HABITS), só deste replay. */
  habits?: Record<number, (number | null)[]>
}

export function replayReportData(replay: Replay): ReplayReportData {
  let summary: MatchSummary | null = null
  let summaryError: string | null = null
  try {
    summary = summarizeReplay(replay)
  } catch (err) {
    summaryError = err instanceof Error ? err.message : String(err)
  }
  return {
    kind: 'replay',
    v: 1,
    map: replay.map,
    durationSecs: replay.envelope.durationSecs,
    build: replay.build?.number ?? null,
    commandsError: replay.commands.error ?? null,
    players: replay.players.map(({ id, name, profileId, civId, team, color }) => ({ id, name, profileId, civId, team, color })),
    summary,
    summaryError,
    stats: replayStats(replay),
    habits: replayHabits(replay),
  }
}

/** Hábitos de comando de cada jogador calculados só com este replay (a mesma impressão digital do Smurf Detector). */
function replayHabits(replay: Replay): Record<number, (number | null)[]> | undefined {
  try {
    const out: Record<number, (number | null)[]> = {}
    for (const f of fingerprintReplay(replay)) {
      const p = replay.players.find((x) => (f.profileId != null ? x.profileId === f.profileId : x.name === f.name))
      if (p) out[p.id] = HABITS.map((h) => h.get(f.features))
    }
    return out
  } catch {
    return undefined
  }
}

export function replayReportTitle(d: ReplayReportData): string {
  const pretty = prettyName(d.map.replace(/^rm_/, '').replace(/_/g, ' '))
  const map = pretty ? pretty[0]!.toUpperCase() + pretty.slice(1) : 'Partida'
  const teams = new Map<number, string[]>()
  for (const p of d.players) teams.set(p.team, [...(teams.get(p.team) ?? []), p.name])
  return `${map} · ${[...teams.values()].map((t) => t.join(', ')).join(' vs ')}`
}

/**
 * Resumo da partida no estilo do aomstats, com os detalhes técnicos recolhidos no fim. Com `replay`, calcula e salva o
 * relatório (link permanente); com `saved`, mostra um relatório já salvo.
 */
export function MatchReport({ replay, saved }: { replay?: Replay; saved?: ReplayReportData }) {
  // Memorizado para as imagens de compartilhar não serem redesenhadas a cada render.
  const data = useMemo(() => saved ?? replayReportData(replay!), [replay, saved])
  const { summary, summaryError: failure } = data
  const save = useSaveReport(replay ? data : null, replayReportTitle)
  // Com o replay em mãos, a busca por padrão de hotkeys usa a impressão digital completa de cada jogador.
  const hotkeys = useMemo(() => {
    if (!replay) return undefined
    try {
      const out: Record<number, HotkeyFeatures> = {}
      for (const f of fingerprintReplay(replay)) {
        const p = replay.players.find((x) => (f.profileId != null ? x.profileId === f.profileId : x.name === f.name))
        if (p) out[p.id] = hotkeyFeatures(f.features)
      }
      return out
    } catch {
      return undefined
    }
  }, [replay])

  return (
    <div className="report">
      {replay && <SavedReportLink state={save} />}
      <dl className="stats">
        {mapImage(data.map) && (
          <div className="stats-map">
            <MapThumb name={prettyName(data.map.replace(/^rm_/, ''))} map={data.map} />
          </div>
        )}
        <div>
          <dt>Mapa</dt>
          <dd className="capitalize">{prettyName(data.map.replace(/^rm_/, '')) || '?'}</dd>
        </div>
        <div>
          <dt>Duração</dt>
          <dd>{mmss(data.durationSecs)}</dd>
        </div>
        <div>
          <dt>Patch (build)</dt>
          <dd>{data.build ?? '?'}</dd>
        </div>
      </dl>

      {failure && <p className="error">Não deu para montar o resumo: {failure}</p>}
      {data.commandsError && (
        <p className="muted">
          Parte do replay não pôde ser lida ({data.commandsError}); os números abaixo cobrem até onde a leitura foi.
        </p>
      )}

      {summary && (
        <>
          <div className="player-grid">
            {summary.players.map((s, i) => (
              <PlayerCard key={s.player} players={data.players} summary={summary!} s={s} color={COLORS[i % COLORS.length]!} />
            ))}
          </div>
          <ReplayCharts players={data.players} stats={data.stats} summary={summary} colors={COLORS} hotkeys={hotkeys} />
          {data.habits && Object.keys(data.habits).length > 0 && (
            <div className="charts">
              <section className="chart-card">
                <h3>Hábitos de comando</h3>
                <p>A mesma impressão digital que o Smurf Detector compara, calculada só com este replay.</p>
                {summary.players.map((s, i) => {
                  const values = data.habits![s.player]
                  if (!values) return null
                  const color = COLORS[i % COLORS.length]!
                  return (
                    <div key={s.player} className="player-habits">
                      <h4>
                        <i className="team-dot" style={{ background: color }} />
                        {data.players.find((p) => p.id === s.player)?.name ?? `Jogador ${s.player}`}
                      </h4>
                      <HabitBars values={values} color={color} />
                    </div>
                  )
                })}
              </section>
            </div>
          )}
          {replay && <CompareWithAccount replay={replay} />}
          <ReplayShare data={data} summary={summary} />
        </>
      )}

      {replay && (
        <details className="tech-details">
          <summary>Detalhes técnicos</summary>
          <Overview overview={replay} />
        </details>
      )}
    </div>
  )
}

function PlayerCard({ players, summary, s, color }: { players: ReplayPlayer[]; summary: MatchSummary; s: PlayerSummary; color: string }) {
  const p = players.find((x) => x.id === s.player)
  const god = p ? (summary.gods[p.civId] ?? `civ ${p.civId}`) : '?'
  const traded = s.market.bought.food + s.market.bought.wood + s.market.sold.food + s.market.sold.wood > 0
  const buildings = s.buildings.filter((b) => !/^Wall/.test(b.name)).slice(0, 5)

  return (
    <section className="player-card" style={{ borderTopColor: color }}>
      <header>
        <div className="player-cell">
          <GodPortrait god={god} />
          <div>
            <h3>
              {p?.profileId ? <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a> : (p?.name ?? `Jogador ${s.player}`)}
            </h3>
            <span className="god">{god}</span>
          </div>
        </div>
        <PantheonSeal god={god} />
      </header>

      <div className="big-number">
        <strong>{fmt(s.eapm)}</strong> <span>eAPM médio</span>
      </div>

      <h4>Eras</h4>
      {s.ageUps.length === 0 ? (
        <p className="muted">Ficou na Era Arcaica.</p>
      ) : (
        <ol className="ages">
          {s.ageUps.map((a) => (
            <li key={a.age}>
              <span className="time">{mmss(a.secs)}</span> {a.age} com <strong>{prettyName(a.god)}</strong>
            </li>
          ))}
        </ol>
      )}

      <h4>Unidades mais treinadas</h4>
      {s.units.length === 0 ? (
        <p className="muted">Nenhuma unidade militar.</p>
      ) : (
        <ul className="chips">
          {s.units.slice(0, 5).map((u) => (
            <li key={u.name}>
              {prettyName(u.name)} <b>×{u.count}</b>
            </li>
          ))}
        </ul>
      )}

      <h4>Poderes divinos</h4>
      {s.godPowers.length === 0 ? (
        <p className="muted">Nenhum usado.</p>
      ) : (
        <ul className="plain">
          {s.godPowers.map((g, i) => (
            <li key={i}>
              <span className="time">{mmss(g.secs)}</span> {prettyName(g.name)}
            </li>
          ))}
        </ul>
      )}

      {buildings.length > 0 && (
        <>
          <h4>Construções</h4>
          <ul className="chips">
            {buildings.map((b) => (
              <li key={b.name}>
                {prettyName(b.name)} <b>×{b.count}</b>
              </li>
            ))}
          </ul>
        </>
      )}

      {traded && (
        <>
          <h4>Mercado</h4>
          <p className="trade">
            {s.market.bought.food + s.market.bought.wood > 0 && (
              <>
                Comprou {fmt(s.market.bought.food)} de comida e {fmt(s.market.bought.wood)} de madeira.{' '}
              </>
            )}
            {s.market.sold.food + s.market.sold.wood > 0 && (
              <>
                Vendeu {fmt(s.market.sold.food)} de comida e {fmt(s.market.sold.wood)} de madeira.
              </>
            )}
          </p>
        </>
      )}

      {s.techs.length > 0 && (
        <details>
          <summary>{s.techs.length} tecnologias pesquisadas</summary>
          <ul className="plain">
            {s.techs.map((t) => (
              <li key={t.name}>
                <span className="time">{mmss(t.secs)}</span> {prettyName(t.name)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

/** Imagens da partida para as redes (stories, 1:1 e 16:9), com os números do resumo. */
function ReplayShare({ data: report, summary }: { data: ReplayReportData; summary: MatchSummary }) {
  const data = useMemo<ReplayCardData>(
    () => ({
      map: report.map,
      durationSecs: report.durationSecs,
      build: report.build,
      players: summary.players.map((s) => {
        const p = report.players.find((x) => x.id === s.player)
        const age = (name: string) => s.ageUps.find((a) => a.age === name)?.secs ?? null
        const top = s.units[0]
        return {
          name: p?.name ?? `Jogador ${s.player}`,
          god: p ? (summary.gods[p.civId] ?? null) : null,
          team: p?.team ?? 0,
          eapm: s.eapm,
          classicalSec: age('Clássica'),
          heroicSec: age('Heroica'),
          mythicSec: age('Mítica'),
          topUnit: top ? { name: prettyName(top.name), count: top.count } : null,
          curve: s.eapmByMinute,
        }
      }),
    }),
    [report, summary],
  )
  const draw = useCallback<ReportDrawer>((ctx, f, assets) => drawReplayReport(ctx, f, data, assets), [data])
  const art = useMemo(() => [mapImage(data.map), ...data.players.map((p) => (p.god ? godImage(p.god) : null))], [data])
  return <ShareReport draw={draw} fileName={`replay-${prettyMap(report.map)}`} art={art} />
}
