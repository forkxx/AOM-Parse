import { useEffect, useState } from 'react'
import { similarInDb, type DbSimilar } from './aomstats'
import { loadWatched, markSeen, newSimilar, unwatch, WATCH_EVENT, type Watched } from './watchlist'
import './smurf.css'

const pct = (x: number) => `${Math.round(x * 100)}%`

/** Quadro "Contas vigiadas" no topo do Smurf Detector: o que entrou na lista de parecidas desde a última olhada. */
export function WatchList({ onCompare, busy }: { onCompare: (ids: number[]) => void; busy: boolean }) {
  const [list, setList] = useState<Watched[]>(loadWatched)
  const [data, setData] = useState<Record<number, DbSimilar | 'erro'>>({})

  useEffect(() => {
    const onChange = () => setList(loadWatched())
    window.addEventListener(WATCH_EVENT, onChange)
    return () => window.removeEventListener(WATCH_EVENT, onChange)
  }, [])

  const ids = list.map((w) => w.id).join(',')
  useEffect(() => {
    let alive = true
    for (const w of list)
      similarInDb(w.id).then(
        (d) => alive && setData((x) => ({ ...x, [w.id]: d })),
        () => alive && setData((x) => ({ ...x, [w.id]: 'erro' })),
      )
    return () => {
      alive = false
    }
  }, [ids]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!list.length) return null
  return (
    <section className="card watchlist">
      <h2>Contas vigiadas</h2>
      <ul className="watch-items">
        {list.map((w) => {
          const d = data[w.id]
          const similar = d && d !== 'erro' ? d.similar : []
          const fresh = newSimilar(
            w,
            similar.map((s) => s.other_id),
          )
          return (
            <li key={w.id}>
              <div className="row">
                <strong>{w.name}</strong>
                {!d ? (
                  <span className="muted">verificando…</span>
                ) : d === 'erro' ? (
                  <span className="muted">não deu para verificar agora</span>
                ) : fresh.length ? (
                  <span className="pill warn">
                    {fresh.length} {fresh.length === 1 ? 'nova parecida' : 'novas parecidas'}
                  </span>
                ) : (
                  <span className="muted">nada novo</span>
                )}
                <span className="spacer" />
                {fresh.length > 0 && (
                  <button className="linklike" onClick={() => markSeen(w.id, similar.map((s) => s.other_id))}>
                    Marcar como visto
                  </button>
                )}
                <button className="linklike" onClick={() => unwatch(w.id)}>
                  Parar de vigiar
                </button>
              </div>
              {fresh.length > 0 && (
                <ul className="watch-new">
                  {similar
                    .filter((s) => fresh.includes(s.other_id))
                    .map((s) => (
                      <li key={s.other_id}>
                        <button className="linklike" disabled={busy} onClick={() => onCompare([w.id, s.other_id])}>
                          {s.name ?? s.other_id}
                        </button>{' '}
                        <span className="muted">
                          {pct(s.score)} · {s.replays ?? '?'} partidas
                        </span>
                      </li>
                    ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
      <p className="muted small">A lista fica só neste aparelho. A lista de parecidas é recalculada uma vez por dia.</p>
    </section>
  )
}
