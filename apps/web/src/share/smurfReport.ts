// Relatórios do Smurf Detector: um par de contas (nota, veredito e o que bateu) e o resumo de quem se
// parece com quem. Só desenha: a nota e o veredito vêm prontos da página, sem mexer no cálculo.
import {
  BODY,
  DISPLAY,
  FOOTER_H,
  GOLD,
  MUTED,
  SOFT,
  TEXT,
  bar,
  drawFooter,
  drawHeader,
  ellipsis,
  fitSize,
  font,
  glass,
  paintBackground,
  pct,
  rgba,
  roundRect,
  shadowText,
  todayLabel,
  wrap,
  type Assets,
  type Ctx,
  type Format,
} from './canvas'

import qrcode from 'qrcode-generator'

export type Strength = 'strong' | 'moderate' | 'weak'

/** Escala de cor da nota, a mesma do site: cinza, âmbar e laranja. O vermelho fica só para erro e contradição. */
export const STRONG = '#f0883e'
export const MODERATE = '#e3b341'
export const WEAK = '#8b949e'

export const strengthColor = (s: string) => (s === 'strong' ? STRONG : s === 'moderate' ? MODERATE : WEAK)
/** Cor de uma semelhança de 0 a 1 na escala da nota. */
export const scoreColor = (v: number | null) => (v == null ? WEAK : v >= 0.7 ? STRONG : v >= 0.6 ? MODERATE : WEAK)

const CONF_COLOR: Record<string, string> = { baixa: '#e3b341', média: '#d8c06a', alta: '#3fb950' }

export interface SmurfPairData {
  a: string
  b: string
  replaysA: number
  replaysB: number
  score: number
  title: string
  strength: string
  notes: string[]
  groups: { label: string; similarity: number | null }[]
  /** "baixa", "média" ou "alta". */
  confidence?: string
  /** Até 3 motivos a favor, em frases curtas. */
  reasons?: string[]
  /** Link do relatório salvo (vira QR code), ou null. */
  link?: string | null
  /** Dia do relatório (o salvo, não o de hoje). */
  date?: string
}

export interface SmurfSummaryData {
  accounts: number
  replays: number
  pairs: { a: string; b: string; score: number; strength: string }[]
  date?: string
}

const CAVEAT = 'Semelhança de hábitos é um indício, não uma prova.'

/** Anel com a nota no meio. */
export function gauge(ctx: Ctx, cx: number, cy: number, r: number, value: number, color: string) {
  const lw = r * 0.16
  const start = Math.PI * 0.75
  const sweep = Math.PI * 1.5
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineWidth = lw
  ctx.strokeStyle = 'rgba(255,255,255,0.1)'
  ctx.beginPath()
  ctx.arc(cx, cy, r, start, start + sweep)
  ctx.stroke()
  ctx.shadowColor = color
  ctx.shadowBlur = r * 0.25
  ctx.strokeStyle = color
  ctx.beginPath()
  ctx.arc(cx, cy, r, start, start + sweep * Math.max(0.01, Math.min(1, value)))
  ctx.stroke()
  ctx.restore()
  font(ctx, DISPLAY, r * 0.78)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  shadowText(ctx, pct(value), cx, cy + r * 0.02)
  font(ctx, BODY, r * 0.13, 500)
  ctx.fillStyle = SOFT
  ctx.fillText('de semelhança', cx, cy + r * 0.5)
  ctx.textAlign = 'left'
}

export function namesLine(ctx: Ctx, a: string, b: string, x: number, y: number, w: number, base: number) {
  const text = `${a}  ×  ${b}`
  const size = fitSize(ctx, text, DISPLAY, base, w, 700, 30)
  font(ctx, DISPLAY, size)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  // Desenha o "×" em dourado.
  const left = `${a}  `
  const lw = ctx.measureText(left).width
  const xw = ctx.measureText('×  ').width
  shadowText(ctx, ellipsis(ctx, a, w), x, y)
  ctx.fillStyle = GOLD
  ctx.fillText('×', x + lw, y)
  shadowText(ctx, b, x + lw + xw, y)
  return size
}

export function notesBlock(ctx: Ctx, notes: string[], x: number, y: number, w: number, size: number, maxLines: number) {
  font(ctx, BODY, size, 500)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let cy = y
  let left = maxLines
  for (const n of notes) {
    if (left <= 0) break
    const lines = wrap(ctx, n, w - 28, left)
    ctx.fillStyle = GOLD
    ctx.fillText('•', x, cy)
    ctx.fillStyle = SOFT
    for (const l of lines) {
      ctx.fillText(l, x + 28, cy)
      cy += size * 1.4
    }
    left -= lines.length
  }
  return cy - y
}

export function caveat(ctx: Ctx, x: number, y: number, size: number) {
  font(ctx, BODY, size, 700)
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(CAVEAT, x, y)
}

/**
 * Quebra o texto em até `maxLines` linhas sem cortar: diminui a letra até caber (no mínimo `min`). Devolve as linhas
 * e o tamanho usado.
 */
export function fitLines(ctx: Ctx, text: string, family: string, base: number, maxWidth: number, maxLines: number, weight = 700, min = 16) {
  for (let size = base; size >= min; size -= 2) {
    font(ctx, family, size, weight)
    const lines = wrap(ctx, text, maxWidth, maxLines + 1)
    if (lines.length <= maxLines && !lines.some((l) => l.endsWith('…'))) return { lines, size }
  }
  font(ctx, family, min, weight)
  return { lines: wrap(ctx, text, maxWidth, maxLines), size: min }
}

/** Selo arredondado (ex.: "Confiança baixa"). Devolve a largura. */
export function pill(ctx: Ctx, text: string, x: number, y: number, size: number, color: string, align: 'left' | 'center' = 'left') {
  font(ctx, BODY, size, 700)
  const w = ctx.measureText(text).width + size * 1.4
  const h = size * 1.9
  const left = align === 'center' ? x - w / 2 : x
  roundRect(ctx, left, y, w, h, h / 2)
  ctx.fillStyle = rgba(color, 0.2)
  ctx.fill()
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, left + size * 0.7, y + h / 2 + 1)
  ctx.textBaseline = 'alphabetic'
  return w
}

/** QR code do link num quadrado branco. */
export function qr(ctx: Ctx, text: string, x: number, y: number, size: number) {
  const q = qrcode(0, 'M')
  q.addData(text)
  q.make()
  const n = q.getModuleCount()
  const margin = 2
  const cell = size / (n + margin * 2)
  roundRect(ctx, x, y, size, size, size * 0.06)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.fillStyle = '#0b0d11'
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (q.isDark(r, c)) ctx.fillRect(x + (c + margin) * cell, y + (r + margin) * cell, Math.ceil(cell), Math.ceil(cell))
}

/** Caixa "Por quê" com os motivos a favor, com a letra reduzida até caber em `maxH`. Devolve a altura usada. */
function reasonsBox(ctx: Ctx, reasons: string[], x: number, y: number, w: number, base: number, maxH = Infinity): number {
  if (!reasons.length) return 0
  const layout = (size: number) => {
    const pad = size * 1.1
    const items = reasons.map((r) => fitLines(ctx, r, BODY, size, w - pad * 2 - size * 1.4, 2, 500, Math.round(size * 0.8)))
    const h = pad * 2 + size * 1.5 + items.reduce((s, it) => s + it.lines.length * it.size * 1.32 + size * 0.35, 0)
    return { size, pad, items, h }
  }
  let l = layout(base)
  while (l.h > maxH && l.size > 16) l = layout(l.size - 2)
  // Ainda não coube: tenta com um motivo a menos.
  if (l.h > maxH) return reasons.length > 1 ? reasonsBox(ctx, reasons.slice(0, -1), x, y, w, base, maxH) : 0
  const { size, pad, items, h } = l
  glass(ctx, x, y, w, h, 22)
  font(ctx, BODY, size * 0.72, 700)
  ctx.fillStyle = MUTED
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('POR QUÊ', x + pad, y + pad + size * 0.6)
  let cy = y + pad + size * 1.5 + size * 0.9
  items.forEach((it) => {
    font(ctx, BODY, size, 700)
    ctx.fillStyle = STRONG
    ctx.fillText('✓', x + pad, cy)
    font(ctx, BODY, it.size, 500)
    ctx.fillStyle = TEXT
    it.lines.forEach((l, i) => ctx.fillText(l, x + pad + size * 1.4, cy + i * it.size * 1.32))
    cy += it.lines.length * it.size * 1.32 + size * 0.35
  })
  return h
}

/** Rodapé do cartão 1: QR code do relatório e o link, ou só o endereço do site. Devolve a altura usada. */
function linkBlock(ctx: Ctx, link: string | null | undefined, x: number, y: number, w: number, size: number) {
  if (!link) return 0
  const q = size * 4.6
  qr(ctx, link, x, y, q)
  const tx = x + q + size * 1.1
  font(ctx, BODY, size, 700)
  ctx.fillStyle = TEXT
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('Relatório completo', tx, y + size * 1.3)
  const url = link.replace(/^https?:\/\//, '')
  const fit = fitLines(ctx, url, BODY, size * 0.82, w - (tx - x), 2, 500, 12)
  ctx.fillStyle = SOFT
  fit.lines.forEach((l, i) => ctx.fillText(l, tx, y + size * 2.6 + i * fit.size * 1.3))
  return q
}

export function drawSmurfPair(ctx: Ctx, f: Format, d: SmurfPairData, assets: Assets, page?: string) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const footBottom = H - (f.id === 'stories' ? 120 : 44)
  const cw = W - pad * 2
  const color = strengthColor(d.strength)
  const date = d.date ?? todayLabel()
  paintBackground(ctx, W, H)
  drawHeader(ctx, assets, pad, top, cw, 'SMURF DETECTOR', page ? `${page}  ·  ${date}` : date)
  const sub = `${d.replaysA} × ${d.replaysB} partidas comparadas`
  const confText = d.confidence ? `Confiança ${d.confidence}` : null
  const confColor = CONF_COLOR[d.confidence ?? ''] ?? MUTED
  const reasons = d.reasons ?? []
  const caveatY = footBottom - FOOTER_H - 30

  if (f.id === 'stories') {
    let y = top + 68 + 60
    // Nomes empilhados, para caberem nicks longos.
    for (const [i, name] of [d.a, d.b].entries()) {
      const size = fitSize(ctx, name, DISPLAY, 124, cw, 700, 40)
      font(ctx, DISPLAY, size)
      y += size * 0.82
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      shadowText(ctx, name, W / 2, y)
      if (i === 0) {
        font(ctx, DISPLAY, 60)
        ctx.fillStyle = GOLD
        ctx.fillText('×', W / 2, y + 70)
        y += 94
      }
    }
    font(ctx, BODY, 30, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'center'
    ctx.fillText(sub, W / 2, y + 54)
    y += 54
    const r = 150
    gauge(ctx, W / 2, y + 40 + r, r, d.score, color)
    y += 40 + r * 2 + 10
    const t = fitLines(ctx, d.title, BODY, 50, cw, 2, 700, 34)
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    t.lines.forEach((l, i) => ctx.fillText(l, W / 2, y + t.size + i * t.size * 1.18))
    y += t.size + (t.lines.length - 1) * t.size * 1.18 + t.size * 0.45 + 18
    if (confText) {
      pill(ctx, `${confText} · ${d.replaysA} × ${d.replaysB} partidas`, W / 2, y, 26, confColor, 'center')
      y += 26 * 1.9 + 34
    }
    // O QR fica preso embaixo; os motivos usam o espaço que sobra entre o selo e o QR.
    const linkY = caveatY - 60 - (d.link ? 30 * 4.6 : 0)
    reasonsBox(ctx, reasons, pad, y, cw, 32, (d.link ? linkY - 40 : caveatY - 50) - y)
    if (d.link) linkBlock(ctx, d.link, pad, linkY, cw, 30)
    caveat(ctx, pad, caveatY, 28)
  } else if (f.id === 'square') {
    let y = top + 68 + 36
    const size = namesLine(ctx, d.a, d.b, pad, y + 80, cw, 96)
    y += 80 + size * 0.15 + 26
    font(ctx, BODY, 24, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'left'
    ctx.fillText(sub, pad, y)
    y += 24
    const r = 130
    const gx = pad + r + 6
    gauge(ctx, gx, y + r + 16, r, d.score, color)
    const rx = pad + r * 2 + 56
    const rw = W - pad - rx
    let ry = y + 20
    const t = fitLines(ctx, d.title, BODY, 40, rw, 3, 700, 26)
    ctx.fillStyle = color
    ctx.textAlign = 'left'
    t.lines.forEach((l, i) => ctx.fillText(l, rx, ry + t.size + i * t.size * 1.15))
    ry += t.size + (t.lines.length - 1) * t.size * 1.15 + t.size * 0.45 + 14
    if (confText) {
      pill(ctx, confText, rx, ry, 22, confColor)
      ry += 22 * 1.9 + 14
    }
    y = Math.max(y + r * 2 + 50, ry + 10)
    const linkY = caveatY - 44 - (d.link ? 24 * 4.6 : 0)
    reasonsBox(ctx, reasons, pad, y, cw, 26, (d.link ? linkY - 24 : caveatY - 36) - y)
    if (d.link) linkBlock(ctx, d.link, pad, linkY, cw, 24)
    caveat(ctx, pad, caveatY + 4, 22)
  } else {
    let y = top + 68 + 30
    const size = namesLine(ctx, d.a, d.b, pad, y + 100, cw * 0.62, 120)
    y += 100 + size * 0.15 + 30
    font(ctx, BODY, 28, 500)
    ctx.fillStyle = SOFT
    ctx.textAlign = 'left'
    ctx.fillText(sub, pad, y)
    y += 30
    const r = 150
    const gx = pad + r + 10
    gauge(ctx, gx, y + r + 20, r, d.score, color)
    const tx = pad + r * 2 + 60
    const tw = cw * 0.62 - (tx - pad)
    const t = fitLines(ctx, d.title, BODY, 48, tw, 3, 700, 28)
    ctx.fillStyle = color
    ctx.textAlign = 'left'
    let ty = y + 40
    t.lines.forEach((l, i) => ctx.fillText(l, tx, ty + t.size + i * t.size * 1.15))
    ty += t.size + (t.lines.length - 1) * t.size * 1.15 + t.size * 0.45 + 16
    if (confText) {
      pill(ctx, `${confText} · ${d.replaysA} × ${d.replaysB} partidas`, tx, ty, 22, confColor)
      ty += 22 * 1.9 + 28
    }
    // A frase do porquê embaixo, onde sobra espaço.
    const ny = Math.max(ty, y + r * 2 + 70)
    const reason = d.notes[0]
    if (reason) {
      const fit = fitLines(ctx, reason, BODY, 26, cw * 0.6, 3, 500, 18)
      ctx.fillStyle = SOFT
      fit.lines.forEach((l, i) => ctx.fillText(l, pad, ny + fit.size + i * fit.size * 1.4))
    }
    // Coluna da direita: motivos e QR.
    const bx = pad + cw * 0.64
    const bw = W - pad - bx
    const by = top + 68 + 40
    const linkY = caveatY - 50 - 24 * 4.6
    reasonsBox(ctx, reasons, bx, by, bw, 26, (d.link ? linkY - 30 : caveatY - 40) - by)
    if (d.link) linkBlock(ctx, d.link, bx, linkY, bw, 24)
    caveat(ctx, pad, caveatY + 4, 24)
  }

  drawFooter(ctx, assets, pad, footBottom, cw)
}

export function drawSmurfSummary(ctx: Ctx, f: Format, d: SmurfSummaryData, assets: Assets) {
  const W = f.width
  const H = f.height
  const pad = f.id === 'wide' ? 84 : 64
  const top = f.id === 'stories' ? 110 : 56
  const footBottom = H - (f.id === 'stories' ? 120 : 44)
  const cw = W - pad * 2
  paintBackground(ctx, W, H)
  drawHeader(ctx, assets, pad, top, cw, 'SMURF DETECTOR', d.date ?? todayLabel())

  const title = 'QUEM SE PARECE COM QUEM'
  const tSize = fitSize(ctx, title, DISPLAY, f.id === 'stories' ? 150 : f.id === 'wide' ? 130 : 104, cw)
  font(ctx, DISPLAY, tSize)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  let y = top + 68 + 28 + tSize * 0.82
  shadowText(ctx, title, pad, y)
  font(ctx, BODY, f.id === 'square' ? 28 : 32, 500)
  ctx.fillStyle = SOFT
  y += f.id === 'square' ? 48 : 56
  ctx.fillText(`${d.accounts} contas · ${d.replays} replays analisados · pares mais parecidos primeiro`, pad, y)
  y += f.id === 'stories' ? 60 : 34

  const maxRows = f.id === 'stories' ? 9 : f.id === 'wide' ? 10 : 6
  const twoCols = f.id === 'wide' && d.pairs.length > 5
  const rows = d.pairs.slice(0, maxRows)
  const caveatY = footBottom - FOOTER_H - 26
  const areaH = caveatY - 96 - y
  const perCol = twoCols ? Math.ceil(rows.length / 2) : rows.length
  const gap = 16
  const rowH = Math.min(f.id === 'stories' ? 140 : 112, (areaH - gap * (perCol - 1)) / Math.max(1, perCol))
  const colW = twoCols ? (cw - 30) / 2 : cw

  // Mesmo tamanho de letra nos nomes de todas as linhas (o do par mais comprido).
  const valueW0 = rowH * 1.05
  const nameW0 = colW - 34 - rowH * 0.5 - colW * 0.24 - valueW0 - 40
  const nameSize = Math.min(...rows.map((p) => fitSize(ctx, `${p.a}  ×  ${p.b}`, DISPLAY, rowH * 0.4, nameW0, 700, 20)))
  rows.forEach((p, i) => {
    const col = twoCols ? Math.floor(i / perCol) : 0
    const idx = twoCols ? i % perCol : i
    const x = pad + col * (colW + 30)
    const ry = y + idx * (rowH + gap)
    const color = strengthColor(p.strength)
    glass(ctx, x, ry, colW, rowH, 20, color)
    const cy = ry + rowH / 2
    font(ctx, DISPLAY, rowH * 0.42)
    ctx.fillStyle = GOLD
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(`${i + 1}`, x + 34, cy + 2)
    const nameX = x + 34 + rowH * 0.5
    const valueW = rowH * 1.05
    const barW = colW * 0.24
    const nameW = colW - (nameX - x) - barW - valueW - 40
    const text = `${p.a}  ×  ${p.b}`
    font(ctx, DISPLAY, nameSize)
    ctx.fillStyle = TEXT
    ctx.fillText(ellipsis(ctx, text, nameW), nameX, cy + 2)
    bar(ctx, x + colW - valueW - barW - 16, cy - rowH * 0.07, barW, rowH * 0.14, p.score, color)
    font(ctx, DISPLAY, rowH * 0.46)
    ctx.fillStyle = color === WEAK ? TEXT : color
    ctx.textAlign = 'right'
    ctx.fillText(pct(p.score), x + colW - 26, cy + 2)
    ctx.textAlign = 'left'
  })

  // Legenda das cores.
  const legend: [string, string][] = [
    [STRONG, '70% ou mais'],
    [MODERATE, '60% a 69%'],
    [WEAK, 'abaixo de 60%'],
  ]
  font(ctx, BODY, 22, 500)
  ctx.textBaseline = 'middle'
  let lx = pad
  const ly = caveatY - 46
  for (const [c, t] of legend) {
    ctx.fillStyle = c
    ctx.beginPath()
    ctx.arc(lx + 8, ly, 8, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = SOFT
    ctx.fillText(t, lx + 24, ly + 1)
    lx += 24 + ctx.measureText(t).width + 32
  }
  caveat(ctx, pad, caveatY, 24)
  drawFooter(ctx, assets, pad, footBottom, cw)
}
