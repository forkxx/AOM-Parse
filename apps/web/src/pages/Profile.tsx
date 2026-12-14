import { useState } from 'react'
import { readReplay, type Replay } from '@aom-parse/parser'
import { MatchReport } from '../MatchReport'
import { parseProfileId } from '../profileId'
import { BlockedError, downloadReplay, fetchLeaderboardRows, groupMatches, LEADERBOARDS, replayLink, type Match, type MatchRow } from '../aomstats'
import { duration } from './Analyze'
import { useToast } from '../ui/Toast'
import { MatchSkeletons } from '../ui/Skeleton'
import { GodPortrait } from '../ui/gods'
import { MapThumb } from '../ui/MapThumb'

type ReplayState = { status: 'loading' } | { status: 'done'; replay: Replay } | { status: 'error'; message: string; blocked: boolean }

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
  const toast = useToast()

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
      const found = groupMatches(page).length
      if (!more) toast(found ? 'success' : 'info', found ? `${found} partidas carregadas` : 'Nenhuma partida encontrada', `Perfil ${id} no aomstats.`)
      else if (!found) toast('info', 'Não há partidas mais antigas')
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
      const replay = await readReplay(await downloadReplay(file))
      next = { status: 'done', replay }
    } catch (err) {
      toast('error', 'Não foi possível abrir o replay', err instanceof Error ? err.message : String(err))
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
          placeholder="Link do aomstats.io ou do aom.gg, ou o número do perfil"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button className={`button${loading && !matches.length ? ' loading' : ''}`} type="submit" disabled={!id || loading}>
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

      {loading && !matches.length && <MatchSkeletons />}

      {matches.map((m) => (
        <MatchCard key={m.id} match={m} me={loadedFor} replays={replays} onAnalyze={analyze} />
      ))}

      {loading && matches.length > 0 && <MatchSkeletons count={2} />}

      {loadedFor && matches.length > 0 && Object.values(cursors).some((c) => c != null) && (
        <button className={`button secondary${loading ? ' loading' : ''}`} disabled={loading} onClick={() => void load(true)}>
          {loading ? 'Carregando…' : 'Carregar mais antigas'}
        </button>
      )}
    </>
  )
}

function MatchCard({
  match,
  me,
  replays,
  onAnalyze,
}: {
  match: Match
  me: number | null
  replays: Record<string, ReplayState>
  onAnalyze: (file: string) => void
}) {
  const teams = new Map<string, Match['players']>()
  for (const p of match.players) {
    const key = p.team == null ? '?' : String(p.team)
    teams.set(key, [...(teams.get(key) ?? []), p])
  }
  // Resultado do ponto de vista do perfil buscado.
  const mine = match.players.find((p) => p.profileId === me)
  const result = mine?.win == null ? null : mine.win ? 'win' : 'loss'
  const mode = match.leaderboard != null ? (LEADERBOARDS.find((lb) => lb.id === match.leaderboard)?.label ?? `ranking ${match.leaderboard}`) : null

  return (
    <article className={`match${result ? ` ${result}` : ''}`}>
      <MapThumb name={mapLabel(match.map)} />
      <div>
        <div className="match-title">
          {mapLabel(match.map)}
          {result && <span className={`result-pill ${result}`}>{result === 'win' ? 'Vitória' : 'Derrota'}</span>}
        </div>
        <div className="match-meta">
          {dateFmt.format(new Date(match.start * 1000))}
          {mode && ` · ${mode}`}
          {match.description && match.leaderboard === 0 && ` · ${match.description}`} ·{' '}
          <a href={`https://aomstats.io/match/${match.id}`}>ID {match.id}</a>
        </div>
        <div className="versus">
          {[...teams.values()].map((team, i) => (
            <span key={i} className="side">
              {i > 0 && <em>vs</em>}
              {team.map((p) => (
                <span key={p.profileId} className={`p${p.win ? ' won' : ''}`} title={p.god ? `${p.name} (${p.god})` : p.name}>
                  <GodPortrait god={p.god} small />
                  <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a>
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>
      <div className="match-side">
        {match.duration != null && (
          <span>
            <b>{duration(match.duration)}</b>
            duração
          </span>
        )}
      </div>

      <div className="match-body">
        {match.replays.length === 0 ? (
          <p className="muted">Sem replay no aomstats para esta partida.</p>
        ) : (
          <div className="actions">
            {match.replays.map((file, i) => {
              const state = replays[file]
              const loading = state?.status === 'loading'
              return (
                <span key={file} className="replay-actions">
                  <button className={`button${loading ? ' loading' : ''}`} disabled={loading} onClick={() => onAnalyze(file)}>
                    {loading ? 'Baixando…' : match.replays.length > 1 ? `Analisar replay ${i + 1}` : 'Analisar replay'}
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
              <MatchReport replay={state.replay} />
            </div>
          )
        })}
      </div>
    </article>
  )
}

function ErrorBox({ message, blocked, file }: { message: string; blocked: boolean; file?: string }) {
  return (
    <section className={`notice${blocked ? '' : ' error'}`}>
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
