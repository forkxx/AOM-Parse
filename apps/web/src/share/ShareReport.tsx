import { useEffect, useRef, useState } from 'react'
import { FORMATS, canvasToBlob, loadAssets, renderToCanvas, slug, type Assets, type Ctx, type Format } from './canvas'

export type ReportDrawer = (ctx: Ctx, format: Format, assets: Assets) => void

/**
 * Botão "Gerar imagens para compartilhar": abre as prévias nos três formatos (stories 9:16, feed 1:1 e
 * horizontal 16:9) com download de cada PNG, dos três de uma vez e, no celular, o compartilhamento nativo.
 */
export function ShareReport({ draw, fileName, label = 'Gerar imagens para compartilhar' }: { draw: ReportDrawer; fileName: string; label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="share">
      <button className="button secondary share-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? 'Fechar imagens' : label}
      </button>
      {open && <SharePanel draw={draw} fileName={fileName} />}
    </div>
  )
}

type Rendered = { format: Format; url: string; blob: Blob }

function SharePanel({ draw, fileName }: { draw: ReportDrawer; fileName: string }) {
  const [images, setImages] = useState<Rendered[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const drawRef = useRef(draw)
  drawRef.current = draw

  useEffect(() => {
    let alive = true
    const urls: string[] = []
    ;(async () => {
      try {
        const assets = await loadAssets()
        const out: Rendered[] = []
        for (const format of FORMATS) {
          const canvas = renderToCanvas(format, (ctx, f) => drawRef.current(ctx, f, assets))
          const blob = await canvasToBlob(canvas)
          const url = URL.createObjectURL(blob)
          urls.push(url)
          out.push({ format, url, blob })
        }
        if (alive) setImages(out)
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      alive = false
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [draw])

  const base = `aom-parse-${slug(fileName)}`
  const nameOf = (r: Rendered) => `${base}-${r.format.id}.png`

  function download(r: Rendered) {
    const a = document.createElement('a')
    a.href = r.url
    a.download = nameOf(r)
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  async function downloadAll() {
    for (const r of images ?? []) {
      download(r)
      await new Promise((res) => setTimeout(res, 350))
    }
  }

  const files = images?.map((r) => new File([r.blob], nameOf(r), { type: 'image/png' })) ?? []
  const canShare = files.length > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files })

  async function share() {
    try {
      await navigator.share({ files, title: 'AOM Parse' })
    } catch {
      // Cancelado pelo usuário.
    }
  }

  if (error) return <p className="error">Não foi possível gerar as imagens: {error}</p>
  if (!images) return <p className="muted">Gerando as imagens…</p>

  return (
    <div className="share-panel">
      <div className="share-grid">
        {images.map((r) => (
          <figure key={r.format.id} className={`share-item share-${r.format.id}`}>
            <img src={r.url} alt={`Prévia ${r.format.label}`} width={r.format.width} height={r.format.height} />
            <figcaption>
              <span>
                <strong>{r.format.label}</strong> <span className="muted">{r.format.size}</span>
              </span>
              <button className="linklike" onClick={() => download(r)}>
                Baixar PNG
              </button>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="row share-actions">
        <button className="button" onClick={() => void downloadAll()}>
          Baixar os 3 formatos
        </button>
        {canShare && (
          <button className="button secondary" onClick={() => void share()}>
            Compartilhar…
          </button>
        )}
      </div>
    </div>
  )
}
