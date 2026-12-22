import { useEffect, useState } from 'react'
import { scoreProfiles, type ProfileFingerprint, type WeightProfile } from '@aom-parse/parser'
import { parseProfileId } from './profileId'
import { fetchBehaviorIndex, searchDb, similarInDb, type BehaviorAccount, type DbAccount, type DbSimilar } from './aomstats'
import { useWeightProfile, WeightProfilePicker } from './weightProfile'
import { RegionLine } from './RegionEvidence'
import { MODERATE, STRONG } from './smurfInsights'
import { isWatched, MAX_WATCHED, unwatch, watch } from './watchlist'

/**
 * Smurf Detector pelo banco (padrão; docs/analise-pelo-banco.md): busca um jogador entre as contas guardadas e mostra
 * as mais parecidas com ele entre todas, calculadas uma vez por dia.
 */

const MIN_REPLAYS = 3

const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)
const cls = (s: number) => (s >= STRONG ? 'strong' : s >= MODERATE ? 'moderate' : 'weak')
const day = (unix: number) => new Date(unix * 1000).toLocaleDateString('pt-BR')

export function SmurfDbSearch({
  onCompare,
  onLive,
  busy,
}: {
  /** Compara duas contas em detalhe (carrega as impressões digitais delas na análise abaixo). */
  onCompare: (ids: number[]) => void
  /** Analisa a conta ao vivo (aomstats, World's Edge e banco), para quando o banco ainda não tem o suficiente. */
  onLive: (id: number) => void
  busy: boolean
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<DbAccount[] | null>(null)
  const [target, setTarget] = useState<DbSimilar | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function search() {
    const term = (/[./]/.test(q) ? parseProfileId(q)?.toString() : null) ?? q.trim()
    if (!term) return
    setLoading(true)
    setError(null)
    setTarget(null)
    try {
      const { results } = await searchDb(term)
      setResults(results)
      if (results.length === 1) await pick(results[0]!.profile_id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function pick(id: number) {
    setLoading(true)
    setError(null)
    try {
      setTarget(await similarInDb(id))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="db-search">
      <h2>Buscar no banco</h2>
      <p className="muted">
        Procure um jogador pelo nome, id ou link do aomstats. O resultado são as contas mais parecidas com ele entre todas
        as que o nosso banco guarda (veja a aba <a href="#/coletas">Coletas</a>), mesmo as que o aomstats já apagou.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          void search()
        }}
      >
        <input className="text" placeholder="Nome, id ou link do aomstats.io / aom.gg" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`button${loading ? ' loading' : ''}`} type="submit" disabled={!q.trim() || loading}>
          {loading ? 'Buscando…' : 'Buscar'}
        </button>
      </form>
      {error && <p className="notice error">Não deu para buscar no banco: {error}</p>}

      {results && !target && (
        results.length === 0 ? (
          <p className="notice warning">
            Nenhuma conta com esse nome ou id no banco ainda. Use "Comparar contas específicas" abaixo para analisar ao vivo,
            ou envie replays dela.
          </p>
        ) : (
          <ul className="report-list">
            {results.map((r) => (
              <li key={r.profile_id}>
                <button className="linklike" onClick={() => void pick(r.profile_id)}>
                  {r.name ?? r.profile_id}
                </button>
                <span className="muted">
                  perfil {r.profile_id} · {r.replays} partida(s) no banco
                </span>
              </li>
            ))}
          </ul>
        )
      )}

      {target && <DbResult t={target} onCompare={onCompare} onLive={onLive} busy={busy} onBack={() => setTarget(null)} />}
    </section>
  )
}

type SimilarRow = DbSimilar['similar'][number]

const asProfile = ([id, name, , features]: BehaviorAccount): ProfileFingerprint => ({ key: String(id), profileId: id, name, replays: [], civs: new Map(), features })

/**
 * A lista do banco é calculada uma vez por dia com o perfil Padrão. Com outro perfil, as contas são comparadas de novo
 * aqui no navegador, com o índice de comportamento que o site já baixa (sem os deuses e sem o trecho dos 10 primeiros
 * minutos, que o índice não guarda).
 */
function useRerank(t: DbSimilar, weights: WeightProfile | undefined) {
  const [state, setState] = useState<{ key: string; list: SimilarRow[] | null; error: string | null } | null>(null)
  const key = `${t.profileId}|${weights?.id ?? ''}`
  useEffect(() => {
    if (!weights || !t.profile || !t.similar.length) return
    let alive = true
    fetchBehaviorIndex()
      .then(({ accounts }) => {
        const me = accounts.find((a) => a[0] === t.profileId)
        if (!me) throw new Error('a conta ainda não está no índice de comportamento')
        const mine = asProfile(me)
        const known = new Map(t.similar.map((s) => [s.other_id, s]))
        const scored: { acc: BehaviorAccount; score: number }[] = []
        for (const acc of accounts) if (acc[0] !== t.profileId) scored.push({ acc, score: scoreProfiles(mine, asProfile(acc), { behaviorOnly: true, profile: weights }) })
        scored.sort((x, y) => y.score - x.score)
        const list = scored.slice(0, 20).map(({ acc, score }, rank): SimilarRow => {
          const k = known.get(acc[0])
          return { rank, other_id: acc[0], score, together: k?.together ?? 0, name: acc[1], replays: acc[2], uploads: k?.uploads ?? null, last_match: k?.last_match ?? null, self_score: k?.self_score ?? null }
        })
        if (alive) setState({ key, list, error: null })
      })
      .catch((err: unknown) => alive && setState({ key, list: null, error: err instanceof Error ? err.message : String(err) }))
    return () => {
      alive = false
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!weights) return { list: t.similar, loading: false, error: null }
  if (state?.key !== key) return { list: [], loading: true, error: null }
  return { list: state.list ?? t.similar, loading: false, error: state.error }
}

function DbResult({
  t,
  onCompare,
  onLive,
  onBack,
  busy,
}: {
  t: DbSimilar
  onCompare: (ids: number[]) => void
  onLive: (id: number) => void
  onBack: () => void
  busy: boolean
}) {
  const name = t.name ?? String(t.profileId)
  const few = t.storedReplays < MIN_REPLAYS
  const notComputed = !few && (!t.profile || t.similar.length === 0)
  const weights = useWeightProfile()
  const rr = useRerank(t, weights)
  return (
    <article className="card db-result">
      <h3>
        {name} <span className="muted">· perfil {t.profileId} · {t.storedReplays} partida(s) no banco</span>
      </h3>
      {t.profile?.self_score != null && (
        <p className="muted">
          Ele com ele mesmo: <strong>{pct(t.profile.self_score)}</strong>. É a referência do que é "mesma pessoa" para esta
          conta.
        </p>
      )}

      {t.storedReplays > 0 && <RegionLine r={t.region} />}

      {t.storedReplays === 0 ? (
        <p className="notice warning no-replays">
          <strong>Não há replays desta conta no banco.</strong> Envie alguns replays dela no campo "Enviar replays" abaixo
          (eles também entram no banco) ou analise ao vivo pelo aomstats.
        </p>
      ) : few ? (
        <p className="notice warning">
          <strong>Poucas partidas no banco ({t.storedReplays}).</strong> A comparação com o banco precisa de pelo menos{' '}
          {MIN_REPLAYS}. Envie mais replays dela ou analise ao vivo: o site lê os replays dela no aomstats e no aom.gg (World's Edge) e mostra o padrão de comportamento e as contas mais parecidas.
        </p>
      ) : notComputed ? (
        <p className="notice info">
          <strong>Banco em formação.</strong> Esta conta entrou depois do último cálculo
          {t.computedAt ? ` (${day(t.computedAt)})` : ''}; a lista de parecidas sai no próximo, uma vez por dia. Enquanto
          isso, analise ao vivo.
        </p>
      ) : null}

      {t.similar.length > 0 && (
        <>
          <WeightProfilePicker />
          <p className="muted">
            Mais parecidas entre {t.compared?.toLocaleString('pt-BR') ?? '?'} contas do banco (cálculo de{' '}
            {t.computedAt ? day(t.computedAt) : '?'}
            {weights && !rr.error ? `, refeito aqui com o perfil ${weights.label}, sem os deuses e sem o trecho dos 10 primeiros minutos` : ''}). Clique em uma
            para comparar em detalhe.
          </p>
          {rr.error && (
            <p className="notice warning">
              Não deu para refazer a lista com o perfil {weights?.label} ({rr.error}). Abaixo está a lista do Padrão.
            </p>
          )}
          {rr.loading && <p className="muted">Comparando de novo com o perfil {weights?.label}…</p>}
          <ul className="bars db-bars">
            {rr.list.slice(0, 15).map((s) => (
              <li key={s.other_id}>
                <button className="linklike bar-label" disabled={busy} onClick={() => onCompare([t.profileId, s.other_id])}>
                  {s.name ?? s.other_id} <span className="muted">({s.replays ?? '?'})</span>
                  {s.together > 0 && <span className="muted"> · jogaram juntos {s.together}×</span>}
                  {s.uploads ? <span className="muted"> · {s.uploads} enviada(s)</span> : null}
                </button>
                <span className="bar">
                  <span className={`fill ${cls(s.score)}`} style={{ width: pct(s.score) }} />
                </span>
                <span className="bar-value">{pct(s.score)}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            "Jogaram juntos" conta contra serem a mesma pessoa. A nota usa os mesmos limiares da calibração: 70% ou mais é
            muito parecido; de 60% a 70%, quase todos os pares ainda são de pessoas diferentes.
          </p>
        </>
      )}

      <div className="row">
        <button className="button secondary" disabled={busy} onClick={() => onLive(t.profileId)}>
          Analisar ao vivo (aomstats, aom.gg e banco)
        </button>
        <WatchButton t={t} />
        <button className="linklike" onClick={onBack}>
          Voltar à busca
        </button>
      </div>
    </article>
  )
}

/** Vigiar a conta: o Smurf Detector avisa quando aparecer uma conta parecida nova (lista no aparelho). */
function WatchButton({ t }: { t: DbSimilar }) {
  const [on, setOn] = useState(() => isWatched(t.profileId))
  const [full, setFull] = useState(false)
  if (on)
    return (
      <button className="button secondary" onClick={() => (unwatch(t.profileId), setOn(false))}>
        Vigiando · parar
      </button>
    )
  return (
    <button
      className="button secondary"
      title="Avisa aqui no Smurf Detector quando aparecer uma conta parecida nova"
      onClick={() => {
        const ok = watch(t.profileId, t.name ?? String(t.profileId), t.similar.map((s) => s.other_id))
        setOn(ok)
        setFull(!ok)
      }}
    >
      {full ? `Limite de ${MAX_WATCHED} contas vigiadas` : 'Vigiar esta conta'}
    </button>
  )
}
