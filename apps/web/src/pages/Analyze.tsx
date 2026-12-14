import { useCallback, useMemo, useState, type DragEvent } from 'react'
import {
  KNOWN_CIVS,
  fingerprintPlayer,
  readReplay,
  readReplayOverview,
  walk,
  type Replay,
  type ReplayOverview,
} from '@aom-parse/parser'
import { ShareReport } from '../share/ShareReport'
import { drawReplayReport, prettyMap, type ReplayCardData } from '../share/replayReport'

type Result = { file: string; overview?: ReplayOverview | Replay; error?: string }

const kb = (n: number) => `${(n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`

export function duration(secs: number) {
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function Analyze() {
  const [results, setResults] = useState<Result[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    const next: Result[] = []
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        // O replay inteiro dá as estatísticas do relatório; se os comandos falharem, fica só o cabeçalho.
        const overview = await readReplay(bytes).catch(() => readReplayOverview(bytes))
        next.push({ file: file.name, overview })
      } catch (err) {
        next.push({ file: file.name, error: err instanceof Error ? err.message : String(err) })
      }
    }
    setResults(next)
    setBusy(false)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    void handleFiles(e.dataTransfer.files)
  }

  return (
    <>
      <h1>Analisar replay</h1>
      <p>O arquivo é lido no seu navegador e não é enviado a nenhum servidor.</p>

      <label
        className={`dropzone${dragging ? ' active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input type="file" accept=".mythrec,.gz" multiple onChange={(e) => void handleFiles(e.target.files)} />
        {busy ? 'Lendo…' : 'Arraste arquivos .mythrec ou .mythrec.gz aqui, ou clique para escolher'}
      </label>

      {results.map((r) => (
        <article key={r.file} className="card result">
          <h2>{r.file}</h2>
          {r.error && <p className="error">Não foi possível ler: {r.error}</p>}
          {r.overview && <Overview overview={r.overview} />}
        </article>
      ))}
    </>
  )
}

export function Overview({ overview }: { overview: ReplayOverview }) {
  const rows: { token: string; path: string; length: number; depth: number }[] = []
  walk(overview.header, (n, depth) => rows.push({ token: n.token, path: n.path, length: n.length, depth }))

  const { envelope, build } = overview
  const data = useMemo(() => cardData(overview), [overview])
  const draw = useCallback<Parameters<typeof ShareReport>[0]['draw']>(
    (ctx, f, assets) => drawReplayReport(ctx, f, data, assets),
    [data],
  )

  return (
    <>
      <dl className="stats">
        <div>
          <dt>Mapa</dt>
          <dd>{overview.map || '?'}</dd>
        </div>
        <div>
          <dt>Duração</dt>
          <dd>{duration(envelope.durationSecs)}</dd>
        </div>
        <div>
          <dt>Build</dt>
          <dd>{build?.number ?? '?'}</dd>
        </div>
        <div>
          <dt>Log de comandos</dt>
          <dd>{kb(envelope.commandLogSize)}</dd>
        </div>
      </dl>
      <table className="players">
        <thead>
          <tr>
            <th>#</th>
            <th>Jogador</th>
            <th>Deus maior</th>
            <th>Time</th>
          </tr>
        </thead>
        <tbody>
          {overview.players.map((p) => (
            <tr key={p.id}>
              <td>{p.id}</td>
              <td>
                {p.profileId ? <a href={`https://aomstats.io/profile/${p.profileId}`}>{p.name}</a> : p.name}
              </td>
              <td>{KNOWN_CIVS[p.civId] ?? `civ ${p.civId}`}</td>
              <td>{p.team + 1}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        Arquivo: {overview.layers.join(' → ')}, {kb(overview.compressedSize)} no disco, cabeçalho de{' '}
        {kb(overview.decompressedSize)} descompactado.
      </p>
      <details>
        <summary>Árvore do cabeçalho ({rows.length} nós)</summary>
        <pre className="tree">
          {rows.map((r) => `${'  '.repeat(r.depth)}${r.token}  ${r.length.toLocaleString('pt-BR')} bytes`).join('\n')}
        </pre>
      </details>
      <ShareReport draw={draw} fileName={`replay-${prettyMap(overview.map)}`} />
    </>
  )
}

/** Dados do relatório para redes sociais: cabeçalho e, quando os comandos foram lidos, as estatísticas. */
function cardData(overview: ReplayOverview | Replay): ReplayCardData {
  const commands = 'commands' in overview ? overview.commands : null
  return {
    map: overview.map,
    durationSecs: overview.envelope.durationSecs,
    build: overview.build?.number ?? null,
    players: overview.players.map((p) => {
      const fp = commands ? fingerprintPlayer(overview, commands, p.id) : null
      return {
        name: p.name,
        god: KNOWN_CIVS[p.civId] ?? null,
        team: p.team,
        eapm: fp ? fp.features.eapm : null,
        cgPerMin: fp ? fp.features.cgAssignPerMin : null,
        shift: fp?.features.shiftTask ?? null,
        firstResearchSec: fp?.features.firstResearchSec ?? null,
        apmCurve: fp?.features.apmCurve ?? null,
      }
    }),
  }
}
