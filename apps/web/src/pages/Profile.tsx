import { useState } from 'react'
import { readReplay, readReplayOverview, type ReplayOverview } from '@aom-parse/parser'
import { parseProfileId } from '../profileId'
import { BlockedError, downloadReplay, fetchLeaderboardRows, groupMatches, LEADERBOARDS, replayLink, type Match, type MatchRow } from '../aomstats'
import { duration, Overview } from './Analyze'

type ReplayState = { status: 'loading' } | { status: 'done'; overview: ReplayOverview } | { status: 'error'; message: string; blocked: boolean }

const dateFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

function mapLabel(map: string) {
  return map.replace(/^rm_/, '').replace(/_/g, ' ') || '?'
}

export function Profile() {
  const [input, setInput] = useState('')
  const id = parseProfileId(input)
  const [rows, setRows] = useState<MatchRow[]>([])
  const [loadedFor, setLoadedFor] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<{ message: string; blocked: boolean } | null>(null)
  /** Por ranking: `before` da próxima página, ou null quando acabou. */
  const [cursors, setCursors] = useState<Record<number, number | null>>({})
  const [replays, setReplays] = useState<Record<string, ReplayState>>({})

  const matches = groupMatches(rows)

  async function load(more: boolean) {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      // Cada ranking pagina sozinho: um cursor global pularia partidas do ranking com menos jogos.
      const targets = LEADERBOARDS.filter((lb) => !more || cursors[lb.id] != null)
      const pages = await Promise.all(
        targets.map((lb) => fetchLeaderboardRows(id, lb.id, more ? (cursors[lb.id] ?? undefined) : undefined)),
      )
      const next: Record<number, number | null> = more ? { ...cursors } : {}
      targets.forEach((lb, i) => {
        const starts = (pages[i] ?? []).map((r) => r.startgametime).filter((t) => t > 0)
        next[lb.id] = starts.length ? Math.min(...starts) - 1 : null
      })
      setCursors(next)
      const page = pages.flat()
      setRows(more ? [...rows, ...page] : page)
      setLoadedFor(id)
      if (!more) setReplays({})
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : String(err), blocked: err instanceof BlockedError })
    } finally {
      setLoading(false)
    }
  }

  async function analyze(file: string) {
    setReplays((r) => ({ ...r, [file]: { status: 'loading' } }))
    let next: ReplayState
    try {
      const bytes = await downloadReplay(file)
      const overview = await readReplay(bytes).catch(() => readReplayOverview(bytes))
      next = { status: 'done', overview }
    } catch (err) {
      next = { status: 'error', message: err instanceof Error ? err.message : String(err), blocked: err instanceof BlockedError }
    }
    setReplays((r) => ({ ...r, [file]: next }))
  }

  return (
    <>
      <h1>Perfil do AOM Stats</h1>
      <p>
        Cole o link de um perfil do <a href="https://aomstats.io">aomstats.io</a>. O AOM Parse lista as partidas recentes
        do jogador e baixa do próprio aomstats o replay de cada uma para analisar no seu navegador.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void load(false)
        }}
      >
        <input
          className="text"
          placeholder="https://aomstats.io/profile/1073767491"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button className="button" type="submit" disabled={!id || loading}>
          {loading && !matches.length ? 'Buscando…' : 'Buscar partidas'}
        </button>
      </form>
      {input && !id && <p>Não reconheci um id de perfil nesse texto.</p>}

      {error && <ErrorBox {...error} />}

      {loadedFor && (
        <p className="muted">
          {matches.length} partidas de <a href={`https://aomstats.io/profile/${loadedFor}`}>{loadedFor}</a>.
          {matches.length > 0 && ' Quando mais de um jogador enviou o replay, aparece um botão para cada arquivo.'}
        </p>
      )}

      {matches.map((m) => (
        <MatchCard key={m.id} match={m} replays={replays} onAnalyze={analyze} />
      ))}

      {loadedFor && matches.length > 0 && Object.values(cursors).some((c) => c != null) && (
        <button className="button secondary" disabled={loading} onClick={() => void load(true)}>
          {loading ? 'Carregando…' : 'Carregar mais antigas'}
        </button>
      )}
    </>
  )
}

function MatchCard({
  match,
  replays,
  onAnalyze,
}: {
  match: Match
  replays: Record<string, ReplayState>
  onAnalyze: (file: string) => void
}) {
  const teams = new Map<string, Match['players']>()
  for (const p of match.players) {
    const key = p.team == null ? '?' : String(p.team)
    teams.set(key, [...(teams.get(key) ?? []), p])
  }

  return (
    <article className="card result">
      <div className="match-head">
        <h2>{mapLabel(match.map)}</h2>
        <span className="muted">
          {dateFmt.format(new Date(match.start * 1000))}
          {match.duration != null && ` · ${duration(match.duration)}`}
          {match.leaderboard != null && ` · ${LEADERBOARDS.find((lb) => lb.id === match.leaderboard)?.label ?? `ranking ${match.leaderboard}`}`}
          {match.description && match.leaderboard === 0 && ` · ${match.description}`} ·{' '}
          <a href={`https://aomstats.io/match/${match.id}`}>ID {match.id}</a>
        </span>
      </div>
      <p className="teams">
        {[...teams.values()].map((team, i) => (
          <span key={i}>
            {i > 0 && <span className="muted"> vs </span>}
            {team.map((p, j) => (
              <span key={p.profileId}>
                {j > 0 && ', '}
                <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a>
                {p.god && <span className="muted"> ({p.god})</span>}
                {p.win === true && ' ✓'}
              </span>
            ))}
          </span>
        ))}
      </p>

      {match.replays.length === 0 ? (
        <p className="muted">Sem replay no aomstats para esta partida.</p>
      ) : (
        <div className="actions">
          {match.replays.map((file, i) => {
            const state = replays[file]
            return (
              <span key={file} className="replay-actions">
                <button className="button" disabled={state?.status === 'loading'} onClick={() => onAnalyze(file)}>
                  {state?.status === 'loading' ? 'Baixando…' : match.replays.length > 1 ? `Analisar replay ${i + 1}` : 'Analisar replay'}
                </button>
                <a className="button secondary" href={replayLink(file)} download>
                  Baixar
                </a>
              </span>
            )
          })}
        </div>
      )}

      {match.replays.map((file) => {
        const state = replays[file]
        if (!state || state.status === 'loading') return null
        if (state.status === 'error') return <ErrorBox key={file} message={state.message} blocked={state.blocked} file={file} />
        return (
          <div key={file} className="replay-result">
            <Overview overview={state.overview} />
          </div>
        )
      })}
    </article>
  )
}

function ErrorBox({ message, blocked, file }: { message: string; blocked: boolean; file?: string }) {
  return (
    <section className="notice">
      {blocked ? (
        <>
          <strong>O navegador não conseguiu falar com o aomstats.io.</strong> Provavelmente o site deles não libera
          acesso direto de outros sites (CORS). Enquanto isso não for resolvido,{' '}
          {file ? (
            <>
              <a href={replayLink(file)} download>
                baixe o replay
              </a>{' '}
              e arraste o arquivo em <a href="#/analisar">Analisar replay</a>.
            </>
          ) : (
            <>
              baixe os replays pela página do perfil no aomstats e arraste em <a href="#/analisar">Analisar replay</a>.
            </>
          )}
        </>
      ) : (
        <>
          <strong>Erro:</strong> {message}
        </>
      )}
    </section>
  )
}
