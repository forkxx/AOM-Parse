import { prettyName, summarizeReplay, type MatchSummary, type PlayerSummary, type Replay } from '@aom-parse/parser'
import { duration, Overview } from './pages/Analyze'
import { ReplayCharts } from './ReplayCharts'
import { GodPortrait, PantheonSeal } from './ui/gods'

/** Cores dos jogadores na ordem do replay (as mesmas do gráfico). */
export const COLORS = ['#4c8dff', '#ff5a52', '#3fc98a', '#e0b04a', '#b07cff', '#ff8ad8', '#5fd3e6', '#c9c9c9']

const mmss = (secs: number) => duration(Math.max(0, secs))
const fmt = (n: number) => Math.round(n).toLocaleString('pt-BR')

/** Resumo da partida no estilo do aomstats, com os detalhes técnicos recolhidos no fim. */
export function MatchReport({ replay }: { replay: Replay }) {
  let summary: MatchSummary | null = null
  let failure: string | null = null
  try {
    summary = summarizeReplay(replay)
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }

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
          <ReplayCharts replay={replay} summary={summary} colors={COLORS} />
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
