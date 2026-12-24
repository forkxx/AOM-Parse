import { PageBoundary } from '../PageBoundary'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { Assets, Ctx, Format } from './canvas'

export type ReportDrawer = (ctx: Ctx, format: Format, assets: Assets) => void

/** Uma imagem de uma sequência (por exemplo "Nota e veredito", "Impressão digital"). */
export interface ReportPage {
  label: string
  draw: ReportDrawer
}

// O painel, o desenho dos cartões e o QR code só são baixados quando a pessoa abre as imagens (~21 KB comprimidos a
// menos ao abrir Analisar, Perfil e Smurf Detector).
const SharePanel = lazy(() => import('./SharePanel').then((m) => ({ default: m.SharePanel })))

/**
 * Botão "Gerar imagens para compartilhar": abre as prévias nos três formatos (stories 9:16, feed 1:1 e
 * horizontal 16:9) com download de cada PNG, de tudo de uma vez e, no celular, o compartilhamento nativo.
 * Com `pages`, gera uma sequência de imagens (carrossel), cada uma nos três formatos. Com `load`, as páginas vêm de
 * um import() feito só no clique (o módulo de desenho fica fora do arquivo da página).
 */
export function ShareReport({
  draw,
  pages,
  load,
  fileName,
  label = 'Gerar imagens para compartilhar',
  art = [],
}: {
  draw?: ReportDrawer
  pages?: ReportPage[]
  load?: () => Promise<ReportPage[]>
  fileName: string
  label?: string
  /** Imagens do jogo (mapa, deuses) a carregar antes de desenhar; o desenho as pega com loadedImage. */
  art?: (string | null)[]
}) {
  const [open, setOpen] = useState(false)
  const fixed = useMemo<ReportPage[] | null>(() => pages ?? (draw ? [{ label: '', draw }] : null), [pages, draw])
  const [loaded, setLoaded] = useState<ReportPage[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open || fixed || !load) return
    let alive = true
    setLoaded(null)
    setError(null)
    load().then(
      (p) => alive && setLoaded(p),
      (e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)),
    )
    return () => {
      alive = false
    }
  }, [open, fixed, load])
  const list = fixed ?? loaded
  return (
    <div className="share">
      <button className="button secondary share-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? 'Fechar imagens' : label}
      </button>
      {open && error && <p className="error">Não deu para carregar o gerador de imagens: {error}</p>}
      {open && !error && (
        <PageBoundary what="as imagens">
          <Suspense fallback={<p className="muted">Preparando as imagens…</p>}>
            {list ? <SharePanel pages={list} fileName={fileName} art={art} /> : <p className="muted">Preparando as imagens…</p>}
          </Suspense>
        </PageBoundary>
      )}
    </div>
  )
}
