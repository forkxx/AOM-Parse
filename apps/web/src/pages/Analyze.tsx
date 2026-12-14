import { useState, type DragEvent } from 'react'
import { readReplayOverview, walk, type ReplayOverview } from '@aom-parse/parser'

type Result = { file: string; overview?: ReplayOverview; error?: string }

const kb = (n: number) => `${(n / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} KB`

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
        const overview = await readReplayOverview(new Uint8Array(await file.arrayBuffer()))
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

function Overview({ overview }: { overview: ReplayOverview }) {
  const rows: { token: string; path: string; length: number; depth: number }[] = []
  walk(overview.header, (n, depth) => rows.push({ token: n.token, path: n.path, length: n.length, depth }))

  return (
    <>
      <dl className="stats">
        <div>
          <dt>Camadas</dt>
          <dd>{overview.layers.join(' → ')}</dd>
        </div>
        <div>
          <dt>Compactado</dt>
          <dd>{kb(overview.compressedSize)}</dd>
        </div>
        <div>
          <dt>Descompactado</dt>
          <dd>{kb(overview.decompressedSize)}</dd>
        </div>
        <div>
          <dt>Log de comandos</dt>
          <dd>{kb(overview.decompressedSize - overview.headerEnd)}</dd>
        </div>
      </dl>
      <details>
        <summary>Árvore do cabeçalho ({rows.length} nós)</summary>
        <pre className="tree">
          {rows.map((r) => `${'  '.repeat(r.depth)}${r.token}  ${r.length.toLocaleString('pt-BR')} bytes`).join('\n')}
        </pre>
      </details>
    </>
  )
}
