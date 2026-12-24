import { lazy, Suspense, useMemo, useState } from 'react'
import { PageBoundary } from './PageBoundary'
import { loadConstancyModel } from './constancyModel'
import { KNOWN_CIVS, aggregateFingerprints, type ProfileFingerprint, type ReplayFingerprint } from '@aom-parse/parser'
import type { ReplayLite } from './replayLite'
import type { NamesSide } from './NamesPanel'
import { parseProfileId } from './profileId'
import { loadAccountPrints } from './accountPrints'
import { mergeNames, shownName, useAccountNames } from './accountNames'
// Carregado só quando há uma comparação para mostrar: o import direto colocava a página inteira do Smurf Detector no
// arquivo de Analisar, e quem só queria ver um replay baixava tudo.
const PairDetail = lazy(() => import('./pages/SmurfDetector').then((m) => ({ default: m.PairDetail })))

type Result = { a: ProfileFingerprint; b: ProfileFingerprint; id: number; current: string | null; gods: Record<number, string>; info: string }

/** Mesmo replay (o próprio jogo que está aberto): não pode contar como prova de que é a mesma pessoa. */
const sameGame = (x: ReplayFingerprint, y: ReplayFingerprint) => x.map === y.map && x.commandCount === y.commandCount && Math.abs(x.minutes - y.minutes) < 0.05

/**
 * Compara um jogador do replay aberto com uma conta (link do aomstats ou do aom.gg), só pelos padrões de comportamento:
 * o relatório do par do Smurf Detector, sem deuses, conexão nem região.
 */
export function CompareWithAccount({ replay }: { replay: Pick<ReplayLite, 'prints'> }) {
  const prints = replay.prints
  const [player, setPlayer] = useState(0)
  const [input, setInput] = useState('')
  const [count, setCount] = useState(8)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const id = parseProfileId(input)
  /** Nome escolhido para cada lado; sem escolha, o do replay de um lado e o atual do outro. */
  const [chosen, setChosen] = useState<[string?, string?]>([])
  const idA = result?.a.profileId ?? null
  const { names } = useAccountNames([idA, result?.id].filter((x): x is number => x != null))
  const shown = useMemo(() => {
    if (!result) return null
    const listA = mergeNames(idA === null ? null : names[idA], result.a.replays.map((r) => ({ name: r.name, start: null })))
    const listB = mergeNames(
      { names: names[result.id]?.names ?? [], current: result.current ?? names[result.id]?.current ?? null },
      result.b.replays.map((r) => ({ name: r.name, start: null })),
    )
    const nameA = chosen[0] ?? result.a.replays[0]!.name
    const nameB = shownName(listB, chosen[1]) ?? 'Conta'
    return {
      a: { ...result.a, name: `${nameA} (neste replay)` },
      b: { ...result.b, name: `${nameB} (perfil ${result.id})` },
      names: [
        { list: listA, shown: nameA, onPick: (n: string) => setChosen((c) => [n, c[1]]) },
        { list: listB, shown: nameB, onPick: (n: string) => setChosen((c) => [c[0], n]) },
      ] as [NamesSide, NamesSide],
    }
  }, [result, names, chosen, idA])
  if (!prints.length) return null
  const mine = prints[Math.min(player, prints.length - 1)]!

  async function run() {
    if (!id) return
    setBusy(true)
    setResult(null)
    setChosen([])
    try {
      await loadConstancyModel()
      const acc = await loadAccountPrints(id, count, { skip: (f) => sameGame(f, mine), onProgress: (text) => setStatus({ text }) })
      if (!acc.prints.length) {
        setStatus({ text: `Nenhum replay da conta ${id} pôde ser lido (aomstats, World's Edge e banco).`, error: true })
        return
      }
      const a = aggregateFingerprints(`replay:${mine.profileId ?? mine.name}`, [mine])
      const b = aggregateFingerprints(`conta:${id}`, acc.prints)
      const parts = [acc.fromDb ? `${acc.fromDb} do banco` : '', acc.fromWe ? `${acc.fromWe} da World's Edge (aom.gg)` : '', acc.failed ? `${acc.failed} não abriram` : '']
      setResult({ a, b, id, current: acc.name, gods: acc.gods, info: `${acc.prints.length} replays da conta${parts.some(Boolean) ? ` (${parts.filter(Boolean).join(', ')})` : ''}.` })
      setStatus(null)
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : String(err), error: true })
    } finally {
      setBusy(false)
    }
  }

  const civName = (civ: number) => result?.gods[civ] ?? KNOWN_CIVS[civ] ?? `deus #${civ}`
  return (
    <div className="charts">
      <section className="chart-card compare-account">
        <h3>Comparar com uma conta</h3>
        <p>
          Cole o link de um perfil do aomstats.io ou do aom.gg para ver a chance de um jogador deste replay ser aquela conta, só pelos
          padrões de comportamento: teclas de grupo de controle, mix de comandos, ritmo (APM), Shift, cliques e abertura.
        </p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void run()
          }}
        >
          <select value={player} onChange={(e) => setPlayer(Number(e.target.value))} disabled={busy} aria-label="Jogador do replay">
            {prints.map((p, i) => (
              <option key={i} value={i}>
                {p.name}
              </option>
            ))}
          </select>
          <input className="text" placeholder="Link do aomstats.io ou do aom.gg, ou o número do perfil" value={input} onChange={(e) => setInput(e.target.value)} />
          <label className="muted small">
            Replays da conta{' '}
            <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy}>
              {[5, 8, 12, 20].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className={`button${busy ? ' loading' : ''}`} type="submit" disabled={!id || busy}>
            {busy ? 'Comparando…' : 'Comparar'}
          </button>
        </form>
        {input && !id && <p className="muted">Não reconheci um id de perfil nesse texto.</p>}
        {status && <p className={status.error ? 'error' : 'muted'}>{status.text}</p>}
        {result && shown && (
          <>
            <p className="muted">{result.info}</p>
            <PageBoundary what="a comparação">
              <Suspense fallback={<p className="muted">Carregando a comparação…</p>}>
                <PairDetail a={shown.a} b={shown.b} names={shown.names} profiles={[shown.a, shown.b]} civName={civName} histories={{}} countries={{}} regions={{}} behaviorOnly />
              </Suspense>
            </PageBoundary>
          </>
        )}
      </section>
    </div>
  )
}
