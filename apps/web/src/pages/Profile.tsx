import { useEffect, useMemo, useRef, useState } from 'react'
import {
  FINGERPRINT_VERSION,
  KNOWN_CIVS,
  aggregateFingerprints,
  type ReplayFingerprint,
} from '@aom-parse/parser'
import { MatchReport } from '../MatchReport'
import { parseProfileId } from '../profileId'
import {
  BlockedError,
  downloadMatchReplay,
  cutWarning,
  fetchAllMatchRows,
  fetchLeaderboardRows,
  fetchStoredHistory,
  fetchWorldsEdgeRows,
  groupMatches,
  LEADERBOARDS,
  replayLink,
  trackProfile,
  worldsEdgeAvailable,
  type Match,
  type MatchRow,
} from '../aomstats'
import { BehaviorReport } from '../BehaviorReport'
import { duration } from '../duration'
import { useToast } from '../ui/Toast'
import { MatchSkeletons } from '../ui/Skeleton'
import { GodPortrait } from '../ui/gods'
import { MapThumb } from '../ui/MapThumb'
import { savePrints } from '../savePrints'
import { readReplayLite, readerCount, startReading } from '../readReplay'
import { prefetchInOrder } from '../prefetch'
import type { ReplayLite } from '../replayLite'

type ReplayState = { status: 'loading' } | { status: 'done'; replay: ReplayLite } | { status: 'error'; message: string; blocked: boolean }

const dateFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** Replay do perfil buscado já lido (no navegador ou no banco), com a data da partida para ordenar. */
type Print = { matchId: number; start: number; data: ReplayFingerprint }
type Build = { running: boolean; done: number; total: number; fromWe: number; fromDb: number; failed: number }
/** Chave de um replay na tela: o arquivo do aomstats, ou `we:<partida>` quando só a World's Edge tem. */
const weKey = (id: number) => `we:${id}`
/** "Todos" no seletor de replays do perfil. */
const ALL = 0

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
  /** Avisos de uma das fontes quando a outra respondeu. */
  const [warnings, setWarnings] = useState<string[]>([])
  /** Por ranking: `before` da próxima página, ou null quando acabou. */
  const [cursors, setCursors] = useState<Record<number, number | null>>({})
  const [replays, setReplays] = useState<Record<string, ReplayState>>({})
  /** Partidas com replay na World's Edge (a fonte do aom.gg) que o aomstats não tem. */
  const [weAvail, setWeAvail] = useState<Set<number>>(new Set())
  const [prints, setPrints] = useState<Record<number, Print>>({})
  const [civNames, setCivNames] = useState<Record<number, string>>({})
  const [limit, setLimit] = useState(10)
  /** Partidas já listadas na busca de "Todos" (some quando a lista termina). */
  const [paging, setPaging] = useState<number | null>(null)
  const cancelRef = useRef(false)
  // Saiu da página: para de baixar replays.
  useEffect(() => () => void (cancelRef.current = true), [])
  const [build, setBuild] = useState<Build | null>(null)

  const matches = useMemo(() => groupMatches(rows), [rows])
  const [shownCount, setShownCount] = useState(20)
  const toast = useToast()

  function learnGods(replay: ReplayLite, match?: Match) {
    const learned: Record<number, string> = {}
    for (const p of replay.players) {
      const god = match?.players.find((x) => x.profileId === p.profileId && x.fromAomstats !== false)?.god
      if (god && !/^\d+$/.test(god)) learned[p.civId] = god
    }
    if (Object.keys(learned).length) setCivNames((c) => ({ ...c, ...learned }))
  }

  /** Guarda a impressão digital do perfil buscado neste replay. */
  function keepPrint(replay: ReplayLite, match: Match, profileId: number): boolean {
    const prints = replay.prints
    // Todos os jogadores da partida entram no banco também (o arquivo, não).
    void savePrints(replay, match.start, match.id, prints)
    const mine = prints.find((f) => f.profileId === profileId)
    if (!mine) return false
    setPrints((p) => ({ ...p, [match.id]: { matchId: match.id, start: match.start, data: mine } }))
    return true
  }

  /**
   * Monta o perfil do jogador: lê os replays mais recentes que ainda faltam (aomstats ou World's Edge) até ter `want`
   * replays analisados, contando os que já vieram do banco.
   */
  async function buildProfile(profileId: number, list: Match[], have: Set<number>, available: Set<number>, want: number) {
    const todo = list.filter((m) => !have.has(m.id) && (m.replays.length > 0 || available.has(m.id))).slice(0, Math.max(0, want - have.size))
    const state: Build = { running: true, done: 0, total: todo.length, fromWe: 0, fromDb: have.size, failed: 0 }
    setBuild({ ...state })
    cancelRef.current = false
    // Os próximos replays já baixam e são lidos (um Worker por leitor do aparelho) enquanto o atual é usado.
    const fetchAndRead = async (x: Match) => {
      const d = await downloadMatchReplay(x)
      return { from: d.from, lite: startReading(d.bytes) }
    }
    for await (const { item: m, result, error } of prefetchInOrder(todo, fetchAndRead, { ahead: readerCount() + 1, stop: () => cancelRef.current })) {
      if (cancelRef.current) break
      try {
        if (error) throw error
        const { lite, from } = result!
        const replay = await lite
        learnGods(replay, m)
        if (keepPrint(replay, m, profileId)) {
          state.done++
          if (from === 'worldsedge') state.fromWe++
        } else state.failed++
      } catch (err) {
        state.failed++
        if (err instanceof BlockedError) break
      }
      setBuild({ ...state })
    }
    state.running = false
    setBuild({ ...state })
  }

  async function load(more: boolean) {
    if (!id) return
    setLoading(true)
    setError(null)
    try {
      // Cada ranking pagina sozinho: um cursor global pularia partidas do ranking com menos jogos.
      const targets = LEADERBOARDS.filter((lb) => !more || cursors[lb.id] != null)
      // "Todos": a lista inteira do aomstats de uma vez (sem "Carregar mais antigas").
      const everything = !more && limit === ALL
      let cut: number[] = []
      const aomstats = (
        everything
          ? fetchAllMatchRows(id, { onPage: (n) => setPaging(n), onCut: (l) => (cut = l) }).then((rows) => [rows])
          : Promise.all(targets.map((lb) => fetchLeaderboardRows(id, lb.id, more ? (cursors[lb.id] ?? undefined) : undefined)))
      ).then(
        (pages) => ({ pages, error: null as unknown }),
        (error: unknown) => ({ pages: null, error }),
      )
      // A World's Edge (a lista do aom.gg) só dá as partidas recentes: entra na primeira busca.
      const we = more
        ? Promise.resolve({ rows: [] as MatchRow[], error: null as unknown })
        : fetchWorldsEdgeRows(id).then(
            (rows) => ({ rows, error: null as unknown }),
            (error: unknown) => ({ rows: [] as MatchRow[], error }),
          )
      const stored = more ? Promise.resolve(null) : fetchStoredHistory(id, limit === ALL ? 1000 : 50)
      const [a, w, db] = await Promise.all([aomstats, we, stored])
      if (a.error && (more || w.error)) throw a.error
      const notes: string[] = []
      if (a.error) notes.push(`O aomstats não respondeu (${describe(a.error)}). Mostrando só as partidas da World's Edge (aom.gg).`)
      if (w.error) notes.push(`A World's Edge (aom.gg) não respondeu (${describe(w.error)}). Mostrando só as partidas do aomstats.`)
      if (cut.length) notes.push(cutWarning(cut))
      setWarnings(more ? warnings : notes)

      const next: Record<number, number | null> = more ? { ...cursors } : {}
      setPaging(null)
      if (a.pages && !everything) {
        targets.forEach((lb, i) => {
          const starts = (a.pages[i] ?? []).map((r) => r.startgametime).filter((t) => t > 0)
          next[lb.id] = starts.length ? Math.min(...starts) - 1 : null
        })
      }
      setCursors(next)
      const page = [...(a.pages?.flat() ?? []), ...w.rows]
      const all = more ? [...rows, ...page] : page
      const list = groupMatches(all)
      const found = groupMatches(page)
      const onlyWe = found.filter((m) => !m.aomstats).length
      if (!more) {
        toast(
          found.length ? 'success' : 'info',
          found.length ? `${found.length} partidas carregadas` : 'Nenhuma partida encontrada',
          `Perfil ${id} no aomstats${onlyWe ? ` e ${onlyWe} só no aom.gg (World's Edge)` : " e no aom.gg (World's Edge)"}.`,
        )
      } else if (!found.length) toast('info', 'Não há partidas mais antigas')
      setRows(all)
      if (more) setShownCount((n) => n + 20)
      else setShownCount(20)
      setLoadedFor(id)
      if (more) {
        setLoading(false)
        return
      }
      setReplays({})
      trackProfile(id)

      // Replays do jogador que o banco já tem (lidos pelo coletor): entram no perfil sem baixar nada.
      const fromDb: Record<number, Print> = {}
      const starts = new Map([...list.map((m) => [m.id, m.start] as const), ...(db?.matches ?? []).map((m) => [m.match_id, m.start] as const)])
      const learned: Record<number, string> = {}
      for (const f of db?.fingerprints ?? []) {
        if (f.god && !/^\d+$/.test(f.god)) learned[f.civ_id] = f.god
        if (f.profile_id !== id || f.version !== FINGERPRINT_VERSION) continue
        fromDb[f.match_id] = { matchId: f.match_id, start: starts.get(f.match_id) ?? 0, data: f.data }
      }
      setCivNames((c) => ({ ...learned, ...c }))
      setPrints(fromDb)
      setLoading(false)

      // Partidas sem replay no aomstats: procura na World's Edge (as 30 mais recentes, de 10 em 10).
      const want = limit === ALL ? Number.POSITIVE_INFINITY : limit
      const absent = new Set(db?.absent)
      const missing = list.filter((m) => !m.replays.length && !absent.has(m.id)).slice(0, limit === ALL ? undefined : 30)
      let available = new Set<number>()
      if (missing.length) {
        try {
          available = await worldsEdgeAvailable(
            missing.map((m) => m.id),
            (n) => setWarnings((x) => [...x, `A World's Edge não respondeu para ${n} partidas; elas ficaram de fora.`]),
            id,
          )
        } catch (err) {
          setWarnings((x) => [...x, `Não deu para procurar replays na World's Edge (${describe(err)}).`])
        }
      }
      setWeAvail(available)
      const recent = Object.values(fromDb)
        .sort((x, y) => y.start - x.start)
        .slice(0, limit === ALL ? undefined : limit)
      await buildProfile(id, list, new Set(recent.map((p) => p.matchId)), available, want)
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : String(err), blocked: err instanceof BlockedError })
    } finally {
      setLoading(false)
    }
  }

  async function analyze(match: Match, file?: string) {
    const key = file ?? weKey(match.id)
    setReplays((r) => ({ ...r, [key]: { status: 'loading' } }))
    let next: ReplayState
    try {
      const { bytes } = await downloadMatchReplay(match, file)
      const replay = await readReplayLite(bytes, { report: true })
      learnGods(replay, match)
      if (loadedFor) keepPrint(replay, match, loadedFor)
      else void savePrints(replay, match.start, match.id)
      next = { status: 'done', replay }
    } catch (err) {
      toast('error', 'Não foi possível abrir o replay', err instanceof Error ? err.message : String(err))
      next = { status: 'error', message: err instanceof Error ? err.message : String(err), blocked: err instanceof BlockedError }
    }
    setReplays((r) => ({ ...r, [key]: next }))
  }

  const busy = build?.running ?? false

  return (
    <>
      <h1>Perfil do jogador</h1>
      <p>
        Cole o link de um perfil do <a href="https://aomstats.io">aomstats.io</a> ou do <a href="https://aom.gg">aom.gg</a> (as duas
        usam o mesmo número de perfil). O AOM Parse junta as partidas recentes das duas fontes: o aomstats e a World&apos;s Edge, a
        API oficial do jogo que o aom.gg usa. Depois lê os replays mais recentes no seu navegador e monta o perfil do jogador:
        teclas de grupo de controle, hábitos de comando e um cartão para compartilhar.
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
        <label className="muted small">
          Replays no perfil{' '}
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} disabled={loading || busy}>
            {[5, 10, 20, 30, 50, 100, ALL].map((n) => (
              <option key={n} value={n}>
                {n === ALL ? 'Todos' : n}
              </option>
            ))}
          </select>
        </label>
        <button className={`button${loading && !matches.length ? ' loading' : ''}`} type="submit" disabled={!id || loading || busy}>
          {loading && !matches.length ? 'Buscando…' : 'Buscar partidas'}
        </button>
      </form>
      {input && !id && <p>Não reconheci um id de perfil nesse texto.</p>}

      {error && <ErrorBox {...error} />}
      {warnings.map((w) => (
        <section key={w} className="notice">
          {w}
        </section>
      ))}

      {loadedFor && (
        <PlayerProfile
          profileId={loadedFor}
          matches={matches}
          prints={prints}
          civNames={civNames}
          build={build}
          limit={limit}
          onMore={() => void buildProfile(loadedFor, matches, new Set(Object.keys(prints).map(Number)), weAvail, limit === ALL ? Number.POSITIVE_INFINITY : Object.keys(prints).length + limit)}
          onCancel={() => (cancelRef.current = true)}
        />
      )}

      {loadedFor && (
        <p className="muted">
          {matches.length} partidas de <a href={`https://aomstats.io/profile/${loadedFor}`}>{loadedFor}</a> (
          <a href={`https://aom.gg/profile/${loadedFor}`}>no aom.gg</a>).
          {matches.length > 0 && ' Quando mais de um jogador enviou o replay ao aomstats, aparece um botão para cada arquivo.'}
        </p>
      )}

      {paging != null && <p className="muted">{paging} partidas encontradas no aomstats até agora…</p>}
      {loading && !matches.length && <MatchSkeletons />}

      {matches.slice(0, shownCount).map((m) => (
        <MatchCard key={m.id} match={m} me={loadedFor} replays={replays} we={weAvail.has(m.id)} onAnalyze={analyze} />
      ))}

      {matches.length > shownCount && (
        <button type="button" className="button secondary" onClick={() => setShownCount((n) => n + 20)}>
          Mostrar mais 20 (de {matches.length})
        </button>
      )}

      {loading && matches.length > 0 && <MatchSkeletons count={2} />}

      {loadedFor && matches.length > 0 && matches.length <= shownCount && Object.values(cursors).some((c) => c != null) && (
        <button className={`button secondary${loading ? ' loading' : ''}`} disabled={loading} onClick={() => void load(true)}>
          {loading ? 'Carregando…' : 'Carregar mais antigas'}
        </button>
      )}
    </>
  )
}

function describe(err: unknown) {
  return err instanceof Error ? err.message : String(err)
}

/** O perfil do jogador: teclas de grupo de controle, hábitos e números, somando os replays lidos, e o cartão. */
function PlayerProfile({
  profileId,
  matches,
  prints,
  civNames,
  build,
  limit,
  onMore,
  onCancel,
}: {
  profileId: number
  matches: Match[]
  prints: Record<number, Print>
  civNames: Record<number, string>
  build: Build | null
  limit: number
  onMore: () => void
  onCancel: () => void
}) {
  const list = useMemo(() => Object.values(prints).sort((a, b) => b.start - a.start), [prints])
  const profile = useMemo(() => (list.length ? aggregateFingerprints(String(profileId), list.map((p) => p.data)) : null), [list, profileId])
  const name = matches.flatMap((m) => m.players).find((p) => p.profileId === profileId)?.name ?? profile?.name ?? String(profileId)
  const godName = (civ: number) => civNames[civ] ?? KNOWN_CIVS[civ] ?? `Deus ${civ}`
  let wins = 0
  let losses = 0
  for (const m of matches) {
    const me = m.players.find((p) => p.profileId === profileId)
    if (me?.win === true) wins++
    else if (me?.win === false) losses++
  }
  const running = build?.running ?? false
  const canMore = !running && matches.some((m) => !prints[m.id] && m.replays.length > 0)

  return (
    <section className="card player-profile">
      <h2>{name}</h2>
      {running && build && (
        <>
          <p>
            Lendo replays para montar o perfil: {build.done + build.failed} de {build.total}
            {build.fromDb ? ` (mais ${build.fromDb} que o banco já tinha)` : ''}…{' '}
            <button className="linklike" onClick={onCancel}>
              Parar
            </button>
          </p>
          <div className="progress">
            <i style={{ width: `${build.total ? ((build.done + build.failed) / build.total) * 100 : 0}%` }} />
          </div>
        </>
      )}
      {!running && build && (
        <p>
          {list.length} replay{list.length === 1 ? '' : 's'} no perfil
          {[build.fromDb ? `${build.fromDb} do banco` : '', build.fromWe ? `${build.fromWe} da World's Edge (aom.gg)` : '', build.failed ? `${build.failed} não abriram` : '']
            .filter(Boolean)
            .join(', ')
            .replace(/^(.+)$/, ' ($1)')}
          .{' '}
          {canMore && (
            <button className="linklike" onClick={onMore}>
              {limit === ALL ? 'Ler o resto' : `Ler mais ${limit}`}
            </button>
          )}
        </p>
      )}
      {!profile && !running && <p>Nenhum replay deste jogador pôde ser lido, então não há perfil de hábitos.</p>}
      {profile && (
        <BehaviorReport
          profile={profile}
          profileId={profileId}
          name={name}
          wins={wins}
          losses={losses}
          godName={godName}
          starts={list.map((p) => p.start || null)}
          showShare={!running}
        />
      )}
    </section>
  )
}

function MatchCard({
  match,
  me,
  replays,
  we,
  onAnalyze,
}: {
  match: Match
  me: number | null
  replays: Record<string, ReplayState>
  /** A World's Edge tem o replay (o aomstats não). */
  we: boolean
  onAnalyze: (match: Match, file?: string) => void
}) {
  const keys = match.replays.length ? match.replays : we ? [weKey(match.id)] : []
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
      <MapThumb name={mapLabel(match.map)} map={match.map} />
      <div>
        <div className="match-title">
          {mapLabel(match.map)}
          {result && <span className={`result-pill ${result}`}>{result === 'win' ? 'Vitória' : 'Derrota'}</span>}
        </div>
        <div className="match-meta">
          {dateFmt.format(new Date(match.start * 1000))}
          {mode && ` · ${mode}`}
          {match.description && match.leaderboard === 0 && ` · ${match.description}`} ·{' '}
          {match.aomstats ? <a href={`https://aomstats.io/match/${match.id}`}>ID {match.id}</a> : <>ID {match.id} · só no aom.gg</>}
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
        {keys.length === 0 ? (
          <p className="muted">Sem replay no aomstats nem na World&apos;s Edge (aom.gg) para esta partida.</p>
        ) : (
          <div className="actions">
            {keys.map((key, i) => {
              const state = replays[key]
              const loading = state?.status === 'loading'
              const fromWe = key === weKey(match.id)
              return (
                <span key={key} className="replay-actions">
                  <button className={`button${loading ? ' loading' : ''}`} disabled={loading} onClick={() => onAnalyze(match, fromWe ? undefined : key)}>
                    {loading ? 'Baixando…' : keys.length > 1 ? `Analisar replay ${i + 1}` : 'Analisar replay'}
                  </button>
                  {fromWe ? (
                    <span className="muted small">da World&apos;s Edge (aom.gg)</span>
                  ) : (
                    <a className="button secondary" href={replayLink(key)} download>
                      Baixar
                    </a>
                  )}
                </span>
              )
            })}
          </div>
        )}

        {keys.map((key) => {
          const state = replays[key]
          if (!state || state.status === 'loading') return null
          if (state.status === 'error') return <ErrorBox key={key} message={state.message} blocked={state.blocked} file={key.startsWith('we:') ? undefined : key} />
          return (
            <div key={key} className="replay-result">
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
