import { useEffect, useMemo, useRef, useState } from 'react'
import { preloadImage } from '../ui/gameArt'
import { FORMATS, canvasToBlob, loadAssets, renderToCanvas, slug, type Assets, type Ctx, type Format } from './canvas'

export type ReportDrawer = (ctx: Ctx, format: Format, assets: Assets) => void

/** Uma imagem de uma sequência (por exemplo "Nota e veredito", "Impressão digital"). */
export interface ReportPage {
  label: string
  draw: ReportDrawer
}

/**
 * Botão "Gerar imagens para compartilhar": abre as prévias nos três formatos (stories 9:16, feed 1:1 e
 * horizontal 16:9) com download de cada PNG, de tudo de uma vez e, no celular, o compartilhamento nativo.
 * Com `pages`, gera uma sequência de imagens (carrossel), cada uma nos três formatos.
 */
export function ShareReport({
  draw,
  pages,
  fileName,
  label = 'Gerar imagens para compartilhar',
  art = [],
}: {
  draw?: ReportDrawer
  pages?: ReportPage[]
  fileName: string
  label?: string
  /** Imagens do jogo (mapa, deuses) a carregar antes de desenhar; o desenho as pega com loadedImage. */
  art?: (string | null)[]
}) {
  const [open, setOpen] = useState(false)
  const list = useMemo<ReportPage[]>(() => pages ?? (draw ? [{ label: '', draw }] : []), [pages, draw])
  return (
    <div className="share">
      <button className="button secondary share-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? 'Fechar imagens' : label}
      </button>
      {open && <SharePanel pages={list} fileName={fileName} art={art} />}
    </div>
  )
}

type Rendered = { page: number; format: Format; url: string; blob: Blob; name: string }

function SharePanel({ pages, fileName, art }: { pages: ReportPage[]; fileName: string; art: (string | null)[] }) {
  const artKey = [...new Set(art.filter((u): u is string => !!u))].join('|')
  const [images, setImages] = useState<Rendered[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const many = pages.length > 1
  const base = `aom-parse-${slug(fileName)}`

  useEffect(() => {
    let alive = true
    const urls: string[] = []
    ;(async () => {
      try {
        const [assets] = await Promise.all([loadAssets(), Promise.all(artKey.split('|').filter(Boolean).map(preloadImage))])
        const out: Rendered[] = []
        for (const [i, page] of pagesRef.current.entries()) {
          for (const format of FORMATS) {
            const canvas = renderToCanvas(format, (ctx, f) => page.draw(ctx, f, assets))
            const blob = await canvasToBlob(canvas)
            const url = URL.createObjectURL(blob)
            urls.push(url)
            const name = many ? `${base}-${i + 1}-${format.id}.png` : `${base}-${format.id}.png`
            out.push({ page: i, format, url, blob, name })
          }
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
  }, [pages, base, many, artKey])

  function download(r: Rendered) {
    const a = document.createElement('a')
    a.href = r.url
    a.download = r.name
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  async function downloadMany(list: Rendered[]) {
    for (const r of list) {
      download(r)
      await new Promise((res) => setTimeout(res, 350))
    }
  }

  const all = images ?? []
  const files = all.map((r) => new File([r.blob], r.name, { type: 'image/png' }))
  const canShare = files.length > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files })

  async function share(list: Rendered[]) {
    try {
      await navigator.share({ files: list.map((r) => new File([r.blob], r.name, { type: 'image/png' })), title: 'AOM Parse' })
    } catch {
      // Cancelado pelo usuário.
    }
  }

  if (error) return <p className="error">Não foi possível gerar as imagens: {error}</p>
  if (!images) return <p className="muted">Gerando as imagens…</p>

  return (
    <div className="share-panel">
      {pages.map((page, i) => (
        <div key={i} className="share-page">
          {many && (
            <h4 className="share-page-title">
              Imagem {i + 1} de {pages.length}: {page.label}
            </h4>
          )}
          <div className="share-grid">
            {all
              .filter((r) => r.page === i)
              .map((r) => (
                <figure key={r.format.id} className={`share-item share-${r.format.id}`}>
                  <img src={r.url} alt={`Prévia ${r.format.label}${many ? `, imagem ${i + 1}` : ''}`} width={r.format.width} height={r.format.height} />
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
        </div>
      ))}
      <div className="row share-actions">
        <button className="button" onClick={() => void downloadMany(all)}>
          {many ? `Baixar todas (${all.length} imagens)` : 'Baixar os 3 formatos'}
        </button>
        {many &&
          FORMATS.map((f) => (
            <button key={f.id} className="button secondary" onClick={() => void downloadMany(all.filter((r) => r.format.id === f.id))}>
              Só {f.label} ({pages.length})
            </button>
          ))}
        {canShare && (
          <button className="button secondary" onClick={() => void share(many ? all.filter((r) => r.format.id === 'stories') : all)}>
            {many ? 'Compartilhar stories…' : 'Compartilhar…'}
          </button>
        )}
      </div>
    </div>
  )
}
