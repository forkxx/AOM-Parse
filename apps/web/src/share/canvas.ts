// Base dos relatórios para redes sociais: formatos, fontes, fundo, cabeçalho, rodapé e peças comuns.
// Tudo é desenhado num canvas 2D, no navegador, sem dependências. A ideia visual (malha de hexágonos com
// brilho na cor da marca, título condensado em caixa alta, painéis de vidro e assinatura no rodapé) segue
// os cartões do projeto Top BR, com as cores do AOM Parse.

export type FormatId = 'stories' | 'square' | 'wide'

export interface Format {
  id: FormatId
  label: string
  size: string
  width: number
  height: number
}

export const FORMATS: Format[] = [
  { id: 'stories', label: 'Stories 9:16', size: '1080×1920', width: 1080, height: 1920 },
  { id: 'square', label: 'Feed 1:1', size: '1080×1080', width: 1080, height: 1080 },
  { id: 'wide', label: 'Horizontal 16:9', size: '1920×1080', width: 1920, height: 1080 },
]

export const GOLD = '#e0b04a'
export const GOLD_LIGHT = '#ffd77a'
export const BG = '#0b0d11'
export const TEXT = '#ffffff'
export const SOFT = '#cdd3dd'
export const MUTED = '#8b94a3'
export const STRONG = '#f85149'
export const MODERATE = '#d29922'
export const WEAK = '#8b949e'
/** Cores dos times, na ordem do time no replay. */
export const TEAM_COLORS = ['#e0b04a', '#58a6ff', '#3fb950', '#f778ba', '#a371f7', '#ff8a4c']

export const DISPLAY = '"AOMP Barlow", "Arial Narrow", system-ui, sans-serif'
export const BODY = '"AOMP Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
export const SITE_URL = 'forkxx.github.io/AOM-Parse'

export interface Assets {
  logo: HTMLImageElement | null
}

let assetsPromise: Promise<Assets> | null = null

/** Carrega as fontes (Barlow Condensed e Inter, licença OFL) e o logo do site. Só na primeira vez. */
export function loadAssets(): Promise<Assets> {
  assetsPromise ??= (async () => {
    const base = import.meta.env.BASE_URL
    const faces = [
      new FontFace('AOMP Barlow', `url(${base}fonts/barlow-condensed-latin-700-normal.woff)`, { weight: '700' }),
      new FontFace('AOMP Inter', `url(${base}fonts/inter-latin-500-normal.woff)`, { weight: '500' }),
      new FontFace('AOMP Inter', `url(${base}fonts/inter-latin-700-normal.woff)`, { weight: '700' }),
    ]
    await Promise.all(
      faces.map(async (f) => {
        try {
          document.fonts.add(await f.load())
        } catch {
          // Sem a fonte, o cartão sai com a fonte do sistema.
        }
      }),
    )
    const logo = await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = `${base}logo.svg`
    })
    return { logo }
  })()
  return assetsPromise
}

export type Ctx = CanvasRenderingContext2D

export function font(ctx: Ctx, family: string, size: number, weight = 700) {
  ctx.font = `${weight} ${Math.round(size)}px ${family}`
}

/** Maior tamanho (até `base`) em que o texto cabe em `maxWidth`. */
export function fitSize(ctx: Ctx, text: string, family: string, base: number, maxWidth: number, weight = 700, min = 12) {
  font(ctx, family, base, weight)
  const w = ctx.measureText(text).width
  if (w <= maxWidth) return base
  return Math.max(min, Math.floor((base * maxWidth) / w))
}

/** Corta o texto com reticências para caber em `maxWidth`, com a fonte já definida no contexto. */
export function ellipsis(ctx: Ctx, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return text
  let t = text
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

/** Quebra o texto em linhas de até `maxWidth` (fonte já definida), no máximo `maxLines`. */
export function wrap(ctx: Ctx, text: string, maxWidth: number, maxLines = 3) {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (ctx.measureText(next).width <= maxWidth || !line) line = next
    else {
      lines.push(line)
      line = w
    }
  }
  if (line) lines.push(line)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    kept[maxLines - 1] = ellipsis(ctx, `${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`, maxWidth)
    return kept
  }
  return lines
}

export function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, Math.min(r, h / 2, w / 2))
}

function hexPath(ctx: Ctx, cx: number, cy: number, r: number) {
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6
    const x = cx + r * Math.cos(a)
    const y = cy + r * Math.sin(a)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

/** Fundo: preto, brilho dourado no topo e malha de hexágonos que some em direção à base. */
export function paintBackground(ctx: Ctx, W: number, H: number, color = GOLD) {
  ctx.fillStyle = BG
  ctx.fillRect(0, 0, W, H)

  const k = Math.min(1, (H * 0.42) / (W * 0.85))
  ctx.save()
  ctx.scale(1, k)
  const g = ctx.createRadialGradient(W / 2, 0, 0, W / 2, 0, W * 0.65)
  g.addColorStop(0, rgba(color, 0.3))
  g.addColorStop(1, rgba(color, 0))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H / k)
  ctx.restore()

  const r = H > W ? 46 : 40
  const lw = Math.sqrt(3) * r
  ctx.save()
  ctx.strokeStyle = '#f3d79a'
  ctx.lineWidth = 2
  for (let row = 0; ; row++) {
    const cy = r + row * 1.5 * r
    if (cy - r > H) break
    ctx.globalAlpha = 0.085 * (1 - 0.8 * Math.min(1, cy / H))
    const shift = row % 2 ? 0 : lw / 2
    ctx.beginPath()
    for (let cx = shift - lw; cx < W + lw; cx += lw) hexPath(ctx, cx, cy, r - 2)
    ctx.stroke()
  }
  ctx.restore()

  // Vinheta leve nas bordas, para o texto saltar.
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75)
  v.addColorStop(0, 'rgba(0,0,0,0)')
  v.addColorStop(1, 'rgba(0,0,0,0.45)')
  ctx.fillStyle = v
  ctx.fillRect(0, 0, W, H)

  ctx.fillStyle = color
  ctx.fillRect(0, 0, W, 12)
}

export function drawLogo(ctx: Ctx, assets: Assets, x: number, y: number, size: number) {
  if (assets.logo) {
    ctx.drawImage(assets.logo, x, y, size, size)
    return
  }
  roundRect(ctx, x, y, size, size, size * 0.22)
  ctx.fillStyle = GOLD
  ctx.fill()
}

/** Cabeçalho: logo, "AOM PARSE · <rótulo>" em dourado e um texto à direita. Devolve a altura usada. */
export function drawHeader(ctx: Ctx, assets: Assets, x: number, y: number, width: number, label: string, right: string, s = 1) {
  const size = 68 * s
  drawLogo(ctx, assets, x, y, size)
  ctx.textBaseline = 'middle'
  const cy = y + size / 2 + 2 * s
  font(ctx, DISPLAY, 30 * s)
  const rightW = right ? ctx.measureText(right).width : 0
  ctx.textAlign = 'right'
  ctx.fillStyle = SOFT
  if (right) ctx.fillText(right, x + width, cy)
  ctx.textAlign = 'left'
  const avail = width - size - 18 * s - rightW - 24 * s
  const size2 = fitSize(ctx, `AOM PARSE · ${label}`, DISPLAY, 36 * s, avail)
  font(ctx, DISPLAY, size2)
  ctx.fillStyle = GOLD
  ctx.fillText(`AOM PARSE · ${label}`, x + size + 18 * s, cy)
  return size
}

/** Rodapé: linha, logo + AOM PARSE à esquerda e o endereço do site à direita. Devolve a altura. */
export const FOOTER_H = 84

export function drawFooter(ctx: Ctx, assets: Assets, x: number, yBottom: number, width: number, right = SITE_URL, s = 1) {
  const h = FOOTER_H * s
  const top = yBottom - h
  ctx.fillStyle = 'rgba(255,255,255,0.22)'
  ctx.fillRect(x, top, width, 2)
  const cy = top + h / 2 + 10 * s
  drawLogo(ctx, assets, x, cy - 21 * s, 42 * s)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  font(ctx, DISPLAY, 34 * s)
  ctx.fillStyle = TEXT
  ctx.fillText('AOM PARSE', x + 56 * s, cy + 1)
  font(ctx, BODY, 24 * s, 500)
  ctx.textAlign = 'right'
  ctx.fillStyle = SOFT
  ctx.fillText(right, x + width, cy)
  ctx.textAlign = 'left'
  return h
}

/** Painel de vidro fosco (véu claro em degradê, reflexo no topo e borda clara), como no Top BR. */
export function glass(ctx: Ctx, x: number, y: number, w: number, h: number, r = 18, accent?: string) {
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  ctx.fillStyle = 'rgba(255,255,255,0.055)'
  ctx.fill()
  const veil = ctx.createLinearGradient(x, y, x + w, y + h * 0.3)
  veil.addColorStop(0, 'rgba(255,255,255,0.09)')
  veil.addColorStop(0.55, 'rgba(255,255,255,0.02)')
  veil.addColorStop(1, 'rgba(255,255,255,0.06)')
  ctx.fillStyle = veil
  ctx.fill()
  const shine = ctx.createLinearGradient(0, y, 0, y + Math.min(h, 120) * 0.45)
  shine.addColorStop(0, 'rgba(255,255,255,0.12)')
  shine.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = shine
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'
  ctx.stroke()
  if (accent) {
    ctx.clip()
    ctx.fillStyle = accent
    ctx.fillRect(x, y, 10, h)
  }
  ctx.restore()
}

/** Barra horizontal arredondada com preenchimento de 0 a 1. */
export function bar(ctx: Ctx, x: number, y: number, w: number, h: number, value: number | null, color: string) {
  roundRect(ctx, x, y, w, h, h / 2)
  ctx.fillStyle = 'rgba(255,255,255,0.1)'
  ctx.fill()
  if (value == null || value <= 0) return
  const fw = Math.max(h, w * Math.min(1, value))
  roundRect(ctx, x, y, fw, h, h / 2)
  const g = ctx.createLinearGradient(x, 0, x + fw, 0)
  g.addColorStop(0, rgba(color, 0.75))
  g.addColorStop(1, color)
  ctx.fillStyle = g
  ctx.fill()
}

/** Pílula com contorno no degradê do Instagram, para colar o sticker de menção (@) no stories. */
export function mentionPill(ctx: Ctx, x: number, y: number, w: number, h: number) {
  ctx.save()
  const g = ctx.createLinearGradient(x, 0, x + w, 0)
  g.addColorStop(0, '#fa7e1e')
  g.addColorStop(0.5, '#d62976')
  g.addColorStop(1, '#962fbf')
  roundRect(ctx, x + 2, y + 2, w - 4, h - 4, h / 2)
  ctx.lineWidth = 3
  ctx.strokeStyle = g
  ctx.stroke()
  font(ctx, BODY, h * 0.48, 500)
  ctx.fillStyle = 'rgba(255,255,255,0.4)'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText('@', x + h * 0.38, y + h / 2 + 1)
  ctx.restore()
}

/** Linha de tendência (curva de ações por minuto), com área suave por baixo. */
export function sparkline(ctx: Ctx, points: number[], x: number, y: number, w: number, h: number, color: string, alpha = 1) {
  if (points.length < 2) return
  const max = Math.max(...points, 1e-6)
  const pts = points.map((p, i) => [x + (w * i) / (points.length - 1), y + h - (h * p) / max] as const)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.beginPath()
  ctx.moveTo(pts[0]![0], y + h)
  for (const [px, py] of pts) ctx.lineTo(px, py)
  ctx.lineTo(pts[pts.length - 1]![0], y + h)
  ctx.closePath()
  const g = ctx.createLinearGradient(0, y, 0, y + h)
  g.addColorStop(0, rgba(color, 0.28))
  g.addColorStop(1, rgba(color, 0))
  ctx.fillStyle = g
  ctx.fill()
  ctx.beginPath()
  pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
  ctx.lineWidth = 4
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.restore()
}

/** Texto com sombra suave, para títulos sobre o fundo. */
export function shadowText(ctx: Ctx, text: string, x: number, y: number, color = TEXT) {
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.55)'
  ctx.shadowBlur = 18
  ctx.shadowOffsetY = 4
  ctx.fillStyle = color
  ctx.fillText(text, x, y)
  ctx.restore()
}

export const todayLabel = () => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(new Date())

export const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)}%`)

export function renderToCanvas(format: Format, draw: (ctx: Ctx, f: Format) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = format.width
  canvas.height = format.height
  const ctx = canvas.getContext('2d')!
  draw(ctx, format)
  return canvas
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('o navegador não gerou o PNG'))), 'image/png'),
  )
}

/** Nome de arquivo seguro, a partir de um texto livre. */
export function slug(text: string) {
  return (
    text
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'relatorio'
  )
}

/** Imagem recortada em círculo, com borda colorida (retrato de deus). */
export function circleImage(ctx: Ctx, img: CanvasImageSource, cx: number, cy: number, r: number, border: string) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2)
  ctx.restore()
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.lineWidth = Math.max(2, r * 0.07)
  ctx.strokeStyle = border
  ctx.stroke()
  ctx.restore()
}

/** Imagem num retângulo de cantos arredondados, com borda fina (minimapa). */
export function roundedImage(ctx: Ctx, img: CanvasImageSource, x: number, y: number, w: number, h: number, r: number, border: string) {
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  ctx.clip()
  ctx.drawImage(img, x, y, w, h)
  ctx.restore()
  ctx.save()
  roundRect(ctx, x, y, w, h, r)
  ctx.lineWidth = 3
  ctx.strokeStyle = border
  ctx.stroke()
  ctx.restore()
}
