import { prettyName, summarizeReplay, type MatchSummary, type PlayerSummary, type Replay } from '@aom-parse/parser'
import { useCallback, useMemo } from 'react'
import { duration, Overview } from './pages/Analyze'
import { ShareReport, type ReportDrawer } from './share/ShareReport'
import { drawReplayReport, prettyMap, type ReplayCardData } from './share/replayReport'

/** Cores dos jogadores na ordem do replay (as mesmas do gráfico). */
const COLORS = ['#4c8dff', '#ff5a52', '#3fc98a', '#e0b04a', '#b07cff', '#ff8ad8', '#5fd3e6', '#c9c9c9']

const mmss = (secs: number) => duration(Math.max(0, secs))
const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR')

/** Resumo da partida no estilo do aomstats, com os detalhes técnicos recolhidos no fim. */
export function MatchReport({ replay }: { replay: Replay }) {
  // Memorizado para as imagens de compartilhar não serem redesenhadas a cada render.
  const { summary, failure } = useMemo(() => {
    try {
      return { summary: summarizeReplay(replay) as MatchSummary | null, failure: null }
    } catch (err) {
      return { summary: null, failure: err instanceof Error ? err.message : String(err) }
    }
  }, [replay])

  return (
    <div className="report">
      <dl className="stats">
        <div>
          <dt>Mapa</dt>
          <dd className="capitalize">{prettyName(replay.map.replace(/^rm_/, '')) || '?'}</dd>
        </div>
        <div>
          <dt>Duração</dt>
          <dd>{mmss(replay.envelope.durationSecs)}</dd>
        </div>
        <div>
          <dt>Patch (build)</dt>
          <dd>{replay.build?.number ?? '?'}</dd>
        </div>
      </dl>

      {failure && <p className="error">Não deu para montar o resumo: {failure}</p>}
      {replay.commands.error && (
        <p className="muted">
          Parte do replay não pôde ser lida ({replay.commands.error}); os números abaixo cobrem até onde a leitura foi.
        </p>
      )}

      {summary && (
        <>
          <div className="player-grid">
            {summary.players.map((s, i) => (
              <PlayerCard key={s.player} replay={replay} summary={summary!} s={s} color={COLORS[i % COLORS.length]!} />
            ))}
          </div>
          <EapmChart replay={replay} summary={summary} />
          <ReplayShare replay={replay} summary={summary} />
        </>
      )}

      <details className="tech-details">
        <summary>Detalhes técnicos</summary>
        <Overview overview={replay} />
      </details>
    </div>
  )
}

function PlayerCard({ replay, summary, s, color }: { replay: Replay; summary: MatchSummary; s: PlayerSummary; color: string }) {
  const p = replay.players.find((x) => x.id === s.player)
  const god = p ? (summary.gods[p.civId] ?? `civ ${p.civId}`) : '?'
  const traded = s.market.bought.food + s.market.bought.wood + s.market.sold.food + s.market.sold.wood > 0
  const buildings = s.buildings.filter((b) => !/^Wall/.test(b.name)).slice(0, 5)

  return (
    <section className="player-card" style={{ borderTopColor: color }}>
      <header>
        <h3>
          {p?.profileId ? <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a> : (p?.name ?? `Jogador ${s.player}`)}
        </h3>
        <span className="god">{god}</span>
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

function EapmChart({ replay, summary }: { replay: Replay; summary: MatchSummary }) {
  const W = 640
  const H = 200
  const pad = { l: 34, r: 10, t: 10, b: 24 }
  const minutes = Math.max(...summary.players.map((s) => s.eapmByMinute.length), 1)
  const max = Math.max(20, ...summary.players.flatMap((s) => s.eapmByMinute))
  const top = Math.ceil(max / 20) * 20
  const x = (i: number) => pad.l + (minutes <= 1 ? 0 : (i / (minutes - 1)) * (W - pad.l - pad.r))
  const y = (v: number) => H - pad.b - (v / top) * (H - pad.t - pad.b)
  const yTicks = [0, top / 2, top]
  const xStep = Math.max(1, Math.ceil(minutes / 10))

  return (
    <section className="chart">
      <h4>eAPM minuto a minuto</h4>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Gráfico de eAPM por minuto">
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {Array.from({ length: minutes }, (_, i) => i)
          .filter((i) => i % xStep === 0)
          .map((i) => (
            <text key={i} x={x(i)} y={H - 6} textAnchor="middle">
              {i}
            </text>
          ))}
        {summary.players.map((s, k) => (
          <polyline
            key={s.player}
            fill="none"
            stroke={COLORS[k % COLORS.length]}
            strokeWidth={2}
            points={s.eapmByMinute.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          />
        ))}
      </svg>
      <p className="legend">
        {summary.players.map((s, k) => (
          <span key={s.player}>
            <i style={{ background: COLORS[k % COLORS.length] }} />
            {replay.players.find((p) => p.id === s.player)?.name ?? `Jogador ${s.player}`}
          </span>
        ))}
        <span className="muted">minuto da partida →</span>
      </p>
    </section>
  )
}

/** Imagens da partida para as redes (stories, 1:1 e 16:9), com os números do resumo. */
function ReplayShare({ replay, summary }: { replay: Replay; summary: MatchSummary }) {
  const data = useMemo<ReplayCardData>(
    () => ({
      map: replay.map,
      durationSecs: replay.envelope.durationSecs,
      build: replay.build?.number ?? null,
      players: summary.players.map((s) => {
        const p = replay.players.find((x) => x.id === s.player)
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
    [replay, summary],
  )
  const draw = useCallback<ReportDrawer>((ctx, f, assets) => drawReplayReport(ctx, f, data, assets), [data])
  return <ShareReport draw={draw} fileName={`replay-${prettyMap(replay.map)}`} />
}
