import { useEffect, useState } from 'react'
import { AOMSTATS, BASE } from './aomstats'
import { MODERATE, STRONG } from './smurfInsights'

interface Pair {
  a: number
  b: number
  nameA: string
  nameB: string
  replaysA: number
  replaysB: number
  score: number
  /** Falta nos cálculos feitos antes de 22/12/2026, cuja nota não tinha a constância. */
  chance?: number | null
}

const pct = (x: number) => `${Math.round(x * 100)}%`
const cls = (s: number) => (s >= STRONG ? 'ok' : s >= MODERATE ? 'warn' : 'muted')
const day = (unix: number) => new Date(unix * 1000).toLocaleDateString('pt-BR')

/**
 * Os pares de nota mais alta do banco inteiro (cálculo diário), entre contas com pelo menos 5 partidas que nunca
 * estiveram na mesma partida. Mostra casos que ninguém pensou em buscar.
 */
export function SuspiciousPairs() {
  const [data, setData] = useState<{ computedAt: number | null; pairs: Pair[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (BASE === AOMSTATS) return
    fetch(`${BASE}/history/suspicious`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`o servidor respondeu ${r.status}`))))
      .then((d: { computedAt: number | null; pairs: Pair[] }) => setData(d))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])
  if (error) return null
  return (
    <>
      <h2>Pares mais suspeitos da base</h2>
      {!data ? (
        <p className="muted">Carregando…</p>
      ) : !data.pairs.length ? (
        <p className="muted">Sai no próximo cálculo diário.</p>
      ) : (
        <>
          <p className="muted">
            Os pares de contas mais parecidos do banco inteiro{data.computedAt ? ` (cálculo de ${day(data.computedAt)})` : ''}, entre contas com
            pelo menos 5 partidas guardadas que nunca jogaram na mesma partida. Clique para comparar em detalhe.
          </p>
          <div className="table-scroll">
            <table className="players">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Par</th>
                  <th>Nota</th>
                  <th>Partidas</th>
                </tr>
              </thead>
              <tbody>
                {data.pairs.slice(0, all ? 50 : 10).map((p, i) => {
                  const chance = p.chance ?? null
                  return (
                    <tr key={`${p.a}-${p.b}`}>
                      <td>{i + 1}</td>
                      <td>
                        <a href={`#/smurf-detector?contas=${p.a},${p.b}`}>
                          {p.nameA} × {p.nameB}
                        </a>
                      </td>
                      <td className={cls(p.score)}>
                        {pct(p.score)}
                        {chance !== null && <span className="muted small"> · chance {pct(chance)}</span>}
                      </td>
                      <td>
                        {p.replaysA} e {p.replaysB}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {data.pairs.length > 10 && (
            <button className="linklike" onClick={() => setAll((x) => !x)}>
              {all ? 'Mostrar só os 10 primeiros' : `Mostrar os ${data.pairs.length}`}
            </button>
          )}
        </>
      )}
    </>
  )
}
