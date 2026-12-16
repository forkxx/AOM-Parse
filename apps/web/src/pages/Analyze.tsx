import { useState, type DragEvent } from 'react'
import { KNOWN_CIVS, walk } from '@aom-parse/parser'
import { readReplayLite } from '../readReplay'
import type { ReplayLite } from '../replayLite'
import { MatchReport } from '../MatchReport'
import { useToast } from '../ui/Toast'
import { IconFile, IconUpload } from '../ui/icons'

type Result = { file: string; size: number; status: 'waiting' | 'reading' | 'done' | 'failed'; replay?: ReplayLite; error?: string }

const kb = (n: number) => `${(n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : kb(n))

export function duration(secs: number) {
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

const STATE_LABEL: Record<Result['status'], string> = { waiting: 'Na fila', reading: 'Lendo…', done: 'Pronto', failed: 'Erro' }

export function Analyze() {
  const [results, setResults] = useState<Result[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return
    const list = Array.from(files)
    setBusy(true)
    setResults(list.map((f) => ({ file: f.name, size: f.size, status: 'waiting' })))
    const update = (i: number, patch: Partial<Result>) => setResults((old) => old.map((r, j) => (j === i ? { ...r, ...patch } : r)))
    let ok = 0
    for (const [i, file] of list.entries()) {
      update(i, { status: 'reading' })
      try {
        // Lido no Web Worker: a página continua respondendo. Só o resultado calculado fica na memória (~KB), não o
        // replay inteiro (~32 MB).
        const replay = await readReplayLite(new Uint8Array(await file.arrayBuffer()), { report: true })
        update(i, { status: 'done', replay })
        ok++
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        update(i, { status: 'failed', error })
        toast('error', `Não foi possível ler ${file.name}`, error)
      }
    }
    if (ok) toast('success', ok === 1 ? 'Replay lido' : `${ok} replays lidos`, 'O resultado está logo abaixo.')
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
      <p>
        O arquivo é lido no seu navegador e não é enviado a nenhum servidor. Se quiser, o resultado da análise ganha um
        link permanente para compartilhar (veja <a href="#/relatorios">Relatórios</a>).
      </p>

      <label
        className={`dropzone${dragging ? ' active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input type="file" accept=".mythrec,.gz" multiple disabled={busy} onChange={(e) => void handleFiles(e.target.files)} />
        <span className="drop-icon">
          <IconUpload />
        </span>
        <span className="drop-title">{dragging ? 'Solte os replays aqui' : 'Arraste replays aqui ou clique para escolher'}</span>
        <span className="drop-sub">.mythrec ou .mythrec.gz, vários de uma vez.</span>
      </label>

      {results.length > 0 && (
        <div className="files">
          {results.map((r) => (
            <div key={r.file} className="file">
              <span className="file-icon">
                <IconFile />
              </span>
              <div>
                <div className="file-name">
                  {r.file} <span className="muted">· {size(r.size)}</span>
                </div>
                <div className={`progress${r.status === 'reading' ? ' indeterminate' : ''}`}>
                  <i
                    className={r.status === 'done' ? 'done' : r.status === 'failed' ? 'failed' : undefined}
                    style={{ width: r.status === 'waiting' ? '0%' : r.status === 'reading' ? undefined : '100%' }}
                  />
                </div>
              </div>
              <span className={`file-state ${r.status}`}>{STATE_LABEL[r.status]}</span>
            </div>
          ))}
        </div>
      )}

      {results
        .filter((r) => r.status === 'done' || r.status === 'failed')
        .map((r) => (
          <article key={r.file} className="card result">
            <h2>{r.file}</h2>
            {r.error && <p className="notice error">Não foi possível ler: {r.error}</p>}
            {r.replay && <MatchReport replay={r.replay} />}
          </article>
        ))}
    </>
  )
}

export function Overview({ overview }: { overview: ReplayLite }) {
  const rows: { token: string; path: string; length: number; depth: number }[] = []
  walk(overview.header, (n, depth) => rows.push({ token: n.token, path: n.path, length: n.length, depth }))

  const { envelope, build } = overview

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
    </>
  )
}
